// "Finished" and "failed" come from the table: a session whose state goes to
// done or failed gives one item, for as long as it stays so. A first reading
// gives none, so a restart of the page tells nothing that was already over.

import { MAX_LINE, type SessionRow, type WaitingItem } from "../contract/index";

const ended = (state: SessionRow["state"]): state is "done" | "failed" => state === "done" || state === "failed";

/**
 * `before` is the table that was known (null at the first reading), `after`
 * the new one, `items` what waits now. Returns the new list: the item of a
 * session that stays done or failed is kept, a session that changed to done or
 * failed adds one, and the rest go.
 */
export const nextWaiting = (before: readonly SessionRow[] | null, after: readonly SessionRow[], items: readonly WaitingItem[]): readonly WaitingItem[] => {
  const known = new Map((before ?? []).map((row) => [row.id, row.state]));
  const out: WaitingItem[] = [];
  for (const row of after) {
    if (!ended(row.state)) continue;
    const id = `${row.state}:${row.id}`;
    const kept = items.find((one) => one.id === id);
    if (kept !== undefined) {
      out.push(kept);
      continue;
    }
    const was = known.get(row.id);
    if (was === undefined || was === row.state) continue;
    const name = row.title === "" ? row.agent.name : row.title;
    out.push({
      id,
      kind: row.state === "done" ? "finished" : "failed",
      text: `${name} ${row.state === "done" ? "finished" : "failed"}`.slice(0, MAX_LINE),
      ...(row.detail === undefined ? {} : { detail: row.detail }),
      attention: row.state === "failed",
    });
  }
  return out;
};
