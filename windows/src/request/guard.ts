// What makes a click on the request window a deliberate one: the buttons settle
// first, and a press and its release are on one button of one drawing.

/** A card that just came, moved or changed takes no press for this long. */
export const SETTLE_MS = 600;

interface Press {
  readonly button: object;
  readonly id: string;
  readonly draw: number;
  released: boolean;
}

export class Guard {
  private readonly now: () => number;
  private since = -Infinity;
  private press: Press | null = null;

  constructor(now: () => number) {
    this.now = now;
  }

  /** The settling time starts again, and a press under way is forgotten. */
  settle(): void {
    this.since = this.now();
    this.press = null;
  }

  /** What is left of the settling time; 0 once it is over. */
  remaining(): number {
    return Math.max(0, this.since + SETTLE_MS - this.now());
  }

  settled(): boolean {
    return this.remaining() === 0;
  }

  down(button: object, id: string, draw: number): void {
    this.press = this.settled() ? { button, id, draw, released: false } : null;
  }

  /** The pointer came up on `button`; with null, somewhere. */
  up(button: object | null): void {
    if (this.press === null) return;
    if (this.press.button === button) this.press.released = true;
    else if (!this.press.released) this.press = null;
  }

  /** The pointer went off `button` while it was down. */
  leave(button: object): void {
    if (this.press?.button === button && !this.press.released) this.press = null;
  }

  clear(): void {
    this.press = null;
  }

  /** Whether a click on `button` is a whole one. A press is good for one click. */
  take(button: object, id: string, draw: number): boolean {
    const press = this.press;
    this.press = null;
    if (press === null || !press.released) return false;
    return press.button === button && press.id === id && press.draw === draw && this.settled();
  }
}
