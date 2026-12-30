import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, OnDestroy, inject } from '@angular/core';
import { GAMEPAD_CODE, GamepadKeysService } from './gamepad-keys.service';
import { ARROWS, DIALOG, TEXT_INPUT, needsArrow } from './keyboard-navigation.service';
import { TvModeService } from './tv-mode.service';

/** On <html> while the arrows are in charge: hides the pointer and keeps it from hovering (styles.scss). */
export const ARROWS_LEAD = 'arrows-lead';
/** How far, in CSS pixels, the pointer must go from the last press to take over. Less is a wobble of the hand. */
export const POINTER_TAKES_OVER = 150;

const MOUSE_KEYS: Record<number, string> = { 0: 'Enter', 2: 'Escape' };

/**
 * With its pointer on, an air mouse remote sends OK as a left click and Back as a right click,
 * wherever the pointer happens to be. After an arrow key they press Enter and Escape instead,
 * until the pointer is clearly moved. A mouse on a computer works the same way.
 * Back closes a popup even then: the pointer drifts while reading one.
 * On the TV box there is no pointer at all: they are always Enter and Escape.
 */
@Injectable({ providedIn: 'root' })
export class RemotePointerService implements OnDestroy {
  private readonly doc = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly keys = inject(GamepadKeysService);
  private readonly win = this.doc.defaultView;
  private readonly noPointer = inject(TvModeService).isBox;
  private arrowsLead = false;
  /** Where the pointer was at the last press, once it has moved. */
  private from: { x: number; y: number } | null = null;
  /** The mouse button whose press became a key, so the rest of that click is dropped too. */
  private taken: number | null = null;

  private readonly listeners: [string, (e: never) => void][] = [
    ['keydown', (e: KeyboardEvent) => this.onKey(e)],
    ['pointermove', (e: PointerEvent) => this.onMove(e)],
    ['pointerdown', (e: PointerEvent) => this.onDown(e)],
    ['wheel', () => this.pointerUsed()],
    ...['mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'].map(
      (type): [string, (e: MouseEvent) => void] => [type, (e) => this.onRest(e)],
    ),
  ];

  start(): void {
    if (this.noPointer) this.lead();
    // The pointer moves constantly, and none of this draws anything through Angular.
    this.zone.runOutsideAngular(() => {
      for (const [type, listener] of this.listeners) {
        this.win?.addEventListener(type, listener as EventListener, { capture: true, passive: type === 'wheel' });
      }
    });
  }

  ngOnDestroy(): void {
    for (const [type, listener] of this.listeners) {
      this.win?.removeEventListener(type, listener as EventListener, true);
    }
    this.release();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.code.startsWith(GAMEPAD_CODE)) return;
    this.taken = null;
    const direction = ARROWS[e.key];
    if (direction) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      // Moving the caret while typing isn't moving around the page.
      if (e.target instanceof HTMLElement && needsArrow(e.target, direction)) return;
      this.lead();
    } else if (e.key.length === 1) {
      // Someone is typing, so there is a real keyboard, and a click is a click.
      this.pointerUsed();
    }
  }

  private onMove(e: PointerEvent): void {
    if (!this.arrowsLead) return;
    if (!this.from) this.from = { x: e.clientX, y: e.clientY };
    else if (Math.hypot(e.clientX - this.from.x, e.clientY - this.from.y) >= POINTER_TAKES_OVER) this.pointerUsed();
  }

  private onDown(e: PointerEvent): void {
    this.taken = null;
    if (!this.arrowsLead && !this.closesPopup(e)) return;
    const key = MOUSE_KEYS[e.button];
    if (e.pointerType !== 'mouse') return this.release();
    if (!key) return this.pointerUsed();
    this.taken = e.button;
    this.from = null;
    drop(e);
    this.keys.press(key, false);
  }

  /** Back over a popup, except in a text field, where a right click is for pasting. */
  private closesPopup(e: PointerEvent): boolean {
    return (
      e.button === 2 &&
      e.pointerType === 'mouse' &&
      !!this.doc.querySelector(DIALOG) &&
      !(e.target instanceof Element && e.target.closest(TEXT_INPUT))
    );
  }

  private onRest(e: MouseEvent): void {
    // Clicks made by a key or by code have no click count.
    if (this.taken === null || e.button !== this.taken || (e.type === 'click' && !e.detail)) return;
    drop(e);
  }

  private lead(): void {
    this.arrowsLead = true;
    this.from = null;
    this.doc.documentElement.classList.add(ARROWS_LEAD);
  }

  /** Hands over to the mouse, where there can be one. */
  private pointerUsed(): void {
    if (!this.noPointer) this.release();
  }

  private release(): void {
    this.arrowsLead = false;
    this.doc.documentElement.classList.remove(ARROWS_LEAD);
  }
}

function drop(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}
