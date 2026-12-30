import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, OnDestroy, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { BirthdayDialog } from '../components/dialogs/birthday.dialog';
import { GamepadKeysService } from './gamepad-keys.service';

type RemoteButton = 'home' | 'back';

/** How Windows passes them on. A Mac keeps them from web pages. */
const KEYS: Record<string, RemoteButton> = { BrowserHome: 'home', BrowserBack: 'back' };
/** What the remote itself sends: "AC Home" and "AC Back" in the USB standard. */
const USAGES: Record<number, RemoteButton> = { 0x223: 'home', 0x224: 'back' };
/** The G20S remote's dongle, and the report its media buttons come in. */
const G20S_VENDOR = 0x1915;
const G20S_MEDIA_REPORT = 2;
/** One press can come both ways. */
const SAME_PRESS_MS = 300;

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
  private last: { button: RemoteButton; direct: boolean; at: number } | null = null;

  start(): void {
    this.win?.addEventListener('keydown', this.onKey, true);
    this.hid?.addEventListener('connect', this.findRemotes);
    void this.findRemotes();
  }

  ngOnDestroy(): void {
    this.win?.removeEventListener('keydown', this.onKey, true);
    this.hid?.removeEventListener('connect', this.findRemotes);
    for (const remote of this.remotes) remote.removeEventListener('inputreport', this.onReport);
    this.remotes.clear();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    const button = KEYS[e.key];
    if (!button) return;
    // The browser would leave the page.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) this.press(button, false);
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
    if (button) this.press(button, true);
  };

  private press(button: RemoteButton, direct: boolean): void {
    const now = performance.now();
    const { last } = this;
    if (last && last.button === button && last.direct !== direct && now - last.at < SAME_PRESS_MS) return;
    this.last = { button, direct, at: now };
    this.zone.run(() => (button === 'home' ? void this.goHome() : this.keys.press('Escape', false)));
  }

  private async goHome(): Promise<void> {
    const popups = [...this.dialog.openDialogs];
    // Has to be answered: closing it counts as being too young, and signs out.
    if (popups.some((p) => p.componentInstance instanceof BirthdayDialog)) return;
    // Already there, a new start would only interrupt the video. A live or podcast asks first.
    const onWatch = /^\/watch([/?#]|$)/.test(this.router.url);
    if (onWatch || (await this.router.navigateByUrl('/watch'))) popups.forEach((p) => p.close());
  }
}
