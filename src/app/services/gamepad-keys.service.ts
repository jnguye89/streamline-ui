import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';

/**
 * The whole controller map: each button presses one keyboard key, the same one on every screen.
 * To give a button a job, make the key do it. Indexes are the browser's "standard" (Xbox) layout.
 */
export const GAMEPAD_KEYS: Record<number, string> = {
  0: 'Enter', // A
  1: 'Escape', // B
  2: 'x', // X
  3: 'y', // Y
  4: '[', // LB
  5: ']', // RB
  6: 'j', // LT, the same as the right stick
  7: 'l', // RT
  8: 'u', // View / -
  9: 'ContextMenu', // Menu / +
  // 10 and 11, the stick clicks, are left out: they are easy to press by accident.
  12: 'r', // D-pad
  13: 'f',
  14: 'd',
  15: 'g',
};

/** Up, down, left, right. The left stick moves around; the D-pad isn't on WASD because A selects in the games. */
const LEFT_STICK = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
const RIGHT_STICK = ['i', 'k', 'j', 'l'] as const;
const DPAD = ['r', 'f', 'd', 'g'] as const;
type DirectionKeys = readonly [string, string, string, string];

/** `code` of the events sent here starts with this, for the rare screen that must tell them from typing. */
export const GAMEPAD_CODE = 'Gamepad';

/** Whether a key is being typed into a field, so it isn't a shortcut. The controller's buttons never are. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target;
  if (e.code.startsWith(GAMEPAD_CODE) || !(t instanceof HTMLElement)) return false;
  // The on-screen keyboard also takes typing from a real one, without a focused field.
  return t.matches('input, textarea, select') || t.isContentEditable || !!t.ownerDocument.querySelector('app-glider-keyboard');
}

/** Angular Material still reads keyCode. */
const KEY_CODES: Record<string, number> = {
  Enter: 13,
  Escape: 27,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  d: 68,
  f: 70,
  g: 71,
  i: 73,
  j: 74,
  k: 75,
  l: 76,
  r: 82,
  u: 85,
  x: 88,
  y: 89,
  ContextMenu: 93,
  '[': 219,
  ']': 221,
};

/** A timer, not animation frames: a quick tap must count even while the screen is slow to draw. */
const LOOK_EVERY_MS = 16;
const STICK_DEADZONE = 0.55;
/** A held stick lets go below this, so a wobble at the edge isn't a second press. */
const STICK_RELEASE = 0.4;
const REPEAT_DELAY_MS = 360;
const REPEAT_EVERY_MS = 115;
/** The TV box's helper can turn a press into a real key press as well. Both land within this. */
const SAME_PRESS_MS = 150;

interface Held {
  key: string | null;
  repeatAt: number;
}

/** Reads the controller and presses the matching keyboard keys. It knows nothing about any screen. */
@Injectable({ providedIn: 'root' })
export class GamepadKeysService implements OnDestroy {
  private readonly doc = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly win = this.doc.defaultView;
  /** Whether there is a controller, for hints about its buttons. */
  readonly connected = signal(false);
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Keys down at the last look; null means take the next look as the starting point. */
  private down: Set<string> | null = null;
  /** What each is held at. These repeat, X so it can delete; the other buttons don't. */
  private readonly dpad: Held = { key: null, repeatAt: 0 };
  private readonly left: Held = { key: null, repeatAt: 0 };
  private readonly right: Held = { key: null, repeatAt: 0 };
  private readonly x: Held = { key: null, repeatAt: 0 };
  private lastSent = { key: '', at: -Infinity };
  private lastTyped = { key: '', at: -Infinity };

  start(): void {
    this.win?.addEventListener('gamepadconnected', this.onConnected);
    this.win?.addEventListener('keydown', this.onRealKey, true);
    // Already connected before this page loaded.
    if (this.pads().length) this.onConnected();
  }

  ngOnDestroy(): void {
    this.win?.removeEventListener('gamepadconnected', this.onConnected);
    this.win?.removeEventListener('keydown', this.onRealKey, true);
    this.stop();
  }

  private readonly onConnected = (): void => {
    if (this.timer !== null) return;
    this.connected.set(true);
    this.zone.runOutsideAngular(() => {
      this.timer = setInterval(() => {
        const pads = this.pads();
        if (pads.length) this.read(pads, performance.now());
        else this.zone.run(() => this.stop());
      }, LOOK_EVERY_MS);
    });
  };

