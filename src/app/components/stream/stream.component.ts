import { HttpErrorResponse } from '@angular/common/http';
import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
} from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { FlexLayoutModule } from "@angular/flex-layout";
import { MatButtonModule } from "@angular/material/button";
import { MatDialog } from "@angular/material/dialog";
import { isTyping } from "../../services/gamepad-keys.service";
import { MatIconModule } from "@angular/material/icon";
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from "@angular/router";
import { MediaInputDevice, MediaInputState, MediaPreviewState } from '../../models/media-input.models';
import {
  Subject,
  filter,
  firstValueFrom,
  take,
  takeUntil,
  tap,
} from "rxjs";
import { DeviceAuthService } from "../../services/device-auth.service";
import { ChatColorPipe } from "../../pipes/chat-color.pipe";
import { MediaInputService } from "../../services/media-input.service";
import { RtcStreamService } from "../../services/agora/rtc-stream.service";
import { SavedRecording, StreamService } from "../../services/stream.service";
import { UserService } from "../../services/user.service";
import { AgeService, MIN_GO_LIVE_AGE } from "../../services/age.service";
import { BirthdayPromptService } from "../../services/birthday-prompt.service";
import {
  BUY_PRICES,
  RENT_PRICES,
  VIDEO_VISIBILITY_OPTIONS,
  VideoVisibility,
  VideoVisibilityState,
  formatPrice,
  formatPrices,
  togglePrice,
  visibilityChange,
} from "../../models/video-visibility.model";
import { MultistreamStatus } from "../../models/multistream.model";
import { StreamPlatform } from "../../models/stream-key.model";
import {
  ChatMessage,
  RecordingSocketService,
} from "../../services/socket/recording.service";
import { wasPressed } from "../../models/pressed-navigation";
import { ReplayService } from "../../services/replay.service";
import { ConfirmEndStreamDialog } from "../dialogs/confirm-stream.dialog";
import { CallChoice, InvitePeopleData, InvitePeopleDialog } from "../dialogs/invite-people.dialog";
import { AcceptCallModal } from "../calls/accept-call.components";
import { Auth0User } from "../../models/auth0-user.model";
import { CallOrchestratorService } from "../../services/agora/call-orchestrator.service";
import { CallPerson, CallSessionService } from "../../services/agora/call-session.service";
import { RtcService } from "../../services/agora/rtc.service";
import { RtmService } from "../../services/agora/rtm.service";
import { avatarColor } from "../../models/avatar-color";

/**
 * Which video source(s) are currently feeding the stream. This mirrors the
 * "Main stream" (primary) / "Facecam" (overlay) pairing MediaInputService
 * already tracks internally - it's just a friendlier, TV-remote-sized
 * control surface on top of that same state.
 */
type DisplayMode = 'webcam' | 'screen' | 'screen-cam';

/**
 * A platform the live stream can also be pushed to, shown as a lettered
 * circle in the toolbar. Listing a platform here (and in the API's
 * allow-list) is all it takes to offer it.
 */
export interface RestreamTarget {
  platform: StreamPlatform;
  letter: string;
  label: string;
  /** The saved stream key must also carry an ingest URL (per-account ingests like Kick's). */
  needsUrl: boolean;
}

const RESTREAM_TARGETS: readonly RestreamTarget[] = [
  { platform: StreamPlatform.TWITCH, letter: 'T', label: 'Twitch', needsUrl: false },
  { platform: StreamPlatform.YOUTUBE, letter: 'Y', label: 'YouTube', needsUrl: false },
  { platform: StreamPlatform.KICK, letter: 'K', label: 'Kick', needsUrl: true },
];

/**
 * What a restream circle shows: the choice before going live, the outcome
 * after. Highlighted ('on'/'live') means the stream goes to that platform.
 */
type RestreamState = 'unavailable' | 'off' | 'on' | 'live' | 'error';

const RESTREAM_LABELS: Record<RestreamState, (name: string) => string> = {
  unavailable: (name) =>
    `Stream to ${name}: save a ${name} stream key in your profile first`,
  off: (name) => `Stream to ${name}: off`,
  on: (name) => `Stream to ${name}: on`,
  live: (name) => `Streaming to ${name}`,
  error: (name) => `${name} restream failed`,
};

/** The buttons under the live bar; the highlighted one decides the panel above it. */
type SetupAction = 'live' | 'podcast' | 'call';

