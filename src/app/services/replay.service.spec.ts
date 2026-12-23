import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';
import { ConfirmEndStreamDialog } from '../components/dialogs/confirm-stream.dialog';
import { VisibilityDialog } from '../components/profile/visibility.dialog';
import { ReplayService } from './replay.service';
import { Video } from '../models/video.model';
import { VideoService } from './video.service';

describe('ReplayService', () => {
  const video = { id: 7, visibility: 'free' };
  let service: ReplayService;
  let open: jasmine.Spy;
  let videos: jasmine.SpyObj<VideoService>;
  /** What each dialog closes with, in the order they open. */
  let answers: unknown[];
  const opened = () => open.calls.allArgs().map(([dialog]) => dialog);

  beforeEach(() => {
    answers = [];
    open = jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => of(answers.shift()), close: () => undefined }));
    videos = jasmine.createSpyObj('VideoService', ['getVideoById', 'deleteVideo']);
    videos.getVideoById.and.returnValue(of(video as Video));
    videos.deleteVideo.and.returnValue(of(undefined));
    TestBed.configureTestingModule({
      providers: [{ provide: MatDialog, useValue: { open } }, { provide: VideoService, useValue: videos }],
    });
    service = TestBed.inject(ReplayService);
  });

  it('asks who can watch the saved video', async () => {
    await service.ask({ videoId: 7, filename: 'a.mp4' }, 'podcast', () => true);
    expect(opened()).toEqual([VisibilityDialog]);
    expect(open.calls.mostRecent().args[1].data).toEqual({ video, replay: { kind: 'podcast' } });
  });

  it('only says it is being saved when there is no video to ask about', async () => {
    await service.ask({}, 'live', () => true);
    videos.getVideoById.and.returnValue(throwError(() => new Error('404')));
    await service.ask({ videoId: 7 }, 'live', () => true);
    expect(opened()).toEqual([ConfirmEndStreamDialog, ConfirmEndStreamDialog]);
  });

  it('opens nothing once the page was left', async () => {
    await service.ask({ videoId: 7 }, 'live', () => false);
    expect(open).not.toHaveBeenCalled();
  });

  it('deletes only after asking', async () => {
    answers = ['delete', true];
    await service.ask({ videoId: 7 }, 'live', () => true);
    expect(opened()).toEqual([VisibilityDialog, ConfirmEndStreamDialog]);
    expect(videos.deleteVideo).toHaveBeenCalledOnceWith(7);
  });

  it('goes back to the replay when they keep it', async () => {
    answers = ['delete', false, undefined];
    await service.ask({ videoId: 7 }, 'live', () => true);
    expect(opened()).toEqual([VisibilityDialog, ConfirmEndStreamDialog, VisibilityDialog]);
    expect(videos.deleteVideo).not.toHaveBeenCalled();
  });
});
