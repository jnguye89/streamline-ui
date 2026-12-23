import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, inject } from '@angular/core';
import { Router } from '@angular/router';
import { CheckersComponent } from '../../checkers/checkers.component';

/**
 * Host page for checkers at /play/checkers. Same setup as PlayPokerComponent/PlayMahjongComponent:
 * a self-contained 1920×1080 TV stage with its own keyboard/mouse input, and
 * the host covers the whole viewport, top nav included.
 */
@Component({
  selector: 'app-play-checkers',
  standalone: true,
  imports: [CheckersComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isBrowser) {
      <skriin-checkers (exit)="leave()" />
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
export class PlayCheckersComponent {
  private readonly router = inject(Router);
  // Checkers reads window/rAF/localStorage and starts its AI Web Worker as soon as it
  // starts, so it only renders in the browser; SSR sends the black host.
  protected readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected leave(): void {
    this.router.navigate(['/watch']);
  }
}