  private stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.connected.set(false);
    this.down = null;
  }

  private pads(): Gamepad[] {
    return Array.from(this.win?.navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p?.connected);
  }

  /** One look at the controllers. */
  read(pads: Gamepad[], now: number): void {
    // Another window is in front: its presses aren't for us.
    if (!this.doc.hasFocus()) {
      this.down = null;
      return;
    }

    const buttons = new Set<string>();
    const dpad = new Set<string>();
    const left = new Set<string>();
    const right = new Set<string>();
    const x = new Set<string>();
    for (const pad of pads) {
      pad.buttons.forEach((button, index) => {
        const key = GAMEPAD_KEYS[index];
        if (!key || !(button.pressed || button.value > 0.5)) return;
        // The triggers repeat while held, like the stick whose keys they share.
        const isTrigger = key === 'j' || key === 'l';
        (index >= 12 ? dpad : isTrigger ? right : key === 'x' ? x : buttons).add(key);
      });
      const arrow = pad.mapping === 'standard' ? null : dpadFromAxes(pad);
      if (arrow) dpad.add(arrow);
      const move = direction(pad.axes[0], pad.axes[1], LEFT_STICK, this.left.key);
      if (move) left.add(move);
      // Other layouts put triggers on these axes.
      const look = pad.mapping === 'standard' ? direction(pad.axes[2], pad.axes[3], RIGHT_STICK, this.right.key) : null;
      if (look) right.add(look);
    }

    const before = this.down;
    this.down = new Set(buttons);
    for (const key of buttons) if (before && !before.has(key)) this.press(key, false);
    this.hold(this.dpad, dpad, before, now);
    this.hold(this.left, left, before, now);
    this.hold(this.right, right, before, now);
    this.hold(this.x, x, before, now);
  }

  private hold(held: Held, directions: Set<string>, before: Set<string> | null, now: number): void {
    // One direction at a time. The held one keeps going, so brushing a second doesn't restart it.
    held.key = held.key && directions.has(held.key) ? held.key : ([...directions][0] ?? null);
    if (!held.key) return;
    this.down?.add(held.key);
    if (!before) {
      // Held as we start (or come back): it was pressed for something else.
      held.repeatAt = Infinity;
    } else if (!before.has(held.key)) {
      held.repeatAt = now + REPEAT_DELAY_MS;
      this.press(held.key, false);
    } else if (now >= held.repeatAt) {
      held.repeatAt = now + REPEAT_EVERY_MS;
      this.press(held.key, true);
    }
  }

  /** Presses a key on whatever has focus, as a controller button does. */
  press(key: string, repeat: boolean): void {
    const now = performance.now();
    if (this.lastTyped.key === key && now - this.lastTyped.at < SAME_PRESS_MS) return;
    this.lastSent = { key, at: now };

    const target = this.doc.activeElement ?? this.doc.body;
    const event = new KeyboardEvent('keydown', {
      key,
      code: GAMEPAD_CODE + key,
      keyCode: KEY_CODES[key],
      repeat,
      bubbles: true,
      cancelable: true,
    } as KeyboardEventInit);
    target.dispatchEvent(event);
    if (key === 'Enter' && !event.defaultPrevented) this.activate(target);
  }

  /** Browsers do this for a real Enter, but not for one sent by a script. */
  private activate(target: Element): void {
    if (target.matches('a[href], button, input[type="submit"], input[type="button"]')) {
      (target as HTMLElement).click();
    } else if (target instanceof HTMLInputElement) {
      target.form?.requestSubmit();
    }
  }

  private readonly onRealKey = (e: KeyboardEvent): void => {
    if (e.code.startsWith(GAMEPAD_CODE)) return;
    const now = performance.now();
    if (this.lastSent.key === e.key && now - this.lastSent.at < SAME_PRESS_MS) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    this.lastTyped = { key: e.key, at: now };
  };
}

function direction(x = 0, y = 0, keys: DirectionKeys, held: string | null = null): string | null {
  const [up, down, left, right] = keys;
  // The held way wins until the stick clearly goes another, so a sloppy push doesn't zigzag.
  const along = held === up ? -y : held === down ? y : held === left ? -x : held === right ? x : 0;
  if (along > STICK_RELEASE && along > 0.6 * Math.max(Math.abs(x), Math.abs(y))) return held;
  if (Math.max(Math.abs(x), Math.abs(y)) <= STICK_DEADZONE) return null;
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? right : left;
  return y > 0 ? down : up;
}

/** Some Bluetooth controllers report the D-pad as axes instead of buttons. */
function dpadFromAxes(pad: Gamepad): string | null {
  const dpad = direction(pad.axes[6], pad.axes[7], DPAD);
  if (dpad) return dpad;
  const hat = pad.axes[9];
  if (hat === undefined || Math.abs(hat) > 1.1) return null;
  // Eight steps clockwise from up; diagonals go to the nearest of up and down.
  const [up, down, left, right] = DPAD;
  return [up, up, right, down, down, down, left, up][Math.round((hat + 1) * 3.5) % 8];
}
