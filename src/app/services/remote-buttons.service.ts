import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, OnDestroy, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { BirthdayDialog } from '../components/dialogs/birthday.dialog';
import { GamepadKeysService, isTyping } from './gamepad-keys.service';
import { TvModeService } from './tv-mode.service';

type RemoteButton = 'home' | 'back';
/** As a key, straight from the remote, or as the browser going back a page. */
type Source = 'key' | 'report' | 'history';

/** How Windows passes them on. A Mac keeps them from web pages. */
const KEYS: Record<string, RemoteButton> = { BrowserHome: 'home', BrowserBack: 'back' };
/** What the remote itself sends: "AC Home" and "AC Back" in the USB standard. */
const USAGES: Record<number, RemoteButton> = { 0x223: 'home', 0x224: 'back' };
/** The G20S remote's dongle, and the report its media buttons come in. */
const G20S_VENDOR = 0x1915;
const G20S_MEDIA_REPORT = 2;
/** One press can come more than one way. */
const SAME_PRESS_MS = 300;
/** Holding Delete this long loads Skriin again. */
export const HOLD_MS = 2000;
/** Marks the history entry that is only there for Back to land on. */
const BACK_STOP = 'skriinBackStop';

/** The parts of WebHID used here; TypeScript doesn't have them yet. */
interface HidReport extends Event {
  reportId: number;
  data: DataView;
}
interface HidDevice extends EventTarget {
  vendorId: number;
  opened: boolean;
  open(): Promise<void>;
}
interface Hid extends EventTarget {
  getDevices(): Promise<HidDevice[]>;
}

/**
 * A TV remote's Home and Back. Home opens Watch, Back presses Escape.
 *
 * They come as keys, or straight from the remote if the browser was allowed to read it
 * (navigator.hid.requestDevice, or the WebHidAllowDevicesForUrls policy). This never asks.
 * On the TV box Edge can also act on Back without telling the page, which then only shows as going
 * back in the history. That is caught and turned into the same press.
 *
 * On the TV box, holding Delete loads the newest Skriin. It is a plain keyboard key (Backspace),
 * so unlike Home it needs nothing set up on the box.
 */
@Injectable({ providedIn: 'root' })
export class RemoteButtonsService implements OnDestroy {
  private readonly doc = inject(DOCUMENT);
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly keys = inject(GamepadKeysService);
  private readonly win = this.doc.defaultView;
  private readonly hid = (this.win?.navigator as { hid?: Hid } | undefined)?.hid;
  private readonly remotes = new Set<HidDevice>();
  private readonly isBox = inject(TvModeService).isBox;
  private last: { button: RemoteButton; source: Source; at: number } | null = null;
  /** When Delete went down, until it has done its job. */
  private deleteAt = Infinity;
  private refreshing = false;
  private hasBackStop = false;
  private returning = false;
  private readonly reload = () => this.win?.location.reload();

  start(): void {
    this.win?.addEventListener('keydown', this.onKey, true);
    if (this.isBox) {
      this.win?.addEventListener('keydown', this.addBackStop, true);
      this.win?.addEventListener('pointerdown', this.addBackStop, true);
      this.win?.addEventListener('popstate', this.onPopState, true);
    }
    this.hid?.addEventListener('connect', this.findRemotes);
    void this.findRemotes();
  }

  ngOnDestroy(): void {
    this.win?.removeEventListener('keydown', this.onKey, true);
    this.win?.removeEventListener('keydown', this.addBackStop, true);
    this.win?.removeEventListener('pointerdown', this.addBackStop, true);
    this.win?.removeEventListener('popstate', this.onPopState, true);
    this.hid?.removeEventListener('connect', this.findRemotes);
    for (const remote of this.remotes) remote.removeEventListener('inputreport', this.onReport);
    this.remotes.clear();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (this.isBox && e.key === 'Backspace') this.onDelete(e);
    const button = KEYS[e.key];
    if (!button) return;
    // The browser would leave the page.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) this.press(button, 'key');
  };

