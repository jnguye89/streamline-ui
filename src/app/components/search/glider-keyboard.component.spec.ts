import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { GamepadKeysService } from '../../services/gamepad-keys.service';
import { GliderKeyboardComponent } from './glider-keyboard.component';

describe('GliderKeyboardComponent', () => {
  let fixture: ComponentFixture<GliderKeyboardComponent>;
  let control: FormControl;

  const key = (label: string) =>
    Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('.gk-key')).find(
      (el) => el.textContent?.trim() === label,
    )!;
  const type = (k: string) =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true }));

  beforeEach(() => {
    fixture = TestBed.createComponent(GliderKeyboardComponent);
    control = fixture.componentInstance.control = new FormControl('');
    fixture.detectChanges();
  });

  it('types on a real keyboard, with Backspace', () => {
    ['J', 'o', ' ', '9', 'x', 'Backspace', 'Shift', 'ArrowUp'].forEach(type);
    expect(control.value).toBe('Jo 9');
  });

  it('does not type the letters of controller buttons', () => {
    for (const k of ['j', '[', 'u']) window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: 'Gamepad' + k }));
    expect(control.value).toBe('');
  });

  it('deletes with X on a controller, also held, and adds a space with Y', () => {
    const button = (k: string, repeat = false) =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: 'Gamepad' + k, repeat, cancelable: true }));
    control.setValue('jon');
    button('y');
    expect(control.value).toBe('jon ');
    button('x');
    button('x', true);
    expect(control.value).toBe('jo');
  });

  it('shows which controller buttons delete and add a space, only with a controller', () => {
    const hints = () =>
      Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.gk-hint')).map((el) => el.parentElement!.textContent!.trim());
    expect(hints()).toEqual([]);
    TestBed.inject(GamepadKeysService).connected.set(true);
    fixture.detectChanges();
    expect(hints()).toEqual(['SPACE Y', 'DEL X']);
  });

  it('presses the focused key once for Enter (a click with no pointer)', () => {
    key('n').click();
    key('DEL').click();
    key('i').click();
    expect(control.value).toBe('i');
  });

  it('types once for a mouse press, which also ends in a click', () => {
    key('n').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }));
    key('n').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(control.value).toBe('n');
  });
});
