import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, HostListener, Inject, ViewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Video } from '../../models/video.model';
import {
  BUY_PRICES,
  RENT_PRICES,
  VIDEO_VISIBILITY_OPTIONS,
  VideoVisibility,
  VideoVisibilityState,
  formatPrice,
  formatPrices,
  togglePrice,
  visibilityChange,
} from '../../models/video-visibility.model';
import { CompactCountPipe } from '../../pipes/compact-count.pipe';
import { VideoService } from '../../services/video.service';

export interface VisibilityDialogData {
  video: Video;
}

/**
 * Who can watch (handoff mockups 02 and 03): the video in the middle, which is
 * Private, and the four other types around it above, below and beside it. Picking one
 * saves it and closes; Rent or buy saves, then shows the prices. Every price press
 * saves by itself. Closes with 'delete' to delete the video.
 */
@Component({
  selector: 'app-visibility-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, CompactCountPipe],
  templateUrl: './visibility.dialog.html',
  styleUrl: './visibility.dialog.scss',
})
export class VisibilityDialog implements AfterViewInit {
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
    private readonly host: ElementRef<HTMLElement>,
    @Inject(MAT_DIALOG_DATA) data: VisibilityDialogData,
  ) {
    this.video = data.video;
    this.view = 'list';
    // Escape goes back one step, so Material mustn't also close on it.
    this.ref.disableClose = true;
  }

  ngAfterViewInit(): void {
    this.focusCurrent();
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

  /** Picks a price; on the picked one it turns that option off. One has to stay on. */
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

  @HostListener('document:keydown.escape')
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
    setTimeout(() => this.focusCurrent());
  }

  private focusCurrent(): void {
    const root = this.host.nativeElement;
    const el = root.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?? root.querySelector<HTMLElement>(this.view === 'prices' ? '.who-price' : '.who-video');
    el?.focus();
  }
}
