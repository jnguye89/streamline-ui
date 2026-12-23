import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';
import { MyChannel } from '../../models/channel.model';
import { Video } from '../../models/video.model';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { VideoService } from '../../services/video.service';
import { ChannelService } from '../../services/channel.service';
import { VisibilityDialog, VisibilityDialogData } from './visibility.dialog';

describe('VisibilityDialog', () => {
  let fixture: ComponentFixture<VisibilityDialog>;
  let dialog: VisibilityDialog;
  let video: Video;
  let videos: jasmine.SpyObj<VideoService>;
  let ref: jasmine.SpyObj<MatDialogRef<VisibilityDialog, 'delete'>>;

  let channels: jasmine.SpyObj<ChannelService>;

  function open(extra: Partial<Video> = {}, prices = false, replay?: VisibilityDialogData['replay']) {
    channels = jasmine.createSpyObj<ChannelService>('ChannelService', ['getMine', 'update']);
    channels.getMine.and.returnValue(of({ videoIds: [1], subscribersOnly: false } as unknown as MyChannel));
    channels.update.and.callFake((change) => of({ subscribersOnly: false, ...change } as unknown as MyChannel));
    video = { id: 7, user: 'me', videoPath: 'a', processedPath: '', visibility: 'free', ...extra };
    videos = jasmine.createSpyObj<VideoService>('VideoService', ['setVisibility', 'getVideoById', 'enhance']);
    videos.setVisibility.and.callFake((id, change) => of({ id, ...change }));
    videos.enhance.and.returnValue(of({ enhancement: 'waiting' as const }));
    ref = jasmine.createSpyObj<MatDialogRef<VisibilityDialog, 'delete'>>('MatDialogRef', ['close']);
    TestBed.configureTestingModule({
      imports: [VisibilityDialog],
      providers: [
        { provide: VideoService, useValue: videos },
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: { video, prices, replay } },
        { provide: ChannelService, useValue: channels },
        {
          provide: GamepadNavigationService,
          useValue: jasmine.createSpyObj('GamepadNavigationService', [
            'clearFocus', 'requestFocus', 'setBackAction', 'setAuxButtonActions', 'clearAuxButtonActions', 'register', 'unregister',
            'setDpadActions', 'clearDpadActions',
          ]),
        },
      ],
    });
    fixture = TestBed.createComponent(VisibilityDialog);
    dialog = fixture.componentInstance;
    fixture.detectChanges();
  }

  const root = () => fixture.nativeElement as HTMLElement;

  it('puts the video (Private) in the middle and the four types around it, marking the current one', () => {
    open({ visibility: 'subscribers' });
    const at = (place: string) => root().querySelector(`.who-card--${place} .who-name`)?.textContent;
    expect([at('up'), at('left'), at('right'), at('down')]).toEqual(['Free', 'SubscribersNOW', 'Free with ads', 'Rent or buy']);
    expect(root().querySelector('.who-video')?.textContent).toContain('Private');
    expect(root().querySelector('[aria-pressed="true"]')?.getAttribute('data-visibility')).toBe('subscribers');
  });

  it('marks the video itself when it is private', () => {
    open({ visibility: 'private' });
    expect(root().querySelector('.who-private')?.textContent).toContain('NOW');
    expect(root().querySelectorAll('.who-now').length).toBe(1);
  });

  it('says how long it is, when it was made and its views', () => {
    open({ createdAt: new Date().toISOString(), viewCount: 1900 });
    dialog.onMetadata(8 * 60 + 4);
    fixture.detectChanges();
    const sub = () => root().querySelector('.who-head p')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(sub()).toBe('8 m · Today · 1.9k views');
    dialog.onMetadata(62 * 60);
    expect(dialog.length).toBe('1 h 2 m');
    dialog.onMetadata(Infinity);
    expect(dialog.length).toBe('1 h 2 m');
  });

  it('shows the prices rent or buy would start with', () => {
    open();
    expect(root().querySelector('.who-card--down .who-sub')?.textContent).toBe('$2.99 · $9.99');
  });

  it('asks the profile to delete, but not from the prices', () => {
    open({ visibility: 'rent_buy', rentPriceCents: 299 }, true);
    dialog.delete();
    expect(ref.close).not.toHaveBeenCalled();
    dialog.back();
    dialog.delete();
    expect(ref.close).toHaveBeenCalledOnceWith('delete');
  });

  it('saves a type and closes', () => {
    open();
    root().querySelector<HTMLElement>('[data-visibility="private"]')!.click();
    expect(videos.setVisibility).toHaveBeenCalledOnceWith(7, { visibility: 'private', rentPriceCents: null, buyPriceCents: null });
    expect(video.visibility).toBe('private');
    expect(ref.close).toHaveBeenCalled();
  });

  it('rent or buy starts at the default prices and goes on to choose them', () => {
    open();
    dialog.choose('rent_buy');
    expect(videos.setVisibility).toHaveBeenCalledOnceWith(7, { visibility: 'rent_buy', rentPriceCents: 299, buyPriceCents: 999 });
    expect(dialog.view).toBe('prices');
    expect(ref.close).not.toHaveBeenCalled();
  });

  it('keeps the prices it had before', () => {
    open({ rentPriceCents: 199, buyPriceCents: null });
    dialog.choose('rent_buy');
    expect(videos.setVisibility).toHaveBeenCalledOnceWith(7, { visibility: 'rent_buy', rentPriceCents: 199, buyPriceCents: null });
  });

  it('picks a price, turns the picked one off, and keeps at least one', () => {
    open({ visibility: 'rent_buy', rentPriceCents: 299, buyPriceCents: 999 }, true);
    dialog.pickPrice('rentPriceCents', 499);
    expect(video.rentPriceCents).toBe(499);
    dialog.pickPrice('rentPriceCents', 499);
    expect(video.rentPriceCents).toBeNull();
    dialog.pickPrice('buyPriceCents', 999);
    expect(video.buyPriceCents).toBe(999);
    expect(dialog.error).toContain('at least one price');
  });

  it('B goes from the prices to the list, then closes', () => {
    open({ visibility: 'rent_buy', rentPriceCents: 299 }, true);
    dialog.back();
    expect(dialog.view).toBe('list');
    dialog.back();
    expect(ref.close).toHaveBeenCalled();
  });

  it('stays open and unchanged when saving fails', () => {
    open();
    videos.setVisibility.and.returnValue(throwError(() => new Error('offline')));
    dialog.choose('private');
    fixture.detectChanges();
    expect(video.visibility).toBe('free');
    expect(ref.close).not.toHaveBeenCalled();
    expect(root().querySelector('.who-error')?.textContent).toContain('Couldn’t save');
  });

  it('X puts it on your channel, and takes it off again', () => {
    open();
    dialog.onMetadata(62);
    dialog.toggleChannel();
    expect(channels.update).toHaveBeenCalledOnceWith({ videoIds: [1, 7], durations: { 7: 62 } });
    fixture.detectChanges();
    expect(root().textContent).toContain('Take off my channel');
    dialog.toggleChannel();
    expect(channels.update.calls.mostRecent().args[0].videoIds).toEqual([1]);
  });

  it('says why a private video can’t go on your channel', () => {
    open({ visibility: 'private' });
    dialog.toggleChannel();
    expect(channels.update).not.toHaveBeenCalled();
    expect(dialog.error).toContain('Private videos');
  });

  describe('enhancing', () => {
    const button = () => root().querySelector<HTMLElement>('.who-enhance');

    it('is offered on any video that can be, not just a replay', () => {
      open();
      expect(button()).toBeNull();
      TestBed.resetTestingModule();
      open({ enhancement: 'none' });
      expect(button()!.textContent).toContain('Enhance video');
    });

    it('starts once, then follows along until it is done', fakeAsync(() => {
      open({ enhancement: 'none' });
      button()!.click();
      button()!.click();
      fixture.detectChanges();
      expect(videos.enhance).toHaveBeenCalledOnceWith(7);
      expect(button()!.textContent).toContain('Waiting');
      expect(button()!.getAttribute('aria-disabled')).toBe('true');

      // Same file, new link: leave what's playing alone.
      videos.getVideoById.and.returnValue(of({ ...video, videoPath: 'data:,new', enhancement: 'running' }));
      tick(5000);
      fixture.detectChanges();
      expect(button()!.textContent).toContain('Enhancing');
      expect(video.videoPath).toBe('a');

      videos.getVideoById.and.returnValue(of({ ...video, processedPath: 'data:,b', enhancement: 'done' }));
      tick(5000);
      fixture.detectChanges();
      expect(button()!.textContent).toContain('Enhanced');
      expect(root().querySelector('video')!.getAttribute('src')).toBe('data:,b#t=0.1');
      tick(20_000);
      expect(videos.getVideoById).toHaveBeenCalledTimes(2);
    }));

    it('can be tried again after it failed', () => {
      open({ enhancement: 'failed' });
      expect(button()!.textContent).toContain('Try again');
      button()!.click();
      expect(videos.enhance).toHaveBeenCalledTimes(1);
      fixture.destroy();
    });

    it('says so when it could not start', () => {
      open({ enhancement: 'none' });
      videos.enhance.and.returnValue(throwError(() => new Error('offline')));
      button()!.click();
      expect(dialog.error).toContain('Couldn’t start');
      expect(dialog.canEnhance).toBeTrue();
    });
  });

  describe('right after a live or podcast', () => {
    const heading = () => root().querySelector('h2')?.textContent;

    it('asks who can watch the replay', () => {
      open({ viewCount: 0 }, false, { kind: 'live' });
      dialog.onMetadata(23 * 60);
      fixture.detectChanges();
      expect(heading()).toBe('Saved as Free. Who can watch the replay?');
      expect(root().querySelector('.who-head p')!.textContent!.replace(/\s+/g, ' ').trim())
        .toBe('Saved live · 23 m · Just now · 0 views');
    });

    it('stays open after picking a type; the picked one closes', () => {
      open({ visibility: 'private' }, false, { kind: 'podcast' });
      dialog.choose('subscribers');
      fixture.detectChanges();
      expect(heading()).toBe('Saved as Subscribers. Who can watch the replay?');
      expect(ref.close).not.toHaveBeenCalled();
      dialog.choose('subscribers');
      expect(ref.close).toHaveBeenCalledOnceWith();
      expect(videos.setVisibility).toHaveBeenCalledTimes(1);
    });

    it('can be answered while it is still saving, and shows the video once it is there', fakeAsync(() => {
      open({ savingSince: '2026-12-01T00:00:00Z', videoPath: '', visibility: 'private', enhancement: 'none' }, false, { kind: 'live' });
      expect(root().querySelector('.who-head p')!.textContent).toContain('Still saving');
      expect(root().querySelector('video')!.hasAttribute('src')).toBeFalse();
      dialog.play();
      expect(dialog.error).toContain('Still saving');

      dialog.choose('subscribers');
      dialog.enhance();
      expect(dialog.enhanceLabel).toContain('once it’s saved');

      // The file arrives; an answer given meanwhile stays.
      videos.getVideoById.and.returnValue(of({ ...video, visibility: 'private', videoPath: 'data:,', savingSince: null, enhancement: 'done' }));
      tick(5000);
      fixture.detectChanges();
      expect(root().querySelector('video')!.getAttribute('src')).toBe('data:,#t=0.1');
      expect(root().querySelector('.who-saving')).toBeNull();
      expect(video.visibility).toBe('subscribers');
      expect(dialog.error).toBeNull();
      tick(20_000);
      expect(videos.getVideoById).toHaveBeenCalledTimes(1);
      fixture.destroy();
    }));

    it('stops looking once closed', fakeAsync(() => {
      open({ savingSince: '2026-12-01T00:00:00Z', videoPath: '' }, false, { kind: 'live' });
      fixture.destroy();
      tick(20_000);
      expect(videos.getVideoById).not.toHaveBeenCalled();
    }));

    it('closing changes nothing', () => {
      open({ visibility: 'private' }, false, { kind: 'podcast' });
      dialog.back();
      expect(videos.setVisibility).not.toHaveBeenCalled();
    });
  });
});
