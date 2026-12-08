// A click on the island's card: the card goes at once, and the answer goes to
// the kernel (kernel/answers_host.rs). The kernel may not send it: a voice turn
// was live, so the click counted as voice's, and the toast it asked for was
// cancelled, or the table refused it (voice never allows). Then the request
// still waits, and its card must come back so it can be answered; never a
// request waiting with no card. The page cannot tell a real click from voice
// (only Rust knows a turn is live), so it does not try: it only looks at what
// the kernel did.
//
// No timer: an answer settles when the kernel's reply comes. A request the
// kernel ended meanwhile (answered elsewhere, out of time, back to its
// terminal) does not come back.

import type { ApprovalInfo } from "../core/state";

export class Answering {
  private readonly sent = new Map<string, ApprovalInfo>();

  /** The card's answer for this request is on its way to the kernel. */
  begin(request: ApprovalInfo): void {
    this.sent.set(request.requestId, request);
  }

  /** The kernel ended the request (`approval-ended`): it never comes back. */
  ended(requestId: string): void {
    this.sent.delete(requestId);
  }

  /** The kernel's reply: the request to put back on the card, or null when it was sent or has ended. */
  settle(requestId: string, sent: boolean): ApprovalInfo | null {
    const request = this.sent.get(requestId) ?? null;
    this.sent.delete(requestId);
    return sent ? null : request;
  }
}
