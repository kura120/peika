// Permission requests and questions waiting for an answer, oldest first.
// Port of ApprovalQueue.swift from the macOS app: pure, no I/O, no timers.
// The kernel decides what becomes of a request (src-tauri/src/kernel/decisions.rs):
// whether it gets a card, when it is moot, when it ended. State holds the queue,
// and its head is the request on the card (State.pendingApproval).

/**
 * Past this many waiting at once, the newest goes back to its terminal (the Mac's
 * bound). The kernel's `MAX_ASKED` decides it; this is the island's last safety,
 * and the two must be equal.
 */
export const MAX_PENDING = 5;

/** What the queue needs to know about a request. */
export interface Queued {
  requestId: string;
  sessionId: string;
  pillId: string;
  tool: string;
}

export class ApprovalQueue<T extends Queued> {
  private entries: T[] = [];

  get head(): T | null {
    return this.entries[0] ?? null;
  }

  get count(): number {
    return this.entries.length;
  }

  get all(): readonly T[] {
    return this.entries;
  }

  has(requestId: string): boolean {
    return this.entries.some((e) => e.requestId === requestId);
  }

  hasPill(pillId: string): boolean {
    return this.entries.some((e) => e.pillId === pillId);
  }

  /** False when the queue is full: the request is not taken. */
  enqueue(entry: T, max = MAX_PENDING): boolean {
    if (this.entries.length >= max) return false;
    this.entries.push(entry);
    return true;
  }

  /** Removes only this request; the others keep their order. */
  remove(requestId: string): T | null {
    const i = this.entries.findIndex((e) => e.requestId === requestId);
    return i < 0 ? null : this.entries.splice(i, 1)[0];
  }

  clear(): void {
    this.entries = [];
  }

}
