import { TestBed } from '@angular/core/testing';
import { ARROWS_LEAD, POINTER_TAKES_OVER, RemotePointerService } from './remote-pointer.service';
import { TvModeService } from './tv-mode.service';

describe('RemotePointerService', () => {
  let service: RemotePointerService;
  let page: HTMLElement;
  let focused: HTMLButtonElement;
  let under: HTMLButtonElement;
  let input: HTMLInputElement;
  let log: string[];
  const onKey = (e: KeyboardEvent) => log.push(e.key);

  const key = (k: string, target: HTMLElement = focused) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const move = (x: number) =>
    under.dispatchEvent(new PointerEvent('pointermove', { clientX: x, bubbles: true, pointerType: 'mouse' }));
  /** Everything the browser sends for one press of a mouse button. Returns whether its default was stopped. */
  function mouse(button: number, pointerType = 'mouse'): boolean {
    const init = { button, detail: 1, bubbles: true, cancelable: true };
    const last = button === 2 ? 'contextmenu' : 'click';
    under.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType }));
    for (const type of ['mousedown', 'mouseup']) under.dispatchEvent(new MouseEvent(type, init));
    return !under.dispatchEvent(new MouseEvent(last, init));
  }

  beforeEach(() => {
    log = [];
    page = document.body.appendChild(document.createElement('div'));
    page.innerHTML = '<button>focused</button><button>under</button><input value="hello">';
    [focused, under] = Array.from(page.querySelectorAll('button'));
    input = page.querySelector('input')!;
    focused.addEventListener('click', () => log.push('focused clicked'));
    under.addEventListener('click', () => log.push('under clicked'));
    under.addEventListener('mousedown', () => log.push('under down'));
    focused.focus();
    service = TestBed.inject(RemotePointerService);
    service.start();
    window.addEventListener('keydown', onKey);
  });

  afterEach(() => {
    window.removeEventListener('keydown', onKey);
    service.ngOnDestroy();
    page.remove();
  });

  it('leaves the mouse alone until an arrow is pressed', () => {
    expect(mouse(0)).toBeFalse();
    expect(mouse(2)).toBeFalse();
    expect(log).toEqual(['under down', 'under clicked', 'under down']);
  });

  it('presses OK and Back on what has focus after an arrow, not under the pointer', () => {
    key('ArrowRight');
    log = [];
    expect(mouse(0)).toBeTrue();
    expect(log).toEqual(['Enter', 'focused clicked']);
    log = [];
    expect(mouse(2)).toBeTrue();
    expect(log).toEqual(['Escape']);
  });

  it('ignores a wobble, counted from the last press', () => {
    key('ArrowRight');
    move(0);
    move(POINTER_TAKES_OVER - 10);
    mouse(0);
    move(POINTER_TAKES_OVER);
    move(POINTER_TAKES_OVER * 2 - 10);
    log = [];
    mouse(0);
    expect(log).toEqual(['Enter', 'focused clicked']);
  });

  it('gives the pointer back when it is clearly moved, until the next arrow', () => {
    key('ArrowRight');
    expect(document.documentElement).toHaveClass(ARROWS_LEAD);
    move(0);
    move(POINTER_TAKES_OVER);
    expect(document.documentElement).not.toHaveClass(ARROWS_LEAD);
    log = [];
    mouse(0);
    expect(log).toEqual(['under down', 'under clicked']);
    key('ArrowRight');
    log = [];
    mouse(0);
    expect(log).toEqual(['Enter', 'focused clicked']);
  });

  it('closes a popup with Back wherever the pointer went, but leaves pasting alone', () => {
    const overlay = document.body.appendChild(document.createElement('div'));
    overlay.className = 'cdk-overlay-container';
    overlay.innerHTML = '<mat-dialog-container></mat-dialog-container>';
    expect(mouse(2)).toBeTrue();
    expect(log).toEqual(['Escape']);
    log = [];
    expect(mouse(0)).toBeFalse();
    expect(log).toEqual(['under down', 'under clicked']);
    log = [];
    input.dispatchEvent(new PointerEvent('pointerdown', { button: 2, pointerType: 'mouse', bubbles: true }));
    overlay.remove();
    expect(log).toEqual([]);
  });

  it('never gives the pointer back on the TV box', () => {
    service.ngOnDestroy();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: TvModeService, useValue: { isBox: true } }] });
    service = TestBed.inject(RemotePointerService);
    service.start();
    expect(document.documentElement).toHaveClass(ARROWS_LEAD);
    move(0);
    move(POINTER_TAKES_OVER * 3);
    under.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    key('a');
    log = [];
    mouse(0);
    mouse(2);
    expect(log).toEqual(['Enter', 'focused clicked', 'Escape']);
  });

  it('leaves a click alone while someone types, scrolls or touches', () => {
    input.focus();
    key('ArrowLeft', input);
    log = [];
    mouse(0);
    expect(log).toEqual(['under down', 'under clicked']);

    for (const other of [() => key('a'), () => under.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))]) {
      key('ArrowRight');
      other();
      log = [];
      mouse(0);
      expect(log).toEqual(['under down', 'under clicked']);
    }
    key('ArrowRight');
    log = [];
    mouse(0, 'touch');
    expect(log).toEqual(['under down', 'under clicked']);
  });
});
