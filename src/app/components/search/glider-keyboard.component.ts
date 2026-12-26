import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, EventEmitter, HostListener, inject, Input, OnDestroy, Output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { GAMEPAD_CODE, GamepadKeysService } from '../../services/gamepad-keys.service';

const LAYOUT = [
  { keys: ['U','Y','W','G','B'],         stagger: 1.0 },
  { keys: ['O','I','N','T','H','C'],     stagger: 0.5 },
  { keys: ['E','A','R','S','L','D','M'], stagger: 0.0 },
  { keys: ['P','F','V','K','J','X'],     stagger: 0.5 },
  { keys: ['Q','Z','.','@','_'],         stagger: 1.0 },
];

// Optional numbers/symbols layer (enabled via [symbols]="true", toggled with
// the 123/ABC key on the action row). Same row lengths and staggers as
// LAYOUT so the grid keeps its shape on both layers - only the key values
// change. Meant for fields that
// aren't prose (stream keys, RTMP URLs) and need digits and : / - etc.
const SYMBOL_LAYOUT = [
  { keys: ['1','2','3','4','5'],         stagger: 1.0 },
  { keys: ['6','7','8','9','0','-'],     stagger: 0.5 },
  { keys: [':','/','?','=','&','#','+'], stagger: 0.0 },
  { keys: ['!','%','~',',',';','$'],     stagger: 0.5 },
  { keys: ['.','_','(',')','*'],         stagger: 1.0 },
];

const CAPS_ROW   = 4;
const NUM_ROWS   = LAYOUT.length;
const ACTION_ROW = NUM_ROWS; // 5

const BIGRAMS: Record<string, string[]> = {
  a:['n','r','t','l','s','i','c','d','y','b','m'],
  b:['e','o','a','u','l','r','i'],
  c:['o','h','e','a','k','l','i','u'],
  d:['e','i','o','a','s','u','r','y'],
  e:['r','s','n','d','a','l','c','t','i','m'],
  f:['o','e','a','i','u','r','l'],
  g:['e','h','r','o','a','i','u'],
  h:['e','a','i','o','u','r','t'],
  i:['n','t','s','o','c','r','l','a','e'],
  j:['u','o','a','e'],
  k:['e','i','n','s','l'],
  l:['e','i','a','o','d','y','t','s'],
  m:['a','e','o','i','u','p','s'],
  n:['t','e','d','g','s','i','c','o'],
  o:['n','r','u','f','t','s','l','m','w'],
  p:['e','r','a','o','l','i','u','t'],
  q:['u'],
  r:['e','s','o','i','a','t','n','y'],
  s:['t','e','i','a','h','o','p','u','c'],
  t:['h','e','i','o','a','r','s','w'],
  u:['r','s','t','n','l','e','a','m'],
  v:['e','i','a','o','y'],
  w:['a','i','e','h','o','n'],
  x:['p','t','c','e','i'],
  y:['o','e','s','i','l'],
  z:['e','i','a','o'],
  ' ':['t','a','s','w','h','i','o','b','c','f'],
  '.':['c','w','t','a','s','h'],
};

const TRIGRAMS: Record<string, string[]> = {
  th:['e','i','a','o','r'], he:['r','n','a','l','s'],
  in:['g','e','t','s','c'], er:['e','s','i','a'],
  an:['d','t','y','s'],     re:['s','d','a','n','e'],
  on:['s','e','t','g'],     en:['t','s','d','c'],
  at:['e','i','o','h'],     es:['t','s','e','d'],
  nd:['s','i','e'],         to:['n','r','o','l'],
  or:['e','s','i','n'],     ea:['r','t','n','s','d'],
  ti:['o','n','m'],         it:['h','y','i','s'],
  st:['r','a','e','i'],     io:['n','s'],
  le:['s','d','r'],         is:['t','s','e'],
  ha:['t','v','s','n','r'], ou:['t','r','s','n'],
  ar:['e','s','t','d','y'], al:['l','s','e','o'],
  li:['n','t','k','v'],     co:['n','m','u','l'],
  se:['r','s','n','e','d'], de:['r','n','s','d'],
  hi:['s','n','m'],         ri:['n','t','g','s'],
  ro:['n','u','l','m'],     ne:['s','w','d','r'],
  wi:['t','n','l'],         fo:['r','u','n'],
  un:['t','d','s','e'],     si:['n','t','c','o'],
  ng:['s','e'],             la:['n','s','t'],
  ma:['n','t','k','y'],     me:['n','s','r'],
  tr:['a','e','i'],         no:['t','w'],
  wo:['r','n'],             ca:['n','r','l','s'],
  we:['r','l','a','n'],     ve:['r','d','s'],
  te:['r','s','d'],         gr:['e','a'],
};

