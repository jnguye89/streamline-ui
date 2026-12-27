import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GamepadKeysService } from '../../services/gamepad-keys.service';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import {
  AudioMixState,
  MediaInputState,
  MediaPreviewState,
} from '../../models/media-input.models';
import { DeviceAuthService } from '../../services/device-auth.service';
import { MediaInputService } from '../../services/media-input.service';
import { RtcStreamService } from '../../services/agora/rtc-stream.service';
import { SeoService } from '../../services/seo.service';
import { StreamService } from '../../services/stream.service';
import { UserService } from '../../services/user.service';
import { AgeService } from '../../services/age.service';
import { BirthdayPromptService } from '../../services/birthday-prompt.service';
import {
  StreamKeyPayload,
  StreamPlatform,
} from '../../models/stream-key.model';
import {
  ChatMessage,
  RecordingSocketService,
} from '../../services/socket/recording.service';
import { AgoraService } from '../../services/agora/agora.service';
import { CallOrchestratorService } from '../../services/agora/call-orchestrator.service';
import { RtcService } from '../../services/agora/rtc.service';
import { RtmService } from '../../services/agora/rtm.service';
import { ReplayService } from '../../services/replay.service';
import { StreamComponent } from './stream.component';

const readyState: MediaInputState = {
  status: 'ready',
  permission: 'granted',
  videoInputs: [
    {
      deviceId: 'video-1',
      groupId: 'video-group',
      kind: 'videoinput',
      displayLabel: 'Webcam',
    },
    {
      deviceId: 'video-2',
      groupId: 'video-group-2',
      kind: 'videoinput',
      displayLabel: 'Second camera',
    },
  ],
  audioInputs: [
    {
      deviceId: 'audio-1',
      groupId: 'audio-group',
      kind: 'audioinput',
      displayLabel: 'Microphone',
    },
  ],
  selection: { videoDeviceId: 'video-1' },
  consoleSelection: {
    overlayVideoDeviceId: 'video-2',
    gameAudioDeviceId: 'audio-1',
    microphoneDeviceId: 'audio-1',
  },
  error: null,
};

const idlePreview: MediaPreviewState = {
  status: 'idle',
  stream: null,
  error: null,
};

/** What calls on the page talk to. */
function callMocks() {
  const rtc = Object.assign(jasmine.createSpyObj('RtcService', ['join', 'leave', 'replaceSource']), {
    remoteUids$: new BehaviorSubject<number[]>([]),
    left$: new Subject<void>(),
  });
  rtc.join.and.resolveTo();
  rtc.leave.and.resolveTo();
  rtc.replaceSource.and.resolveTo();
  const rtm = Object.assign(
    jasmine.createSpyObj('RtmService', ['sendInvite', 'sendAccept', 'sendDecline', 'sendCancel']),
    { incomingInvite$: new Subject<object>(), callSignals$: new Subject<object>() },
  );
  for (const send of ['sendInvite', 'sendAccept', 'sendDecline', 'sendCancel']) rtm[send].and.resolveTo();
  const orchestrator = jasmine.createSpyObj('CallOrchestratorService', ['initForUser', 'ensureSignedIn']);
  orchestrator.initForUser.and.resolveTo();
  return {
    rtc,
    rtm,
    orchestrator,
    providers: [
      { provide: RtcService, useValue: rtc },
      { provide: RtmService, useValue: rtm },
      { provide: CallOrchestratorService, useValue: orchestrator },
      { provide: ReplayService, useValue: { ask: () => Promise.resolve() } },
      { provide: AgoraService, useValue: { createTokens: () => of({ appId: 'app', rtcToken: 't' }) } },
    ],
  };
}

