import { CommonModule } from "@angular/common";
import { AfterViewInit, Component, ElementRef, inject, OnDestroy, OnInit, ViewChild, ViewEncapsulation } from "@angular/core";
import { FormControl, FormsModule, ReactiveFormsModule } from "@angular/forms";
import { CallOrchestratorService } from "../../services/agora/call-orchestrator.service";
import { RtmService } from "../../services/agora/rtm.service";
import { combineLatest, concatMap, filter, firstValueFrom, map, Observable, of, startWith, Subject, take, takeUntil } from "rxjs";
import { ActivatedRoute, Router } from "@angular/router";
import { Auth0User } from "../../models/auth0-user.model";
import { UserService } from "../../services/user.service";
import { AgoraService } from "../../services/agora/agora.service";
import { RtcService } from "../../services/agora/rtc.service";
import { MatDialog } from "@angular/material/dialog";
import { AcceptCallModal } from "./../calls/accept-call.components";
import { MatButtonModule } from "@angular/material/button";
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from "@angular/material/snack-bar";
import { RecordingSocketService } from "../../services/socket/recording.service";
import { MatIconModule } from "@angular/material/icon";
import { StreamService } from "../../services/stream.service";
import { DeviceAuthService, DeviceUser } from "../../services/device-auth.service";
import { GamepadFocusableDirective } from "../../directives/gamepad-focusable.directive";
import { TextKeyboardDialogComponent, TextKeyboardSuggestion } from "../search/text-keyboard-dialog.component";
import { GamepadNavigationService } from "../../services/gamepad-navigation.service";
import { InvitePeopleDialog } from "../dialogs/invite-people.dialog";

/** Podcasts are saved Private; you publish them from your profile. */
const PODCAST_VISIBILITY = { visibility: 'private' as const, rentPriceCents: null, buyPriceCents: null };

@Component({
  selector: "app-podcast",
  standalone: true,
  encapsulation: ViewEncapsulation.None,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MatButtonModule, MatSlideToggleModule,
    MatIconModule, GamepadFocusableDirective],
  templateUrl: "./podcast.component.html",
  styleUrl: "./podcast.component.scss",
})
export class PodcastComponent implements OnInit, AfterViewInit, OnDestroy {
  private dialog = inject(MatDialog);
  private gamepadNavigation = inject(GamepadNavigationService);
  // Mic on/off for the local preview stream (LB, or the LB button in the bar).
  micMuted = false;
  private destroy$ = new Subject<void>();
  private userId: number | undefined;
  sidebarCollapsed = false;
  isAuthenticated$ = this.deviceAuth.isAuthenticated$;
  users$: Observable<Auth0User[]> = of();
  // Live filter over users$ driven by the "Add person" search box - see
  // openPeopleSearch()/searchControl below. Reassigned alongside users$
  // itself in init()'s subscribe callback, for the same reason users$ is:
  // it needs to be built from the real getUsers() stream, not the of()
  // placeholder above (an already-completed empty observable would leave
  // combineLatest() with nothing to combine, and it would never emit).
  filteredUsers$: Observable<Auth0User[]> = of([]);
  // Bound to the "Add person" search input and shared with
  // TextKeyboardDialogComponent's on-screen keyboard - see
  // openPeopleSearch(). Typing on that keyboard updates this control
  // directly, which filteredUsers$ above reacts to live.
  searchControl = new FormControl('');
  user$: Observable<DeviceUser | null> = of();
  isVideo = true;
  isPodcast = false;
  isRecording = false;
  isStarting = false;
  isStopping = false;
  /** "0:58", "12:04", "1:02:09": how long this recording has run. */
  elapsed = '0:00';
  /** Mic loudness, 0-100, for the meter. */
  micLevel = 0;
  private recStartedAt = 0;
  private recTimer: ReturnType<typeof setInterval> | undefined;
  private meterFrame: number | undefined;
  private audioContext: AudioContext | undefined;
  isLive = false;
  channelName = '';
  token: string | undefined;

  constructor(
    private orchestrator: CallOrchestratorService,
    public rtm: RtmService,
    private deviceAuth: DeviceAuthService,
    private userService: UserService,
    private tokenApi: AgoraService,
    private rtc: RtcService,
    private snack: MatSnackBar,
    private router: Router,
    private route: ActivatedRoute,
    private streamservice: StreamService,
    private socket: RecordingSocketService) { }