@Component({
  standalone: true,
  selector: 'app-glider-keyboard',
  imports: [CommonModule],
  template: `
    <div class="gk-window">
      <div class="gk-strip">
        <span class="gk-strip-label">Word:</span>
        <span class="gk-word">{{ word || '—' }}</span>
        <div class="gk-likely-chips">
          <span class="gk-chip" *ngFor="let l of likelyChips">{{ l.toUpperCase() }}</span>
        </div>
      </div>

      <div class="gk-body">
        <div class="gk-row" *ngFor="let row of rows; let ri = index"
             [style.marginLeft.px]="row.stagger * 56">
          <button type="button" class="gk-key"
               *ngFor="let key of row.keys; let ci = index"
               [attr.cdkFocusInitial]="key === 'a' ? '' : null"
               [class.gk-likely]="isKeyLikely(ri, ci)"
               [class.gk-caps-active]="key === 'caps' && caps"
               (mousedown)="$event.preventDefault(); activateKey(ri, ci)"
               (touchstart)="$event.preventDefault(); activateKey(ri, ci)"
               (click)="onClick($event, ri, ci)">
            {{ getLabel(key) }}
          </button>
        </div>

        <div class="gk-action-row" [class.gk-action-row--fit]="symbols || doneLabel">
          <button type="button" class="gk-key gk-key-sym" *ngIf="symbols"
               (mousedown)="$event.preventDefault(); activateKey(ACTION_ROW, actionCol('SYM'))"
               (touchstart)="$event.preventDefault(); activateKey(ACTION_ROW, actionCol('SYM'))"
               (click)="onClick($event, ACTION_ROW, actionCol('SYM'))">
            {{ symMode ? 'ABC' : '123' }}
          </button>
          <button type="button" class="gk-key gk-key-done" *ngIf="doneLabel"
               (mousedown)="$event.preventDefault(); activateKey(ACTION_ROW, actionCol('DONE'))"
               (touchstart)="$event.preventDefault(); activateKey(ACTION_ROW, actionCol('DONE'))"
               (click)="onClick($event, ACTION_ROW, actionCol('DONE'))">
            <span class="gk-done-check">&#10003;</span> {{ doneLabel }}
          </button>
          <button type="button" class="gk-key gk-key-space"
               (mousedown)="$event.preventDefault(); activateKey(ACTION_ROW, 0)"
               (touchstart)="$event.preventDefault(); activateKey(ACTION_ROW, 0)"
               (click)="onClick($event, ACTION_ROW, 0)">
            SPACE <span class="gk-hint" *ngIf="controller()" aria-hidden="true">Y</span>
          </button>
          <button type="button" class="gk-key gk-key-del"
               (mousedown)="$event.preventDefault(); delDown()"
               (mouseup)="delUp()"
               (mouseleave)="delUp()"
               (touchstart)="$event.preventDefault(); delDown()"
               (touchend)="delUp()"
               (click)="onClick($event, ACTION_ROW, 1)">
            DEL <span class="gk-hint" *ngIf="controller()" aria-hidden="true">X</span>
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .gk-window {
      background: #1c1c1e;
      border-top: 1px solid rgba(255,255,255,0.07);
      border-radius: 0 0 14px 14px;
    }

    .gk-strip {
      display: flex;
      align-items: center;
      height: 26px;
      padding: 0 14px;
      gap: 6px;
      border-bottom: 1px solid rgba(255,255,255,0.06);
    }

    .gk-strip-label { font-size: 10px; color: rgba(255,255,255,0.3); }

    .gk-word {
      font-size: 11px;
      font-weight: 700;
      color: rgba(255,255,255,0.7);
      min-width: 36px;
    }

    .gk-likely-chips { display: flex; gap: 2px; }

    .gk-chip {
      font-size: 9px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 3px;
      background: rgba(39,174,96,0.18);
      color: #6eca8f;
    }

    .gk-body {
      padding: 8px 10px 12px;
      width: fit-content;
      margin: 0 auto;
    }

    .gk-row { display: flex; margin-bottom: 4px; }
    .gk-row:last-child { margin-bottom: 0; }

    .gk-key {
      box-sizing: content-box;
      padding: 0;
      width: 52px;
      height: 44px;
      margin-right: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', Roboto, sans-serif;
      font-size: 15px;
      font-weight: 600;
      border-radius: 7px;
      border: 1px solid rgba(255,255,255,0.08);
      cursor: pointer;
      background: #2c2c2e;
      color: rgba(255,255,255,0.85);
      box-shadow: 0 2px 0 rgba(0,0,0,0.6);
      transition: background 0.07s, color 0.07s;
      flex-shrink: 0;
      -webkit-tap-highlight-color: transparent;
      user-select: none;
    }

    .gk-key:focus-visible {
      outline: 3px solid #fff;
      outline-offset: 0;
      z-index: 1;
    }

    .gk-key:active { box-shadow: none; transform: translateY(2px); }

    .gk-key.gk-likely {
      background: rgba(39,174,96,0.14);
      color: #6eca8f;
      border-color: rgba(39,174,96,0.28);
      box-shadow: 0 2px 0 rgba(0,0,0,0.4);
    }

    .gk-key.gk-caps-active {
      background: #7b1fa2;
      color: #fff;
      border-color: #6a1b9a;
      box-shadow: 0 2px 0 #4a148c;
    }

    .gk-action-row {
      display: flex;
      justify-content: center;
      gap: 12px;
      margin-top: 4px;
    }

    .gk-key-space {
      width: 150px;
      height: 44px;
      font-size: 11px;
      letter-spacing: 0.04em;
      background: #252527;
      border-color: rgba(255,255,255,0.06);
      box-shadow: 0 2px 0 rgba(0,0,0,0.5);
    }

    /* With the optional 123/DONE keys the action row would outgrow the letter
       grid and pull .gk-body (fit-content) wider, leaving the grid off-center.
       Size the four keys in key units so the row spans exactly the widest
       (7-key, 7 x 56px) letter row: SPACE/DONE = 2 keys, DEL/123 = 1.5. */
    .gk-action-row--fit {
      gap: 0;
      justify-content: flex-start;
    }
    .gk-action-row--fit .gk-key-space,
    .gk-action-row--fit .gk-key-done { width: 108px; }
    .gk-action-row--fit .gk-key-del,
    .gk-action-row--fit .gk-key-sym  { width: 80px; }

    .gk-key-sym {
      order: 3;
      width: 80px;
      height: 44px;
      font-size: 11px;
      letter-spacing: 0.04em;
      background: #252527;
      border-color: rgba(255,255,255,0.06);
      box-shadow: 0 2px 0 rgba(0,0,0,0.5);
    }

    .gk-key-done {
      order: 4;
      width: 110px;
      height: 44px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #fff;
      background: var(--c-primary, #0e52ff);
      border-color: transparent;
      box-shadow: 0 2px 0 rgba(0,0,0,0.5);
      gap: 6px;
    }

    .gk-done-check { font-size: 13px; }

    /* The controller button that does the same from anywhere on the keyboard. */
    .gk-hint {
      display: grid;
      place-items: center;
      width: 20px;
      height: 20px;
      margin-left: 8px;
      border-radius: 50%;
      background: rgba(255,255,255,0.88);
      color: #1c1c1e;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0;
    }

    .gk-key-del {
      width: 110px;
      height: 44px;
      font-size: 11px;
      letter-spacing: 0.04em;
      background: #252527;
      border-color: rgba(255,255,255,0.06);
      box-shadow: 0 2px 0 rgba(0,0,0,0.5);
    }
  `]
})
export class GliderKeyboardComponent implements OnDestroy {
  @Input() control!: FormControl;
  readonly controller = inject(GamepadKeysService).connected;
  // Shows the 123/ABC key on the action row (col 2) for switching to
  // SYMBOL_LAYOUT. Off by default so the search keyboards are unchanged.
  @Input() symbols = false;
  symMode = false;
  // When set, adds a confirm key with this label as the last key on the
  // action row; activating it emits (done) so the host dialog can close.
  @Input() doneLabel: string | null = null;
  @Output() done = new EventEmitter<void>();

