import { PathLocationStrategy } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { TvModeService } from './tv-mode.service';

/**
 * On the TV box each page takes the last one's place in the history, so the remote's Back has no
 * screen to go back to. It only closes what is open (RemoteButtonsService).
 */
@Injectable()
export class BoxLocationStrategy extends PathLocationStrategy {
  private readonly isBox = inject(TvModeService).isBox;

  override pushState(state: unknown, title: string, url: string, queryParams: string): void {
    if (this.isBox) super.replaceState(state, title, url, queryParams);
    else super.pushState(state, title, url, queryParams);
  }
}