  @ViewChild('localPreview') localPreview!: ElementRef<HTMLVideoElement>;
  private localStream: MediaStream | null = null;

  showUserPicker = false;
  selected: Record<number, boolean> = {};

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

  toggleUserPicker() {
    this.showUserPicker = !this.showUserPicker;
    if (!this.showUserPicker) {
      this.searchControl.setValue('');
    }
  }

  closeUserPicker() {
    this.showUserPicker = false;
    this.searchControl.setValue('');
  }

  // Opens the same on-screen keyboard the top-nav search icon uses (see
  // SearchDialogComponent), bound to this page's own searchControl instead
  // of a user-search API call - so typing here just live-filters the
  // already-loaded users$ list via filteredUsers$, no network round trip.
  // The dialog's own backdrop fully blurs/darkens the user-picker list
  // behind it, so filteredUsers$ updating live isn't visible to the user
  // while the dialog is open - suggestions$ mirrors those same matches
  // into a results list inside the dialog itself (same as global search),
  // and tapping/activating one toggles that person's selection via the
  // existing toggleSelection(), same as tapping their row in the list.
  openPeopleSearch() {
    this.dialog.open(TextKeyboardDialogComponent, {
      width: '560px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      position: { top: '6%' },
      panelClass: 'spotlight-panel',
      backdropClass: 'spotlight-backdrop',
      autoFocus: false,
      data: {
        control: this.searchControl,
        placeholder: 'Search users…',
        // Empty (not "everyone") until the user actually types something -
        // filteredUsers$ itself returns the full list for an empty term
        // (that's the right behavior for the page's own list behind the
        // dialog), but that would make results non-empty from the moment
        // the dialog opens. TextKeyboardDialogComponent's keyboard<->results
        // mode switch only triggers at the keyboard's boundary rows when
        // results.length > 0, so a non-empty list from frame one traps the
        // very first up/down press into results mode before the user has
        // typed anything - "moving around with the joystick" (grid
        // navigation) would stop working immediately. Gating on the raw
        // search term here (not just filteredUsers$'s output) keeps this
        // matching SearchDialogComponent's own contract: no query, no
        // results, full keyboard-grid navigation until you start typing.
        suggestions$: combineLatest([
          this.filteredUsers$,
          this.user$,
          this.searchControl.valueChanges.pipe(startWith(this.searchControl.value)),
        ]).pipe(
          map(([users, me, term]) => {
            if (!(term ?? '').trim()) return [];
            return users
              .filter(u => u.auth0UserId !== me?.sub)
              .slice(0, 8)
              .map(u => ({ id: u.agoraUserId, label: u.username }));
          })
        ),
        onSelectSuggestion: (item: TextKeyboardSuggestion) => this.toggleSelection(item.id as number),
        isSuggestionSelected: (item: TextKeyboardSuggestion) => !!this.selected[item.id as number],
      },
    });
  }

  online(uid: number) {
    return this.rtm.onlineMap$.value.get(`${uid}`) === 'online';
  }

  get selectedCount() {
    return Object.values(this.selected).filter(v => v).length;
  }

  get isConnected() {
    return this.rtc.isConnected();
  }

  onSidebarEnter() {
    this.sidebarCollapsed = false;
  }

  onSidebarLeave() {
    this.sidebarCollapsed = true;
  }

  toggleSidebar() {
    this.sidebarCollapsed = !this.sidebarCollapsed;
  }

  canSelect(id: number): boolean {
    const isSelected = this.selected[id];
    return isSelected || this.selectedCount < 4;
  }

  toggleSelection(id: number) {
    if (this.canSelect(id)) {
      this.selected[id] = !this.selected[id];
    }
  }

  async callSelected() {
    const users = await firstValueFrom(this.users$);

    const invitees = (users ?? [])
      .filter(u => !!this.selected?.[u.agoraUserId])
      .map(u => u.agoraUserId);

    if (invitees.length === 0 || !this.userId) return;

    try {
      this.channelName = `${this.isPodcast ? 'podcast' : 'call'}_${crypto.randomUUID()}`;
      console.log('call selected: ', this.channelName);
      await this.socket.connect();
      await this.orchestrator.startCall(this.userId, invitees, this.channelName, this.isVideo ? 'video' : 'audio');
      await firstValueFrom(this.streamservice.ensureReady(this.channelName));
    } catch (e) {
      console.error('startCall failed', e);
    }
  }

  async hangup() {
    await this.stopRecording();
    await this.orchestrator.hangup();
  }

