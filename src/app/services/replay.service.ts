import { Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmEndStreamDialog } from '../components/dialogs/confirm-stream.dialog';
import { VISIBILITY_DIALOG_CONFIG, VisibilityDialog, VisibilityDialogData } from '../components/profile/visibility.dialog';
import { Video } from '../models/video.model';
import { SavedRecording } from './stream.service';
import { VideoService } from './video.service';

/** What happens to the recording once a live or podcast ends: "Who can watch the replay?" */
@Injectable({ providedIn: 'root' })
export class ReplayService {
  constructor(
    private readonly dialog: MatDialog,
    private readonly videos: VideoService,
  ) {}

  /**
   * Asks, and resolves once that's settled. The recording is saved already, so leaving
   * without an answer keeps what it has. `stillHere` false: the page was left meanwhile.
   */
  async ask(saved: SavedRecording | undefined, kind: 'live' | 'podcast', stillHere: () => boolean): Promise<void> {
    const video = saved?.videoId
      ? await firstValueFrom(this.videos.getVideoById(saved.videoId)).catch(() => null)
      : null;
    if (!stillHere()) return;
    if (!video) {
      await this.notice('Nice work.', `We're saving your ${kind}; it'll land on your profile shortly.`);
      return;
    }
    while (stillHere() && (await this.open(video, kind)) === 'delete') {
      if (await this.delete(video, stillHere)) return;
    }
  }

  private open(video: Video, kind: 'live' | 'podcast'): Promise<'delete' | undefined> {
    return firstValueFrom(
      this.dialog
        .open<VisibilityDialog, VisibilityDialogData, 'delete'>(VisibilityDialog, {
          ...VISIBILITY_DIALOG_CONFIG,
          data: { video, replay: { kind } },
        })
        .afterClosed(),
    );
  }

  /** False when they changed their mind, or it didn't work: back to the replay. */
  private async delete(video: Video, stillHere: () => boolean): Promise<boolean> {
    const confirmed = await firstValueFrom(
      this.dialog
        .open(ConfirmEndStreamDialog, {
          data: {
            title: 'Delete Video',
            body: 'Are you sure you want to delete this video? This cannot be undone.',
            confirmBtnText: 'Delete',
            cancelBtnText: 'Cancel',
          },
        })
        .afterClosed(),
    );
    if (!confirmed) return false;
    try {
      await firstValueFrom(this.videos.deleteVideo(video.id), { defaultValue: undefined });
      return true;
    } catch {
      if (stillHere()) await this.notice("Couldn't delete it", 'Your video is still saved. Try again.');
      return false;
    }
  }

  private async notice(title: string, body: string): Promise<void> {
    const ref = this.dialog.open(ConfirmEndStreamDialog, { data: { title, body } });
    const timeout = setTimeout(() => ref.close(), 3000);
    await firstValueFrom(ref.afterClosed());
    clearTimeout(timeout);
  }
}
