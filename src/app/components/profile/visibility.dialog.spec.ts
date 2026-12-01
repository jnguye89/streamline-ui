import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';
import { Video } from '../../models/video.model';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { VideoService } from '../../services/video.service';
import { VisibilityDialog } from './visibility.dialog';

describe('VisibilityDialog', () => {
  let fixture: ComponentFixture<VisibilityDialog>;
  let dialog: VisibilityDialog;
  let video: Video;
  let videos: jasmine.SpyObj<VideoService>;
  let ref: jasmine.SpyObj<MatDialogRef<VisibilityDialog, 'delete'>>;

  function open(extra: Partial<Video> = {}, prices = false) {
    video = { id: 7, user: 'me', videoPath: 'a', processedPath: '', visibility: 'free', ...extra };
    videos = jasmine.createSpyObj<VideoService>('VideoService', ['setVisibility']);
    videos.setVisibility.and.callFake((id, change) => of({ id, ...change }));
    ref = jasmine.createSpyObj<MatDialogRef<VisibilityDialog, 'delete'>>('MatDialogRef', ['close']);
    TestBed.configureTestingModule({
      imports: [VisibilityDialog],
      providers: [
        { provide: VideoService, useValue: videos },
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: { video, prices } },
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
});