  icon(name: string): string {
    return `url(/assets/icons/tv/${name}.svg)`;
  }

  goTo(path: string): void {
    void this.router.navigate([path]);
  }

  toggleMic(): void {
    this.micMuted = !this.micMuted;
    this.localStream?.getAudioTracks().forEach(track => track.enabled = !this.micMuted);
  }

  /** The page's controller buttons; dialogs take them over and give them back. */
  private claimGamepad(): void {
    this.gamepadNavigation.setAuxButtonActions({ lb: () => this.toggleMic() });
    // B: close the people picker first; while recording, nothing (Stop and
    // save is its own action); otherwise back to your profile.
    this.gamepadNavigation.setBackAction(() => {
      if (this.showUserPicker) { this.closeUserPicker(); return true; }
      if (this.isRecording || this.isStarting) return false;
      void this.router.navigate(['/profile']);
      return true;
    });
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
      })
      .afterClosed()
      .subscribe(() => this.claimGamepad());
  }

  async ngOnInit() {
    this.claimGamepad();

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
   * Podcast: record now. On your own, this first opens a channel just for
   * the recording (a call already has one); people can be invited into it.
   */
  async startRecording() {
    if (this.isRecording || this.isStarting) return;
    this.isStarting = true;
    try {
      if (!this.channelName) {
        if (!this.userId) throw new Error('Your account is still loading.');
        this.channelName = `podcast_${crypto.randomUUID()}`;
        await this.socket.connect();
        await this.orchestrator.startCall(this.userId, [], this.channelName, 'video');
        await firstValueFrom(this.streamservice.ensureReady(this.channelName));
      }
      this.socket.startRecording(this.channelName);
      await this.streamservice.start(this.channelName, undefined, false, [], PODCAST_VISIBILITY);
      this.setRecording(true);
    } catch (e) {
      console.error('startRecording failed', e);
      this.snack.open("Couldn't start recording. Try again.", 'Dismiss', { duration: 6000, verticalPosition: 'top' });
    } finally {
      this.isStarting = false;
    }
  }

  async stopRecording() {
    this.socket.stopRecording(this.channelName);
    await this.streamservice.stop(this.channelName);
    this.setRecording(false);
    this.isLive = false;
  }

  /** Stop and save: end the recording (it goes to your profile) and leave the channel. */
  async stopAndSave() {
    if (this.isStopping) return;
    this.isStopping = true;
    try {
      await this.hangup();
      this.channelName = '';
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

  async toggleLive() {
    if (this.isLive) {
      await this.streamservice.stopLive(this.channelName);
      this.isLive = false;
    } else {
      await this.streamservice.start(this.channelName, undefined, true);
      this.isLive = true;
    }
  }

  init() {
    this.isPodcast = this.route.snapshot.url.map(u => u.path).indexOf('podcast') != -1;
    this.user$ = this.deviceAuth.user$;
    this.user$.pipe(
      filter(r => !!r?.sub),
      concatMap(u => this.userService.getAuth0User(u?.sub!)),
      take(1))
      .subscribe(u => {
        this.userId = u.agoraUserId;
        this.orchestrator.initForUser(this.userId!);
        this.users$ = this.userService.getUsers();
        this.filteredUsers$ = combineLatest([
          this.users$,
          this.searchControl.valueChanges.pipe(startWith(this.searchControl.value)),
        ]).pipe(
          map(([users, term]) => {
            const q = (term ?? '').trim().toLowerCase();
            return q ? users.filter(u => u.username?.toLowerCase().includes(q)) : users;
          })
        );
      });

    this.rtm.incomingInvite$.subscribe(async ({ from, channel, media }) => {
      this.channelName = channel;
      const accepted = await this.openIncomingModal(from, media);

      if (accepted) {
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

    this.rtm.callSignals$.subscribe(async sig => {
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

  async openIncomingModal(from: string, media: 'audio' | 'video'): Promise<boolean> {
    const user = await firstValueFrom(this.userService.getAgoraUser(from));
    const ref = this.dialog.open(AcceptCallModal, {
      data: { from: user.username, media },
      disableClose: false,
    });

    const result = await firstValueFrom(ref.afterClosed());
    return !!result;
  }

  ngOnDestroy(): void {
    this.gamepadNavigation.clearAuxButtonActions();
    this.gamepadNavigation.setBackAction(null);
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
      } finally {
        this.destroy$.next();
        this.destroy$.complete();
      }
    })();
  }

}
