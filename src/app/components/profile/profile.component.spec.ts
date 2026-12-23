import { ComponentFixture, TestBed } from '@angular/core/testing';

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
