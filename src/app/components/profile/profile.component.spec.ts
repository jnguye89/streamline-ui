import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { TvModeService } from '../../services/tv-mode.service';
import { ProfileComponent } from './profile.component';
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

  it('has no upload on the TV box, which has no files', () => {
    const upload = () => fixture.nativeElement.querySelector('[data-tile="upload"]');
    component.isAuthenticated$ = of(true) as never;
    fixture.detectChanges();
    expect(upload()).not.toBeNull();
    component.tv = { isBox: true } as TvModeService;
    fixture.detectChanges();
    expect(upload()).toBeNull();
    expect(fixture.nativeElement.querySelectorAll('.tile').length).toBe(4);
  });

  describe('who can watch', () => {
    let video: Video;

    beforeEach(() => {
      spyOn(TestBed.inject(DeviceAuthService), 'getAccessToken').and.returnValue('token');
      video = { id: 7, user: 'me', videoPath: 'a', processedPath: '', visibility: 'free' };
      component.videos = [video];
      fixture.detectChanges();
    });

    const card = () => fixture.nativeElement.querySelector('.card') as HTMLElement;

    it('picking your own video opens who can watch', () => {
      const open = spyOn(component, 'openVisibility');
      card().click();
      expect(open).toHaveBeenCalledWith(video);
    });

    it('a viewer cannot change it and does not see private videos', () => {
      component.userId = 'someone-else';
      component.currentUserSub = 'me';
      const open = spyOn((component as any).dialog, 'open');
      component.openVisibility(video);
      expect(open).not.toHaveBeenCalled();
      video.visibility = 'private';
      expect(component.shownVideos).toEqual([]);
    });
  });
});
