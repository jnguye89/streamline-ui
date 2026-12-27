import { CommonModule } from "@angular/common";
import { AfterViewInit, Component, ElementRef, HostListener, inject, OnDestroy, OnInit, ViewChild, ViewEncapsulation } from "@angular/core";
import { CallOrchestratorService } from "../../services/agora/call-orchestrator.service";
import { RtmService } from "../../services/agora/rtm.service";
import { concatMap, filter, firstValueFrom, Observable, of, Subject, take, takeUntil } from "rxjs";
import { Router } from "@angular/router";
import { UserService } from "../../services/user.service";
import { AgoraService } from "../../services/agora/agora.service";
import { RtcService } from "../../services/agora/rtc.service";
import { MatDialog } from "@angular/material/dialog";
import { GamepadKeysService, isTyping } from "../../services/gamepad-keys.service";
import { AcceptCallModal } from "./../calls/accept-call.components";
import { MatButtonModule } from "@angular/material/button";
import { MatSnackBar } from "@angular/material/snack-bar";
import { RecordingSocketService } from "../../services/socket/recording.service";
import { StreamService } from "../../services/stream.service";
import { DeviceAuthService, DeviceUser } from "../../services/device-auth.service";
import { wasPressed } from "../../models/pressed-navigation";
import { ReplayService } from "../../services/replay.service";
import { ConfirmEndStreamDialog } from "../dialogs/confirm-stream.dialog";
import { InvitePeopleDialog } from "../dialogs/invite-people.dialog";

/** Podcasts are saved Private; you're asked who can watch once one ends. */
const PODCAST_VISIBILITY = { visibility: 'private' as const, rentPriceCents: null, buyPriceCents: null };

@Component({
  selector: "app-podcast",
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  imports: [CommonModule, MatButtonModule],
  templateUrl: "./podcast.component.html",
  styleUrl: "./podcast.component.scss",
})
export class PodcastComponent implements OnInit, AfterViewInit, OnDestroy {
  private dialog = inject(MatDialog);
  private replay = inject(ReplayService);
  // Mic on/off for the local preview stream (LB, or the button in the bar).
  micMuted = false;
  /** Shows which controller buttons mute. */
  readonly controller = inject(GamepadKeysService).connected;
  private destroy$ = new Subject<void>();
  private userId: number | undefined;
  isAuthenticated$ = this.deviceAuth.isAuthenticated$;
  user$: Observable<DeviceUser | null> = of();
  isRecording = false;
  isStarting = false;
  isStopping = false;
  private isConfirmingLeave = false;
  /** "0:58", "12:04", "1:02:09": how long this recording has run. */
  elapsed = '0:00';
  /** Mic loudness, 0-100, for the meter. */
  micLevel = 0;
  private recStartedAt = 0;
  private recTimer: ReturnType<typeof setInterval> | undefined;
  private meterFrame: number | undefined;
  private audioContext: AudioContext | undefined;
  /** This recording's own channel; empty when not recording. Never a call's. */
  channelName = '';
  /** Pressed on the Live page: start recording as soon as the account is loaded. */
  private startWhenReady = false;
  private destroyed = false;

  constructor(
    private orchestrator: CallOrchestratorService,
    public rtm: RtmService,
    private deviceAuth: DeviceAuthService,
    private userService: UserService,
    private tokenApi: AgoraService,
    private rtc: RtcService,
    private snack: MatSnackBar,
    private router: Router,
    private streamservice: StreamService,
    private socket: RecordingSocketService) {
    this.startWhenReady = wasPressed(this.router, 'startRecording');
  }

  @ViewChild('localPreview') localPreview!: ElementRef<HTMLVideoElement>;
  private localStream: MediaStream | null = null;

