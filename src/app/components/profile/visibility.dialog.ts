import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, Inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogConfig, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { MyChannel, channelBlocker } from '../../models/channel.model';
import { Video, isBusy, takeUpdate, videoSrc } from '../../models/video.model';
import {
  BUY_PRICES,
  RENT_PRICES,
  VIDEO_VISIBILITY_OPTIONS,
  VISIBILITY_KEYS,
  VideoVisibility,
  VideoVisibilityState,
  formatPrice,
  formatPrices,
  togglePrice,
  visibilityChange,
} from '../../models/video-visibility.model';
import { CompactCountPipe } from '../../pipes/compact-count.pipe';
import { ChannelService } from '../../services/channel.service';
import { Direction, GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { VideoService } from '../../services/video.service';

/** Why a video can't go on your channel, by channelBlocker's reason. */
export const CHANNEL_BLOCKED = {
  private: 'Private videos can’t be on your channel. Publish it first.',
  rent_buy: 'Rent or buy videos can’t be on your channel.',
  subscribers: 'Subscriber videos need a subscribers-only channel. Turn it on in Channel.',
} as const;

/** Full screen, over whatever page it's opened from. */
export const VISIBILITY_DIALOG_CONFIG: MatDialogConfig = {
  panelClass: 'full-panel', backdropClass: 'full-panel-backdrop', autoFocus: false,
  width: '100vw', maxWidth: '100vw', height: '100vh', maxHeight: '100vh',
};

/** A new recording can take a moment to be playable. */
const PREVIEW_RETRY_MS = 3000;
const PREVIEW_RETRIES = 20;
/** How often to look how saving or enhancing it is going. */
const CHECK_MS = 5000;

/**
 * Where each arrow goes in the cross. Spelled out, as finding the nearest by
 * position is a coin toss between tiles that share a centre line.
 */
const MOVES: Record<VideoVisibility, Partial<Record<Direction, VideoVisibility>>> = {
  private: { up: 'free', left: 'subscribers', right: 'free_ads', down: 'rent_buy' },
  free: { down: 'private', left: 'subscribers', right: 'free_ads' },
  subscribers: { right: 'private', up: 'free', down: 'rent_buy' },
  free_ads: { left: 'private', up: 'free', down: 'rent_buy' },
  rent_buy: { up: 'private', left: 'subscribers', right: 'free_ads' },
};

export interface VisibilityDialogData {
  video: Video;
  /** Open on the prices (RT on a card) instead of the list. */
  prices?: boolean;
  /** It was just recorded: ask who can watch the replay. */
  replay?: { kind: 'live' | 'podcast' };
}

/**
 * Who can watch (handoff mockups 02 and 03): the video in the middle, which is
 * Private, and the four other types around it where the arrows point. A saves a
 * type and closes; Rent or buy saves, then shows the prices. Every price press
 * saves by itself. Closes with 'delete' when Y is held.
 *
 * Right after a live or podcast it asks about the replay instead, and picking a type
 * keeps it open so the video can also go on your channel; A on the picked one closes.
 */
@Component({
  selector: 'app-visibility-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, GamepadFocusableDirective, CompactCountPipe],
  templateUrl: './visibility.dialog.html',
  styleUrl: './visibility.dialog.scss',
})
export class VisibilityDialog implements OnInit, AfterViewInit, OnDestroy {
  /** Where each type sits around the video. */
  readonly around = (
    [['free', 'up'], ['subscribers', 'left'], ['free_ads', 'right'], ['rent_buy', 'down']] as const
  ).map(([value, place]) => ({ ...VIDEO_VISIBILITY_OPTIONS.find((o) => o.value === value)!, place }));
  readonly rentPrices = RENT_PRICES;
  readonly buyPrices = BUY_PRICES;
  readonly price = formatPrice;
  readonly video: Video;
  view: 'list' | 'prices';
  saving = false;
  error: string | null = null;
  /** "8 m", once the video's length is known. */
  length = '';
  readonly replay: VisibilityDialogData['replay'];
  private startingEnhance = false;
  private channel: MyChannel | null = null;
  private savingChannel = false;
  private seconds = 0;
  private previewRetries = 0;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  readonly src = videoSrc;
  @ViewChild('preview') private preview!: ElementRef<HTMLVideoElement>;

  constructor(
    private readonly ref: MatDialogRef<VisibilityDialog, 'delete'>,
    private readonly videos: VideoService,
    private readonly channels: ChannelService,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly host: ElementRef<HTMLElement>,
    @Inject(MAT_DIALOG_DATA) data: VisibilityDialogData,
  ) {
    this.video = data.video;
    this.replay = data.replay;
    this.view = data.prices ? 'prices' : 'list';
    // Escape is B here (back one step), so Material mustn't also close on it.
    this.ref.disableClose = true;
  }

  ngOnInit(): void {
    this.gamepadNav.clearFocus();
    this.gamepadNav.setBackAction(() => {
      this.back();
      return true;
    });
    this.gamepadNav.setAuxButtonActions(
      {
        lb: () => this.choose(VISIBILITY_KEYS.lb),
        rb: () => this.choose(VISIBILITY_KEYS.rb),
        lt: () => this.choose(VISIBILITY_KEYS.lt),
        rt: () => this.choose(VISIBILITY_KEYS.rt),
        x: () => this.toggleChannel(),
        y: () => this.play(),
      },
      { y: () => this.delete() },
    );
    this.bindArrows();
    this.loadChannel();
    this.keepUp();
  }

  ngAfterViewInit(): void {
    this.focusCurrent();
  }

  ngOnDestroy(): void {
    clearTimeout(this.previewTimer);
    clearTimeout(this.checkTimer);
    this.closed = true;
    this.gamepadNav.setBackAction(null);
    this.gamepadNav.clearAuxButtonActions();
    this.gamepadNav.clearDpadActions();
  }

  /** Follows a video that's still saving or being enhanced. Everything but playing works meanwhile. */
  private keepUp(): void {
    clearTimeout(this.checkTimer);
    if (this.closed || !isBusy(this.video)) return;
    this.checkTimer = setTimeout(() => {
      this.videos.getVideoById(this.video.id).subscribe({
        next: (latest) => {
          const wasSaving = this.video.savingSince;
          if (latest) takeUpdate(this.video, latest);
          if (wasSaving && !this.video.savingSince) this.error = null;
          this.keepUp();
        },
        error: () => this.keepUp(),
      });
    }, CHECK_MS);
  }

  /** Rent or buy shows the prices it has, or the ones it would start with. */
  sub(value: VideoVisibility, fallback: string): string {
    return value === 'rent_buy' ? formatPrices(visibilityChange(this.video, 'rent_buy')) : fallback;
  }

  get title(): string {
    if (this.view === 'prices') return 'Rent or buy: your price';
    if (!this.replay) return 'Who can watch';
    const saved = VIDEO_VISIBILITY_OPTIONS.find((o) => o.value === this.video.visibility)?.label;
    return `${saved ? `Saved as ${saved}. ` : ''}Who can watch the replay?`;
  }

  get onChannel(): boolean {
    return !!this.channel?.videoIds.includes(this.video.id);
  }

  private loadChannel(): void {
    this.channels.getMine().subscribe({
      next: (channel) => {
        if (!this.savingChannel) this.channel = channel;
      },
      error: () => undefined,
    });
  }

  /** X: put the video on your channel, or take it off. */
  toggleChannel(): void {
    const { channel, video } = this;
    if (this.view !== 'list' || this.saving || this.savingChannel) return;
    this.error = null;
    if (!channel) {
      this.error = 'Couldn’t load your channel. Try again.';
      this.loadChannel();
      return;
    }
    const on = this.onChannel;
    const blocker = on ? null : channelBlocker(video, channel.subscribersOnly);
    if (blocker) {
      this.error = CHANNEL_BLOCKED[blocker];
      return;
    }
    this.savingChannel = true;
    this.channels
      .update({
        videoIds: on ? channel.videoIds.filter((id) => id !== video.id) : [...channel.videoIds, video.id],
        durations: !on && !video.durationSeconds && this.seconds ? { [video.id]: this.seconds } : {},
      })
      .subscribe({
        next: (saved) => {
          this.savingChannel = false;
          this.channel = saved;
        },
        error: () => {
          this.savingChannel = false;
          this.error = 'Couldn’t change your channel. Try again.';
        },
      });
  }

  /** Cleans up its sound and picture on the server, or tries again after that failed. */
  enhance(): void {
    if (!this.canEnhance) return;
    this.startingEnhance = true;
    this.error = null;
    this.videos.enhance(this.video.id).subscribe({
      next: ({ enhancement }) => {
        this.startingEnhance = false;
        this.video.enhancement = enhancement;
        this.keepUp();
      },
      error: () => {
        this.startingEnhance = false;
        this.error = 'Couldn’t start enhancing it. Try again.';
      },
    });
  }

  get canEnhance(): boolean {
    const { enhancement } = this.video;
    return !this.startingEnhance && (enhancement === 'none' || enhancement === 'failed');
  }

  get enhanceLabel(): string {
    if (this.startingEnhance) return 'Starting…';
    switch (this.video.enhancement) {
      case 'waiting': return this.video.savingSince ? 'It’ll be enhanced once it’s saved' : 'Waiting to be enhanced';
      case 'running': return 'Enhancing… It can take a few minutes';
      case 'done': return 'Enhanced: clearer sound, steadier picture';
      case 'failed': return 'Couldn’t enhance it. Try again';
      default: return 'Enhance video: clearer sound, steadier picture';
    }
  }

  onPreviewError(video: HTMLVideoElement): void {
    if (!this.replay || this.previewRetries >= PREVIEW_RETRIES) return;
    this.previewRetries++;
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => video.load(), PREVIEW_RETRY_MS);
  }

  /** "Just now" for a replay, "Today", "Yesterday", "15 Nov". */
  get date(): string {
    if (this.replay) return 'Just now';
    const made = new Date(this.video.createdAt ?? '');
    if (isNaN(made.getTime())) return '';
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (day(made) === day(today)) return 'Today';
    if (day(made) === day(yesterday)) return 'Yesterday';
    const year = made.getFullYear() === today.getFullYear() ? undefined : 'numeric';
    return made.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year });
  }

  onMetadata(seconds: number): void {
    if (!isFinite(seconds) || seconds <= 0) return;
    this.seconds = seconds;
    const minutes = Math.round(seconds / 60);
    if (seconds < 60) this.length = `${Math.round(seconds)} s`;
    else if (minutes < 60) this.length = `${minutes} m`;
    else this.length = `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} m` : ''}`;
  }

  play(): void {
    const el = this.preview?.nativeElement;
    if (!el) return;
    if (this.video.savingSince) {
      this.error = 'Still saving. You can play it once it’s ready.';
      return;
    }
    if (el.paused) void el.play()?.catch(() => undefined);
    else el.pause();
  }

  delete(): void {
    if (this.view === 'list' && !this.saving) this.ref.close('delete');
  }

  keyFor(value: VideoVisibility): string {
    return Object.entries(VISIBILITY_KEYS).find(([, v]) => v === value)![0].toUpperCase();
  }

  choose(value: VideoVisibility): void {
    if (this.saving) return;
    const done = () => {
      if (value === 'rent_buy') this.show('prices');
      else if (!this.replay) this.ref.close();
    };
    if (this.video.visibility === value) {
      if (this.replay && value !== 'rent_buy') this.ref.close();
      else done();
      return;
    }
    this.save(visibilityChange(this.video, value), done);
  }

  /** A on a price picks it; on the picked one it turns that option off. One has to stay on. */
  pickPrice(kind: 'rentPriceCents' | 'buyPriceCents', cents: number): void {
    if (this.saving) return;
    const { rentPriceCents = null, buyPriceCents = null } = this.video;
    const next = togglePrice({ visibility: 'rent_buy', rentPriceCents, buyPriceCents }, kind, cents);
    if (!next) {
      this.error = 'Keep at least one price. To stop selling it, choose another type.';
      return;
    }
    this.save(next);
  }

  back(): void {
    this.error = null;
    if (this.view === 'prices') this.show('list');
    else this.ref.close();
  }

  private save(change: VideoVisibilityState, done?: () => void): void {
    this.saving = true;
    this.error = null;
    this.videos.setVisibility(this.video.id, change).subscribe({
      next: ({ visibility, rentPriceCents, buyPriceCents }) => {
        this.saving = false;
        Object.assign(this.video, { visibility, rentPriceCents, buyPriceCents });
        // That can take it off your channel, or add it.
        this.loadChannel();
        done?.();
      },
      error: () => {
        this.saving = false;
        this.error = 'Couldn’t save that. Try again.';
      },
    });
  }

  private show(view: 'list' | 'prices'): void {
    this.view = view;
    this.bindArrows();
    this.gamepadNav.clearFocus();
    setTimeout(() => this.focusCurrent());
  }

  /** The cross has its own arrows; the prices are a plain grid. */
  private bindArrows(): void {
    if (this.view === 'prices') {
      this.gamepadNav.clearDpadActions();
      return;
    }
    this.gamepadNav.setDpadActions(
      {
        up: () => this.move('up'),
        down: () => this.move('down'),
        left: () => this.move('left'),
        right: () => this.move('right'),
      },
      { includeStick: true },
    );
  }

  private move(direction: Direction): void {
    const root = this.host.nativeElement;
    const enhance = root.querySelector<HTMLElement>('.who-enhance');
    const focused = root.querySelector<HTMLElement>('.gamepad-focused');
    if (enhance && focused === enhance) {
      if (direction === 'up') this.gamepadNav.requestFocus(root.querySelector<HTMLElement>('[data-visibility="rent_buy"]')!);
      return;
    }
    const from = focused?.dataset['visibility'] as VideoVisibility | undefined;
    if (enhance && from === 'rent_buy' && direction === 'down') {
      this.gamepadNav.requestFocus(enhance);
      return;
    }
    if (!from) {
      this.focusCurrent();
      return;
    }
    const to = MOVES[from][direction];
    const el = to && root.querySelector<HTMLElement>(`[data-visibility="${to}"]`);
    if (el) this.gamepadNav.requestFocus(el);
  }

  private focusCurrent(): void {
    const root = this.host.nativeElement;
    const el = root.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?? root.querySelector<HTMLElement>(this.view === 'prices' ? '.who-price' : '.who-video');
    if (el) this.gamepadNav.requestFocus(el);
  }
}