describe('StreamComponent', () => {
  let calls: ReturnType<typeof callMocks>;
  let fixture: ComponentFixture<StreamComponent>;
  let state$: BehaviorSubject<MediaInputState>;
  let preview$: BehaviorSubject<MediaPreviewState>;
  let audioMix$: BehaviorSubject<AudioMixState>;
  let mediaInput: jasmine.SpyObj<MediaInputService>;
  let rtc: jasmine.SpyObj<RtcStreamService>;
  let streamService: jasmine.SpyObj<StreamService>;
  let socket: jasmine.SpyObj<RecordingSocketService>;
  let userService: jasmine.SpyObj<UserService>;
  let chatMessage$: Subject<ChatMessage>;
  let isLive$: BehaviorSubject<boolean>;

  beforeEach(async () => {
    state$ = new BehaviorSubject(readyState);
    preview$ = new BehaviorSubject(idlePreview);
    audioMix$ = new BehaviorSubject<AudioMixState>({
      gameLevel: 0.625,
      gameMuted: false,
      microphoneLevel: 1,
      microphoneMuted: false,
    });
    mediaInput = jasmine.createSpyObj<MediaInputService>(
      'MediaInputService',
      [
        'initialize',
        'selectVideo',
        'selectOverlayVideo',
        'setGameMuted',
        'setMicrophoneMuted',
        'swapSources',
        'resumeAudioContext',
        'startPreview',
        'refreshPrimaryVideo',
        'commitPrimaryVideoRefresh',
        'refreshOverlayVideo',
        'refreshAudioSources',
        'stopPreview',
      ],
      {
        state$: state$.asObservable(),
        preview$: preview$.asObservable(),
        audioMix$: audioMix$.asObservable(),
        audioMeter$: of({ game: 0, microphone: 0, output: 0 }),
        snapshot: readyState,
        previewSnapshot: idlePreview,
        audioMixSnapshot: audioMix$.value,
      },
    );
    mediaInput.initialize.and.resolveTo();
    mediaInput.startPreview.and.resolveTo(null);

    const auth = {
      isAuthenticated$: new BehaviorSubject(true),
      user$: new BehaviorSubject({ sub: 'auth0|viewer' }),
    };
    isLive$ = new BehaviorSubject(false);
    rtc = jasmine.createSpyObj<RtcStreamService>(
      'RtcStreamService',
      [
        'join',
        'startPublish',
        'replacePublishedVideo',
        'syncPublishedAudio',
        'stopPublish',
        'leave',
      ],
      { isLive$, isPaused$: new BehaviorSubject(false) },
    );
    rtc.join.and.resolveTo();
    rtc.syncPublishedAudio.and.resolveTo();
    rtc.stopPublish.and.resolveTo();
    rtc.leave.and.resolveTo();
    streamService = jasmine.createSpyObj<StreamService>('StreamService', [
      'ensureReady',
      'start',
      'stop',
    ]);
    streamService.ensureReady.and.returnValue(
      of({
        appId: 'app',
        rtcToken: 'token',
        rtmToken: 'rtm-token',
        channelName: 'channel',
        expireAt: Date.now() + 60_000,
        agoraUid: 42,
      }),
    );
    streamService.stop.and.resolveTo({ filename: '' });
    streamService.start.and.resolveTo({ ok: true, multistream: [] });
    userService = jasmine.createSpyObj<UserService>('UserService', [
      'getStreamKeys',
      'setStreamKeyEnabled',
      'getAgoraUser',
    ]);
    userService.getAgoraUser.and.callFake((id) =>
      of({ auth0UserId: 'a', username: `user${id}`, agoraUserId: Number(id) }),
    );
    calls = callMocks();
    userService.setStreamKeyEnabled.and.returnValue(of({} as StreamKeyPayload));
    userService.getStreamKeys.and.returnValue(
      of([{ platform: StreamPlatform.TWITCH, streamKey: 'live_123' }]),
    );
    chatMessage$ = new Subject<ChatMessage>();
    socket = jasmine.createSpyObj<RecordingSocketService>(
      'RecordingSocketService',
      ['connect', 'joinRoom', 'leaveRoom', 'sendChat'],
      { chatMessage$ },
    );

    await TestBed.configureTestingModule({
      imports: [StreamComponent],
      providers: [
        ...calls.providers,
        { provide: DeviceAuthService, useValue: auth },
        { provide: MediaInputService, useValue: mediaInput },
        { provide: RtcStreamService, useValue: rtc },
        { provide: StreamService, useValue: streamService },
        { provide: RecordingSocketService, useValue: socket },
        { provide: SeoService, useValue: { setTags: () => undefined } },
        {
          provide: Router,
          useValue: { url: '/stream', getCurrentNavigation: () => null, navigate: () => Promise.resolve(true) },
        },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open'), openDialogs: [] } },
        { provide: UserService, useValue: userService },
        // Going live checks age first; these tests are about an adult user.
        {
          provide: AgeService,
          useValue: { getMe: () => Promise.resolve({ birthDate: '1990-01-01' }), ageOf: () => 36 },
        },
        { provide: BirthdayPromptService, useValue: { ensureBirthDate: (d: string) => Promise.resolve(d) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(StreamComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    state$.complete();
    preview$.complete();
    audioMix$.complete();
    chatMessage$.complete();
  });

  it('asks before leaving a live or a call', async () => {
    const page = fixture.componentInstance;
    const stop = spyOn(page, 'stopWebcam').and.resolveTo();
    const open = TestBed.inject(MatDialog).open as jasmine.Spy;
    expect(await page.canLeave()).toBeTrue();
    expect(open).not.toHaveBeenCalled();

    isLive$.next(true);
    open.and.returnValue({ afterClosed: () => of(undefined) });
    expect(await page.canLeave()).toBeFalse();
    expect(stop).not.toHaveBeenCalled();
    open.and.returnValue({ afterClosed: () => of(true) });
    expect(await page.canLeave()).toBeTrue();
    expect(stop).toHaveBeenCalledOnceWith(false);

    isLive$.next(false);
    spyOnProperty(page.call, 'active').and.returnValue(true);
    open.and.returnValue({ afterClosed: () => of(false) });
    expect(await page.canLeave()).toBeFalse();
  });

  it('asks before ending a live', async () => {
    const page = fixture.componentInstance;
    const stop = spyOn(page, 'stopWebcam').and.resolveTo();
    const open = TestBed.inject(MatDialog).open as jasmine.Spy;
    isLive$.next(true);
    open.and.returnValue({ afterClosed: () => of(false) });
    page.askToEnd();
    await new Promise((resolve) => setTimeout(resolve));
    expect(stop).not.toHaveBeenCalled();
    open.and.returnValue({ afterClosed: () => of(true) });
    page.askToEnd();
    await new Promise((resolve) => setTimeout(resolve));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  describe('live bar shortcuts', () => {
    function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body): void {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    }

    it('mute the mic with [ and the screen audio with ], once per press', () => {
      press('[');
      press('[', { repeat: true });
      expect(mediaInput.setMicrophoneMuted).toHaveBeenCalledOnceWith(true);
      press(']');
      expect(mediaInput.setGameMuted).toHaveBeenCalledOnceWith(true);
    });

    it('swap with x only while both pictures show', () => {
      const page = fixture.componentInstance;
      const swap = spyOn(page, 'swapSources').and.resolveTo();
      page.displayMode = 'webcam';
      press('x');
      expect(swap).not.toHaveBeenCalled();
      page.displayMode = 'screen-cam';
      page.isApplyingInputs = true;
      press('x');
      expect(swap).not.toHaveBeenCalled();
      page.isApplyingInputs = false;
      press('x');
      expect(swap).toHaveBeenCalledTimes(1);
    });

    it('go to the next layout with y, skipping what has no device', () => {
      const page = fixture.componentInstance;
      const webcam = spyOn(page, 'selectWebcamMode').and.resolveTo();
      const screen = spyOn(page, 'selectScreenMode').and.resolveTo();
      page.webcamDeviceId = 'video-1';
      page.screenDeviceId = 'video-2';
      page.displayMode = 'webcam';
      press('y');
      expect(screen).toHaveBeenCalledTimes(1);
      page.displayMode = 'screen-cam';
      press('y');
      expect(webcam).toHaveBeenCalledTimes(1);
      page.displayMode = 'webcam';
      page.screenDeviceId = '';
      press('y');
      expect(screen).toHaveBeenCalledTimes(1);
      expect(webcam).toHaveBeenCalledTimes(1);
    });

    it('are typed in a text box, but work from the controller; under a dialog only muting does', () => {
      const input = fixture.nativeElement.appendChild(document.createElement('input'));
      press('[', {}, input);
      expect(mediaInput.setMicrophoneMuted).not.toHaveBeenCalled();
      press('[', { code: 'Gamepad[' }, input);
      expect(mediaInput.setMicrophoneMuted).toHaveBeenCalledTimes(1);
      const dialogs = TestBed.inject(MatDialog).openDialogs as unknown[];
      const page = fixture.componentInstance;
      const swap = spyOn(page, 'swapSources').and.resolveTo();
      page.displayMode = 'screen-cam';
      dialogs.push({});
      press('[');
      press('x');
      dialogs.pop();
      expect(mediaInput.setMicrophoneMuted).toHaveBeenCalledTimes(2);
      expect(swap).not.toHaveBeenCalled();
    });

    it('shows LB and RB on the Mute buttons, only with a controller', () => {
      const labels = () =>
        Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.cam-audio .cam-kbd')).map((el) => el.textContent);
      fixture.detectChanges();
      expect(labels()).toEqual(['Mute', 'Mute']);
      TestBed.inject(GamepadKeysService).connected.set(true);
      fixture.detectChanges();
      expect(labels()).toEqual(['LBMute', 'RBMute']);
      const hints = (group: string) => fixture.nativeElement.querySelector(`${group} > .cam-btn-hint`)?.textContent;
      expect(hints('.mode-group')).toBe('Y');
      expect(hints('.cam-swap')).toBe('X');
    });

    it('B leaves the page, but never a live', () => {
      const escape = () => {
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(escape()).toBeFalse();
      isLive$.next(true);
      expect(escape()).toBeTrue();
    });
  });

  it('joins chat without making it part of critical media setup', () => {
    expect(socket.connect).toHaveBeenCalled();
    expect(socket.joinRoom).toHaveBeenCalledWith(
      fixture.componentInstance.channelName!,
    );

    chatMessage$.next({
      userId: 'viewer-1',
      username: 'Viewer',
      text: 'hello',
      roomId: fixture.componentInstance.channelName!,
      ts: 1,
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.chat-message').textContent)
      .toContain('hello');
  });

  it('joins Agora with the UID returned by stream readiness', () => {
    expect(streamService.ensureReady).toHaveBeenCalled();
    expect(rtc.join).toHaveBeenCalledWith(
      'app',
      jasmine.any(String),
      'token',
      42,
    );
  });

  it('defaults to Screen + cam and remembers each role\'s device id', () => {
    expect(fixture.componentInstance.displayMode).toBe('screen-cam');
    expect(fixture.componentInstance.screenDeviceId).toBe('video-1');
    expect(fixture.componentInstance.webcamDeviceId).toBe('video-2');

    const active = fixture.nativeElement.querySelector('.mode-btn--active');
    expect(active.textContent).toContain('Screen + cam');
  });

  it('switches to webcam-only and disables the screen source', async () => {
    const webcamButton = fixture.nativeElement.querySelector(
      '[aria-label="Show webcam only"]',
    ) as HTMLButtonElement;

    webcamButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mediaInput.selectVideo).toHaveBeenCalledWith('video-2');
    expect(mediaInput.selectOverlayVideo).toHaveBeenCalledWith(null);
    expect(fixture.componentInstance.displayMode).toBe('webcam');
  });

  it('switches to screen-only and disables the webcam source', async () => {
    const screenButton = fixture.nativeElement.querySelector(
      '[aria-label="Show screen only"]',
    ) as HTMLButtonElement;

    screenButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mediaInput.selectVideo).toHaveBeenCalledWith('video-1');
    expect(mediaInput.selectOverlayVideo).toHaveBeenCalledWith(null);
    expect(fixture.componentInstance.displayMode).toBe('screen');
  });

  it('restores both sources when switching back to Screen + cam', async () => {
    await fixture.componentInstance.selectWebcamMode();
    mediaInput.selectVideo.calls.reset();
    mediaInput.selectOverlayVideo.calls.reset();

    const screenCamButton = fixture.nativeElement.querySelector(
      '[aria-label="Show screen and webcam"]',
    ) as HTMLButtonElement;
    screenCamButton.click();
    await fixture.whenStable();

    // Screen + cam is webcam-forward: the webcam (video-2) is the main
    // picture and the screen (video-1) is the overlay.
    expect(mediaInput.selectVideo).toHaveBeenCalledWith('video-2');
    expect(mediaInput.selectOverlayVideo).toHaveBeenCalledWith('video-1');
    expect(fixture.componentInstance.displayMode).toBe('screen-cam');
  });

  it('swaps which source is primary only while Screen + cam is active', async () => {
    const swap = fixture.nativeElement.querySelector(
      '[aria-label="Swap main display and facecam"]',
    ) as HTMLButtonElement;
    expect(swap).not.toBeNull();

    swap.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(mediaInput.swapSources).toHaveBeenCalled();

    await fixture.componentInstance.selectWebcamMode();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        '[aria-label="Swap main display and facecam"]',
      ),
    ).toBeNull();
  });

  it('mutes and unmutes the microphone from its button', () => {
    const mic = fixture.nativeElement.querySelector(
      '[aria-label="Mute microphone"]',
    ) as HTMLButtonElement;

    mic.click();
    expect(mediaInput.setMicrophoneMuted).toHaveBeenCalledWith(true);

    audioMix$.next({ ...audioMix$.value, microphoneMuted: true });
    fixture.detectChanges();

    const unmute = fixture.nativeElement.querySelector(
      '[aria-label="Unmute microphone"]',
    ) as HTMLButtonElement;
    expect(unmute).not.toBeNull();
    expect(unmute.classList).toContain('audio-toggle--muted');
  });

  it('mutes and unmutes screen audio from its button', () => {
    const screenAudio = fixture.nativeElement.querySelector(
      '[aria-label="Mute screen audio"]',
    ) as HTMLButtonElement;

    screenAudio.click();
    expect(mediaInput.setGameMuted).toHaveBeenCalledWith(true);

    audioMix$.next({ ...audioMix$.value, gameMuted: true });
    fixture.detectChanges();

    const unmute = fixture.nativeElement.querySelector(
      '[aria-label="Unmute screen audio"]',
    ) as HTMLButtonElement;
    expect(unmute).not.toBeNull();
    expect(unmute.classList).toContain('audio-toggle--muted');
  });

  it('serializes complete input changes so their capture steps cannot interleave', async () => {
    // Setup already picked the overlay once (webcam-forward default); only
    // count the calls this test makes.
    mediaInput.selectOverlayVideo.calls.reset();
    let resolveVideo!: (stream: MediaStream | null) => void;
    mediaInput.refreshPrimaryVideo.and.returnValue(
      new Promise<MediaStream | null>((resolve) => {
        resolveVideo = resolve;
      }),
    );

    const videoChange = fixture.componentInstance.selectVideo('video-2');
    const overlayChange = fixture.componentInstance.selectOverlayVideo('video-1');
    await Promise.resolve();

    expect(mediaInput.selectOverlayVideo).not.toHaveBeenCalled();
    resolveVideo(null);
    await videoChange;
    await overlayChange;

    expect(mediaInput.selectOverlayVideo).toHaveBeenCalledWith('video-1');
  });

  it('turns input replacement failures into a recoverable UI state', async () => {
    mediaInput.refreshOverlayVideo.and.rejectWith(
      new DOMException('Device is busy', 'NotReadableError'),
    );

    await fixture.componentInstance.selectOverlayVideo('video-1');
    fixture.detectChanges();

    expect(mediaInput.stopPreview).toHaveBeenCalled();
    expect(fixture.componentInstance.workflowError).toContain(
      'could not be applied',
    );
    expect(fixture.nativeElement.textContent).toContain(
      'Review the available devices and retry',
    );
  });

  it('allows the complete workflow to retry after initialization fails', async () => {
    streamService.ensureReady.and.returnValue(
      throwError(() => new Error('backend unavailable')),
    );

    await fixture.componentInstance.init();
    fixture.detectChanges();

    expect(fixture.componentInstance.channelName).toBeUndefined();
    const retry = [...fixture.nativeElement.querySelectorAll('button')].find(
      (button: HTMLButtonElement) => button.textContent?.includes('Retry setup'),
    ) as HTMLButtonElement;
    expect(retry).toBeDefined();

    streamService.ensureReady.and.returnValue(
      of({
        appId: 'app',
        rtcToken: 'token',
        rtmToken: 'rtm-token',
        channelName: 'channel',
        expireAt: Date.now() + 60_000,
        agoraUid: 42,
      }),
    );
    retry.click();
    await fixture.whenStable();

    expect(fixture.componentInstance.isReady).toBeTrue();
    expect(rtc.join).toHaveBeenCalled();
  });

  it('shows loading and recoverable error states', () => {
    state$.next({
      ...readyState,
      status: 'loading',
      permission: 'requesting',
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]')).not.toBeNull();

    state$.next({
      ...readyState,
      status: 'error',
      videoInputs: [],
      audioInputs: [],
      selection: { videoDeviceId: null },
      error: {
        code: 'permission-denied',
        message: 'Allow camera and microphone access.',
        recoverable: true,
      },
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain(
      'Allow camera and microphone access.',
    );
    expect(
      fixture.nativeElement.querySelector('button[mat-flat-button]'),
    ).not.toBeNull();
  });

  it('shows safe preview errors and retries without reloading', async () => {
    preview$.next({
      status: 'error',
      stream: null,
      error: {
        code: 'device-busy',
        message:
          'The selected input is busy or could not be started. Close other apps using it and retry.',
        recoverable: true,
      },
    });
    fixture.detectChanges();

    const alert = fixture.nativeElement.querySelector(
      '.status-message.error',
    ) as HTMLElement;
    const retry = [...fixture.nativeElement.querySelectorAll('button')].find(
      (button: HTMLButtonElement) => button.textContent?.includes('Retry inputs'),
    ) as HTMLButtonElement;
    expect(alert.textContent).toContain('selected input is busy');
    expect(retry).toBeDefined();

    retry.click();
    await fixture.whenStable();

    expect(mediaInput.initialize).toHaveBeenCalledTimes(2);
    expect(mediaInput.startPreview).toHaveBeenCalled();
  });

  describe('ending a live', () => {
    let ask: jasmine.Spy;
    let done: () => void;

    beforeEach(() => {
      ask = spyOn(TestBed.inject(ReplayService), 'ask').and.returnValue(new Promise((resolve) => (done = resolve)));
      mediaInput.startPreview.and.resolveTo(null);
    });

    it('asks who can watch the replay, and starts nothing new until that is done', async () => {
      const page = fixture.componentInstance;
      streamService.stop.and.resolveTo({ filename: 'a.mp4', videoId: 7 });
      const ended = page.stopWebcam();
      for (let i = 0; i < 5 && !ask.calls.any(); i++) await new Promise((resolve) => setTimeout(resolve));
      expect(ask.calls.mostRecent().args.slice(0, 2)).toEqual([{ filename: 'a.mp4', videoId: 7 }, 'live']);
      expect(page.canGoLive).toBeFalse();
      await page.resumeWebcam();
      expect(streamService.start).not.toHaveBeenCalled();
      done();
      await ended;
      expect(page.isWrappingUp).toBeFalse();
    });

    it('does not ask when the live could not be ended', async () => {
      streamService.stop.and.rejectWith(new Error('offline'));
      await fixture.componentInstance.stopWebcam();
      expect(ask).not.toHaveBeenCalled();
      expect(fixture.componentInstance.isWrappingUp).toBeFalse();
    });
  });

  it('stops the backend even when Agora unpublish fails', async () => {
    rtc.stopPublish.and.rejectWith(new Error('Agora unavailable'));

    await fixture.componentInstance.stopWebcam(false);

    expect(streamService.stop).toHaveBeenCalledWith(
      fixture.componentInstance.channelName,
    );
    expect(fixture.componentInstance.workflowError).toContain(
      'shutdown steps failed',
    );
    expect(mediaInput.startPreview).toHaveBeenCalled();
  });

  it('restores the selected-source preview after stopping publication', async () => {
    const restoredPreview = new MediaStream();
    spyOn(
      fixture.componentInstance.videoElement.nativeElement,
      'play',
    ).and.resolveTo();
    mediaInput.startPreview.calls.reset();
    mediaInput.startPreview.and.resolveTo(restoredPreview);

    await fixture.componentInstance.stopWebcam(false);

    expect(rtc.stopPublish).toHaveBeenCalled();
    expect(streamService.stop).toHaveBeenCalled();
    expect(mediaInput.startPreview).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.workflowError).toBeNull();
  });

  it('stops the backend when live replacement clears the Agora live flag', async () => {
    isLive$.next(true);
    mediaInput.refreshPrimaryVideo.and.resolveTo({} as MediaStream);
    rtc.replacePublishedVideo.and.callFake(async () => {
      isLive$.next(false);
      throw new Error('replacement failed');
    });

    await fixture.componentInstance.selectVideo('video-2');

    expect(streamService.stop).toHaveBeenCalledWith(
      fixture.componentInstance.channelName,
    );
    expect(fixture.componentInstance.workflowError).toContain(
      'could not be applied',
    );
  });

  describe('restream targets', () => {
    const twitchKey: StreamKeyPayload = {
      platform: StreamPlatform.TWITCH,
      streamKey: 'live_123',
    };
    const kickKey: StreamKeyPayload = {
      platform: StreamPlatform.KICK,
      streamKey: 'sk_abc',
      streamUrl: 'rtmps://x.global-contribute.live-video.net:443/app',
    };

    function toggle(platform: StreamPlatform): HTMLButtonElement | null {
      return fixture.nativeElement.querySelector(
        `.restream-toggle--${platform}`,
      );
    }

    function target(platform: StreamPlatform) {
      return fixture.componentInstance.restreamTargets.find(
        (candidate) => candidate.platform === platform,
      )!;
    }

    function state(platform: StreamPlatform) {
      return fixture.componentInstance.restreamState(target(platform));
    }

    async function reloadKeys(keys: StreamKeyPayload[]): Promise<void> {
      userService.getStreamKeys.and.returnValue(of(keys));
      await fixture.componentInstance.init();
      fixture.detectChanges();
    }

    async function goLive(): Promise<void> {
      spyOn(
        fixture.componentInstance.videoElement.nativeElement,
        'play',
      ).and.resolveTo();
      mediaInput.startPreview.and.resolveTo(new MediaStream());
      rtc.startPublish.and.callFake(async () => isLive$.next(true));
      await fixture.componentInstance.resumeWebcam();
      fixture.detectChanges();
    }

    it('shows a lettered circle per platform, on by default once its key is saved', () => {
      expect(toggle(StreamPlatform.TWITCH)?.textContent?.trim()).toBe('T');
      expect(toggle(StreamPlatform.YOUTUBE)?.textContent?.trim()).toBe('Y');
      expect(toggle(StreamPlatform.KICK)?.textContent?.trim()).toBe('K');
      expect(toggle(StreamPlatform.RUMBLE)).toBeNull();
      expect(toggle(StreamPlatform.TWITCH)?.disabled).toBeFalse();
      expect(toggle(StreamPlatform.TWITCH)?.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(toggle(StreamPlatform.TWITCH)?.classList).toContain(
        'restream-toggle--on',
      );
      // Only a Twitch key is saved in the default setup.
      expect(toggle(StreamPlatform.YOUTUBE)?.disabled).toBeTrue();
      expect(toggle(StreamPlatform.KICK)?.disabled).toBeTrue();
      expect(state(StreamPlatform.KICK)).toBe('unavailable');
      expect(fixture.componentInstance.selectedRestreams).toEqual([
        StreamPlatform.TWITCH,
      ]);
    });

    it('disables every circle when no keys are saved', async () => {
      await reloadKeys([]);

      expect(toggle(StreamPlatform.TWITCH)?.disabled).toBeTrue();
      expect(toggle(StreamPlatform.TWITCH)?.getAttribute('aria-pressed')).toBe(
        'false',
      );
      expect(fixture.componentInstance.selectedRestreams).toEqual([]);
    });

    it('treats a failed key lookup as no keys', async () => {
      userService.getStreamKeys.and.returnValue(
        throwError(() => new Error('offline')),
      );
      await fixture.componentInstance.init();

      expect(fixture.componentInstance.selectedRestreams).toEqual([]);
    });

    it('offers YouTube with just a key, like Twitch', async () => {
      await reloadKeys([
        { platform: StreamPlatform.YOUTUBE, streamKey: 'abcd-1234' },
      ]);

      expect(toggle(StreamPlatform.YOUTUBE)?.disabled).toBeFalse();
      expect(toggle(StreamPlatform.YOUTUBE)?.classList).toContain(
        'restream-toggle--on',
      );
      expect(fixture.componentInstance.selectedRestreams).toEqual([
        StreamPlatform.YOUTUBE,
      ]);
    });

    it('needs both a key and an ingest URL before offering Kick', async () => {
      await reloadKeys([{ platform: StreamPlatform.KICK, streamKey: 'sk_abc' }]);
      expect(toggle(StreamPlatform.KICK)?.disabled).toBeTrue();

      await reloadKeys([kickKey]);
      expect(toggle(StreamPlatform.KICK)?.disabled).toBeFalse();
      expect(toggle(StreamPlatform.KICK)?.classList).toContain(
        'restream-toggle--on',
      );
      expect(fixture.componentInstance.selectedRestreams).toEqual([
        StreamPlatform.KICK,
      ]);
    });

    it('starts with a platform off when its saved key is switched off', async () => {
      await reloadKeys([{ ...twitchKey, enabled: false }, kickKey]);

      expect(state(StreamPlatform.TWITCH)).toBe('off');
      expect(state(StreamPlatform.KICK)).toBe('on');
      expect(fixture.componentInstance.selectedRestreams).toEqual([
        StreamPlatform.KICK,
      ]);
    });

    it('saves a switch to the account, and puts it back if that fails', async () => {
      await reloadKeys([twitchKey]);

      fixture.componentInstance.toggleRestream(target(StreamPlatform.TWITCH));
      expect(userService.setStreamKeyEnabled).toHaveBeenCalledWith(
        StreamPlatform.TWITCH,
        false,
      );
      expect(state(StreamPlatform.TWITCH)).toBe('off');

      userService.setStreamKeyEnabled.and.returnValue(
        throwError(() => new Error('offline')),
      );
      fixture.componentInstance.toggleRestream(target(StreamPlatform.TWITCH));
      expect(state(StreamPlatform.TWITCH)).toBe('off');
      expect(fixture.componentInstance.multistreamError).toContain(
        "Couldn't switch Twitch on",
      );
    });

    it('restreams to every highlighted platform when going live', async () => {
      await reloadKeys([twitchKey, kickKey]);
      streamService.start.and.resolveTo({
        ok: true,
        multistream: [
          { platform: StreamPlatform.TWITCH, status: 'active' },
          { platform: StreamPlatform.KICK, status: 'active' },
        ],
      });

      await goLive();

      expect(streamService.start).toHaveBeenCalledWith(
        fixture.componentInstance.channelName!,
        undefined,
        true,
        [StreamPlatform.TWITCH, StreamPlatform.KICK],
        { visibility: 'free', rentPriceCents: null, buyPriceCents: null },
      );
      expect(state(StreamPlatform.TWITCH)).toBe('live');
      expect(state(StreamPlatform.KICK)).toBe('live');
      expect(toggle(StreamPlatform.KICK)?.classList).toContain(
        'restream-toggle--on',
      );
    });

    it('locks the circles once live', async () => {
      await goLive();

      expect(toggle(StreamPlatform.TWITCH)?.disabled).toBeTrue();
      fixture.componentInstance.toggleRestream(target(StreamPlatform.TWITCH));
      expect(fixture.componentInstance.selectedRestreams).toEqual([
        StreamPlatform.TWITCH,
      ]);
    });

    it('skips a platform switched off before going live', async () => {
      await reloadKeys([twitchKey, kickKey]);
      toggle(StreamPlatform.KICK)!.click();
      fixture.detectChanges();
      expect(toggle(StreamPlatform.KICK)?.getAttribute('aria-pressed')).toBe(
        'false',
      );
      expect(toggle(StreamPlatform.KICK)?.classList).not.toContain(
        'restream-toggle--on',
      );

      await goLive();

      expect(streamService.start).toHaveBeenCalledWith(
        fixture.componentInstance.channelName!,
        undefined,
        true,
        [StreamPlatform.TWITCH],
        { visibility: 'free', rentPriceCents: null, buyPriceCents: null },
      );
      expect(state(StreamPlatform.KICK)).toBe('off');
    });

    describe('who can watch', () => {
      const box = () => fixture.nativeElement.querySelector('.cam-box') as HTMLElement;
      const press = (label: string) => {
        const button = Array.from(box().querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
        )!;
        button.click();
        fixture.detectChanges();
      };
      const on = () =>
        Array.from(box().querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent?.trim());

      const highlight = (title: string) => {
        const button = Array.from(
          fixture.nativeElement.querySelectorAll('.cam-action') as NodeListOf<HTMLElement>,
        ).find((b) => b.querySelector('.cam-action__title')?.textContent?.trim() === title)!;
        button.dispatchEvent(new Event('focus'));
        fixture.detectChanges();
        return button;
      };

      it('offers When and the four types, starting on Now and Free', () => {
        const names = Array.from(box().querySelectorAll('.who-opt')).map((b) => b.textContent?.trim());
        expect(names).toEqual(['Free', 'Free with ads', 'Subscribers', 'Rent or buy']);
        expect(on()).toEqual(['Now', 'Free']);
        expect(box().textContent).toContain('Public by default');
        expect(box().textContent).toContain('When');
      });

      it('shows When and Who can watch only for Go live', () => {
        highlight('Podcast');
        expect(box().textContent).toContain('Private by default.');
        expect(box().textContent).toContain('you choose who can watch after');
        const bar = fixture.nativeElement.querySelector('.cam-bar') as HTMLElement;
        expect(bar.querySelector('.cam-private')?.textContent).toContain('On');
        expect(bar.querySelector('.cam-circle--on')).toBeNull();
        expect(box().querySelector('.cam-row')).toBeNull();

        highlight('Call');
        expect(box().textContent).toContain('Only you and the people you call. Not saved');
        expect(box().querySelector('.cam-row')).toBeNull();

        highlight('Go live');
        expect(box().querySelectorAll('.cam-row').length).toBe(2);
        expect(bar.querySelector('.cam-private')?.textContent).toContain('Off');
        expect(bar.querySelectorAll('.cam-circle--on').length).toBe(2);
        expect(fixture.nativeElement.querySelectorAll('.cam-box').length).toBe(1);
      });

      it('Podcast starts recording on its own page and never goes live', () => {
        const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
        highlight('Podcast').click();
        expect(navigate).toHaveBeenCalledOnceWith(['/podcast'], { state: { startRecording: true } });
        expect(rtc.startPublish).not.toHaveBeenCalled();
        expect(streamService.start).not.toHaveBeenCalled();
      });

      it('focuses Go live first', () => {
        const goLiveButton = fixture.nativeElement.querySelector('.cam-action--live');
        expect(document.activeElement).toBe(goLiveButton);
        expect(goLiveButton.disabled).toBeFalse();
      });

      it('does nothing on Go live until the page is ready', () => {
        fixture.componentInstance.isReady = false;
        fixture.detectChanges();
        const button = highlight('Go live');
        expect(button.getAttribute('aria-disabled')).toBe('true');
        button.click();
        expect(rtc.startPublish).not.toHaveBeenCalled();
      });

      describe('calls', () => {
        const maya = { auth0UserId: 'm', username: 'maya.k', agoraUserId: 9 };
        const settle = async () => {
          for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
          fixture.detectChanges();
        };
        const text = () => fixture.nativeElement.textContent as string;
        let open: jasmine.Spy;

        beforeEach(() => {
          open = TestBed.inject(MatDialog).open as jasmine.Spy;
          mediaInput.startPreview.and.resolveTo(new MediaStream());
          spyOn(fixture.componentInstance.videoElement.nativeElement, 'play').and.resolveTo();
        });

        async function callMaya() {
          open.and.returnValue({ afterClosed: () => of({ user: maya, myUid: 42 }) });
          highlight('Call').click();
          await settle();
        }

        it('stays on the page, asks who, and rings them in a private channel', async () => {
          const navigate = spyOn(TestBed.inject(Router), 'navigate');
          await callMaya();
          expect(navigate).not.toHaveBeenCalled();
          const channel = calls.rtc.join.calls.mostRecent().args[1];
          expect(channel).toMatch(/^call_/);
          expect(calls.rtm.sendInvite).toHaveBeenCalledOnceWith(['9'], channel, 'video');
          expect(calls.rtc.join).toHaveBeenCalledBefore(calls.rtm.sendInvite);
          expect(text()).toContain('Private call · not saved');
          expect(text()).toContain('Invite people · 1');
        });

        it('is never live, published or recorded', async () => {
          await callMaya();
          fixture.componentInstance.goLive();
          await fixture.componentInstance.resumeWebcam();
          expect(rtc.startPublish).not.toHaveBeenCalled();
          expect(streamService.start).not.toHaveBeenCalled();
          expect(fixture.nativeElement.querySelector('.cam-circle--on')).toBeNull();
          expect(fixture.nativeElement.querySelector('.cam-chip--live')).toBeNull();
        });

        it('shows who joined, and returns to the buttons when they leave', async () => {
          await callMaya();
          calls.rtc.remoteUids$.next([9]);
          fixture.detectChanges();
          expect(text()).toContain('Joined');
          expect(text()).toContain('0:00');
          calls.rtc.remoteUids$.next([]);
          calls.rtc.left$.next();
          await settle();
          expect(text()).toContain('Call ended.');
          expect(fixture.nativeElement.querySelector('.cam-action--live')).not.toBeNull();
        });

        it('End call takes back what is still ringing', async () => {
          await callMaya();
          fixture.componentInstance.endCall();
          await settle();
          expect(calls.rtm.sendCancel).toHaveBeenCalledWith('9', jasmine.stringMatching(/^call_/));
          expect(calls.rtc.leave).toHaveBeenCalled();
          expect(fixture.componentInstance.call.active).toBeFalse();
        });

        it('ends when the only person says no', async () => {
          await callMaya();
          calls.rtm.callSignals$.next({ type: 'CALL_DECLINE', from: '9', channel: fixture.componentInstance.call.channel });
          await settle();
          expect(text()).toContain("maya.k can't take the call.");
        });

        it('does nothing when no one is picked', async () => {
          open.and.returnValue({ afterClosed: () => of(undefined) });
          highlight('Call').click();
          await settle();
          expect(calls.rtc.join).not.toHaveBeenCalled();
          expect(fixture.componentInstance.call.active).toBeFalse();
        });

        it('puts the highlight back on Call when the pop-up is closed', async () => {
          const closed = new Subject<undefined>();
          open.and.returnValue({ afterClosed: () => closed });
          const button = highlight('Call');
          button.focus();
          button.click();
          button.blur();
          closed.next(undefined);
          expect(document.activeElement).toBe(button);
        });

        it('says so when the call cannot start', async () => {
          calls.rtc.join.and.rejectWith(new Error('no'));
          await callMaya();
          expect(text()).toContain("Couldn't call maya.k.");
          expect(fixture.componentInstance.call.active).toBeFalse();
        });

        it('sends the new picture when the camera is switched mid-call', async () => {
          await callMaya();
          mediaInput.refreshPrimaryVideo.and.resolveTo(new MediaStream());
          await fixture.componentInstance.selectVideo('video-1');
          expect(calls.rtc.replaceSource).toHaveBeenCalled();
        });

        it('answers a call here', async () => {
          open.and.returnValue({ afterClosed: () => of(true), close: () => undefined });
          calls.rtm.incomingInvite$.next({ from: '9', channel: 'call_x', media: 'video' });
          await settle();
          expect(calls.rtc.join.calls.mostRecent().args[1]).toBe('call_x');
          expect(calls.rtm.sendAccept).toHaveBeenCalledWith('9', 'call_x', true);
        });

        it('turns calls away while live', async () => {
          isLive$.next(true);
          calls.rtm.incomingInvite$.next({ from: '9', channel: 'call_x', media: 'video' });
          await settle();
          expect(open).not.toHaveBeenCalled();
          expect(calls.rtm.sendDecline).toHaveBeenCalledWith('9', 'call_x', 'busy');
        });

        it('stops ringing when they hang up first', async () => {
          const closed = new Subject<boolean>();
          open.and.returnValue({ afterClosed: () => closed, close: (v: boolean) => closed.next(v) });
          calls.rtm.incomingInvite$.next({ from: '9', channel: 'call_x', media: 'video' });
          await settle();
          calls.rtm.callSignals$.next({ type: 'CALL_CANCEL', from: '9', channel: 'call_x' });
          await settle();
          expect(text()).toContain('user9 hung up.');
          expect(calls.rtc.join).not.toHaveBeenCalled();
        });
      });

      it('sends the choice when going live, and says the live is still open to everyone', async () => {
        press('Subscribers');
        expect(on()).toEqual(['Now', 'Subscribers']);
        expect(box().textContent).toContain('Everyone can watch this live for now.');
        expect(box().textContent).toContain('saved as Subscribers');
        await goLive();
        expect(streamService.start.calls.mostRecent().args[4]).toEqual({
          visibility: 'subscribers', rentPriceCents: null, buyPriceCents: null,
        });
      });

      it('rent or buy shows the prices and always keeps one', async () => {
        press('Rent or buy');
        expect(on()).toEqual(['Now', 'Rent or buy', '$2.99', '$9.99']);
        press('Rent for $4.99');
        press('Buy for $9.99');
        press('Rent for $4.99');
        expect(on()).toEqual(['Now', 'Rent or buy', '$4.99']);
        expect(box().textContent).toContain('saved as Rent or buy · $4.99');
        await goLive();
        expect(streamService.start.calls.mostRecent().args[4]).toEqual({
          visibility: 'rent_buy', rentPriceCents: 499, buyPriceCents: null,
        });
      });

      const chips = () =>
        Array.from(fixture.nativeElement.querySelectorAll('.cam-chips .cam-chip') as NodeListOf<HTMLElement>)
          .map((c) => c.textContent?.trim());

      (
        [
          ['Free', 'Public'],
          ['Free with ads', 'Public · with ads'],
          ['Subscribers', 'Public · saved as Subscribers'],
          ['Rent or buy', 'Public · saved as Rent or buy'],
        ] as const
      ).forEach(([choice, label]) => {
        it(`swaps Go live for LIVE while on air (${choice})`, async () => {
          press(choice);
          expect(chips()).toEqual(['Go live']);
          await goLive();
          expect(chips()).toEqual(['LIVE', label]);
          isLive$.next(false);
          fixture.detectChanges();
          expect(chips()).toEqual(['Go live']);
        });
      });

      it('does not say LIVE until the start is confirmed', async () => {
        let confirm!: (r: { ok: true; multistream: [] }) => void;
        streamService.start.and.returnValue(new Promise((resolve) => (confirm = resolve)));
        const going = goLive();
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
        expect(fixture.componentInstance.isLive).toBeTrue();
        expect(chips()).toEqual(['Go live']);
        confirm({ ok: true, multistream: [] });
        await going;
        expect(chips()).toEqual(['LIVE', 'Public']);
      });

      it('cannot be changed while live', async () => {
        await goLive();
        fixture.componentInstance.selectWho('subscribers');
        expect(fixture.componentInstance.whoCanWatch.visibility).toBe('free');
      });
    });

    it('stays live and explains when a restream fails to start', async () => {
      streamService.start.and.resolveTo({
        ok: true,
        multistream: [
          {
            platform: StreamPlatform.TWITCH,
            status: 'error',
            error: 'Could not start streaming to Twitch',
          },
        ],
      });

      await goLive();

      expect(fixture.componentInstance.isLive).toBeTrue();
      expect(fixture.componentInstance.workflowError).toBeNull();
      expect(state(StreamPlatform.TWITCH)).toBe('error');
      expect(toggle(StreamPlatform.TWITCH)?.classList).toContain(
        'restream-toggle--error',
      );
      expect(
        fixture.nativeElement.querySelector('.status-banner').textContent,
      ).toContain("Could not start streaming to Twitch. You're still live here.");

      isLive$.next(false);
      await fixture.componentInstance.stopWebcam(false);
      expect(fixture.componentInstance.multistreamError).toBeNull();
      expect(state(StreamPlatform.TWITCH)).toBe('on');
    });

    it('names the platforms still live when only one restream fails', async () => {
      await reloadKeys([twitchKey, kickKey]);
      streamService.start.and.resolveTo({
        ok: true,
        multistream: [
          { platform: StreamPlatform.TWITCH, status: 'active' },
          {
            platform: StreamPlatform.KICK,
            status: 'error',
            error: 'Could not start streaming to Kick',
          },
        ],
      });

      await goLive();

      expect(fixture.componentInstance.multistreamError).toBe(
        "Could not start streaming to Kick. You're still live here and on Twitch.",
      );
      expect(state(StreamPlatform.TWITCH)).toBe('live');
      expect(state(StreamPlatform.KICK)).toBe('error');
    });
  });
});


describe('StreamComponent screen/webcam role detection', () => {
  const idlePreview: MediaPreviewState = {
    status: 'idle',
    stream: null,
    error: null,
  };

  async function createFixture(
    initialState: MediaInputState,
  ): Promise<{
    fixture: ComponentFixture<StreamComponent>;
    mediaInput: jasmine.SpyObj<MediaInputService>;
  }> {
    const state$ = new BehaviorSubject(initialState);
    const preview$ = new BehaviorSubject(idlePreview);
    const audioMix$ = new BehaviorSubject<AudioMixState>({
      gameLevel: 0.625,
      gameMuted: false,
      microphoneLevel: 1,
      microphoneMuted: false,
    });
    const mediaInput = jasmine.createSpyObj<MediaInputService>(
      'MediaInputService',
      [
        'initialize',
        'selectVideo',
        'selectOverlayVideo',
        'setGameMuted',
        'setMicrophoneMuted',
        'swapSources',
        'resumeAudioContext',
        'startPreview',
        'refreshPrimaryVideo',
        'commitPrimaryVideoRefresh',
        'refreshOverlayVideo',
        'refreshAudioSources',
        'stopPreview',
      ],
      {
        state$: state$.asObservable(),
        preview$: preview$.asObservable(),
        audioMix$: audioMix$.asObservable(),
        audioMeter$: of({ game: 0, microphone: 0, output: 0 }),
        snapshot: initialState,
        previewSnapshot: idlePreview,
        audioMixSnapshot: audioMix$.value,
      },
    );
    mediaInput.initialize.and.resolveTo();
    mediaInput.startPreview.and.resolveTo(null);

    const auth = {
      isAuthenticated$: new BehaviorSubject(true),
      user$: new BehaviorSubject({ sub: 'auth0|viewer' }),
    };
    const rtc = jasmine.createSpyObj<RtcStreamService>(
      'RtcStreamService',
      [
        'join',
        'startPublish',
        'replacePublishedVideo',
        'syncPublishedAudio',
        'stopPublish',
        'leave',
      ],
      { isLive$: new BehaviorSubject(false), isPaused$: new BehaviorSubject(false) },
    );
    rtc.join.and.resolveTo();
    rtc.leave.and.resolveTo();
    const streamService = jasmine.createSpyObj<StreamService>('StreamService', [
      'ensureReady',
      'start',
      'stop',
    ]);
    streamService.ensureReady.and.returnValue(
      of({
        appId: 'app',
        rtcToken: 'token',
        rtmToken: 'rtm-token',
        channelName: 'channel',
        expireAt: Date.now() + 60_000,
        agoraUid: 42,
      }),
    );
    const socket = jasmine.createSpyObj<RecordingSocketService>(
      'RecordingSocketService',
      ['connect', 'joinRoom', 'leaveRoom', 'sendChat'],
      { chatMessage$: new Subject<ChatMessage>() },
    );

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [StreamComponent],
      providers: [
        ...callMocks().providers,
        { provide: DeviceAuthService, useValue: auth },
        { provide: MediaInputService, useValue: mediaInput },
        { provide: RtcStreamService, useValue: rtc },
        { provide: StreamService, useValue: streamService },
        { provide: RecordingSocketService, useValue: socket },
        { provide: SeoService, useValue: { setTags: () => undefined } },
        {
          provide: Router,
          useValue: { url: '/stream', getCurrentNavigation: () => null, navigate: () => Promise.resolve(true) },
        },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        {
          provide: UserService,
          useValue: { getStreamKeys: () => of([]) },
        },
        {
          provide: AgeService,
          useValue: { getMe: () => Promise.resolve({ birthDate: '1990-01-01' }), ageOf: () => 36 },
        },
        { provide: BirthdayPromptService, useValue: { ensureBirthDate: (d: string) => Promise.resolve(d) } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(StreamComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return { fixture, mediaInput };
  }

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('identifies the console capture card as "screen" even when it enumerates after the webcam', async () => {
    const { fixture, mediaInput } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'webcam-1',
          groupId: 'webcam-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
        {
          deviceId: 'capture-1',
          groupId: 'capture-group',
          kind: 'videoinput',
          displayLabel: 'Console Video 1',
          isCaptureDevice: true,
        },
      ],
      audioInputs: [],
      // MediaInputService enumerated the webcam first and the capture card
      // second - the opposite of what naive enumeration-order pairing
      // would need to get screen/webcam right.
      selection: { videoDeviceId: 'webcam-1' },
      consoleSelection: {
        overlayVideoDeviceId: 'capture-1',
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.screenDeviceId).toBe('capture-1');
    expect(fixture.componentInstance.webcamDeviceId).toBe('webcam-1');
    expect(mediaInput.selectVideo).toHaveBeenCalledWith('webcam-1');
    expect(mediaInput.selectOverlayVideo).toHaveBeenCalledWith('capture-1');
  });

  for (const primary of ['mac', 'phone']) {
    it(`keeps a phone as "screen" beside the built-in webcam, whichever was used last (${primary})`, async () => {
      const camera = (deviceId: string, displayLabel: string) =>
        ({ deviceId, groupId: deviceId, kind: 'videoinput' as const, displayLabel });
      const { fixture } = await createFixture({
        status: 'ready',
        permission: 'granted',
        videoInputs: [camera('mac', 'MacBook Air Camera'), camera('phone', 'Sam\u2019s iPhone Camera')],
        audioInputs: [],
        selection: { videoDeviceId: primary },
        consoleSelection: {
          overlayVideoDeviceId: primary === 'mac' ? 'phone' : 'mac',
          gameAudioDeviceId: null,
          microphoneDeviceId: null,
        },
        error: null,
      });
      expect(fixture.componentInstance.screenDeviceId).toBe('phone');
      expect(fixture.componentInstance.webcamDeviceId).toBe('mac');
    });
  }

  it('identifies the console capture card as "screen" even when it enumerates before the webcam', async () => {
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'capture-1',
          groupId: 'capture-group',
          kind: 'videoinput',
          displayLabel: 'Console Video 1',
          isCaptureDevice: true,
        },
        {
          deviceId: 'webcam-1',
          groupId: 'webcam-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'capture-1' },
      consoleSelection: {
        overlayVideoDeviceId: 'webcam-1',
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.screenDeviceId).toBe('capture-1');
    expect(fixture.componentInstance.webcamDeviceId).toBe('webcam-1');
  });

  it('falls back to enumeration order when neither device is a recognized capture card', async () => {
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'video-1',
          groupId: 'video-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
        {
          deviceId: 'video-2',
          groupId: 'video-group-2',
          kind: 'videoinput',
          displayLabel: 'Second camera',
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'video-1' },
      consoleSelection: {
        overlayVideoDeviceId: 'video-2',
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.screenDeviceId).toBe('video-1');
    expect(fixture.componentInstance.webcamDeviceId).toBe('video-2');
  });

  it('treats a lone capture card as "screen" rather than mislabeling it "webcam"', async () => {
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'capture-1',
          groupId: 'capture-group',
          kind: 'videoinput',
          displayLabel: 'Console Video 1',
          isCaptureDevice: true,
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'capture-1' },
      consoleSelection: {
        overlayVideoDeviceId: null,
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.screenDeviceId).toBe('capture-1');
    expect(fixture.componentInstance.webcamDeviceId).toBeNull();
    expect(fixture.componentInstance.displayMode).toBe('screen');
  });

  it('treats a lone unrecognized video device as "webcam", as before', async () => {
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'webcam-1',
          groupId: 'webcam-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'webcam-1' },
      consoleSelection: {
        overlayVideoDeviceId: null,
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.webcamDeviceId).toBe('webcam-1');
    expect(fixture.componentInstance.screenDeviceId).toBeNull();
    expect(fixture.componentInstance.displayMode).toBe('webcam');
  });

  it('relearns the deselected device after remounting in Webcam-only mode, instead of leaving it null', async () => {
    // Regression test: navigating away from /stream (destroying this
    // component) and back (creating a fresh one) while Webcam-only mode
    // was active leaves MediaInputService's persisted state with a
    // single selected video device and a null overlay - the same shape
    // as "only one camera exists at all". The fix classifies from the
    // full videoInputs list so the still-enumerated capture card is
    // relearned as `screenDeviceId` instead of staying permanently null
    // (which used to disable the Screen button until a devicechange
    // event or full reload).
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'capture-1',
          groupId: 'capture-group',
          kind: 'videoinput',
          displayLabel: 'Console Video 1',
          isCaptureDevice: true,
        },
        {
          deviceId: 'webcam-1',
          groupId: 'webcam-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'webcam-1' },
      consoleSelection: {
        overlayVideoDeviceId: null,
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.webcamDeviceId).toBe('webcam-1');
    expect(fixture.componentInstance.screenDeviceId).toBe('capture-1');
    expect(fixture.componentInstance.displayMode).toBe('webcam');
  });

  it('relearns the deselected device after remounting in Screen-only mode, instead of leaving it null', async () => {
    const { fixture } = await createFixture({
      status: 'ready',
      permission: 'granted',
      videoInputs: [
        {
          deviceId: 'capture-1',
          groupId: 'capture-group',
          kind: 'videoinput',
          displayLabel: 'Console Video 1',
          isCaptureDevice: true,
        },
        {
          deviceId: 'webcam-1',
          groupId: 'webcam-group',
          kind: 'videoinput',
          displayLabel: 'Webcam',
        },
      ],
      audioInputs: [],
      selection: { videoDeviceId: 'capture-1' },
      consoleSelection: {
        overlayVideoDeviceId: null,
        gameAudioDeviceId: null,
        microphoneDeviceId: null,
      },
      error: null,
    });

    expect(fixture.componentInstance.screenDeviceId).toBe('capture-1');
    expect(fixture.componentInstance.webcamDeviceId).toBe('webcam-1');
    expect(fixture.componentInstance.displayMode).toBe('screen');
  });
});
