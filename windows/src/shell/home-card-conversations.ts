// Home's card of saved conversations: one row with their count and a chevron
// that opens the newest of them in place, each with its title, who it was with,
// when, and "Go on". A press sends one `go-on` and nothing else; where the host
// waits for the user's click, the row says so.

import { h, keyedRender, labelNode, send } from "./bar-dom";
import { LIST_MAX } from "./bar-home-model";
import { formatClock } from "./bar-model";
import { svg, type Card, type CardDeps } from "./home-cards";

export function buildConversations(deps: CardDeps): Card {
  const { words, memory } = deps;
  const title = words.home.conversations;
  const layers = [h("span", "pk-hc-sh"), h("span", "pk-hc-fill")];
  for (const layer of layers) layer.setAttribute("aria-hidden", "true");
  const count = h("span", "pk-hc-count");
  const button = h("button", "pk-hc-lrow", h("span", "pk-hc-name", title), count, svg("chevron", 14));
  button.type = "button";
  const note = h("span", "pk-hc-line");
  const down = h("div", "pk-hc-lrow pk-hc-lrow-down", h("span", "pk-hc-name", title), note);
  const list = h("div", "pk-hc-fold-in");
  const fold = h("div", "pk-hc-fold", list);
  const el = h("div", "pk-hc pk-hc-reveal pk-hc-links pk-hc-conversations", ...layers, h("div", "pk-hc-linkrows", button, down, fold));
  let open = false;

  const draw = keyedRender(
    list,
    (reg) =>
      deps.snapshot().conversations.items.slice(0, LIST_MAX).map((item) => {
        const key = `home:go-on:${item.id}`;
        const go = h("button", "pk-hc-more pk-hc-goon", words.home.goOn);
        go.type = "button";
        go.disabled = !item.goOn.ok || memory.pending.has(key);
        go.setAttribute("aria-label", `${words.home.goOn}: ${item.title.text}`);
        deps.own.listen(go, "click", () => {
          memory.proposed.delete(key);
          send({ memory, ask: (r) => deps.ask(r), own: deps.own }, key, { type: "go-on", id: item.id }, draw, (result) => {
            if (result.waitingForClick === true) memory.proposed.set(key, []);
          });
        });
        const said = memory.proposed.has(key) ? words.running.confirm : memory.failed.has(key) ? words.failed : !item.goOn.ok ? item.goOn.reason.text : null;
        const facts = said !== null ? h("span", "pk-hc-line", said) : h("span", "pk-hc-line", labelNode(item.with.name), " · ", formatClock(item.updatedAt, deps.now(), deps.locale));
        if (said !== null) facts.setAttribute("role", "status");
        return h("div", "pk-hc-note-row", h("span", "pk-hc-txt", labelNode(item.title, "pk-hc-name"), facts), reg(key, go));
      }),
    () => button.focus(),
  );

  const sync = (): void => {
    const state = deps.snapshot().conversations;
    const away = state.feed.state === "unavailable";
    button.hidden = away;
    down.hidden = !away;
    if (state.feed.state === "unavailable") note.textContent = state.feed.words.text;
    count.textContent = String(state.items.length);
    const shown = !away && open && state.items.length > 0;
    button.setAttribute("aria-expanded", String(shown));
    button.dataset["open"] = String(shown);
    fold.dataset["shut"] = String(!shown);
    if (shown) fold.removeAttribute("inert");
    else fold.setAttribute("inert", "");
    // A list that is closing keeps its lines, so it folds instead of vanishing.
    if (shown) draw();
  };
  deps.own.listen(button, "click", () => {
    open = !open;
    sync();
    deps.changed();
  });
  return { el, refresh: sync };
}
