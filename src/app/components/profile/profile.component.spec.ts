import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ProfileComponent } from './profile.component';
import { of, throwError } from 'rxjs';
import { Video } from '../../models/video.model';
import { DeviceAuthService } from '../../services/device-auth.service';
import { TEST_PROVIDERS } from '../../../testing/test-providers';

describe('ProfileComponent', () => {
  let component: ProfileComponent;
  let fixture: ComponentFixture<ProfileComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: TEST_PROVIDERS,
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('says a recording is still saving instead of showing a broken video', () => {
    component.videos = [{ id: 7, user: 'me', videoPath: '', processedPath: '', visibility: 'free', savingSince: '2026-12-01T00:00:00Z' }];
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.card') as HTMLElement;
    expect(card.textContent).toContain('Still saving');
    expect(card.querySelector('video')).toBeNull();
  });

  it('marks enhanced videos, and says how the others are going', () => {
    const video = { user: 'me', videoPath: 'data:,', processedPath: '', visibility: 'free' as const };
    component.videos = [
      { ...video, id: 1, processedPath: 'data:,' },
      { ...video, id: 2, enhancement: 'none' },
      { ...video, id: 3, enhancement: 'running' },
      { ...video, id: 4, enhancement: 'failed' },
    ];
    fixture.detectChanges();
    const marks = [...fixture.nativeElement.querySelectorAll('.card')]
      .map(c => c.querySelector('.chip--enhanced')?.getAttribute('aria-label') ?? null);
    expect(marks).toEqual(['Enhanced', null, 'Enhancing', 'Couldn’t enhance it']);
  });

  describe('who can watch', () => {
    let video: Video;
    let save: jasmine.Spy;

    beforeEach(() => {
      spyOn(TestBed.inject(DeviceAuthService), 'getAccessToken').and.returnValue('token');
      video = { id: 7, user: 'me', videoPath: 'a', processedPath: '', visibility: 'free' };
      component.videos = [video];
      save = spyOn((component as any).videoService, 'setVisibility').and.callFake((id: number, c: object) => of({ id, ...c }));
      fixture.detectChanges();
    });

    const card = () => fixture.nativeElement.querySelector('.card') as HTMLElement;

    it('a key sets its type; the same key again makes it private', () => {
      card().focus();
      component.pressVisibilityKey('subscribers');
      expect(video.visibility).toBe('subscribers');
      expect(component.keyLabel('subscribers')).toBe('Private');
      component.pressVisibilityKey('subscribers');
      expect(video.visibility).toBe('private');
    });

    it('a key does nothing once focus has left the card', () => {
      card().focus();
      card().blur();
      component.pressVisibilityKey('subscribers');
      expect(save).not.toHaveBeenCalled();
    });

    it('rent or buy goes on to the prices and shows them on the card', () => {
      const open = spyOn(component, 'openVisibility');
      card().focus();
      component.pressVisibilityKey('rent_buy');
      fixture.detectChanges();
      expect(open).toHaveBeenCalledWith(video, true);
      expect(card().querySelector('.chip--top')?.textContent).toContain('$2.99 · $9.99');
    });

    it('A on your own video opens who can watch', () => {
      const open = spyOn(component, 'openVisibility');
      card().click();
      expect(open).toHaveBeenCalledWith(video);
    });

    it('leaves the video as it was when saving fails', () => {
      const snack = spyOn((component as any).snack, 'open');
      save.and.returnValue(throwError(() => new Error('offline')));
      component.setVisibility(video, 'private');
      expect(video.visibility).toBe('free');
      expect(snack).toHaveBeenCalled();
    });

    it('a viewer cannot change it and does not see private videos', () => {
      component.userId = 'someone-else';
      component.currentUserSub = 'me';
      component.setVisibility(video, 'private');
      expect(save).not.toHaveBeenCalled();
      video.visibility = 'private';
      expect(component.shownVideos).toEqual([]);
    });
  });
});
