// One owner for everything a view starts: listeners, timers, intervals,
// animation frames, subscriptions. The view makes one Disposer, registers
// through it, and calls dispose() once when it goes.

/** Anything a listener can be added to: Window, Document, HTMLElement, EventTarget. */
export interface Listenable {
  addEventListener(type: string, handler: (event: Event) => void, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, handler: (event: Event) => void, options?: boolean | EventListenerOptions): void;
}

interface Entry {
  release: () => void;
}

export class Disposer {
  readonly #entries = new Set<Entry>();
  readonly #onError: ((error: unknown) => void) | undefined;
  #disposed = false;
  #detach: (() => void) | undefined;

  constructor(onError?: (error: unknown) => void) {
    this.#onError = onError;
  }

  get size(): number {
    return this.#entries.size;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** Runs `release` at dispose(). The returned function runs it now, once, and forgets it. */
  add(release: () => void): () => void {
    return this.#register(release).run;
  }

  listen(target: Listenable, type: string, handler: (event: Event) => void, options?: boolean | AddEventListenerOptions): () => void {
    if (typeof target.removeEventListener !== "function") {
      throw new TypeError("Disposer.listen: the target has no removeEventListener");
    }
    if (this.#disposed) return () => {};
    const capture = typeof options === "boolean" ? options : options?.capture === true;
    target.addEventListener(type, handler, options);
    // An options object, not a bare boolean: Node's EventTarget ignores `true` here.
    return this.add(() => target.removeEventListener(type, handler, { capture }));
  }

  timeout(run: () => void, ms: number): () => void {
    if (this.#disposed) return () => {};
    let handle: ReturnType<typeof setTimeout> | undefined;
    const slot = this.#register(() => {
      if (handle !== undefined) globalThis.clearTimeout(handle);
    });
    handle = globalThis.setTimeout(() => {
      handle = undefined;
      slot.forget();
      run();
    }, ms);
    return slot.run;
  }

  interval(run: () => void, ms: number): () => void {
    if (this.#disposed) return () => {};
    const handle = globalThis.setInterval(run, ms);
    return this.add(() => globalThis.clearInterval(handle));
  }

  frame(run: () => void): () => void {
    if (typeof globalThis.requestAnimationFrame !== "function") {
      throw new TypeError("Disposer.frame: requestAnimationFrame does not exist");
    }
    if (this.#disposed) return () => {};
    let done = false;
    let handle: number | undefined;
    const slot = this.#register(() => {
      if (!done && handle !== undefined && typeof globalThis.cancelAnimationFrame === "function") {
        globalThis.cancelAnimationFrame(handle);
      }
      done = true;
    });
    // The callback may run before requestAnimationFrame returns.
    handle = globalThis.requestAnimationFrame(() => {
      done = true;
      slot.forget();
      run();
    });
    return slot.run;
  }

  /** A nested owner: disposed with this one, or on its own (which removes it here). */
  child(): Disposer {
    const child = new Disposer(this.#onError);
    if (this.#disposed) {
      child.dispose();
      return child;
    }
    const slot = this.#register(() => child.dispose());
    child.#detach = slot.forget;
    return child;
  }

  /** Runs every release, last registered first, once. Never throws. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const entries = [...this.#entries].reverse();
    this.#entries.clear();
    let first: { error: unknown } | undefined;
    for (const entry of entries) {
      try {
        entry.release();
      } catch (error) {
        first ??= { error };
      }
    }
    this.#detach?.();
    this.#detach = undefined;
    if (first) this.#report(first.error);
  }

  #register(release: () => void): { run: () => void; forget: () => void } {
    if (this.#disposed) {
      try {
        release();
      } catch (error) {
        this.#report(error);
      }
      return { run: () => {}, forget: () => {} };
    }
    const entry: Entry = { release };
    this.#entries.add(entry);
    return {
      run: () => {
        if (!this.#entries.delete(entry)) return;
        try {
          release();
        } catch (error) {
          this.#report(error);
        }
      },
      forget: () => {
        this.#entries.delete(entry);
      },
    };
  }

  #report(error: unknown): void {
    if (this.#onError) this.#onError(error);
    else console.error("[peika] a release failed", error);
  }
}
