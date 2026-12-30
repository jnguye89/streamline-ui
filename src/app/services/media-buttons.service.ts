import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, inject } from '@angular/core';

export interface MediaButtons {
  next: () => void;
  previous: () => void;
  playPause: () => void;
}

/** The same buttons, on a system that sends them as keys. */
const KEYS: Record<string, keyof MediaButtons> = {
  MediaTrackNext: 'next',
  MediaTrackPrevious: 'previous',
  MediaPlayPause: 'playPause',
};
/** In case a system sends one press both ways. */
const SAME_PRESS_MS = 300;

/**
 * The next, previous and play/pause buttons of a TV remote (or a keyboard). They aren't normal keys:
 * the system gives them to whatever is playing sound. Game previews, live streams, muted videos and
 * YouTube's frame don't count as this page playing, so it also plays silence to keep getting them.
 */
@Injectable({ providedIn: 'root' })
export class MediaButtonsService {
  private readonly zone = inject(NgZone);
  private readonly win = inject(DOCUMENT).defaultView;
  private readonly session: MediaSession | undefined = this.win?.navigator.mediaSession;
  private buttons: MediaButtons | null = null;
  private silence: HTMLAudioElement | null = null;
  private silentUrl: string | null = null;
  private active = false;
  private lastPress = -Infinity;

  start(buttons: MediaButtons): void {
    this.buttons = buttons;
    this.handle('nexttrack', 'next');
    this.handle('previoustrack', 'previous');
    // Which of the two comes depends on the silence, not on the video.
    this.handle('play', 'playPause');
    this.handle('pause', 'playPause');
    this.win?.addEventListener('keydown', this.onKey);
    // Browsers only allow sound once the page has been used.
    this.win?.addEventListener('keyup', this.retry, true);
    this.win?.addEventListener('pointerup', this.retry, true);
  }

  stop(): void {
    this.buttons = null;
    for (const action of ['nexttrack', 'previoustrack', 'play', 'pause'] as const) this.set(action, null);
    this.win?.removeEventListener('keydown', this.onKey);
    this.win?.removeEventListener('keyup', this.retry, true);
    this.win?.removeEventListener('pointerup', this.retry, true);
    this.silence?.pause();
    this.silence?.removeAttribute('src');
    this.silence = null;
    this.active = false;
  }

  /** Whether something is playing. When not, the silence stops too, so a computer can still go to sleep. */
  playing(active: boolean): void {
    this.active = active;
    if (active) this.play();
    else this.silence?.pause();
  }

  private play(): void {
    if (!this.buttons || !this.win) return;
    this.silence ??= Object.assign(this.win.document.createElement('audio'), {
      src: (this.silentUrl ??= silentWav()),
      loop: true,
    });
    this.silence.play().catch(() => { /* not allowed yet, see retry */ });
  }

  private readonly retry = (): void => {
    if (this.active && this.silence?.paused) this.play();
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    const button = KEYS[e.key];
    if (!button) return;
    e.preventDefault();
    if (!e.repeat) this.press(button);
  };

  private press(button: keyof MediaButtons): void {
    const now = performance.now();
    if (now - this.lastPress < SAME_PRESS_MS) return;
    this.lastPress = now;
    this.zone.run(() => this.buttons?.[button]());
  }

  private handle(action: MediaSessionAction, button: keyof MediaButtons): void {
    this.set(action, () => this.press(button));
  }

  private set(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
    try {
      this.session?.setActionHandler(action, handler);
    } catch {
      /* this browser doesn't have that button */
    }
  }
}

/** Ten seconds: browsers ignore sounds under five. */
function silentWav(): string {
  const rate = 8000;
  const samples = rate * 10;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // bits
  text(36, 'data');
  view.setUint32(40, samples, true);
  new Uint8Array(view.buffer, 44).fill(128); // the middle, so no sound
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
}
