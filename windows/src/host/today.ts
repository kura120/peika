// Home's Today card: the pull requests waiting for your review, and the checks
// that failed or still run on your own, from what the GitHub integration last
// read (port.ts `GithubPort`). Nothing here calls GitHub, holds its token or
// is timed. An address never reaches the snapshot: the host keeps it, and
// opens it when the row's action is asked.

import { MAX_CARDS, MAX_LINE, MAX_NAME, live, ours, outside, unavailable, yes, type AskResult, type TodayCard, type TodayState } from "../contract/index";
import { deepFreeze } from "./freeze";
import type { GithubFacts, GithubPort, GithubWords } from "./port";

const GITHUB = "integration_github";
const NOT_YET = "Koro cannot show today yet.";

type Box = { readonly [key: string]: unknown };
const box = (value: unknown): Box => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Box) : {});
const list = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const cut = (text: string, max: number): string => {
  const line = text.trim();
  if (line.length <= max) return line;
  const unit = line.charCodeAt(max - 2);
  return `${line.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 2 : max - 1)}…`;
};

interface Row {
  readonly kind: "review" | "build";
  readonly title: string;
  readonly repo: string;
  readonly said: string;
  readonly url: string;
  readonly at: number | null;
  readonly attention: boolean;
}

function rowOf(value: unknown, kind: "review" | "build", words: GithubWords): Row | null {
  const pr = box(value);
  const { title, repo, url, ci } = pr;
  if (typeof title !== "string" || title.trim() === "" || typeof repo !== "string") return null;
  if (kind === "build" && ci !== "failure" && ci !== "pending") return null;
  const at = typeof pr["updatedAt"] === "string" ? Date.parse(pr["updatedAt"]) : Number.NaN;
  return {
    kind,
    title,
    repo: repo.slice(repo.lastIndexOf("/") + 1),
    said: kind === "review" ? words.review : ci === "failure" ? words.failed : words.running,
    url: typeof url === "string" && url.startsWith("https://github.com/") ? url : "",
    at: Number.isFinite(at) ? at : null,
    attention: kind === "review" || ci === "failure",
  };
}

export interface Today {
  readonly state: TodayState;
  /** A card's id to the address its action opens. */
  readonly links: ReadonlyMap<string, string>;
}

const down = (why: string): Today => ({ state: deepFreeze({ feed: unavailable(why), cards: [] }), links: new Map() });

/** The card for what GitHub last said; `on` is the integration's switch, `failed` that its last answer was an error. */
export function todayOf(facts: GithubFacts | null, on: boolean, failed: boolean, words: GithubWords): Today {
  if (facts === null) return down(NOT_YET);
  if (!on) return down(words.off);
  if (!facts.connected) return down(words.disconnected);
  if (failed) return down(words.unread);
  if (facts.pulse === null) return down(words.waiting);
  const pulse = box(facts.pulse);
  const rows = [
    ...list(pulse["toReview"]).map((one) => rowOf(one, "review", words)),
    ...list(pulse["myPRs"]).map((one) => rowOf(one, "build", words)),
  ]
    .filter((one) => one !== null)
    .sort((a, b) => Number(b.attention) - Number(a.attention) || (b.at ?? 0) - (a.at ?? 0))
    .slice(0, MAX_CARDS);
  const links = new Map<string, string>();
  const cards = rows.map((row, i): TodayCard => {
    const id = `github-${i + 1}-${row.kind}`;
    if (row.url !== "") links.set(id, row.url);
    return {
      id,
      kind: row.kind,
      title: outside(cut(row.title, MAX_LINE)),
      where: outside(cut(row.said.replace("{repo}", () => cut(row.repo, MAX_NAME)), MAX_LINE)),
      at: row.at,
      attention: row.attention,
      action: row.url === "" ? null : { label: ours(words.open), support: yes },
    };
  });
  return { state: deepFreeze({ feed: live, cards }), links };
}

export interface HostToday {
  state(): TodayState;
  settingsChanged(settings: unknown): void;
  /** The card-action ask; null for a row that is not this card's. */
  open(id: string): Promise<AskResult> | null;
  dispose(): void;
}

export function hostToday(port: GithubPort, tell: (state: TodayState) => void): HostToday {
  let facts: GithubFacts | null = null;
  let on: boolean | null = null;
  let failed = false;
  let gone = false;
  let unfollow: (() => void) | null = null;
  let now = todayOf(null, false, false, port.words());
  let key = JSON.stringify(now.state);

  const redo = (): void => {
    if (gone) return;
    now = todayOf(on === null ? null : facts, on === true, failed, port.words());
    const next = JSON.stringify(now.state);
    if (next === key) return;
    key = next;
    tell(now.state);
  };
  let asked = 0;
  const read = async (): Promise<void> => {
    const mine = ++asked;
    const got = await port.read().catch(() => null);
    // A later read is newer.
    if (mine !== asked) return;
    facts = got;
    redo();
  };

  void port.follow((error) => {
    failed = error;
    void read();
  }).then(
    (stop) => {
      if (gone) stop();
      else unfollow = stop;
      void read();
    },
    () => void read(),
  );
  const unopened = port.opened(() => {
    // Fetched again only if what is kept is old (integrations.rs).
    if (on === true) port.refresh();
  });

  return {
    state: () => now.state,
    settingsChanged(settings) {
      const active = box(settings)["activeIntegrations"];
      const next = Array.isArray(active) && active.includes(GITHUB);
      if (next === on) return;
      // Switched back on: what was kept is gone, so it is asked for now.
      if (on === false && next) port.refresh();
      on = next;
      redo();
    },
    open(id) {
      const url = now.links.get(id);
      if (url === undefined) return null;
      return port.open(url).then(
        (): AskResult => ({ ok: true }),
        (): AskResult => ({ ok: false, reason: "Koro could not do this just now." }),
      );
    },
    dispose() {
      gone = true;
      unfollow?.();
      unfollow = null;
      unopened();
    },
  };
}
