// Quick controls: Quiet, Voice, Look, Light or dark, and Settings. Every row
// follows the snapshot: a switch changes only when the host says so and is
// busy between the press and the answer. Turning the voice on gives the
// microphone back, which is the user's click in Peika's own window, so the
// panel only says "Confirm in Peika's window". The page that shows this does
// not apply a look or a mode itself: the host does, and the row shows it.

import { actionWith, h, keyedRender, labelNode, send, type PanelContext, type PanelDef, type PanelView } from "./bar-dom";
import { choiceGroup, snapshotSwitch } from "./bar-controls";
import { dirOf } from "./locale";

const VOICE = "quick:voice";

export function buildQuick(ctx: PanelContext): PanelView {
  const words = ctx.words.quick;
  const memory = ctx.memory;
  const rtl = dirOf(ctx.locale) === "rtl";
  const body = h("div", "pk-bar-quick");
  body.setAttribute("tabindex", "-1");

  const failed = (...keys: string[]): Node | null => (keys.some((key) => memory.failed.has(key)) ? h("p", "pk-bar-status", ctx.words.failed) : null);
  const line = (name: string, control: Node, extra: Node | null): HTMLElement => {
    const row = h("div", "pk-bar-qrow", h("span", "pk-bar-strong", name), control);
    if (extra) row.append(extra);
    return row;
  };

  const render = keyedRender(
    body,
    (reg) => {
      const quick = ctx.snapshot().quick;
      if (quick.feed.state === "unavailable") return [labelNode(quick.feed.words, "pk-bar-muted")];
      if (quick.voiceOn) memory.proposed.delete(VOICE);
      const out: (Node | string)[] = [];

      out.push(
        line(
          words.quiet,
          reg(
            "quiet",
            snapshotSwitch(words.quiet, { on: quick.quiet, busy: memory.pending.has("quick:quiet"), onPress: () => send(ctx, "quick:quiet", { type: "set-quiet", on: !quick.quiet }, render) }),
          ),
          failed("quick:quiet"),
        ),
      );

      const asked = memory.proposed.has(VOICE);
      const waiting = asked ? h("p", "pk-bar-status", ctx.words.running.confirm) : null;
      waiting?.setAttribute("role", "status");
      out.push(
        line(
          words.voice,
          reg(
            "voice",
            snapshotSwitch(words.voice, {
              on: quick.voiceOn,
              busy: memory.pending.has(VOICE),
              disabled: !quick.voice.ok,
              ...(quick.voice.ok ? {} : { title: quick.voice.reason.text }),
              onPress: () =>
                send(ctx, VOICE, { type: "set-voice", on: !quick.voiceOn }, render, (result) => {
                  if (!quick.voiceOn || result.waitingForClick === true) memory.proposed.set(VOICE, []);
                }),
            }),
          ),
          waiting ?? failed(VOICE),
        ),
      );
      if (!quick.voice.ok) out.push(labelNode(quick.voice.reason, "pk-bar-muted"));

      out.push(
        h(
          "div",
          "pk-bar-qgroup",
          h("span", "pk-bar-strong", words.look),
          choiceGroup(
            words.look,
            quick.looks.map((look) => ({
              key: `look:${look.id}`,
              content: [labelNode(look.name), ...(look.ready ? [] : [h("span", "pk-bar-muted", words.notReady)])],
              on: look.id === quick.look,
              disabled: !look.ready || memory.pending.has("quick:look"),
              ...(look.ready ? {} : { title: words.notReady }),
              onPick: () => send(ctx, "quick:look", { type: "set-look", id: look.id }, render),
            })),
            reg,
            rtl,
          ),
          failed("quick:look") ?? "",
        ),
      );

      const modes = [
        ["follow", words.follow],
        ["light", words.light],
        ["dark", words.dark],
      ] as const;
      out.push(
        h(
          "div",
          "pk-bar-qgroup",
          h("span", "pk-bar-strong", words.mode),
          choiceGroup(
            words.mode,
            modes.map(([mode, text]) => ({
              key: `mode:${mode}`,
              content: [text, ...(mode === "light" ? [h("span", "pk-bar-muted", words.notInThisLook)] : [])],
              on: quick.mode === mode,
              disabled: mode === "light" || memory.pending.has("quick:mode"),
              ...(mode === "light" ? { title: words.notInThisLook } : {}),
              onPick: () => send(ctx, "quick:mode", { type: "set-mode", mode }, render),
            })),
            reg,
            rtl,
          ),
          failed("quick:mode") ?? "",
        ),
      );

      const motions = [
        ["follow", words.follow],
        ["full", words.full],
        ["reduced", words.reduced],
      ] as const;
      out.push(
        h(
          "div",
          "pk-bar-qgroup",
          h("span", "pk-bar-strong", words.motion),
          choiceGroup(
            words.motion,
            motions.map(([motion, text]) => ({
              key: `motion:${motion}`,
              content: [text],
              on: (quick.motion === "unknown" ? "follow" : quick.motion) === motion,
              disabled: memory.pending.has("quick:motion"),
              onPick: () => send(ctx, "quick:motion", { type: "set-motion", motion }, render),
            })),
            reg,
            rtl,
          ),
          failed("quick:motion") ?? "",
        ),
      );

      out.push(
        h(
          "div",
          "pk-bar-foot",
          reg("settings", actionWith([ctx.words.settings], { disabled: memory.pending.has("quick:settings"), onClick: () => send(ctx, "quick:settings", { type: "open-settings" }, render) })),
          failed("quick:settings") ?? "",
        ),
      );
      return out;
    },
    () => body.focus(),
  );
  render();
  return { node: body, refresh: render, hasData: () => true, formOpen: () => false, closeForm() {} };
}

export const QUICK: PanelDef = { title: (words) => words.yours.parts.quick, build: buildQuick };
