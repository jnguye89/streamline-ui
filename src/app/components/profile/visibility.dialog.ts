import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, Inject, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { Video } from '../../models/video.model';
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
import { Direction, GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { VideoService } from '../../services/video.service';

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
}

/**
 * Who can watch (handoff mockups 02 and 03): the video in the middle, which is
 * Private, and the four other types around it where the arrows point. A saves a
 * type and closes; Rent or buy saves, then shows the prices. Every price press
 * saves by itself. Closes with 'delete' when Y is held.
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
  @ViewChild('preview') private preview!: ElementRef<HTMLVideoElement>;

  constructor(
    private readonly ref: MatDialogRef<VisibilityDialog, 'delete'>,
    private readonly videos: VideoService,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly host: ElementRef<HTMLElement>,
    @Inject(MAT_DIALOG_DATA) data: VisibilityDialogData,
  ) {
    this.video = data.video;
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
        y: () => this.play(),
      },
      { y: () => this.delete() },
    );
    this.bindArrows();
  }

  ngAfterViewInit(): void {
    this.focusCurrent();
  }

  ngOnDestroy(): void {
    this.gamepadNav.setBackAction(null);
    this.gamepadNav.clearAuxButtonActions();
    this.gamepadNav.clearDpadActions();
  }

  /** Rent or buy shows the prices it has, or the ones it would start with. */
  sub(value: VideoVisibility, fallback: string): string {
    return value === 'rent_buy' ? formatPrices(visibilityChange(this.video, 'rent_buy')) : fallback;
  }

  /** "Today", "Yesterday", "15 Nov". */
  get date(): string {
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
    const minutes = Math.round(seconds / 60);
    if (seconds < 60) this.length = `${Math.round(seconds)} s`;
    else if (minutes < 60) this.length = `${minutes} m`;
    else this.length = `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} m` : ''}`;
  }

  play(): void {
    const el = this.preview?.nativeElement;
    if (!el) return;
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
      else this.ref.close();
    };
    if (this.video.visibility === value) {
      done();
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
    const from = root.querySelector<HTMLElement>('.gamepad-focused')?.dataset['visibility'] as VideoVisibility | undefined;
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