  private onDelete(e: KeyboardEvent): void {
    const now = performance.now();
    // Erasing text is what it's for.
    if (isTyping(e)) this.deleteAt = Infinity;
    else if (!e.repeat) this.deleteAt = now;
    else if (now - this.deleteAt >= HOLD_MS) {
      this.deleteAt = Infinity;
      this.zone.run(() => void this.refresh());
    }
  }

  /**
   * Gives Back an entry to land on. Browsers skip entries made before the first press or click,
   * so this waits for one.
   */
  private readonly addBackStop = (): void => {
    const { win } = this;
    if (!win || this.hasBackStop || win.navigator.userActivation?.hasBeenActive === false) return;
    this.hasBackStop = true;
    const { history, location } = win;
    const state = history.state;
    history.replaceState({ ...state, [BACK_STOP]: true }, '', location.href);
    history.pushState(state, '', location.href);
  };

  private readonly onPopState = (e: PopStateEvent): void => {
    if (this.returning) {
      this.returning = false;
      e.stopImmediatePropagation();
      this.press('back', 'history');
    } else if (e.state?.[BACK_STOP]) {
      // Before the router or an open popup sees it. Escape waits until we're on the page's own entry again.
      e.stopImmediatePropagation();
      this.returning = true;
      this.win?.history.forward();
    }
  };

  private readonly findRemotes = async (): Promise<void> => {
    try {
      for (const remote of (await this.hid?.getDevices()) ?? []) {
        if (remote.vendorId !== G20S_VENDOR || this.remotes.has(remote)) continue;
        this.remotes.add(remote);
        remote.addEventListener('inputreport', this.onReport);
        if (!remote.opened) await remote.open();
      }
    } catch (e) {
      console.warn("Couldn't read the remote:", e);
    }
  };

  private readonly onReport = (e: Event): void => {
    const { reportId, data } = e as HidReport;
    // It also comes while another window is in front.
    if (reportId !== G20S_MEDIA_REPORT || data.byteLength < 2 || !this.doc.hasFocus()) return;
    const button = USAGES[data.getUint16(0, true)];
    if (button) this.press(button, 'report');
  };

  private press(button: RemoteButton, source: Source): void {
    const now = performance.now();
    const { last } = this;
    if (last && last.button === button && last.source !== source && now - last.at < SAME_PRESS_MS) return;
    this.last = { button, source, at: now };
    this.zone.run(() => (button === 'home' ? void this.goHome() : this.keys.press('Escape', false)));
  }

  /** Whether we are on Watch now, and not kept where we were. */
  private async goHome(): Promise<boolean> {
    const popups = [...this.dialog.openDialogs];
    // Has to be answered: closing it counts as being too young, and signs out.
    if (popups.some((p) => p.componentInstance instanceof BirthdayDialog)) return false;
    // Already there, a new start would only interrupt the video. A live or podcast asks first.
    const onWatch = /^\/watch([/?#]|$)/.test(this.router.url);
    if (!onWatch && !(await this.router.navigateByUrl('/watch'))) return false;
    popups.forEach((p) => p.close());
    return true;
  }

  /** Drops everything saved of the app and loads it again. You stay signed in. */
  private async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      // By way of Watch, which asks first when that would end a live, recording or call.
      if (!(await this.goHome())) {
        this.refreshing = false;
        return;
      }
      // Without internet the TV would be left on an error page.
      const page = await fetch('/?ngsw-bypass=true', { cache: 'no-store' });
      if (!page.ok) throw new Error(`The site answered ${page.status}`);
      const workers = (await this.win?.navigator.serviceWorker?.getRegistrations()) ?? [];
      await Promise.all(workers.map((w) => w.unregister()));
      const saved = (await this.win?.caches?.keys()) ?? [];
      await Promise.all(saved.map((name) => this.win?.caches.delete(name)));
      this.reload();
    } catch (e) {
      this.refreshing = false;
      console.warn("Couldn't refresh:", e);
    }
  }
}
