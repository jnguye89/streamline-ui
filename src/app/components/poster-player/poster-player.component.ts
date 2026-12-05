import {
  Component,
  DestroyRef,
  ElementRef,
  Inject,
  PLATFORM_ID,
  ViewChild,
  computed,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  PosterSlot,
  firstSlot,
  itemAt,
  nextSlot,
  posterLineup,
  restartKey,
} from '../../models/poster-playback';
import { PosterTvState } from '../../models/poster.model';
import { PosterTvService } from '../../services/poster-tv.service';
import { TvModeService } from '../../services/tv-mode.service';

/**
 * The poster on your TV, full screen over everything else, as long as the phone has one on the
 * TV. Each photo stays up for its poster's seconds and each video plays (muted) to its end; picking
 * a picture on the phone jumps straight to it. The next picture is loaded ahead so the change is
 * clean. Whatever was playing underneath is paused while the poster shows.
 */
@Component({
  selector: 'app-poster-player',
  standalone: true,
  // [muted] rather than a plain attribute: Angular creates the element in code, where the
  // attribute alone leaves the video's sound on.
  template: `
    @if (visible()) {
      <div class="poster-tv" aria-hidden="true">
        @if (showing(); as s) {
          @if (s.item.kind === 'image') {
            <img class="fill" [src]="s.item.url" alt="" />
          } @else {
            <video
              #video
              class="fill"
              [src]="s.item.url"
              autoplay
              [muted]="true"
              playsinline
              (ended)="onEnded()"
              (error)="onVideoError()"
            ></video>
          }
        }
        @if (preloadVideo(); as url) {
          <video class="preload" [src]="url" preload="auto" [muted]="true"></video>
        }
      </div>
    }
  `,
  styles: `
    .poster-tv {
      position: fixed;
      inset: 0;
      z-index: 10000;
      background: #000;
      cursor: none;
    }
    .fill {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .preload {
      display: none;
    }
  `,
})
export class PosterPlayerComponent {
  @ViewChild('video') private video?: ElementRef<HTMLVideoElement>;

  private readonly slot = signal<PosterSlot | null>(null);
  private state: PosterTvState | null = null;
  private key = '';
  private timer?: ReturnType<typeof setTimeout>;
  /** A video at the end with nothing after it, waiting in case Loop is turned on. */
  private stopped = false;

  private readonly lineup = computed(() => posterLineup(this.posters.state()));
  readonly showing = computed(() => itemAt(this.lineup(), this.slot()));
  readonly visible = computed(() => this.tvMode.isTv() && this.showing() !== null);
  /** The next picture when it's a video, loaded in a hidden player so it starts at once. */
  readonly preloadVideo = signal<string | null>(null);

  constructor(
    private posters: PosterTvService,
    private tvMode: TvModeService,
    destroyRef: DestroyRef,
    @Inject(PLATFORM_ID) private platformId: object,
  ) {
    if (!isPlatformBrowser(platformId)) return;
    toObservable(this.posters.state)
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((state) => this.onState(state));
    destroyRef.onDestroy(() => clearTimeout(this.timer));
  }

  private onState(state: PosterTvState | null): void {
    this.state = state;
    const key = restartKey(state);
    if (key !== this.key || !this.showing()) {
      this.key = key;
      this.go(firstSlot(state));
      return;
    }
    // Same pictures, same pick: carry on, with the new seconds or Loop.
    const slot = this.slot();
    if (this.showing()?.item.kind === 'image') this.schedule();
    else if (this.stopped && slot) this.advance();
  }

  private go(slot: PosterSlot | null): void {
    const same =
      slot &&
      this.slot()?.posterIndex === slot.posterIndex &&
      this.slot()?.itemIndex === slot.itemIndex;
    this.slot.set(slot);
    this.stopped = false;
    if (!slot) {
      clearTimeout(this.timer);
      this.preloadVideo.set(null);
      return;
    }
    this.pauseOthers();
    const now = this.showing();
    if (now?.item.kind === 'image') {
      this.schedule();
    } else {
      clearTimeout(this.timer);
      // The same video again (a one-video poster on Loop): start it over.
      if (same) this.replayVideo();
    }
    this.preloadNext();
  }

  /** Moves on after the photo's seconds. */
  private schedule(): void {
    clearTimeout(this.timer);
    const now = this.showing();
    const slot = this.slot();
    if (!now || !slot || !nextSlot(this.lineup(), slot, this.rotating())) return;
    this.timer = setTimeout(() => this.advance(), now.poster.secondsPerPicture * 1000);
  }

  private advance(): void {
    const slot = this.slot();
    if (!slot) return;
    const next = nextSlot(this.lineup(), slot, this.rotating());
    if (next) this.go(next);
    else this.stopped = this.showing()?.item.kind === 'video';
  }

  onEnded(): void {
    this.advance();
  }

  /** A video that won't play is skipped after the poster's seconds, like a photo. */
  onVideoError(): void {
    console.warn('A poster video failed to play:', this.showing()?.item.url);
    this.schedule();
  }

  private rotating(): boolean {
    return (this.state?.rotation.length ?? 0) > 0;
  }

  private replayVideo(): void {
    queueMicrotask(() => {
      const video = this.video?.nativeElement;
      if (!video) return;
      video.currentTime = 0;
      void video.play().catch(() => undefined);
    });
  }

  /** Loads the next picture ahead of time, so it's ready when it's due. */
  private preloadNext(): void {
    const slot = this.slot();
    const next = slot && itemAt(this.lineup(), nextSlot(this.lineup(), slot, this.rotating()));
    if (next?.item.kind === 'image') {
      new Image().src = next.item.url;
      this.preloadVideo.set(null);
    } else {
      this.preloadVideo.set(next && next.item !== this.showing()?.item ? next.item.url : null);
    }
  }

  /** Pauses any video or sound playing under the poster. */
  private pauseOthers(): void {
    if (!this.tvMode.isTv()) return;
    document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((media) => {
      if (!media.closest('app-poster-player') && !media.paused) media.pause();
    });
  }
}
