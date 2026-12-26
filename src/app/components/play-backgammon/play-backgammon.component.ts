import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, inject } from '@angular/core';
import { Router } from '@angular/router';
import { BackgammonComponent } from '../../backgammon/backgammon.component';

/**
 * Host page for backgammon at /play/backgammon. Same setup as the other /play/* games: a
 * self-contained 1920×1080 TV stage with its own keyboard/mouse input, and the host
 * covers the whole viewport, top nav included.
 */
@Component({
  selector: 'app-play-backgammon',
  standalone: true,
  imports: [BackgammonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isBrowser) {
      <skriin-backgammon (exit)="leave()" />
    }
  `,
  styles: [
    `
      :host {
        position: fixed;
        inset: 0;
        z-index: 1000;
        background: #000;
      }
    `,
  ],
})
export class PlayBackgammonComponent {
  private readonly router = inject(Router);
  // Backgammon reads window/rAF/crypto as soon as it starts, so it only renders in the
  // browser; SSR sends the black host and the client takes it from there.
  protected readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected leave(): void {
    this.router.navigate(['/watch']);
  }
}