  word = '';
  likely = new Set<string>();
  caps = false;
  private delTimer: any = null;

  readonly ACTION_ROW = ACTION_ROW;

  private readonly letterRows = LAYOUT.map((row, ri) => {
    const keys = row.keys.map(k => k.toLowerCase());
    if (ri === CAPS_ROW) {
      // CAPS appended makes this a 6-key row; stagger 0.5 keeps its center aligned with the home row
      return { keys: [...keys, 'caps'], stagger: 0.5 };
    }
    return { keys, stagger: row.stagger };
  });
  private readonly symbolRows = SYMBOL_LAYOUT.map(row => ({ keys: [...row.keys], stagger: row.stagger }));

  get rows() {
    return this.symMode ? this.symbolRows : this.letterRows;
  }

  constructor(private cdr: ChangeDetectorRef) {}

  get likelyChips(): string[] {
    return [...this.likely].sort().slice(0, 6);
  }

  getLabel(key: string): string {
    if (key === 'caps') return '⇧';
    if (/^[a-z]$/.test(key)) return this.caps ? key.toUpperCase() : key;
    return key;
  }

  isKeyLikely(ri: number, ci: number): boolean {
    const val = this.keyValue(ri, ci);
    return val !== null && this.likely.has(val);
  }

  private rowKeys(row: number): string[] {
    if (row === ACTION_ROW) return this.actionKeys();
    return this.rows[row].keys;
  }

