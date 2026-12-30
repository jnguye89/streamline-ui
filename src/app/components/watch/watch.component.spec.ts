import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of } from 'rxjs';

import { WatchComponent } from './watch.component';
import { TEST_PROVIDERS } from '../../../testing/test-providers';
import { ChessGameItem } from '../../models/chess/chess-game.model';
import { AgoraWatchService } from '../../services/agora/agora-watch.service';
import { PlayerStateService } from '../../state/player-state.service';
import { VideoService } from '../../services/video.service';
import { DeviceAuthService } from '../../services/device-auth.service';

const HUMAN = 'auth0|human';

function chessItem(overrides: Partial<ChessGameItem> = {}): ChessGameItem {
  return {
    id: 1,
    type: 'chess',
    status: 'active',
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    pgn: '',
    turn: 'white',
    winner: null,
    drawOfferedBy: null,
    createdAt: new Date().toISOString(),
    whiteUser: { auth0UserId: HUMAN, username: 'human' } as never,
    blackUser: { auth0UserId: 'auth0|other', username: 'other' } as never,
    ...overrides,
  } as ChessGameItem;
}

describe('WatchComponent', () => {
  let component: WatchComponent;
  let fixture: ComponentFixture<WatchComponent>;
  let deviceAuthSpy: jasmine.SpyObj<Pick<DeviceAuthService, 'getCurrentUserId' | 'getAccessToken'>>;
  let snackBarSpy: jasmine.SpyObj<Pick<MatSnackBar, 'open'>>;

  beforeEach(async () => {
    deviceAuthSpy = jasmine.createSpyObj('DeviceAuthService', ['getCurrentUserId', 'getAccessToken'], {
      isAuthenticated$: of(false),
    });
    snackBarSpy = jasmine.createSpyObj('MatSnackBar', ['open']);

    await TestBed.configureTestingModule({
      imports: [WatchComponent],
      providers: [
        ...TEST_PROVIDERS,
        { provide: DeviceAuthService, useValue: deviceAuthSpy },
        { provide: MatSnackBar, useValue: snackBarSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(WatchComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // The nav buttons and auto-advance all call next()/previous(), so guarding
  // those two methods covers every path.
  describe('navigation lock during a seated chess game', () => {
    it('blocks next() for a seated player mid-game and shows an error', () => {
      const item = chessItem();
      component.currentItem = item;
      component.playlist = [item];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue(HUMAN);
      const stopProgressPingSpy = spyOn<any>(component, 'stopProgressPing');

      component.next();

      expect(snackBarSpy.open).toHaveBeenCalledTimes(1);
      expect(stopProgressPingSpy).not.toHaveBeenCalled(); // bailed before any real navigation work
      expect(component.currentItem).toBe(item); // unchanged
    });

    it('blocks previous() the same way, for a creator still waiting on an opponent', () => {
      // "Joined but not actively playing" - a 'waiting' game the viewer
      // created is still a seat, not just spectating.
      component.currentItem = chessItem({ status: 'waiting', blackUser: null });
      component.playlist = [component.currentItem];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue(HUMAN);

      component.previous();

      expect(snackBarSpy.open).toHaveBeenCalledTimes(1);
    });

    it('does not block a spectator who is not seated in the game', () => {
      component.currentItem = chessItem();
      component.playlist = [component.currentItem, chessItem({ id: 2 })];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue('auth0|someone-else-entirely');

      component.next();

      expect(snackBarSpy.open).not.toHaveBeenCalled();
    });

    it('does not block once the game has ended (e.g. after resigning)', () => {
      component.currentItem = chessItem({ status: 'resigned', winner: 'black' });
      component.playlist = [component.currentItem];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue(HUMAN);

      component.next();

      expect(snackBarSpy.open).not.toHaveBeenCalled();
    });

    it('does not block navigation away from a non-chess item', () => {
      component.currentItem = { id: 5, type: 'vod' } as never;
      component.playlist = [component.currentItem];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue(HUMAN);

      component.next();

      expect(snackBarSpy.open).not.toHaveBeenCalled();
    });
  });

  describe('[ and ]', () => {
    let next: jasmine.Spy;
    let previous: jasmine.Spy;

    function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    }

    beforeEach(() => {
      const items = [1, 2, 3].map((id) => ({ id, type: 'vod' }));
      component.playlist = items as never;
      component.currentItem = items[0] as never;
      next = spyOn(component, 'next');
      previous = spyOn(component, 'previous');
      spyOnProperty(component, 'canGoBack').and.returnValue(true);
    });

    it('go to the previous and next video, once however long they are held', () => {
      press(']');
      press(']', { repeat: true });
      expect(next).toHaveBeenCalledTimes(1);
      press('[');
      expect(previous).toHaveBeenCalledTimes(1);
    });

    it('do the same as the D-pad, once however long it is held', () => {
      press('g');
      press('g', { repeat: true });
      press('d');
      press('d', { repeat: true });
      expect(next).toHaveBeenCalledTimes(1);
      expect(previous).toHaveBeenCalledTimes(1);
    });

    it('do the same as Page Up and Page Down', () => {
      press('PageDown');
      press('PageUp');
      expect(next).toHaveBeenCalledTimes(1);
      expect(previous).toHaveBeenCalledTimes(1);
    });

    it("do the same as the remote's next and previous, but not behind a dialog", () => {
      let now = 1000;
      spyOn(performance, 'now').and.callFake(() => (now += 1000));
      press('MediaTrackPrevious');
      expect(previous).toHaveBeenCalledTimes(1);
      press('MediaTrackNext');
      expect(next).toHaveBeenCalledTimes(1);
      spyOnProperty(TestBed.inject(MatDialog), 'openDialogs').and.returnValue([{} as never]);
      press('MediaTrackNext');
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('type in a text box, but still switch from the controller', () => {
      const input = fixture.nativeElement.appendChild(document.createElement('input'));
      press(']', {}, input);
      expect(next).not.toHaveBeenCalled();
      press(']', { code: 'Gamepad]' }, input);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('leave the arrows and browser shortcuts alone', () => {
      press('ArrowRight');
      press('ArrowLeft');
      press('[', { metaKey: true });
      expect(next).not.toHaveBeenCalled();
      expect(previous).not.toHaveBeenCalled();
    });
  });

  describe('rewind and fast-forward', () => {
    let video: HTMLVideoElement;
    let time: number;

    function press(key: string, repeat = false): boolean {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    }

    beforeEach(() => {
      time = 1000;
      spyOn(performance, 'now').and.callFake(() => time);
      video = Object.defineProperties(document.createElement('video'), {
        currentTime: { value: 30, writable: true },
        duration: { value: 100 },
      });
      component.playerRef = { nativeElement: video } as never;
      component.currentItem = { id: 1, type: 'vod' } as never;
    });

    it('go back 10 seconds with j and ahead 30 with l', () => {
      press('l');
      expect(video.currentTime).toBe(60);
      press('j');
      expect(video.currentTime).toBe(50);
    });

    it('are also on Left and Right, unless a button is highlighted or there is nothing to skip', () => {
      expect(press('ArrowRight')).toBeTrue();
      expect(video.currentTime).toBe(60);
      expect(press('ArrowLeft')).toBeTrue();
      expect(video.currentTime).toBe(50);
      time += 300;
      press('ArrowRight', true);
      expect(video.currentTime).toBe(60);
      expect(press('ArrowUp')).toBeFalse();

      const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
      fixture.nativeElement.querySelector('button.profile').dispatchEvent(event);
      expect(event.defaultPrevented).toBeFalse();
      component.currentItem = { id: 'poker-demo', type: 'poker-demo' } as never;
      expect(press('ArrowRight')).toBeFalse();
      expect(video.currentTime).toBe(60);
    });

    it('stay within the video', () => {
      video.currentTime = 4;
      press('j');
      expect(video.currentTime).toBe(0);
      video.currentTime = 85;
      press('l');
      expect(video.currentTime).toBe(99);
      video.currentTime = 99.5;
      press('l');
      expect(video.currentTime).toBe(99.5);
    });

    it('keep going in steps of 10, at a steady pace, while held', () => {
      press('l');
      time += 100;
      press('l', true);
      expect(video.currentTime).toBe(60);
      time += 200;
      press('l', true);
      expect(video.currentTime).toBe(70);
    });

    it("use YouTube's player for YouTube videos, once it is ready", () => {
      component.currentItem = { id: 'yt:1', type: 'vod', source: 'YOUTUBE' } as never;
      const internals = component as unknown as { youtubePlayer: unknown };
      internals.youtubePlayer = { destroy: () => {} };
      expect(() => press('l')).not.toThrow();
      const seekTo = jasmine.createSpy('seekTo');
      internals.youtubePlayer = { seekTo, getCurrentTime: () => 20, getDuration: () => 200, destroy: () => {} };
      press('l');
      expect(seekTo).toHaveBeenCalledOnceWith(50, true);
      // Still loading, so it reports the old time.
      press('l');
      expect(seekTo).toHaveBeenCalledWith(80, true);
      time += 6000;
      press('j');
      expect(seekTo).toHaveBeenCalledWith(10, true);
      expect(video.currentTime).toBe(30);
    });

    it('do nothing on a game preview', () => {
      component.currentItem = { id: 'poker-demo', type: 'poker-demo' } as never;
      expect(press('l')).toBeFalse();
      expect(video.currentTime).toBe(30);
    });
  });

  describe('play and pause', () => {
    let video: HTMLVideoElement;
    let paused: boolean;

    function press(key: string, target: Element = document.body, repeat = false): boolean {
      const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    }

    beforeEach(() => {
      paused = false;
      video = document.createElement('video');
      Object.defineProperty(video, 'paused', { get: () => paused });
      spyOn(video, 'pause').and.callFake(() => { paused = true; });
      spyOn(video, 'play').and.callFake(async () => { paused = false; });
      component.playerRef = { nativeElement: video } as never;
      component.currentItem = { id: 1, type: 'vod' } as never;
    });

    it('switch with Y, Space and Enter, once however long they are held', () => {
      for (const key of ['y', ' ', 'Enter']) {
        press(key);
        press(key, document.body, true);
        expect(paused).withContext(key).toBeTrue();
        press(key);
        expect(paused).withContext(key).toBeFalse();
      }
    });

    it('leave Enter and Space to a highlighted button, but not Y', () => {
      const button = fixture.nativeElement.querySelector('button.profile');
      expect(press('Enter', button)).toBeFalse();
      expect(press(' ', button)).toBeFalse();
      expect(paused).toBeFalse();
      press('y', button);
      expect(paused).toBeTrue();
    });

    it("use YouTube's player for YouTube videos", () => {
      component.currentItem = { id: 'yt:1', type: 'vod', source: 'YOUTUBE' } as never;
      let state = 1;
      const player = {
        destroy: () => {},
        getPlayerState: () => state,
        pauseVideo: jasmine.createSpy('pauseVideo'),
        playVideo: jasmine.createSpy('playVideo'),
      };
      (component as unknown as { youtubePlayer: unknown }).youtubePlayer = player;
      press('y');
      expect(player.pauseVideo).toHaveBeenCalledTimes(1);
      state = 2;
      press('y');
      expect(player.playVideo).toHaveBeenCalledTimes(1);
      expect(paused).toBeFalse();
    });

    it('do nothing on a game preview', () => {
      component.currentItem = { id: 'poker-demo', type: 'poker-demo' } as never;
      expect(press('Enter')).toBeFalse();
      expect(paused).toBeFalse();
    });
  });

  describe('volume and mute', () => {
    let video: HTMLVideoElement;
    let store: PlayerStateService;
    let live: jasmine.Spy;

    function press(key: string, repeat = false): void {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
    }

    beforeEach(() => {
      store = TestBed.inject(PlayerStateService);
      spyOn(store, 'setVolume');
      live = spyOn(TestBed.inject(AgoraWatchService), 'setVolume');
      video = document.createElement('video');
      component.playerRef = { nativeElement: video } as never;
      component.volumeLevel = 90;
    });

    it('goes up with r and down with f, within 0 and 100', () => {
      press('r');
      press('r', true);
      press('r', true);
      expect(component.volumeLevel).toBe(100);
      press('f');
      expect(component.volumeLevel).toBe(95);
      expect(video.volume).toBeCloseTo(0.95);
      expect(live).toHaveBeenCalledWith(95);
      expect(store.setVolume).toHaveBeenCalledWith(95);
      component.volumeLevel = 3;
      press('f');
      expect(component.volumeLevel).toBe(0);
    });

    it('mutes and unmutes with u, once however long it is held', () => {
      press('u');
      press('u', true);
      expect(video.muted).toBeTrue();
      expect(live).toHaveBeenCalledWith(0);
      press('u');
      expect(video.muted).toBeFalse();
      expect(live).toHaveBeenCalledWith(90);
    });

    it('turning it up unmutes, turning it down does not', () => {
      press('u');
      press('f');
      expect(video.muted).toBeTrue();
      press('r');
      expect(video.muted).toBeFalse();
    });

    it('stays muted when the next video loads', () => {
      press('u');
      video.muted = false;
      component.onVideoLoaded(video);
      expect(video.muted).toBeTrue();
    });

    it('reaches YouTube videos, and shows the level', () => {
      const player = jasmine.createSpyObj('YT.Player', ['setVolume', 'mute', 'unMute', 'destroy']);
      (component as unknown as { youtubePlayer: unknown }).youtubePlayer = player;
      press('f');
      expect(player.setVolume).toHaveBeenCalledWith(85);
      press('u');
      expect(player.mute).toHaveBeenCalledTimes(1);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.volume').textContent).toContain('Muted');
    });
  });

  it('lets go of its buttons when they fade out, so Enter cannot press a hidden one', () => {
    document.body.appendChild(fixture.nativeElement);
    const button: HTMLElement = fixture.nativeElement.querySelector('.overlay button.profile');
    button.focus();
    expect(document.activeElement).toBe(button);
    component.overlayHidden = true;
    expect(document.activeElement).toBe(document.body);
    component.overlayHidden = false;
  });

  describe('like', () => {
    let addLike: jasmine.Spy;
    const press = (key: string) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    beforeEach(() => {
      addLike = spyOn(fixture.debugElement.injector.get(VideoService), 'addLike').and.returnValue(of(undefined));
    });

    it('happens once with x', () => {
      const item = { id: 1, type: 'vod', likeCount: 4, liked: false };
      component.currentItem = item as never;
      press('x');
      press('x');
      expect(item.liked).toBeTrue();
      expect(item.likeCount).toBe(5);
      expect(addLike).toHaveBeenCalledOnceWith(1);
    });

    it('is not for YouTube videos or game previews', () => {
      component.currentItem = { id: 'yt:1', type: 'vod', source: 'YOUTUBE' } as never;
      press('x');
      component.currentItem = { id: 'poker-demo', type: 'poker-demo' } as never;
      press('x');
      expect(addLike).not.toHaveBeenCalled();
    });
  });

  describe('onChessStateChanged', () => {
    it('updates currentItem and the matching playlist entry in place, unlocking navigation immediately', () => {
      const original = chessItem();
      component.currentItem = original;
      component.playlist = [original];
      component.currentIndex = 0;
      deviceAuthSpy.getCurrentUserId.and.returnValue(HUMAN);

      // Resigning: reaches WatchComponent via ChessGameComponent's own
      // (stateChanged) output, independent of the next 15s chess$ poll.
      const resigned: ChessGameItem = { ...original, status: 'resigned', winner: 'black' };
      component.onChessStateChanged(resigned);

      expect((component.currentItem as ChessGameItem).status).toBe('resigned');
      expect((component.playlist[0] as ChessGameItem).status).toBe('resigned');

      component.next();
      expect(snackBarSpy.open).not.toHaveBeenCalled(); // no longer blocked
    });

    it('ignores a state update for a different game than the one on screen', () => {
      const original = chessItem({ id: 1 });
      component.currentItem = original;
      component.playlist = [original];
      component.currentIndex = 0;

      const other: ChessGameItem = { ...original, id: 999, status: 'resigned' };
      component.onChessStateChanged(other);

      expect((component.currentItem as ChessGameItem).id).toBe(1);
      expect((component.currentItem as ChessGameItem).status).toBe('active');
    });
  });
});
