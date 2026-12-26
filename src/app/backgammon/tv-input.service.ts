import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';
import { TvAction } from './backgammon.types';

/**
 * One input stream for everything that can drive the game on skriin ai TV:
 *  - the short remote (sends keyboard keys: arrows, Enter = OK, Escape/Backspace/BrowserBack = Back)
 *  - a keyboard and mouse
 */

const KEYS: Record<string, TvAction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'select',
  NumpadEnter: 'select',
  ' ': 'select',
  a: 'select',
  Escape: 'back',
  Backspace: 'back',
  BrowserBack: 'back',
  GoBack: 'back',
  b: 'back',
  x: 'undo',
  u: 'undo',
  y: 'hint',
  h: 'hint',
  m: 'menu',
  o: 'menu',
  ContextMenu: 'menu',
  p: 'preview-next',
};

type Source = 'keyboard' | 'pointer';
type Listener = (a: TvAction) => void;

@Injectable()
export class TvInputService {
  readonly lastSource = signal<Source>('keyboard');

  private readonly listeners = new Set<Listener>();
  private readonly doc = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly win = this.doc.defaultView;

  constructor() {
    const win = this.win;
    if (!win) return;
    const onKey = (e: KeyboardEvent) => this.onKey(e);
    win.addEventListener('keydown', onKey);
    inject(DestroyRef).onDestroy(() => {
      win.removeEventListener('keydown', onKey);
      this.listeners.clear();
    });
  }

  /** Subscribe; returns an unsubscribe function. */
  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** For on-screen buttons clicked with a mouse. */
  emit(a: TvAction, source: Source = 'pointer'): void {
    const fire = () => {
      this.lastSource.set(source);
      for (const fn of [...this.listeners]) fn(a);
    };
    if (NgZone.isInAngularZone()) fire();
    else this.zone.run(fire);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let action = KEYS[key];
    if (!action) return;
    if (action === 'preview-next' && e.shiftKey) action = 'preview-prev';
    if (e.repeat && (action === 'select' || action === 'back' || action === 'menu' || action === 'undo')) return;
    e.preventDefault();
    // A mouse-clicked button keeps focus; drop it so Enter/Space never fire it a second time.
    const active = this.doc.activeElement;
    if (active instanceof HTMLElement && active !== this.doc.body) active.blur();
    this.emit(action, 'keyboard');
  }
}