  // Action row is SPACE, DEL, then the optional 123/ABC and DONE keys - so
  // the optional keys' columns depend on which ones are enabled.
  private actionKeys(): string[] {
    const keys = [' ', 'DEL'];
    if (this.symbols) keys.push('SYM');
    if (this.doneLabel) keys.push('DONE');
    return keys;
  }

  actionCol(key: 'SYM' | 'DONE'): number {
    return this.actionKeys().indexOf(key);
  }

  private keyValue(row: number, col: number): string | null {
    const ks = this.rowKeys(row);
    return (col >= 0 && col < ks.length) ? ks[col] : null;
  }

  private computeLikely(word: string): Set<string> {
    if (!word) return new Set();
    const w = word.toLowerCase();
    let preds: string[] = [];
    if (w.length >= 2 && TRIGRAMS[w.slice(-2)]) {
      preds = TRIGRAMS[w.slice(-2)];
    } else {
      preds = BIGRAMS[w.slice(-1)] || [];
    }
    return new Set(preds.slice(0, 8));
  }

  /** Mouse and touch act on press; a click with no pointer behind it is Enter on the focused key. */
  onClick(event: MouseEvent, row: number, col: number) {
    if (event.detail === 0) this.activateKey(row, col);
  }

  /** Typing on a real keyboard works too. */
  @HostListener('window:keydown', ['$event'])
  onType(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    // Some controller buttons send letters, but that isn't typing: X deletes and Y is a space.
    if (event.code.startsWith(GAMEPAD_CODE)) {
      if (event.key === 'x') this.backspace();
      else if (event.key === 'y') this.type(' ');
      else return;
      event.preventDefault();
      return;
    }
    if (event.key === 'Backspace') {
      this.backspace();
    } else if (event.key.length === 1) {
      this.type(event.key);
    } else {
      return;
    }
    // Space would also press the focused key.
    event.preventDefault();
  }

  activateKey(row: number, col: number) {
    const val = this.keyValue(row, col);
    if (!val) return;

    if (val === 'DONE') {
      this.done.emit();
      return;
    }
    if (val === 'SYM') {
      this.symMode = !this.symMode;
      this.word = '';
      this.likely = new Set();
      this.cdr.markForCheck();
      return;
    }
    if (val === 'caps') {
      this.caps = !this.caps;
      this.cdr.markForCheck();
      return;
    }

    if (val === 'DEL') {
      this.backspace();
      return;
    }

    this.type(this.caps && /^[a-z]$/.test(val) ? val.toUpperCase() : val);
  }

  private type(ch: string) {
    this.injectChar(ch);
    // Letters build the current word; anything else (space, digits, : / - ...) ends it, as
    // letter predictions don't apply across those.
    this.word = /^[a-z]$/i.test(ch) ? this.word + ch.toLowerCase() : '';
    this.likely = this.computeLikely(this.word);
    this.cdr.markForCheck();
  }

  private backspace() {
    this.injectBackspace();
    this.word = this.word.slice(0, -1);
    this.likely = this.computeLikely(this.word);
    this.cdr.markForCheck();
  }

  delDown() {
    this.activateKey(ACTION_ROW, 1);
    this.delTimer = setTimeout(() => this.delRapid(), 400);
  }

  private delRapid() {
    this.activateKey(ACTION_ROW, 1);
    this.delTimer = setTimeout(() => this.delRapid(), 80);
  }

  delUp() {
    if (this.delTimer) { clearTimeout(this.delTimer); this.delTimer = null; }
  }

  private injectChar(ch: string) {
    const current = this.control.value ?? '';
    this.control.setValue(current + ch);
  }

  private injectBackspace() {
    const current = this.control.value ?? '';
    this.control.setValue(current.slice(0, -1));
  }

  ngOnDestroy() {
    if (this.delTimer) clearTimeout(this.delTimer);
  }
}