@Component({
  selector: "app-stream",
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    FlexLayoutModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    ChatColorPipe,
  ],
  providers: [CallSessionService],
  templateUrl: "./stream.component.html",
  styleUrl: "./stream.component.scss",
})
export class StreamComponent
  implements OnInit, AfterViewInit, OnDestroy
{
  private readonly dialog = inject(MatDialog);
  private readonly replay = inject(ReplayService);
  private readonly destroy$ = new Subject<void>();
  private inputChangeQueue = Promise.resolve();

  @ViewChild('video', { static: true })
  videoElement!: ElementRef<HTMLVideoElement>;
  @ViewChild('previewStage', { static: true })
  previewStageElement!: ElementRef<HTMLElement>;

  /** Go live has the first focus, whenever the setup buttons appear. */
  @ViewChild('goLiveButton') set goLiveButton(button: ElementRef<HTMLElement> | undefined) {
    const el = button?.nativeElement;
    if (el === this.goLiveElement) return;
    this.goLiveElement = el;
    // After this render: focusing changes the panel.
    if (el) void Promise.resolve().then(() => el.isConnected && el.focus());
  }
  private goLiveElement: HTMLElement | undefined;

  readonly isAuthenticated$ = this.deviceAuth.isAuthenticated$;
  readonly isLive$ = this.rtcStreamService.isLive$;
  readonly mediaState$ = this.mediaInput.state$;
  readonly previewState$ = this.mediaInput.preview$;
  readonly audioMix$ = this.mediaInput.audioMix$;
  readonly audioMeter$ = this.mediaInput.audioMeter$;

  isAuthenticated = false;
  isLive = this.rtcStreamService.isLive$.value;
  isPaused = this.rtcStreamService.isPaused$.value;
  isPausing = false;
  previewState: MediaPreviewState = this.mediaInput.previewSnapshot;
  isReady = false;
  isStarting = false;
  isInitializing = false;
  isApplyingInputs = false;
  channelName: string | undefined;
  workflowError: string | null = null;
  chatMessages: (ChatMessage & { key: string })[] = [];
  chatText = '';

  /**
   * The last highlighted of Go live, Podcast and Call. It stays while the
   * highlight is up in the panel or the bar, so the panel's choices can be reached.
   */
  highlightedAction: SetupAction = 'live';
  /** Who can watch, for the next live and its recording. No Private: the live itself is public. */
  readonly whoOptions = VIDEO_VISIBILITY_OPTIONS.filter((o) => o.value !== 'private');
  readonly rentPrices = RENT_PRICES;
  readonly buyPrices = BUY_PRICES;
  readonly price = formatPrice;
  whoCanWatch: VideoVisibilityState = {
    visibility: 'free',
    rentPriceCents: null,
    buyPriceCents: null,
  };

  readonly restreamTargets = RESTREAM_TARGETS;
  /** Platforms the user has saved credentials for (profile > streaming). */
  private restreamAvailable = new Set<StreamPlatform>();
  /** Platforms switched off for the next go-live. Saved on the account (the
   *  stream key's "enabled"), so the Simulcast dialog and the phone agree. */
  private restreamDisabled = new Set<StreamPlatform>();
  /** Each restream's outcome for the current live session. */
  private restreamStatus = new Map<StreamPlatform, MultistreamStatus>();
  multistreamError: string | null = null;

  /** The video source quick-picker's current mode; defaults to both on. */
  displayMode: DisplayMode = 'screen-cam';
  /** Device id for whichever video source is currently treated as "the screen" (main). */
  screenDeviceId: string | null = null;
  /** Device id for whichever video source is currently treated as "the webcam" (facecam). */
  webcamDeviceId: string | null = null;
  /** True once media has offered a primary+overlay pair to remember for Screen + cam mode. */
  isWebcamPrimary = false;
  private capturedDefaultDevices = false;

  private readonly chatMaxVisible = 12;

  /** The first setup, so a call pressed meanwhile waits for the cameras. */
  private setup: Promise<void> = Promise.resolve();
  private myUid: number | undefined;
  /** Someone is ringing us: their channel. */
  private ringing: { channel: string; close: () => void } | null = null;
  /** Call was pressed on the podcast page. */
  private callWhenReady = false;

  constructor(
    private readonly streamService: StreamService,
    public readonly deviceAuth: DeviceAuthService,
    private readonly router: Router,
    private readonly rtcStreamService: RtcStreamService,
    private readonly socket: RecordingSocketService,
    public readonly mediaInput: MediaInputService,
    private readonly userService: UserService,
    private readonly age: AgeService,
    private readonly birthdayPrompt: BirthdayPromptService,
    public readonly call: CallSessionService,
    private readonly orchestrator: CallOrchestratorService,
    private readonly rtc: RtcService,
    private readonly rtm: RtmService,
  ) {
    this.callWhenReady = wasPressed(this.router, 'call');
  }

  ngOnInit(): void {
    this.isAuthenticated$
      .pipe(takeUntil(this.destroy$))
      .subscribe((isAuthenticated) => {
        this.isAuthenticated = isAuthenticated;
        if (isAuthenticated && !this.channelName) {
          this.setup = this.init();
          if (this.callWhenReady) {
            this.callWhenReady = false;
            void this.setup.then(() => this.openCall());
          }
        } else if (!isAuthenticated) {
          void this.login();
        }
      });
    this.isLive$
      .pipe(takeUntil(this.destroy$))
      .subscribe((isLive) => (this.isLive = isLive));
    this.rtcStreamService.isPaused$
      .pipe(takeUntil(this.destroy$))
      .subscribe((isPaused) => (this.isPaused = isPaused));
    this.previewState$
      .pipe(takeUntil(this.destroy$))
      .subscribe((previewState) => (this.previewState = previewState));
    this.mediaState$
      .pipe(takeUntil(this.destroy$))
      .subscribe((media) => this.onMediaState(media));

    this.rtm.incomingInvite$
      .pipe(takeUntil(this.destroy$))
      .subscribe((invite) => void this.onInvite(invite.from, invite.channel, invite.media));
    this.rtm.callSignals$.pipe(takeUntil(this.destroy$)).subscribe((signal) => {
      // They hung up before we answered.
      if (signal.type === 'CALL_CANCEL' && signal.channel === this.ringing?.channel) this.ringing.close();
    });
    this.call.ended$.pipe(takeUntil(this.destroy$)).subscribe((message) => {
      this.callNotice = message;
      // Hanging up closes the tracks the preview was showing.
      void this.restorePreview();
    });
  }

  icon(name: string): string {
    return `url(/assets/icons/tv/${name}.svg)`;
  }

  /** Meter fill, 0-100. Loudness is 0-1; a muted source reads empty. */
  meterPercent(loudness: number, muted: boolean): number {
    return muted ? 0 : Math.round(Math.min(1, Math.max(0, loudness)) * 100);
  }

  /** Where the gain mark sits on the meter (gain is 0-1 in MediaInputService). */
  markPercent(level: number): number {
    return Math.round(Math.min(1, Math.max(0, level)) * 100);
  }

  selectWho(visibility: VideoVisibility): void {
    if (this.isLive || this.isStarting) return;
    this.whoCanWatch = visibilityChange(this.whoCanWatch, visibility);
  }

  /** On the picked price it turns that one off; one always stays on. */
  selectPrice(kind: 'rentPriceCents' | 'buyPriceCents', cents: number): void {
    if (this.isLive || this.isStarting) return;
    this.whoCanWatch = togglePrice(this.whoCanWatch, kind, cents) ?? this.whoCanWatch;
  }

  /** "Subscribers", or "Rent or buy · $2.99 · $9.99". */
  get whoLabel(): string {
    const { visibility } = this.whoCanWatch;
    const label = VIDEO_VISIBILITY_OPTIONS.find((o) => o.value === visibility)!.label;
    return visibility === 'rent_buy' ? `${label} · ${formatPrices(this.whoCanWatch)}` : label;
  }

  /** Live and listed: not while the start is still being confirmed. */
  get onAir(): boolean {
    return this.isLive && !this.isStarting;
  }

  /** The chip beside LIVE. Always "Public", as nothing limits who can watch a live yet. */
  get onAirWho(): { icon: string; label: string } {
    const option = VIDEO_VISIBILITY_OPTIONS.find((o) => o.value === this.whoCanWatch.visibility)!;
    const label = {
      free: 'Public',
      free_ads: 'Public · with ads',
    }[option.value as string] ?? `Public · saved as ${option.label}`;
    return { icon: option.icon, label };
  }

  /** "Sat", "Sun"... for the When row: days after tomorrow. */
  dayLabel(daysFromToday: number): string {
    const day = new Date();
    day.setDate(day.getDate() + daysFromToday);
    return day.toLocaleDateString(undefined, { weekday: 'short' });
  }

  /** Top-right chip: the simulcast destinations this live also goes to. */
  get alsoLiveOn(): string | null {
    const names = RESTREAM_TARGETS.filter((target) => {
      const state = this.restreamState(target);
      return state === 'on' || state === 'live';
    }).map((target) => target.label);
    if (names.length === 0) return null;
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  }

  /** Invite people into the live or the call (handoff: live > Invite people). */
  openInvite(): void {
    if (this.call.status === 'on') {
      this.openPeople({ channel: this.call.channel, call: this.call }).subscribe();
    } else if (this.channelName && this.isLive) {
      this.openPeople({ channel: this.channelName }).subscribe();
    }
  }

  /** Pause keeps the live going but sends black and silence until resumed. */
  async togglePause(): Promise<void> {
    if (!this.isLive || this.isPausing) return;
    this.isPausing = true;
    try {
      await this.rtcStreamService.setPaused(!this.isPaused);
    } catch {
      this.workflowError = this.isPaused
        ? "Couldn't resume the live. Try again."
        : "Couldn't pause the live. Try again.";
    } finally {
      this.isPausing = false;
    }
  }

  /** Podcast or Call is highlighted: the bar shows Private on and no live destinations. */
  get isPrivateChoice(): boolean {
    if (this.call.active) return this.call.kind !== 'live';
    return !this.isLive && !this.isStarting && this.highlightedAction !== 'live';
  }

  /** Nothing goes live from here: in a call, or about to podcast or call. */
  get isOffAir(): boolean {
    return this.call.active || this.isPrivateChoice;
  }

  /** From End until you're done with "Who can watch the replay?": nothing new starts. */
  isWrappingUp = false;
  private isConfirmingEnd = false;

  /** Go live stays focusable while the page sets up, so it can have the first focus. */
  get canGoLive(): boolean {
    return !this.isStarting && !this.isWrappingUp && !this.call.active && this.isReady &&
      this.previewState.status !== 'error' && !!this.mediaInput.snapshot.selection.videoDeviceId;
  }

  goLive(): void {
    if (this.canGoLive) void this.resumeWebcam();
  }

  /** Why the last call ended, when there is something to say. */
  callNotice: string | null = null;

  /** Call: pick someone, and the call opens right here. It is never live or recorded. */
  openCall(): void {
    if (this.isLive || this.isStarting || this.isWrappingUp || this.call.active) return;
    this.callNotice = null;
    this.openPeople({}).subscribe((choice) => {
      if (choice) void this.startCall(choice);
    });
  }

  private async startCall({ user, myUid }: CallChoice): Promise<void> {
    await this.inCall(`Couldn't call ${user.username}. Try again.`, (stream) =>
      this.call.start(myUid, user, stream),
    );
  }

  /** Runs a call step with the page's own picture and sound. */
  private async inCall(failure: string, enter: (stream: MediaStream) => Promise<void>): Promise<void> {
    this.workflowError = null;
    try {
      await this.setup;
      let stream = this.mediaInput.previewSnapshot.stream;
      if (!stream || stream.getVideoTracks()[0]?.readyState === 'ended') {
        if (!this.mediaInput.snapshot.selection.videoDeviceId) await this.mediaInput.initialize();
        stream = await this.refreshPreview();
      }
      if (!stream) throw new Error('No preview stream is available.');
      await this.mediaInput.resumeAudioContext();
      if (this.destroyed || this.isLive || this.isStarting) return;
      await enter(stream);
    } catch {
      this.workflowError = failure;
    }
  }

  private async onInvite(from: string, channel: string, media: 'audio' | 'video'): Promise<void> {
    if (channel === this.call.channel || channel === this.ringing?.channel) return;
    const busy = () => this.isLive || this.isStarting || this.isWrappingUp || this.call.active || this.destroyed;
    if (busy() || this.ringing) {
      await this.rtm.sendDecline(from, channel, 'busy').catch(() => undefined);
      return;
    }
    const ringing = { channel, cancelled: false, close: () => { ringing.cancelled = true; } };
    this.ringing = ringing;
    try {
      const user = await firstValueFrom(this.userService.getAgoraUser(from));
      if (ringing.cancelled || this.destroyed) return;
      const ref = this.dialog.open(AcceptCallModal, { data: { from: user.username, media, channel } });
      ringing.close = () => { ringing.cancelled = true; ref.close(false); };
      const accepted = !!(await firstValueFrom(ref.afterClosed()));
      if (ringing.cancelled) {
        this.callNotice = `${user.username} hung up.`;
      } else if (accepted && !busy() && this.myUid) {
        const myUid = this.myUid;
        this.callNotice = null;
        await this.inCall("Couldn't join. Ask them to call again.", (stream) =>
          this.call.join(myUid, channel, from, stream),
        );
      } else {
        await this.rtm.sendDecline(from, channel, 'user-declined');
      }
    } catch {
      this.workflowError = "Couldn't answer the call.";
    } finally {
      this.ringing = null;
    }
  }

  endCall(): void {
    void this.call.end();
  }

  /** Top left in a call: only call_ channels are calls; the rest are someone's podcast or live. */
  get callLabel(): string {
    return { call: 'Call', podcast: 'Guest on a podcast', live: 'Guest on a live' }[this.call.kind];
  }

  get callPrivacy(): string {
    return {
      call: 'Private call · not saved',
      podcast: 'Being recorded',
      live: 'Can be public · being recorded',
    }[this.call.kind];
  }

  readonly avatarColor = avatarColor;

  trackPerson(_: number, person: CallPerson): number {
    return person.user.agoraUserId;
  }

  initial(user: Auth0User): string {
    return (user.username?.[0] ?? 'U').toUpperCase();
  }

  private openPeople(data: InvitePeopleData) {
    const opener = document.activeElement;
    return this.dialog
      .open<InvitePeopleDialog, InvitePeopleData, CallChoice>(InvitePeopleDialog, {
        panelClass: 'spotlight-panel',
        autoFocus: false,
        maxWidth: '94vw',
        data,
      })
      .afterClosed()
      .pipe(
        tap((choice) => {
          // Back on the button it was opened from; a call brings its own buttons.
          if (!choice && opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
            opener.focus();
          }
        }),
      );
  }

  goTo(path: string): void {
    void this.router.navigate([path]);
  }

  /** Podcast: open the podcast page and start recording there. It never goes live. */
  startPodcast(): void {
    if (this.isWrappingUp) return;
    void this.router.navigate(['/podcast'], { state: { startRecording: true } });
  }

  /**
   * Whichever device MediaInputService happens to enumerate first becomes
   * "primary" by default, and that's arbitrary hardware ordering - not a
   * real preference. The first time both roles are known - which can be on
   * the very first device list, or later, if a camera (e.g. Continuity
   * Camera) enumerates after a "devicechange" event - flip the underlying
   * selection state synchronously so Screen + cam starts out
   * webcam-forward. The state flip itself is synchronous and side-effect
   * free, so it never races refreshPreview()'s getUserMedia call; only if
   * a preview/publish is already running (the late-arrival case) do we
   * also kick off the async refresh needed to update the live stream.
   */
  private onMediaState(media: MediaInputState): void {
    const primary = media.selection.videoDeviceId;
    const overlay = media.consoleSelection.overlayVideoDeviceId;

    if (!this.capturedDefaultDevices && primary && overlay) {
      // Two video sources are available - normalize into an explicit
      // screen/webcam pairing so Screen + cam starts out webcam-forward,
      // regardless of which one MediaInputService happened to default to.
      // Prefer identifying the actual console/capture hardware (see
      // classifyVideoPair) over raw enumeration order: order is arbitrary
      // hardware/driver ordering, and blindly trusting it can hand the
      // "webcam" role to a capture card (or vice versa) whenever both
      // happen to enumerate in an unexpected sequence.
      const { screenId, webcamId } = this.classifyVideoPair(
        primary,
        overlay,
        media.videoInputs,
      );
      this.screenDeviceId = screenId;
      this.webcamDeviceId = webcamId;
      this.capturedDefaultDevices = true;
      this.displayMode = 'screen-cam';

      this.mediaInput.selectVideo(webcamId);
      this.mediaInput.selectOverlayVideo(screenId);

      if (this.isReady) {
        // The second source only became known after the preview/publish
        // was already running (e.g. it enumerated late) - refresh the
        // live stream to match, not just the idle selection.
        void this.selectVideo(webcamId).then(() =>
          this.selectOverlayVideo(screenId),
        );
      }
    } else if (!this.capturedDefaultDevices && primary && !overlay) {
      // Exactly one video source is currently selected (no overlay).
      // That can mean two different things, and they need different
      // handling:
      //  (a) only one camera/capture device exists on this hardware at
      //      all - nothing to pair it with yet, or
      //  (b) the user previously chose Webcam-only or Screen-only mode
      //      (selectWebcamMode()/selectScreenMode() null out the overlay
      //      selection on purpose) and this component instance is
      //      remounting - e.g. after navigating away to another tab and
      //      back - with that single-source selection still in effect
      //      from MediaInputService's persisted state.
      // Relying only on `overlay` being null to mean "only one device
      // exists" (as this used to) conflates those two cases: on remount
      // in case (b), the *other*, deselected device is still sitting in
      // media.videoInputs, but its id was never learned by this fresh
      // component instance, so its mode button (Webcam or Screen) stayed
      // permanently disabled - the "not recognizing the webcam again"
      // bug. Checking the full device list instead of just the current
      // selection distinguishes the two cases correctly.
      const other = media.videoInputs.find(
        (device) => device.deviceId !== primary,
      );
      if (other) {
        // A second device is still enumerated - classify both ids from
        // the full list (case (b) above) so both mode buttons stay
        // usable, and preserve whichever single-source mode was already
        // active instead of forcing Screen + cam.
        const { screenId, webcamId } = this.classifyVideoPair(
          primary,
          other.deviceId,
          media.videoInputs,
        );
        this.screenDeviceId = screenId;
        this.webcamDeviceId = webcamId;
        this.displayMode = primary === webcamId ? 'webcam' : 'screen';
      } else {
        // Genuinely only one video source exists (case (a) above). If we
        // can positively identify it as the console/capture card,
        // surface it as "screen" rather than mislabeling it "webcam" - a
        // capture card alone should not make the Webcam button look
        // available. Otherwise treat it as the webcam.
        const primaryDevice = media.videoInputs.find(
          (device) => device.deviceId === primary,
        );
        if (primaryDevice?.isCaptureDevice) {
          this.screenDeviceId = primary;
          this.webcamDeviceId = null;
          this.displayMode = 'screen';
        } else {
          this.webcamDeviceId = primary;
          this.screenDeviceId = null;
          this.displayMode = 'webcam';
        }
      }
      this.capturedDefaultDevices = true;
    }

    this.isWebcamPrimary =
      !!media.selection.videoDeviceId &&
      media.selection.videoDeviceId === this.webcamDeviceId;
  }

  /**
   * MediaInputService pairs primary/overlay video by arbitrary enumeration
   * order, which is hardware/driver ordering, not a real preference. When
   * exactly one of the pair is positively identified as the console/HDMI
   * capture card (MediaInputDevice.isCaptureDevice - see
   * media-input-device-projection.ts), assign roles by that identity
   * instead, so a capture card and a real webcam land in the right slots
   * even if they happen to enumerate in the "wrong" order. When neither or
   * both are identified as capture hardware, there's no better signal
   * than order, so fall back to the existing enumeration-order default
   * (screen-cam starts webcam-forward).
   */
  private classifyVideoPair(
    primary: string,
    overlay: string,
    videoInputs: readonly MediaInputDevice[],
  ): { screenId: string; webcamId: string } {
    const primaryIsCapture = !!videoInputs.find(
      (device) => device.deviceId === primary,
    )?.isCaptureDevice;
    const overlayIsCapture = !!videoInputs.find(
      (device) => device.deviceId === overlay,
    )?.isCaptureDevice;

    if (primaryIsCapture && !overlayIsCapture) {
      return { screenId: primary, webcamId: overlay };
    }
    if (overlayIsCapture && !primaryIsCapture) {
      return { screenId: overlay, webcamId: primary };
    }
    return { screenId: primary, webcamId: overlay };
  }

  ngAfterViewInit(): void {
  }

  async init(): Promise<void> {
    if (this.isInitializing) return;
    this.isInitializing = true;
    this.workflowError = null;
    this.channelName = `host-${Math.random().toString(36).substring(2, 15)}`;

    try {
      await firstValueFrom(
        this.deviceAuth.user$.pipe(
          filter((user): user is NonNullable<typeof user> & { sub: string } => !!user?.sub),
          take(1),
        ),
      );

      // Going live is 18+ (the API checks too). Ask for a birthday first if there's none.
      const me = await this.age.getMe();
      const birthDate = await this.birthdayPrompt.ensureBirthDate(me.birthDate);
      if (!birthDate) {
        this.channelName = undefined;
        return;
      }
      if (this.age.ageOf(birthDate) < MIN_GO_LIVE_AGE) {
        this.workflowError = `You need to be ${MIN_GO_LIVE_AGE} or older to go live.`;
        this.channelName = undefined;
        return;
      }

      const token = await firstValueFrom(
        this.streamService.ensureReady(this.channelName),
      );
      if (!token.agoraUid) {
        throw new Error('The stream token response did not include an Agora UID.');
      }

      await this.mediaInput.initialize();
      if (this.mediaInput.snapshot.selection.videoDeviceId) {
        await this.refreshPreview();
      }

      await this.rtcStreamService.join(
        token.appId,
        this.channelName,
        token.rtcToken,
        token.agoraUid,
      );
      this.isReady = true;
      this.initializeChat();
      // Be reachable: calls ring on this page.
      this.myUid = token.agoraUid;
      void this.orchestrator.initForUser(token.agoraUid).catch(() => undefined);
      this.loadMultistreamTargets();
    } catch (e) {
      this.mediaInput.stopPreview();
      this.clearVideoElement();
      try {
        await this.rtcStreamService.leave();
      } catch {
        // Preserve the actionable setup error even if Agora cleanup also fails.
      }
      const code = e instanceof HttpErrorResponse ? e.error?.code : undefined;
      this.workflowError =
        code === 'too_young_to_go_live'
          ? `You need to be ${MIN_GO_LIVE_AGE} or older to go live.`
          : code === 'birthdate_required'
            ? 'Add your date of birth to go live, then try again.'
            : 'The stream could not be prepared. Check your connection and retry.';
      this.isReady = false;
      this.channelName = undefined;
    } finally {
      this.isInitializing = false;
    }
  }

  private initializeChat(): void {
    try {
      this.socket.connect();
      this.socket.joinRoom(this.channelName!);
      this.socket.chatMessage$
        .pipe(takeUntil(this.destroy$))
        .subscribe((message) => this.onChatMessage(message));
    } catch {
      // Chat is supplemental and must not invalidate a ready media session.
    }
  }

  /** Multistreaming is supplemental; failing to look up keys just disables the circles. */
  private loadMultistreamTargets(): void {
    this.userService
      .getStreamKeys()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (keys) => {
          this.restreamAvailable = new Set(
            RESTREAM_TARGETS.filter((target) =>
              keys.some(
                (key) =>
                  key.platform === target.platform &&
                  !!key.streamKey?.trim() &&
                  (!target.needsUrl || !!key.streamUrl?.trim()),
              ),
            ).map((target) => target.platform),
          );
          this.restreamDisabled = new Set(
            keys.filter((key) => key.enabled === false).map((key) => key.platform),
          );
        },
        error: () => (this.restreamAvailable = new Set()),
      });
  }

  restreamState(target: RestreamTarget): RestreamState {
    if (!this.restreamAvailable.has(target.platform)) return 'unavailable';
    if (this.isLive) {
      const status = this.restreamStatus.get(target.platform);
      if (!status) return 'off';
      return status.status === 'active' ? 'live' : 'error';
    }
    return this.restreamDisabled.has(target.platform) ? 'off' : 'on';
  }

  restreamLabel(target: RestreamTarget): string {
    return RESTREAM_LABELS[this.restreamState(target)](target.label);
  }

  /** Only changeable before going live; the choice is locked in while live. */
  toggleRestream(target: RestreamTarget): void {
    if (this.isLive || this.isStarting) return;
    if (!this.restreamAvailable.has(target.platform)) return;
    const on = this.restreamDisabled.has(target.platform);
    this.setRestreamOn(target.platform, on);
    // Shown at once; put back if the account couldn't be updated.
    this.userService.setStreamKeyEnabled(target.platform, on).subscribe({
      error: () => {
        this.setRestreamOn(target.platform, !on);
        this.multistreamError = `Couldn't switch ${target.label} ${on ? 'on' : 'off'}. Try again.`;
      },
    });
  }

  private setRestreamOn(platform: StreamPlatform, on: boolean): void {
    if (on) this.restreamDisabled.delete(platform);
    else this.restreamDisabled.add(platform);
  }

  /** Platforms the next go-live will also stream to. */
  get selectedRestreams(): StreamPlatform[] {
    return RESTREAM_TARGETS.map((target) => target.platform).filter(
      (platform) =>
        this.restreamAvailable.has(platform) &&
        !this.restreamDisabled.has(platform),
    );
  }

  trackRestreamTarget(_: number, target: RestreamTarget): StreamPlatform {
    return target.platform;
  }

  retrySetup(): Promise<void> {
    return this.init();
  }

  login(): Promise<boolean> {
    return this.router.navigate(['/login'], {
      queryParams: { returnUrl: this.router.url },
    });
  }

  /** Webcam becomes the main display; screen is turned off. */
  async selectWebcamMode(): Promise<void> {
    if (this.displayMode === 'webcam' || !this.webcamDeviceId) return;
    this.displayMode = 'webcam';
    await this.selectVideo(this.webcamDeviceId);
    await this.selectOverlayVideo('');
  }

  /** Screen becomes the main display; webcam is turned off. */
  async selectScreenMode(): Promise<void> {
    if (this.displayMode === 'screen' || !this.screenDeviceId) return;
    this.displayMode = 'screen';
    await this.selectVideo(this.screenDeviceId);
    await this.selectOverlayVideo('');
  }

  /** Both screen and webcam are live; webcam is the main display by default. */
  async selectScreenCamMode(): Promise<void> {
    if (this.displayMode === 'screen-cam') return;
    if (!this.screenDeviceId || !this.webcamDeviceId) return;
    this.displayMode = 'screen-cam';
    await this.selectVideo(this.webcamDeviceId);
    await this.selectOverlayVideo(this.screenDeviceId);
  }

  /** Webcam, then Screen, then Screen + cam, skipping what has no device. */
  private async nextLayout(): Promise<void> {
    const order: DisplayMode[] = ['webcam', 'screen', 'screen-cam'];
    const start = order.indexOf(this.displayMode);
    for (let step = 1; step < order.length; step++) {
      const next = order[(start + step) % order.length];
      if (next === 'webcam' && this.webcamDeviceId) return this.selectWebcamMode();
      if (next === 'screen' && this.screenDeviceId) return this.selectScreenMode();
      if (next === 'screen-cam' && this.webcamDeviceId && this.screenDeviceId) return this.selectScreenCamMode();
    }
  }

  /** Shortcuts for the live bar, wherever the highlight is. They do what its buttons do, when those are on. */
  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (isTyping(e)) return;
    // Muting can't wait for a dialog to close; the rest can.
    const inDialog = this.dialog.openDialogs.length > 0;
    const canChangePicture = !inDialog && !this.isApplyingInputs && !this.isStarting;
    switch (e.key) {
      case '[': // LB
        this.toggleMicrophoneMute();
        break;
      case ']': // RB
        this.toggleGameMute();
        break;
      case 'x': // X
        if (canChangePicture && this.displayMode === 'screen-cam') void this.swapSources();
        break;
      case 'y': // Y
        if (canChangePicture) void this.nextLayout();
        break;
      case 'Escape': // B
        // Otherwise it goes back a page. Never out of a live or a call: they have their own button.
        if (!inDialog && (this.isLive || this.isStarting || this.isWrappingUp || this.call.active)) e.preventDefault();
        break;
    }
  }

  selectVideo(deviceId: string): Promise<void> {
    return this.queueInputChange(async () => {
      const wasLive = this.rtcStreamService.isLive$.value;
      try {
        this.mediaInput.selectVideo(deviceId || null);
        const stream = await this.mediaInput.refreshPrimaryVideo();
        if (!stream) return;
        await this.mediaInput.refreshOverlayVideo();
        await this.mediaInput.refreshAudioSources();
        if (this.rtcStreamService.isLive$.value) {
          await this.rtcStreamService.replacePublishedVideo(stream);
          await this.syncPublishedAudio();
        }
        if (this.call.active) await this.rtc.replaceSource(stream);
        this.mediaInput.commitPrimaryVideoRefresh();
        await this.renderPrimaryPreview(stream);
      } catch {
        await this.handleInputChangeFailure(wasLive);
      }
    });
  }

  selectOverlayVideo(deviceId: string): Promise<void> {
    return this.queueInputChange(async () => {
      const wasLive = this.rtcStreamService.isLive$.value;
      try {
        this.mediaInput.selectOverlayVideo(deviceId || null);
        await this.mediaInput.refreshOverlayVideo();
      } catch {
        await this.handleInputChangeFailure(wasLive);
      }
    });
  }

  toggleGameMute(): void {
    this.mediaInput.setGameMuted(!this.mediaInput.audioMixSnapshot.gameMuted);
  }

  toggleMicrophoneMute(): void {
    this.mediaInput.setMicrophoneMuted(
      !this.mediaInput.audioMixSnapshot.microphoneMuted,
    );
  }

  swapSources(): Promise<void> {
    return this.queueInputChange(async () => {
      const wasLive = this.rtcStreamService.isLive$.value;
      try {
        this.mediaInput.swapSources();
        const stream = await this.mediaInput.refreshPrimaryVideo();
        await this.mediaInput.refreshOverlayVideo();
        await this.mediaInput.refreshAudioSources();
        if (stream && this.rtcStreamService.isLive$.value) {
          await this.rtcStreamService.replacePublishedVideo(stream);
          await this.syncPublishedAudio();
        }
        if (stream && this.call.active) await this.rtc.replaceSource(stream);
        if (stream) this.mediaInput.commitPrimaryVideoRefresh();
        if (stream) await this.renderPrimaryPreview(stream);
      } catch {
        await this.handleInputChangeFailure(wasLive);
      }
    });
  }

  private async syncPublishedAudio(): Promise<void> {
    if (!this.rtcStreamService.isLive$.value) return;
    const stream = this.mediaInput.previewSnapshot.stream;
    if (stream) await this.rtcStreamService.syncPublishedAudio(stream);
  }

  async toggleFullscreen(): Promise<void> {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await this.previewStageElement.nativeElement.requestFullscreen();
    }
  }

  async retryInputs(): Promise<void> {
    this.workflowError = null;
    await this.mediaInput.initialize();
    if (this.mediaInput.snapshot.selection.videoDeviceId) {
      await this.refreshPreview();
    }
  }

  async resumeWebcam(): Promise<void> {
    if (!this.channelName || this.isStarting || this.isWrappingUp || this.call.active) {
      return;
    }

    this.isStarting = true;
    this.workflowError = null;
    try {
      let stream = this.mediaInput.previewSnapshot.stream;
      if (!stream || stream.getVideoTracks()[0]?.readyState === 'ended') {
        stream = await this.refreshPreview();
      }
      if (!stream) {
        throw new Error('No preview stream is available.');
      }

      await this.mediaInput.resumeAudioContext();
      await this.rtcStreamService.startPublish(stream);
      const response = await this.streamService.start(
        this.channelName,
        undefined,
        true,
        this.selectedRestreams,
        this.whoCanWatch,
      );
      this.applyMultistreamResult(response?.multistream ?? []);
    } catch {
      await this.rtcStreamService.stopPublish();
      await this.restorePreview();
      this.workflowError =
        'Going live failed. Check the selected inputs and try again.';
    } finally {
      this.isStarting = false;
    }
  }

  /** A live can't be picked up again, so one wrong press mustn't end it. */
  askToEnd(): void {
    void this.confirmEnd('End your live?', 'It stops for everyone watching.', 'End live').then((end) => {
      if (end && this.isLive && !this.destroyed) void this.stopWebcam();
    });
  }

  /** The router asks before it opens another page, whatever was pressed to get there. */
  async canLeave(): Promise<boolean> {
    if (this.isLive) {
      if (!(await this.confirmEnd('End your live?', 'Leaving this page stops it for everyone watching.', 'End live'))) {
        return false;
      }
      if (this.isLive) await this.stopWebcam(false);
      return true;
    }
    return !this.call.active || this.confirmEnd('End your call?', 'Leaving this page hangs up.', 'End call');
  }

  private async confirmEnd(title: string, body: string, confirmBtnText: string): Promise<boolean> {
    // Already asking.
    if (this.isConfirmingEnd) return false;
    this.isConfirmingEnd = true;
    try {
      const ref = this.dialog.open(ConfirmEndStreamDialog, {
        panelClass: 'spotlight-panel',
        data: { title, body, confirmBtnText, cancelBtnText: 'Keep going' },
      });
      return !!(await firstValueFrom(ref.afterClosed()));
    } finally {
      this.isConfirmingEnd = false;
    }
  }

  /** Ends the live, then (unless something went wrong) asks who can watch the replay. */
  async stopWebcam(askAboutReplay = true): Promise<void> {
    if (!this.channelName || this.isWrappingUp) {
      return;
    }
    this.isWrappingUp = true;
    try {
      const saved = await this.endLive();
      if (saved && askAboutReplay && !this.destroyed) {
        await this.replay.ask(saved, 'live', () => !this.destroyed);
        if (this.destroyed) return;
        // It took the focus; take it back.
        if (this.goLiveElement?.isConnected) this.goLiveElement.focus();
      }
    } finally {
      this.isWrappingUp = false;
    }
  }

  /** What was saved; null when the API couldn't end it. */
  private async endLive(): Promise<SavedRecording | null> {
    this.restreamStatus.clear();
    this.multistreamError = null;

    let saved: SavedRecording | null = null;
    let stopFailed = false;
    let previewRestoreFailed = false;
    try {
      try {
        await this.rtcStreamService.stopPublish();
      } catch {
        stopFailed = true;
      }
      try {
        saved = (await this.streamService.stop(this.channelName!)) ?? {};
      } catch {
        stopFailed = true;
      }
    } finally {
      previewRestoreFailed = !(await this.restorePreview());
    }

    if (stopFailed) {
      this.workflowError =
        'The stream stopped locally, but some shutdown steps failed. Retry before going live again.';
    } else if (previewRestoreFailed) {
      this.workflowError =
        'The stream stopped, but the local preview could not be restarted. Review the selected inputs and retry.';
    }
    return saved;
  }

  private destroyed = false;

  ngOnDestroy(): void {
    this.destroyed = true;
    this.ringing?.close();
    if (this.channelName) this.socket.leaveRoom(this.channelName);
    this.destroy$.next();
    this.destroy$.complete();
    this.mediaInput.stopPreview();
    this.clearVideoElement();
    void this.rtcStreamService.leave().catch(() => undefined);
  }

  sendChat(): void {
    const text = this.chatText.trim();
    if (!text || !this.channelName) return;

    this.socket.sendChat(this.channelName, text);
    this.chatText = '';
  }

  trackChatMessage(
    _: number,
    message: ChatMessage & { key: string },
  ): string {
    return message.key;
  }

  private onChatMessage(message: ChatMessage): void {
    if (message.roomId !== this.channelName) return;

    const entry = {
      ...message,
      key: `${message.ts}-${Math.random().toString(36).slice(2)}`,
    };
    this.chatMessages = [...this.chatMessages, entry].slice(
      -this.chatMaxVisible,
    );
  }

  /**
   * The backend reports restream failures instead of failing the publish, so
   * the stream stays live here - surface the problem without ending it.
   */
  private applyMultistreamResult(results: MultistreamStatus[]): void {
    this.restreamStatus = new Map(
      results.map((result) => [result.platform, result]),
    );
    const byOutcome = (outcome: MultistreamStatus['status']) =>
      RESTREAM_TARGETS.filter(
        (target) => this.restreamStatus.get(target.platform)?.status === outcome,
      );
    const failed = byOutcome('error');
    if (failed.length === 0) {
      this.multistreamError = null;
      return;
    }
    const reasons = failed.map(
      (target) =>
        this.restreamStatus.get(target.platform)?.error ??
        `Could not start streaming to ${target.label}`,
    );
    const live = byOutcome('active').map((target) => target.label);
    const stillLive = live.length
      ? `You're still live here and on ${live.join(' and ')}.`
      : "You're still live here.";
    this.multistreamError = `${reasons.join('. ')}. ${stillLive}`;
  }

  private async refreshPreview(): Promise<MediaStream | null> {
    const stream = await this.mediaInput.startPreview();
    if (!stream) {
      this.clearVideoElement();
      return null;
    }

    await this.renderPrimaryPreview(stream);
    return stream;
  }

  private async restorePreview(): Promise<boolean> {
    if (this.destroyed) return false;
    try {
      return !!(await this.refreshPreview());
    } catch {
      this.mediaInput.stopPreview();
      this.clearVideoElement();
      return false;
    }
  }

  private async renderPrimaryPreview(stream: MediaStream): Promise<void> {
    const video = this.videoElement.nativeElement;
    video.muted = true;
    video.volume = 0;
    video.srcObject = new MediaStream(stream.getVideoTracks());
    try {
      await video.play();
    } catch {
      // The stream remains attached; a user gesture can resume autoplay.
    }
  }

  private clearVideoElement(): void {
    if (this.videoElement) {
      this.videoElement.nativeElement.srcObject = null;
    }
  }

  private async handleInputChangeFailure(wasLive: boolean): Promise<void> {
    if (wasLive) {
      await this.stopWebcam(false);
    } else if (this.call.active) {
      await this.call.end();
    } else {
      this.mediaInput.stopPreview();
      this.clearVideoElement();
    }
    this.workflowError =
      'The selected input could not be applied. Review the available devices and retry.';
  }

  private queueInputChange(operation: () => Promise<void>): Promise<void> {
    const queued = this.inputChangeQueue.then(async () => {
      this.isApplyingInputs = true;
      try {
        await operation();
      } finally {
        this.isApplyingInputs = false;
      }
    });
    this.inputChangeQueue = queued.catch(() => undefined);
    return queued;
  }
}
