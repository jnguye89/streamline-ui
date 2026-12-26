import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { KeyboardNavigationService } from './keyboard-navigation.service';

describe('KeyboardNavigationService', () => {
  let page: HTMLElement;
  let service: KeyboardNavigationService;

  /** Absolutely placed, so the layout under test is exactly what each test says. */
  function add(id: string, x: number, y: number, tag = 'button', parent: HTMLElement = page): HTMLElement {
    const el = document.createElement(tag);
    el.id = id;
    el.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:40px;height:20px;padding:0;border:0`;
    parent.appendChild(el);
    return el;
  }

  function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event;
  }

  const focused = () => document.activeElement?.id;

  beforeEach(() => {
    page = document.createElement('div');
    document.body.appendChild(page);
    service = TestBed.inject(KeyboardNavigationService);
    service.start();
  });

  afterEach(() => {
    service.ngOnDestroy();
    page.remove();
  });

  it('moves to the nearest control in the direction pressed', () => {
    add('a', 0, 0).focus();
    add('far', 200, 0);
    add('b', 100, 0);
    add('below', 0, 100);
    press('ArrowRight');
    expect(focused()).toBe('b');
    press('ArrowLeft');
    expect(focused()).toBe('a');
    press('ArrowDown');
    expect(focused()).toBe('below');
  });

  it('keeps left and right in the same row, and leaves the key alone at the end of it', () => {
    add('a', 0, 0).focus();
    add('other-row', 100, 100);
    const event = press('ArrowRight');
    expect(focused()).toBe('a');
    expect(event.defaultPrevented).toBeFalse();
  });

  it('skips disabled, hidden and tabindex -1 controls', () => {
    add('a', 0, 0).focus();
    (add('off', 100, 0) as HTMLButtonElement).disabled = true;
    add('hidden', 200, 0).style.visibility = 'hidden';
    add('untabbable', 300, 0).tabIndex = -1;
    add('b', 400, 0);
    press('ArrowRight');
    expect(focused()).toBe('b');
  });

  it('leaves keys a screen has already handled, even one opened later', () => {
    add('a', 0, 0).focus();
    add('b', 100, 0);
    const game = (e: Event) => e.preventDefault();
    window.addEventListener('keydown', game);
    press('ArrowRight');
    window.removeEventListener('keydown', game);
    expect(focused()).toBe('a');
  });

  it('stays inside an open dialog', () => {
    add('a', 0, 0);
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const dialog = overlay.appendChild(document.createElement('mat-dialog-container'));
    page.appendChild(overlay);
    // Material focuses the box itself when a dialog opens.
    dialog.tabIndex = -1;
    dialog.focus();
    add('in-1', 100, 0, 'button', dialog);
    add('in-2', 200, 0, 'button', dialog);
    press('ArrowRight');
    expect(focused()).toBe('in-1');
    press('ArrowLeft');
    expect(focused()).toBe('in-1');
    press('ArrowRight');
    expect(focused()).toBe('in-2');
  });

  it('lets go on Escape and picks up from the same place', () => {
    add('a', 0, 0).focus();
    add('b', 100, 0);
    press('ArrowRight');
    press('Escape');
    expect(document.activeElement).toBe(document.body);
    press('ArrowRight');
    expect(focused()).toBe('b');
  });

  describe('Escape on a page with somewhere to go back to', () => {
    let go: jasmine.Spy;

    beforeEach(() => {
      const router = TestBed.inject(Router);
      spyOnProperty(router, 'url').and.returnValue('/profile/someone?tv=1');
      go = spyOn(router, 'navigateByUrl').and.resolveTo(true);
    });

    it('goes there, once per press', () => {
      add('a', 0, 0).focus();
      press('Escape');
      press('Escape', { repeat: true });
      expect(go).toHaveBeenCalledOnceWith('/watch');
    });

    it('only leaves a text box', () => {
      add('box', 0, 0, 'input').focus();
      press('Escape');
      expect(document.activeElement).toBe(document.body);
      expect(go).not.toHaveBeenCalled();
    });

    it('stays when a dialog is closing, or the page took the key', () => {
      const overlay = page.appendChild(document.createElement('div'));
      overlay.className = 'cdk-overlay-container';
      overlay.appendChild(document.createElement('mat-dialog-container'));
      press('Escape');
      overlay.remove();
      const busy = (e: Event) => e.preventDefault();
      page.addEventListener('keydown', busy);
      add('a', 0, 0).focus();
      press('Escape');
      expect(go).not.toHaveBeenCalled();
    });
  });

  it('clicks things that are not buttons on Enter, once per press', () => {
    const card = add('card', 0, 0, 'div');
    card.tabIndex = 0;
    const click = jasmine.createSpy('click');
    card.addEventListener('click', click);
    card.focus();
    press('Enter');
    press('Enter', { repeat: true });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('stops a held Enter from pressing a button again', () => {
    add('a', 0, 0).focus();
    expect(press('Enter').defaultPrevented).toBeFalse();
    expect(press('Enter', { repeat: true }).defaultPrevented).toBeTrue();
  });

  it('lets Left and Right move the caret in a filled text field, and Down leave it', () => {
    const input = add('input', 0, 0, 'input') as HTMLInputElement;
    input.value = 'hello';
    input.focus();
    add('right', 100, 0);
    add('below', 0, 100);
    press('ArrowRight');
    expect(focused()).toBe('input');
    press('ArrowDown');
    expect(focused()).toBe('below');
  });

  it('moves off a closed mat-select instead of changing it', () => {
    const select = add('select', 0, 0, 'mat-select');
    select.tabIndex = 0;
    select.setAttribute('aria-expanded', 'false');
    const changes = jasmine.createSpy('changes');
    select.addEventListener('keydown', changes);
    add('b', 100, 0);
    select.focus();
    press('ArrowRight');
    expect(focused()).toBe('b');
    expect(changes).not.toHaveBeenCalled();
  });
});