  async ngAfterViewInit() {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const el = this.localPreview.nativeElement;
      el.muted = true;
      el.srcObject = this.localStream;
      this.startMicMeter(this.localStream);
    } catch (err) {
      console.error('Camera access denied', err);
    }
  }

  get isConnected() {
    return this.rtc.isConnected();
  }

  icon(name: string): string {
    return `url(/assets/icons/tv/${name}.svg)`;
  }

  goTo(path: string): void {
    void this.router.navigate([path]);
  }

  /** Calls happen on the Live page: go there and pick someone. */
  openCall(): void {
    void this.router.navigate(['/stream'], { state: { call: true } });
  }

  toggleMic(): void {
    this.micMuted = !this.micMuted;
    this.localStream?.getAudioTracks().forEach(track => track.enabled = !this.micMuted);
    // The recording has its own mic track.
    void this.rtc.toggleMic(this.micMuted);
  }

  /** The same key as on the Live page. The others there have nothing to change here: it's only the webcam. */
  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTyping(e)) return;
    if (e.key === '[') {
      // Also under a dialog: muting can't wait for it to close.
      this.toggleMic();
    } else if (e.key === 'Escape' && !this.dialog.openDialogs.length) {
      // Otherwise it goes back a page. Never out of a recording: it has its own button.
      if (this.isRecording || this.isStarting || this.isStopping) e.preventDefault();
    }
  }

  /** The router asks before it opens another page, whatever was pressed to get there. */
  async canLeave(): Promise<boolean> {
    if (!this.isRecording || this.isStopping) return true;
    // Already asking.
    if (this.isConfirmingLeave) return false;
    this.isConfirmingLeave = true;
    try {
      const ref = this.dialog.open(ConfirmEndStreamDialog, {
        panelClass: 'spotlight-panel',
        data: {
          title: 'Stop recording?',
          body: 'Leaving this page stops your podcast and saves it as Private.',
          confirmBtnText: 'Stop and leave',
          cancelBtnText: 'Keep recording',
        },
      });
      // Closing the page stops and saves it.
      return !!(await firstValueFrom(ref.afterClosed()));
    } finally {
      this.isConfirmingLeave = false;
    }
  }

  /** Invite people into the recording (same dialog as the live). */
  openInvite(): void {
    if (!this.channelName || !this.isRecording) return;
    this.dialog
      .open(InvitePeopleDialog, {
        panelClass: 'spotlight-panel',
        autoFocus: false,
        maxWidth: '94vw',
        data: { channel: this.channelName },
      });
  }

  async ngOnInit() {
    this.isAuthenticated$.pipe(
      takeUntil(this.destroy$)).subscribe(isAuthenticated => {
        isAuthenticated ? this.init() : this.login();
      });

    this.socket.recordingStarted$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.setRecording(true);
      this.snack.open('Recording has started!', 'Dismiss', {
        duration: 10000,
        horizontalPosition: 'center',
        verticalPosition: 'top',
        politeness: 'assertive',
        panelClass: ['snack-error']
      });
    });

    this.socket.recordingStopped$.pipe(takeUntil(this.destroy$)).subscribe(() => {
      // Stop and save has its own screen.
      if (this.isStopping) return;
      this.setRecording(false);
      this.snack.open('Recording has stopped!', 'Dismiss', {
        duration: 10000,
        horizontalPosition: 'center',
        verticalPosition: 'top',
        politeness: 'assertive',
        panelClass: ['snack-error']
      });
    });
  }

  /**
   * Podcast: record now, in a channel of its own that people can be invited
   * into. It is never live. A call it interrupts is left first, never recorded.
   */
  async startRecording() {
    if (this.isRecording || this.isStarting || this.isStopping) return;
    this.isStarting = true;
    const channel = `podcast_${crypto.randomUUID()}`;
    try {
      if (!this.userId) throw new Error('Your account is still loading.');
      if (this.isConnected) await this.orchestrator.hangup();
      this.channelName = channel;
      await this.socket.connect();
      await firstValueFrom(this.streamservice.ensureReady(channel));
      if (this.destroyed) return;
      await this.orchestrator.startCall(this.userId, [], channel, 'video');
      if (this.destroyed) {
        await this.orchestrator.hangup();
        return;
      }
      await this.rtc.toggleMic(this.micMuted);
      await this.streamservice.start(channel, undefined, false, [], PODCAST_VISIBILITY);
      if (this.destroyed) {
        // Left the page while it was starting: don't keep recording.
        await this.streamservice.stop(channel);
        await this.orchestrator.hangup();
        return;
      }
      this.socket.startRecording(channel);
      this.setRecording(true);
    } catch (e) {
      console.error('startRecording failed', e);
      this.channelName = '';
      await this.orchestrator.hangup().catch(() => undefined);
      if (!this.destroyed) {
        this.snack.open("Couldn't start recording. Try again.", 'Dismiss', { duration: 6000, verticalPosition: 'top' });
      }
    } finally {
      this.isStarting = false;
    }
  }

  async stopRecording() {
    this.socket.stopRecording(this.channelName);
    const saved = await this.streamservice.stop(this.channelName);
    this.setRecording(false);
    return saved;
  }

  /** Stop and save: end the recording, leave the channel, then ask who can watch the replay. */
  async stopAndSave() {
    if (this.isStopping) return;
    this.isStopping = true;
    try {
      const saved = await this.stopRecording();
      // Saved by now, whatever leaving the channel does.
      await this.orchestrator.hangup().catch(() => undefined);
      this.channelName = '';
      await this.replay.ask(saved, 'podcast', () => !this.destroyed);
      if (this.destroyed) return;
      // It took the focus; take it back.
      document.querySelector<HTMLElement>('app-podcast .cam-action--here')?.focus();
    } catch (e) {
      console.error('stopAndSave failed', e);
      this.snack.open("Couldn't stop the recording. Try again.", 'Dismiss', { duration: 6000, verticalPosition: 'top' });
    } finally {
      this.isStopping = false;
    }
  }

  private setRecording(on: boolean): void {
    if (on === this.isRecording && (on ? !!this.recTimer : !this.recTimer)) return;
    this.isRecording = on;
    clearInterval(this.recTimer);
    this.recTimer = undefined;
    if (!on) return;
    this.recStartedAt = Date.now();
    this.elapsed = '0:00';
    this.recTimer = setInterval(() => (this.elapsed = this.formatElapsed(Date.now() - this.recStartedAt)), 1000);
  }

  private formatElapsed(ms: number): string {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = `${total % 60}`.padStart(2, '0');
    return h ? `${h}:${`${m}`.padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  /** Mic meter from the local preview's audio. */
  private startMicMeter(stream: MediaStream): void {
    if (!stream.getAudioTracks().length || typeof AudioContext === 'undefined') return;
    try {
      this.audioContext = new AudioContext();
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 512;
      this.audioContext.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
        this.micLevel = Math.min(100, Math.round((peak / 128) * 160));
        this.meterFrame = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // No meter; recording is unaffected.
    }
  }

  init() {
    this.user$ = this.deviceAuth.user$;
    this.user$.pipe(
      filter(r => !!r?.sub),
      concatMap(u => this.userService.getAuth0User(u?.sub!)),
      take(1))
      .subscribe(u => {
        this.userId = u.agoraUserId;
        this.orchestrator.initForUser(this.userId!);
        if (this.startWhenReady) {
          this.startWhenReady = false;
          void this.startRecording();
        }
      });

    this.rtm.incomingInvite$.pipe(takeUntil(this.destroy$)).subscribe(async ({ from, channel, media }) => {
      // Joining would take you out of your own recording.
      const busy = () => this.isRecording || this.isStarting || this.isStopping;
      const accepted = !busy() && await this.openIncomingModal(from, media, channel);

      if (accepted && !busy()) {
        await this.socket.connect();
        const { appId, rtcToken } = await firstValueFrom(
          this.tokenApi.createTokens(this.userId!, channel)
        );
        await this.rtm.sendAccept(from, channel, media == 'video');
        await this.rtc.join(appId, channel, this.userId!, rtcToken, media == 'video');
      } else {
        await this.rtm.sendDecline(from, channel, 'user-declined');
      }
    });

    this.rtm.callSignals$.pipe(takeUntil(this.destroy$)).subscribe(async sig => {
      const user = await firstValueFrom(this.userService.getAgoraUser(sig.from));
      let message;
      if (sig.type === 'CALL_CANCEL') {
        message = `Call cancelled by ${user.username}`;
      }
      if (sig.type === 'CALL_DECLINE') {
        message = `Call declined by ${user.username}`;
      }

      if (!!message) {
        this.snack.open(message, 'Dismiss', {
          duration: 6000,
          horizontalPosition: 'right',
          verticalPosition: 'top',
        });
      }
    });
  }

  login() {
    this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }

  async openIncomingModal(from: string, media: 'audio' | 'video', channel: string): Promise<boolean> {
    const user = await firstValueFrom(this.userService.getAgoraUser(from));
    const ref = this.dialog.open(AcceptCallModal, {
      data: { from: user.username, media, channel },
      disableClose: false,
    });

    const result = await firstValueFrom(ref.afterClosed());
    return !!result;
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.destroy$.next();
    this.destroy$.complete();
    this.localStream?.getTracks().forEach(t => t.stop());
    clearInterval(this.recTimer);
    if (this.meterFrame) cancelAnimationFrame(this.meterFrame);
    void this.audioContext?.close().catch(() => undefined);
    (async () => {
      try {
        if (this.isRecording) {
          await this.stopRecording();
        }
        await this.orchestrator.hangup();
      } catch (err) {
        console.error('Error during cleanup in ngOnDestroy', err);
      }
    })();
  }

}
