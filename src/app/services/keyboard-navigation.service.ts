import { DOCUMENT } from '@angular/common';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { Router } from '@angular/router';

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Every key the app navigates with. The controller sends them too (GamepadKeysService). */
export const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const FOCUSABLE = 'a[href], button, input, select, textarea, mat-select, [tabindex]';
export const DIALOG = '.cdk-overlay-container mat-dialog-container';
/** What the current page draws, as opposed to the top bar. */
const PAGE = 'router-outlet ~ *';
/** Where Escape goes from a page, by the first part of its address. Watch is home; the games have their own way out. */
const BACK: Record<string, string> = {
  stream: '/profile',
  podcast: '/profile',
  profile: '/watch',
  yap: '/watch',
  login: '/watch',
};
/** Typed into, so Left and Right move the caret. */
export const TEXT_INPUT =
  'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])';

/**
 * Moves around the app with the keyboard: arrows move focus to the nearest control that way,
 * Enter presses it, Escape goes back a page, or on Watch lets go of it.
 *
 * Two rules keep this small:
 *  - It moves the browser's own focus, so any button or link works without being registered.
 *  - It runs last and skips keys that were already handled. A screen that wants a key for itself
 *    (a game, a price picker) handles it and calls preventDefault().
 */
@Injectable({ providedIn: 'root' })
export class KeyboardNavigationService implements OnDestroy {
  private readonly doc = inject(DOCUMENT);
  private readonly win = this.doc.defaultView;
  private readonly router = inject(Router);
  /** Where focus was, to pick up from there after Escape. */
  private last: HTMLElement | null = null;

  start(): void {
    this.win?.addEventListener('keydown', this.onCapture, true);
  }

  ngOnDestroy(): void {
    this.win?.removeEventListener('keydown', this.onCapture, true);
    this.win?.removeEventListener('keydown', this.onKey);
  }

  private readonly onCapture = (e: KeyboardEvent): void => {
    // Go to the back of the line, behind listeners that pages added to window since the last key.
    this.win?.removeEventListener('keydown', this.onKey);
    this.win?.addEventListener('keydown', this.onKey);

    // A closed mat-select changes its value on arrows, which would trap focus in it.
    // Here arrows move on, and Enter opens it.
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (ARROWS[e.key] && target?.matches('mat-select[aria-expanded="false"]')) {
      e.stopPropagation();
      this.onKey(e);
    }
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
    const active = this.active();
    const direction = ARROWS[e.key];

    if (direction) {
      if (active && needsArrow(active, direction)) return;
      if (this.move(direction)) e.preventDefault();
    } else if (e.key === 'Enter') {
      if (active) this.press(active, e);
    } else if (e.key === 'Escape') {
      this.back(active, e);
    }
  };

  private back(active: HTMLElement | null, e: KeyboardEvent): void {
    // Dialogs close themselves on Escape and give focus back.
    if (this.doc.querySelector(DIALOG)) return;
    const page = BACK[this.router.url.split(/[/?#]/)[1]];
    if (!page || active?.matches(`${TEXT_INPUT}, select`)) {
      active?.blur();
      return;
    }
    e.preventDefault();
    // One page per press.
    if (!e.repeat) void this.router.navigateByUrl(page);
  }

  /** Returns whether focus moved. If not, the browser scrolls as usual. */
  private move(direction: Direction): boolean {
    const candidates = this.candidates();
    const active = this.active();
    // Focus can also be on something that isn't a control, like the box of a dialog that just opened.
    if (!active || !candidates.includes(active)) {
      const start = this.last && candidates.includes(this.last) ? this.last : this.startOf(candidates);
      return this.focus(start);
    }

    const from = active.getBoundingClientRect();
    let best: HTMLElement | undefined;
    let bestDistance = Infinity;
    for (const el of candidates) {
      if (el === active) continue;
      const distance = distanceTo(from, el.getBoundingClientRect(), direction);
      if (distance < bestDistance) {
        best = el;
        bestDistance = distance;
      }
    }
    return this.focus(best);
  }

  private focus(el: HTMLElement | undefined): boolean {
    if (!el) return false;
    // The ring shows even if the mouse was used last.
    el.focus({ focusVisible: true } as FocusOptions);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.last = el;
    return true;
  }

  private press(active: HTMLElement, e: KeyboardEvent): void {
    // Holding Enter must not press a button over and over.
    if (e.repeat) {
      if (!active.matches(TEXT_INPUT)) e.preventDefault();
      return;
    }
    // Buttons, links and text fields already act on Enter by themselves.
    if (active.matches('a[href], button, select, video, iframe') || active.matches(TEXT_INPUT)) return;
    e.preventDefault();
    active.click();
  }

  private active(): HTMLElement | null {
    const el = this.doc.activeElement;
    return el instanceof HTMLElement && el !== this.doc.body ? el : null;
  }

  /** The open dialog on top, or the whole page. */
  private scope(): ParentNode {
    return Array.from(this.doc.querySelectorAll(DIALOG)).pop() ?? this.doc;
  }

  private candidates(): HTMLElement[] {
    return Array.from(this.scope().querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) =>
        el.tabIndex >= 0 &&
        !el.matches(':disabled, [aria-disabled="true"], .cdk-focus-trap-anchor') &&
        this.isVisible(el),
    );
  }

  /** Marked with cdkFocusInitial, else the first control on the page, else the top bar. */
  private startOf(candidates: HTMLElement[]): HTMLElement | undefined {
    return (
      candidates.find((el) => el.matches('[cdkFocusInitial]')) ??
      candidates.find((el) => el.closest(PAGE)) ??
      candidates[0]
    );
  }

  private isVisible(el: HTMLElement): boolean {
    const { width, height } = el.getBoundingClientRect();
    return width > 0 && height > 0 && getComputedStyle(el).visibility === 'visible';
  }
}

/** Text fields and native pickers keep the arrows they use. */
export function needsArrow(el: HTMLElement, direction: Direction): boolean {
  if (el.matches('select, textarea, [contenteditable="true"], input[type="number"], input[type="date"], input[type="range"]')) {
    return true;
  }
  const horizontal = direction === 'left' || direction === 'right';
  return horizontal && el instanceof HTMLInputElement && el.matches(TEXT_INPUT) && el.value !== '';
}

/**
 * How far `to` is from `from` going one way, or Infinity if it isn't that way. Left and right stay
 * in the same row; up and down prefer what is straight ahead over what is merely close.
 */
export function distanceTo(from: DOMRect, to: DOMRect, direction: Direction): number {
  const horizontal = direction === 'left' || direction === 'right';
  const [start, end, crossStart, crossEnd] = horizontal
    ? (['left', 'right', 'top', 'bottom'] as const)
    : (['top', 'bottom', 'left', 'right'] as const);
  const forward = direction === 'right' || direction === 'down';

  const centre = (r: DOMRect, a: typeof start, b: typeof end) => (r[a] + r[b]) / 2;
  const ahead = forward ? to[start] - from[end] : from[start] - to[end];
  // Neighbours may overlap a little (a scaled-up card), but not by half.
  const slack = Math.min(from[end] - from[start], to[end] - to[start]) / 2;
  if (ahead < -slack) return Infinity;

  const aside = Math.max(0, to[crossStart] - from[crossEnd], from[crossStart] - to[crossEnd]);
  if (horizontal && aside > 0) return Infinity;
  const offCentre = Math.abs(centre(to, crossStart, crossEnd) - centre(from, crossStart, crossEnd));
  return Math.max(0, ahead) + aside * 2 + offCentre * 0.1;
}
