// The Markdown of an answer, as a small safe subset, read into blocks and then
// built from DOM nodes. A model's text is never HTML: nothing here sets
// markup, a `<script>` is text, an image and a link with an address that is
// not plain web are left as the text they were written as, and a line that is
// far too long is cut with a note and never grows the window.
//
// Blocks: paragraphs, headings (#, ##, ###), bullet and numbered lists, fenced
// code. Inline: **bold**, `code`, and [text](https://address), which shows its
// text and says the address in its tip; it is never an anchor, so a press
// goes nowhere.

export type Inline =
  | { readonly t: "text"; readonly s: string }
  | { readonly t: "b"; readonly s: string }
  | { readonly t: "code"; readonly s: string }
  | { readonly t: "link"; readonly s: string; readonly href: string };

export type Block =
  | { readonly t: "p"; readonly c: readonly Inline[] }
  | { readonly t: "h"; readonly c: readonly Inline[] }
  | { readonly t: "list"; readonly ordered: boolean; readonly items: readonly (readonly Inline[])[] }
  | { readonly t: "code"; readonly lang: string; readonly text: string };

export interface Parsed {
  readonly blocks: readonly Block[];
  /** A line was cut: the note is shown after the text. */
  readonly cut: boolean;
}

/** A line longer than this is cut (a paragraph line, a list item, a line of code). */
export const MAX_MD_LINE = 600;
/** Blocks drawn for one answer. */
export const MAX_MD_BLOCKS = 200;

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|!?\[[^\]\n]*\]\([^)\s]*\))/;
const LINK = /^\[([^\]\n]*)\]\(([^)\s]*)\)$/;

/** An address a link may show: plain web only. */
export const safeHref = (href: string): boolean => /^https?:\/\/[^\s<>"']+$/i.test(href);

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  for (const bit of text.split(TOKEN)) {
    if (!bit) continue;
    if (bit.startsWith("**") && bit.endsWith("**") && bit.length > 4) out.push({ t: "b", s: bit.slice(2, -2) });
    else if (bit.startsWith("`") && bit.endsWith("`") && bit.length > 2) out.push({ t: "code", s: bit.slice(1, -1) });
    else {
      const link = LINK.exec(bit);
      if (link && link[1] !== "" && safeHref(link[2] ?? "")) out.push({ t: "link", s: link[1] ?? "", href: link[2] ?? "" });
      else out.push({ t: "text", s: bit });
    }
  }
  return out;
}

export function parse(src: string): Parsed {
  const blocks: Block[] = [];
  let cut = false;
  const lines = src.split("\n").map((line) => {
    if (line.length <= MAX_MD_LINE) return line;
    cut = true;
    return `${line.slice(0, MAX_MD_LINE)}…`;
  });
  let para: string[] = [];
  let list: { ordered: boolean; items: Inline[][] } | null = null;
  const flush = (): void => {
    if (para.length > 0) blocks.push({ t: "p", c: inline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length && blocks.length < MAX_MD_BLOCKS; i += 1) {
    const line = lines[i] ?? "";
    const fence = /^```([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      list = null;
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? "")) code.push(lines[i++] ?? "");
      blocks.push({ t: "code", lang: fence[1] ?? "", text: code.join("\n") });
      continue;
    }
    const head = /^#{1,3} (.*)$/.exec(line);
    const bullet = /^\s*[-*] (.*)$/.exec(line);
    const num = /^\s*\d+\. (.*)$/.exec(line);
    if (head) {
      flush();
      list = null;
      blocks.push({ t: "h", c: inline(head[1] ?? "") });
    } else if (bullet || num) {
      flush();
      const ordered = Boolean(num);
      if (!list || list.ordered !== ordered) {
        list = { ordered, items: [] };
        blocks.push({ t: "list", ordered, items: list.items });
      }
      list.items.push(inline(((bullet ?? num) as RegExpExecArray)[1] ?? ""));
    } else if (!line.trim()) {
      flush();
      list = null;
    } else {
      list = null;
      para.push(line.trim());
    }
  }
  flush();
  return { blocks, cut };
}

// ---------------------------------------------------------------- the nodes

export interface MdDeps {
  /** The note after a cut line. */
  readonly cutNote: string;
  /** A fenced block's copy button, built by the page (it owns the clipboard and the tip). */
  readonly copyButton: (code: string) => HTMLElement;
  /** What a link's address says in its tip. */
  readonly linkTip: (el: HTMLElement, href: string) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (kids.length) node.append(...kids);
  return node;
};

function inlineNodes(parts: readonly Inline[], deps: MdDeps): Node[] {
  return parts.map((p): Node => {
    if (p.t === "b") return el("b", "", p.s);
    if (p.t === "code") return el("code", "pk-md-c", p.s);
    if (p.t === "link") {
      const node = el("span", "pk-md-link", p.s);
      deps.linkTip(node, p.href);
      return node;
    }
    return document.createTextNode(p.s);
  });
}

/** Blocks to elements. Every text goes in as a text node. */
export function renderMarkdown(src: string, deps: MdDeps): HTMLElement {
  const { blocks, cut } = parse(src);
  const root = el("div", "pk-md");
  for (const b of blocks) {
    if (b.t === "p") root.append(el("p", "", ...inlineNodes(b.c, deps)));
    else if (b.t === "h") root.append(el("div", "pk-md-h", ...inlineNodes(b.c, deps)));
    else if (b.t === "list") root.append(el(b.ordered ? "ol" : "ul", "", ...b.items.map((item) => el("li", "", ...inlineNodes(item, deps)))));
    else {
      const head = el("div", "pk-md-pre-hd", el("span", "pk-md-lang", b.lang || "text"), deps.copyButton(b.text));
      root.append(el("div", "pk-md-pre", head, el("pre", "pk-md-code", b.text)));
    }
  }
  if (cut) root.append(el("p", "pk-md-cut", deps.cutNote));
  return root;
}
