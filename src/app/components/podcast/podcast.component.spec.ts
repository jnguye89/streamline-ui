import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { BehaviorSubject, EMPTY, Subject, of } from 'rxjs';

import { ReplayService } from '../../services/replay.service';
import { PodcastComponent } from './podcast.component';
import { CallOrchestratorService } from '../../services/agora/call-orchestrator.service';
import { AgoraService } from '../../services/agora/agora.service';
import { RtcService } from '../../services/agora/rtc.service';
import { RtmService } from '../../services/agora/rtm.service';
import { DeviceAuthService } from '../../services/device-auth.service';
import { RecordingSocketService } from '../../services/socket/recording.service';
import { StreamService } from '../../services/stream.service';
import { UserService } from '../../services/user.service';
import { TEST_PROVIDERS } from '../../../testing/test-providers';

describe('PodcastComponent', () => {
  let component: PodcastComponent;
  let fixture: ComponentFixture<PodcastComponent>;
  let orchestrator: jasmine.SpyObj<CallOrchestratorService>;
  let streams: jasmine.SpyObj<StreamService>;
  let rtc: jasmine.SpyObj<RtcService>;
  let rtm: { sendDecline: jasmine.Spy; sendAccept: jasmine.Spy };
  let invites$: Subject<{ from: string; channel: string; media: string }>;

  /** The page as the router opens it. */
  async function open(navigation: object | null = null, signedIn = true): Promise<void> {
    invites$ = new Subject();
    orchestrator = jasmine.createSpyObj('CallOrchestratorService', ['hangup', 'initForUser', 'startCall']);
    orchestrator.hangup.and.resolveTo();
    streams = jasmine.createSpyObj('StreamService', ['ensureReady', 'start', 'stop']);
    streams.ensureReady.and.returnValue(of({ appId: 'app', rtcToken: 't', rtmToken: 't', channelName: 'c', expireAt: 0, agoraUid: 7 }));
    streams.start.and.resolveTo({ ok: true, multistream: [] });
    streams.stop.and.resolveTo({ filename: '' });
    rtc = jasmine.createSpyObj('RtcService', ['isConnected', 'toggleMic', 'join']);
    rtc.isConnected.and.returnValue(false);
    rtm = jasmine.createSpyObj('RtmService', ['sendDecline', 'sendAccept']);

    await TestBed.configureTestingModule({
      imports: [PodcastComponent],
      providers: [
        ...TEST_PROVIDERS,
        { provide: CallOrchestratorService, useValue: orchestrator },
        { provide: AgoraService, useValue: {} },
        { provide: MatSnackBar, useValue: { open: () => undefined } },
        { provide: StreamService, useValue: streams },
        { provide: UserService, useValue: { getAuth0User: () => of({ agoraUserId: 7 }) } },
        { provide: RtcService, useValue: rtc },
        {
          provide: RtmService,
          useValue: Object.assign(rtm, {
            onlineMap$: new BehaviorSubject(new Map()),
            incomingInvite$: invites$,
            callSignals$: EMPTY,
          }),
        },
        {
          provide: DeviceAuthService,
          useValue: {
            isAuthenticated$: of(signedIn),
            user$: of(signedIn ? { sub: 'auth0|me' } : null),
          },
        },
        {
          provide: RecordingSocketService,
          useValue: {
            connect: () => undefined,
            startRecording: () => undefined,
            stopRecording: () => undefined,
            recordingStarted$: EMPTY,
            recordingStopped$: EMPTY,
          },
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    spyOn(router, 'getCurrentNavigation').and.returnValue(navigation as never);
    spyOn(navigator.mediaDevices, 'getUserMedia').and.resolveTo(new MediaStream());
    fixture = TestBed.createComponent(PodcastComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await settle();
  }

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  const pressed = {
    trigger: 'imperative',
    previousNavigation: {},
    extras: { state: { startRecording: true } },
  };

  it('should create', async () => {
    await open(null, false);
    expect(component).toBeTruthy();
  });

  it('mutes and unmutes the mic with [', async () => {
    await open();
    const press = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
    press();
    expect(component.micMuted).toBeTrue();
    expect(rtc.toggleMic).toHaveBeenCalledWith(true);
    press();
    expect(component.micMuted).toBeFalse();
  });

  it('lets B leave, but never while recording', async () => {
    await open();
    const escape = () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(escape()).toBeFalse();
    component.isRecording = true;
    expect(escape()).toBeTrue();
  });

  it('asks before leaving a recording', async () => {
    await open();
    const ask = spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of(false) } as never);
    expect(await component.canLeave()).toBeTrue();
    expect(ask).not.toHaveBeenCalled();
    component.isRecording = true;
    expect(await component.canLeave()).toBeFalse();
    ask.and.returnValue({ afterClosed: () => of(true) } as never);
    expect(await component.canLeave()).toBeTrue();
    component.isRecording = false;
  });

  it('starts recording, privately and not live, when Podcast was pressed on the Live page', async () => {
    await open(pressed);
    expect(component.isRecording).toBeTrue();
    const [channel, , isStreaming, multistream, whoCanWatch] = streams.start.calls.mostRecent().args;
    expect(streams.start).toHaveBeenCalledTimes(1);
    expect(channel).toMatch(/^podcast_/);
    expect(isStreaming).toBeFalse();
    expect(multistream).toEqual([]);
    expect(whoCanWatch?.visibility).toBe('private');
  });

  [
    ['opened directly', null],
    ['opened from another page', { ...pressed, extras: {} }],
    ['gone Back to', { ...pressed, trigger: 'popstate' }],
    ['reloaded', { ...pressed, previousNavigation: null }],
  ].forEach(([how, navigation]) => {
    it(`waits for the button when ${how}`, async () => {
      await open(navigation as object | null);
      expect(streams.start).not.toHaveBeenCalled();
      expect(component.isRecording).toBeFalse();
    });
  });

  it('never records a call: it leaves it and records a channel of its own', async () => {
    await open();
    rtc.isConnected.and.returnValue(true);
    await component.startRecording();
    expect(orchestrator.hangup).toHaveBeenCalledBefore(orchestrator.startCall);
    expect(streams.start.calls.mostRecent().args[0]).toMatch(/^podcast_/);
  });

  it('turns calls away while recording, and keeps its own channel', async () => {
    await open(pressed);
    const channel = component.channelName;
    invites$.next({ from: '9', channel: 'call_1', media: 'video' });
    await settle();
    expect(rtm.sendDecline).toHaveBeenCalled();
    expect(rtc.join).not.toHaveBeenCalled();
    expect(component.channelName).toBe(channel);
  });

  it('does not keep recording when the page is left while starting', async () => {
    await open();
    let started!: () => void;
    streams.start.and.returnValue(new Promise((resolve) => (started = () => resolve({ ok: true, multistream: [] }))));
    const starting = component.startRecording();
    await settle();
    fixture.destroy();
    started();
    await starting;
    expect(streams.stop).toHaveBeenCalled();
    expect(component.isRecording).toBeFalse();
  });

  it('is ready to try again when starting fails', async () => {
    await open();
    streams.start.and.rejectWith(new Error('no'));
    await component.startRecording();
    expect(component.isRecording).toBeFalse();
    expect(component.isStarting).toBeFalse();
    expect(component.channelName).toBe('');
    expect(orchestrator.hangup).toHaveBeenCalled();
  });

  it('mutes the recording, also when muted before it starts', async () => {
    await open();
    component.toggleMic();
    await component.startRecording();
    expect(rtc.toggleMic).toHaveBeenCalledWith(true);
    expect(rtc.toggleMic).toHaveBeenCalledBefore(streams.start);
    component.toggleMic();
    expect(rtc.toggleMic.calls.mostRecent().args).toEqual([false]);
  });

  it('picks someone to call on the Live page from Call, without recording', async () => {
    await open();
    component.openCall();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/stream'], { state: { call: true } });
    expect(streams.start).not.toHaveBeenCalled();
  });

  it('asks who can watch once a podcast is stopped, even if leaving the channel fails', async () => {
    await open();
    const ask = spyOn(TestBed.inject(ReplayService), 'ask').and.resolveTo();
    await component.startRecording();
    streams.stop.and.resolveTo({ filename: 'a.mp4', videoId: 7 });
    orchestrator.hangup.and.rejectWith(new Error('gone'));
    await component.stopAndSave();
    expect(streams.stop).toHaveBeenCalledTimes(1);
    expect(ask.calls.mostRecent().args.slice(0, 2)).toEqual([{ filename: 'a.mp4', videoId: 7 }, 'podcast']);
    expect(component.isRecording).toBeFalse();
  });
});
