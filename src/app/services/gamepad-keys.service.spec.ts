import { TestBed } from '@angular/core/testing';
import { GamepadKeysService } from './gamepad-keys.service';

describe('GamepadKeysService', () => {
  let service: GamepadKeysService;
  let sent: string[];
  let now: number;
  let page: HTMLElement;
  let focused: jasmine.Spy;

  function pad(pressed: number[] = [], axes = [0, 0, 0, 0], mapping = 'standard'): Gamepad {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 }));
    return { connected: true, mapping, buttons, axes } as unknown as Gamepad;
  }
  const look = (p: Gamepad, after = 16) => service.read([p], (now += after));
  const record = (e: KeyboardEvent) => sent.push(e.key + (e.repeat ? '*' : ''));

  beforeEach(() => {
    sent = [];
    now = 0;
    focused = spyOn(document, 'hasFocus').and.returnValue(true);
    page = document.body.appendChild(document.createElement('div'));
    service = TestBed.inject(GamepadKeysService);
    service.start();
    window.addEventListener('keydown', record);
    look(pad());
  });

  afterEach(() => {
    window.removeEventListener('keydown', record);
    service.ngOnDestroy();
    page.remove();
  });

  it('presses the key for each button', () => {
    for (const button of [12, 13, 14, 15, 0, 1, 2, 3, 6, 7, 8, 9, 4, 5]) {
      look(pad([button]));
      look(pad());
    }
    expect(sent).toEqual([
      'r', 'f', 'd', 'g', 'Enter', 'Escape', 'x', 'y',
      'j', 'l', 'u', 'ContextMenu', '[', ']',
    ]);
  });

  it('reads a D-pad reported as axes', () => {
    look(pad([], [0, 0, 0, 0, 0, 0, -1, 0], ''));
    look(pad([], [0, 0, 0, 0, 0, 0, 0, 0], ''));
    const hat = (value: number) => pad([], [0, 0, 0, 0, 0, 0, 0, 0, 0, value], '');
    look(hat(1.28));
    look(hat(-3 / 7));
    look(hat(1.28));
    look(hat(1 / 7));
    expect(sent).toEqual(['d', 'g', 'f']);
  });

  it('gives each stick its own keys, repeating, separate from the D-pad', () => {
    const directions = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    for (const [x, y] of directions) {
      look(pad([], [x, y, 0, 0]));
      look(pad());
    }
    for (const [x, y] of directions) {
      look(pad([], [0, 0, x, y]));
      look(pad());
    }
    expect(sent).toEqual(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'i', 'k', 'j', 'l']);
    sent = [];
    look(pad([12], [-1, 0, 1, 0]));
    look(pad([12], [-1, 0, 1, 0]), 400);
    expect(sent).toEqual(['r', 'ArrowLeft', 'l', 'r*', 'ArrowLeft*', 'l*']);
    sent = [];
    look(pad([], [0.4, 0.4, 0.4, 0.4]));
    expect(sent).toEqual([]);
  });

  it('repeats a held direction, but not a held button', () => {
    look(pad([15, 0]));
    look(pad([15, 0]), 300);
    expect(sent).toEqual(['Enter', 'g']);
    look(pad([15, 0]), 100);
    look(pad([15, 0]), 120);
    expect(sent).toEqual(['Enter', 'g', 'g*', 'g*']);
  });

  it('repeats a held trigger, once when the right stick is held the same way', () => {
    look(pad([7]));
    look(pad([7], [0, 0, 1, 0]), 400);
    expect(sent).toEqual(['l', 'l*']);
  });

  it('repeats a held X, to delete, but not Y', () => {
    look(pad([2, 3]));
    look(pad([2, 3]), 400);
    look(pad([2, 3]), 120);
    expect(sent).toEqual(['y', 'x', 'x*', 'x*']);
  });

  it('ignores the stick clicks', () => {
    look(pad([10, 11]));
    expect(sent).toEqual([]);
  });

  it('keeps the held direction when another is brushed', () => {
    look(pad([14]));
    look(pad([12, 14]));
    look(pad([14]));
    expect(sent).toEqual(['d']);
  });

  it('presses once for a stick that wobbles, and again when it turns or comes back', () => {
    const stick = (x: number, y: number) => look(pad([], [x, y, 0, 0]));
    stick(0.6, 0);
    stick(0.5, 0);
    stick(0.6, 0);
    stick(0.6, 0.7);
    expect(sent).toEqual(['ArrowRight']);
    stick(0.2, 0.9);
    expect(sent).toEqual(['ArrowRight', 'ArrowDown']);
    stick(0, 0.3);
    stick(0, 0.9);
    expect(sent).toEqual(['ArrowRight', 'ArrowDown', 'ArrowDown']);
  });

  it('ignores what is held while another window is in front, and as you come back', () => {
    focused.and.returnValue(false);
    look(pad([0]));
    focused.and.returnValue(true);
    look(pad([0, 15]));
    look(pad([0, 15]), 5000);
    expect(sent).toEqual([]);
    look(pad());
    look(pad([0]));
    expect(sent).toEqual(['Enter']);
  });

  it('clicks the focused button on A, once, unless a screen handled the key', () => {
    const button = page.appendChild(document.createElement('button'));
    const click = jasmine.createSpy('click');
    button.addEventListener('click', click);
    button.focus();
    look(pad([0]));
    look(pad([0]), 1000);
    expect(click).toHaveBeenCalledTimes(1);
    look(pad());
    button.addEventListener('keydown', (e) => e.preventDefault());
    look(pad([0]));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('acts once when the same press also arrives as a real key, in either order', () => {
    const real = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event;
    };
    look(pad([], [1, 0, 0, 0]));
    expect(real('ArrowRight').defaultPrevented).toBeTrue();
    real('Escape');
    look(pad([1]));
    expect(sent).toEqual(['ArrowRight', 'Escape']);
  });
});
