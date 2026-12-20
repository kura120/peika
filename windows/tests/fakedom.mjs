// Just enough of a DOM for the views' helpers (views/dom.ts) to build nodes in
// Node. Writing `innerHTML` throws: a view that renders untrusted text must
// never parse it as markup, and a test that reaches for it fails loudly.

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.data = String(text);
    this.parentNode = null;
  }
  get textContent() {
    return this.data;
  }
}

class FakeElement {
  constructor(tag, ns = null) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.namespaceURI = ns;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = "";
    this.title = "";
    this.dataset = {};
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.style = { setProperty: (k, v) => (this.style[k] = v), removeProperty: (k) => { const was = this.style[k]; delete this.style[k]; return was ?? ""; }, getPropertyValue: (k) => this.style[k] ?? "" };
    const el = this;
    this.classList = {
      add: (c) => (el.className = [...new Set([...el.className.split(" ").filter(Boolean), c])].join(" ")),
      remove: (c) => (el.className = el.className.split(" ").filter((x) => x && x !== c).join(" ")),
      contains: (c) => el.className.split(" ").includes(c),
      toggle: (c, on) => ((on ?? !el.classList.contains(c)) ? el.classList.add(c) : el.classList.remove(c)),
    };
  }
  set innerHTML(_) {
    throw new Error("innerHTML must never be used");
  }
  get innerHTML() {
    throw new Error("innerHTML must never be used");
  }
  set outerHTML(_) {
    throw new Error("outerHTML must never be used");
  }
  insertAdjacentHTML() {
    throw new Error("insertAdjacentHTML must never be used");
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(text) {
    this.childNodes = [];
    if (text !== "") this.append(new FakeText(text));
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }
  hasAttribute(k) {
    return this.attributes.has(k);
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
  }
  setPointerCapture() {}
  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== fn));
  }
  /**
   * Calls the listeners of `type` with a minimal event. `init` fields (key, clientX,
   * clientY, target...) are copied onto it; `bubbles: true` goes on up through the parents.
   */
  dispatchEvent(event) {
    return this.fire(event.type, { bubbles: event.bubbles === true });
  }
  fire(type, init = {}) {
    let stopped = false;
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...init };
    for (let node = this; node && !stopped; node = init.bubbles ? node.parentNode : null) {
      event.currentTarget = node;
      for (const fn of node.listeners?.get(type) ?? []) fn(event);
    }
    return event;
  }
  /** True for this node and every descendant. */
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  /** `.a.b` class selectors only: every descendant carrying every class. */
  querySelectorAll(selector) {
    const wanted = selector.split(".").filter(Boolean);
    return [...this.walk()].filter((e) => wanted.every((c) => e.classList.contains(c)));
  }
  blur() {
    if (globalThis.document?.activeElement === this) globalThis.document.activeElement = null;
  }
  append(...nodes) {
    for (const n of nodes) {
      const node = typeof n === "string" ? new FakeText(n) : n;
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  prepend(...nodes) {
    const list = nodes.map((n) => (typeof n === "string" ? new FakeText(n) : n));
    for (const node of list) {
      node.parentNode?.removeChild(node);
      node.parentNode = this;
    }
    this.childNodes = [...list, ...this.childNodes];
  }
  insertBefore(node, ref) {
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    const at = ref === null ? -1 : this.childNodes.indexOf(ref);
    if (at < 0) this.childNodes.push(node);
    else this.childNodes.splice(at, 0, node);
    return node;
  }
  replaceChildren(...nodes) {
    const active = globalThis.document?.activeElement;
    if (active && this !== active && this.contains(active)) globalThis.document.activeElement = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  removeChild(node) {
    this.childNodes = this.childNodes.filter((n) => n !== node);
    return node;
  }
  remove() {
    if (globalThis.document?.activeElement && this.contains(globalThis.document.activeElement)) globalThis.document.activeElement = null;
    this.parentNode?.removeChild(this);
  }
  /** `.a.b` class selectors only: the first descendant carrying every class. */
  querySelector(selector) {
    const wanted = selector.split(".").filter(Boolean);
    return [...this.walk()].find((e) => wanted.every((c) => e.classList.contains(c))) ?? null;
  }
  scrollIntoView() {}
  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  select() {}
  /** Every descendant element, depth first. */
  *walk() {
    for (const c of this.children) {
      yield c;
      yield* c.walk();
    }
  }
  /** Descendants by tag name ("A") or class (".md-p"). */
  find(selector) {
    const match = selector.startsWith(".")
      ? (e) => e.classList.contains(selector.slice(1))
      : (e) => e.tagName === selector.toUpperCase();
    return [...this.walk()].filter(match);
  }
}

export function installFakeDom() {
  // Node's global object is no event target; the page's window is one.
  if (typeof globalThis.removeEventListener !== "function") {
    globalThis.addEventListener = () => {};
    globalThis.removeEventListener = () => {};
  }
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (ns, tag) => new FakeElement(tag, ns),
    createTextNode: (text) => new FakeText(text),
    body: new FakeElement("body"),
    activeElement: null,
    listeners: new Map(),
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((x) => x !== fn)); },
    /** Calls the document listeners of `type` with a minimal event. */
    fire(type, init = {}) {
      const event = { type, target: this.body, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...init };
      for (const fn of this.listeners.get(type) ?? []) fn(event);
      return event;
    },
  };
  return { root: () => new FakeElement("div") };
}
