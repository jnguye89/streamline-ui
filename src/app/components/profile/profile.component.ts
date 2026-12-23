import {
  Component,
  OnDestroy,
  OnInit,
} from "@angular/core";
import { VideoService } from "../../services/video.service";
import { MatIconModule } from "@angular/material/icon";
import { MatTooltipModule } from "@angular/material/tooltip";
import { MatButtonModule } from "@angular/material/button";
import { MatDialog } from "@angular/material/dialog";
import { FlexLayoutModule } from "@angular/flex-layout";
import { concatMap, first, Subject, takeUntil, tap, timer } from "rxjs";
import { CommonModule } from "@angular/common";
import { ActivatedRoute, Router } from "@angular/router";
import { PlayerStateService } from "../../state/player-state.service";
import { DeviceAuthService } from "../../services/device-auth.service";
import { GamepadFocusableDirective } from "../../directives/gamepad-focusable.directive";
import { GamepadNavigationService } from "../../services/gamepad-navigation.service";
import { ConfirmEndStreamDialog } from "../dialogs/confirm-stream.dialog";
import { StreamKeysDialog } from "../dialogs/stream-keys.dialog";
import { SafeUrlPipe } from "../../pipes/safe-url.pipe";
import { CompactCountPipe } from "../../pipes/compact-count.pipe";
import { RouterLink } from "@angular/router";
import { UserService } from "../../services/user.service";
import { VideoOptionsDialog } from "./video-options.dialog";
import { MatSnackBar, MatSnackBarModule } from "@angular/material/snack-bar";
import { Video, isBusy, takeUpdate } from "../../models/video.model";
import { VIDEO_VISIBILITY_OPTIONS, VISIBILITY_KEYS, VideoVisibility, formatPrices, visibilityChange } from "../../models/video-visibility.model";
import { CHANNEL_BLOCKED, VISIBILITY_DIALOG_CONFIG, VisibilityDialog } from "./visibility.dialog";
import { AccountMenuService } from "../../services/account-menu.service";
import { UserAvatarComponent } from "../user-avatar/user-avatar.component";
import { ChannelService } from "../../services/channel.service";
import { MyChannel, channelBlocker } from "../../models/channel.model";
import { ChannelDialog, ChannelDialogData } from "./channel.dialog";

/** How often to look at videos that are still saving or being enhanced. */
const CHECK_MS = 10_000;

@Component({
  selector: "app-profile",
  standalone: true,
  imports: [MatIconModule, MatSnackBarModule, MatTooltipModule, MatButtonModule, FlexLayoutModule, CommonModule, RouterLink, UserAvatarComponent, GamepadFocusableDirective, SafeUrlPipe, CompactCountPipe],
  providers: [VideoService],
  templateUrl: "./profile.component.html",
  styleUrl: "./profile.component.scss",
})
export class ProfileComponent implements OnInit, OnDestroy {
  isAuthenticated$ = this.deviceAuth.isAuthenticated$;
  userId: string | null = null;
  currentUserSub: string | null = null;
  private destroy$ = new Subject<void>();
  videos: any[] = [];
  // Currently gamepad/keyboard-focused video tile (see the (focus) binding
  // on .video-item in the template) - what the Y aux action deletes.
  focusedVideo: any | null = null;
  isUploading = false;
  showPreviousButton: boolean = false;
  // Only true on an actual Skriin kiosk device - see WifiStatusService for
  // why a plain browser visitor never gets a truthy result here.
  wifiAvailable = false;
  // Number of simulcast destinations with a stream key saved.
  simulcastCount = 0;
  // Video id -> "m:ss" / "h:mm:ss", filled in as each card's metadata loads.
  durations: Record<number, string> = {};
  // Video id -> seconds, from the same metadata; sent with channel saves for
  // videos the API doesn't know the length of.
  private lengths: Record<number, number> = {};

  // Your channel (owner), or whether theirs is on (viewer).
  channel: MyChannel | null = null;
  viewerChannel: { on: boolean; count: number; loop: boolean; locked: boolean } | null = null;
  private savingChannel = false;

  private savingVisibility = new Set<number>();
  private destroyed = false;

  // Viewer view: the profile owner's name, from the API.
  ownerName = '';
  // Viewer view: the owner's photo (Auth0, mirrored by the API).
  ownerPicture: string | null = null;

  // Viewers never see private videos.
  get shownVideos(): any[] {
    return this.isOwnProfile ? this.videos : this.videos.filter(v => v.visibility !== 'private');
  }

  get subscriberVideoCount(): number {
    return this.videos.filter(v => v.visibility === 'subscribers').length;
  }

  get freeVideoCount(): number {
    return this.videos.filter(v => v.visibility === 'free' || v.visibility === 'free_ads').length;
  }

  // The username in /profile/:username (null on /profile, your own).
  private profileParam: string | null = null;
  // A /profile/:username link that names nobody.
  notFound = false;

  get isOwnProfile() {
    if (this.userId) return this.userId === this.currentUserSub;
    // /profile is yours; /profile/:username is someone else's until it has been looked up.
    return !this.profileParam;
  }

  constructor(
    private videoService: VideoService,
    public deviceAuth: DeviceAuthService,
    private route: ActivatedRoute,
    private router: Router,
    private store: PlayerStateService,
    private dialog: MatDialog,
    private userService: UserService,
    private snack: MatSnackBar,
    private readonly gamepadNavigation: GamepadNavigationService,
    private channelService: ChannelService,
    private accountMenu: AccountMenuService,
  ) { }

  ngOnInit(): void {
    this.profileParam = this.route.snapshot.paramMap.get("username");
    this.showPreviousButton = !!this.store.snapshot;

    const param = this.profileParam;
    if (!param) {
      this.load();
    } else if (param.includes('|')) {
      // An older link with an Auth0 id (auth0|...): show it, and put the username in the address.
      this.userId = param;
      this.load();
      this.userService.getAuth0User(param).pipe(first()).subscribe({
        next: u => {
          if (!this.destroyed && u?.username) this.showUsernameInUrl(u.username);
        },
        error: () => { },
      });
    } else {
      this.userService.getUserByUsername(param).pipe(first()).subscribe({
        next: u => {
          if (this.destroyed) return;
          this.userId = u.auth0UserId;
          this.ownerName = u.username;
          this.ownerPicture = u.picture ?? null;
          this.load();
        },
        error: () => {
          if (this.destroyed) return;
          this.notFound = true;
          this.ownerName = param;
          if (this.showPreviousButton) {
            this.gamepadNavigation.setBackAction(() => { this.goToWatch(); return true; });
          }
        },
      });
    }
  }

  private showUsernameInUrl(username: string): void {
    void this.router.navigate(['/profile', username], { replaceUrl: true, queryParamsHandling: 'preserve' });
  }

  private keepUp(): void {
    timer(CHECK_MS, CHECK_MS).pipe(takeUntil(this.destroy$)).subscribe(() => {
      for (const video of this.videos as Video[]) {
        if (!isBusy(video)) continue;
        this.videoService.getVideoById(video.id).pipe(first()).subscribe({
          next: latest => { if (latest) takeUpdate(video, latest); },
          error: () => { },
        });
      }
    });
  }

  private load(): void {
    // Y plays the focused video, holding Y deletes it (after asking).
    this.deviceAuth.user$.pipe(first()).subscribe(user => {
      this.currentUserSub = user?.sub ?? null;
      if (user && this.isOwnProfile) {
        this.loadSimulcastCount();
        this.loadChannel();
      }
    });

    if (this.isOwnProfile) {
      this.bindOwnerButtons();
      this.keepUp();
    } else {
      // Viewer key line: X Like, B Back to the video.
      this.gamepadNavigation.setAuxButtonActions({ x: () => this.likeFocusedVideo() });
      if (this.showPreviousButton) {
        this.gamepadNavigation.setBackAction(() => { this.goToWatch(); return true; });
      }
      this.channelService.getForUser(this.userId!).pipe(first()).subscribe({
        next: c => this.viewerChannel = { on: true, count: c.videos.length, loop: c.loop, locked: !!c.locked },
        error: () => this.viewerChannel = { on: false, count: 0, loop: false, locked: false },
      });
      this.userService.getAuth0User(this.userId!).pipe(first()).subscribe({
        next: u => {
          this.ownerName = u?.username ?? '';
          this.ownerPicture = u?.picture ?? null;
        },
        error: () => this.ownerName = '',
      });
    }

    if (!!this.userId) {
      this.videoService
        .getUserVideos(this.userId)
        .pipe(first())
        .subscribe((videos) => {
          this.videos = videos;
        });
    } else {
      this.deviceAuth.user$
        .pipe(
          first(),
          concatMap((user) => {
            if (!!user) {
              return this.videoService.getUserVideos(`${user.sub}`);
            } else {
              this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
              return [];
            }
          }),
          tap((videos) => {
            if (!!videos) this.videos = videos as any[];
          })
        )
        .subscribe();
    }
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.gamepadNavigation.clearAuxButtonActions();
    if (!this.isOwnProfile && this.showPreviousButton) this.gamepadNavigation.setBackAction(null);
    this.destroy$.next();
    this.destroy$.complete();
  }

  goToWatch() {
    const url = `/watch/${this.store.snapshot?.id}`;
    this.store.clear();
    this.router.navigate([url]);
  }

  openStreamKeys(): void {
    this.dialog.open(StreamKeysDialog, { panelClass: 'spotlight-panel', autoFocus: false })
      .afterClosed().pipe(first()).subscribe(() => {
        // The dialog took the controller buttons; take them back, and show
        // any keys or on/off changes on the Simulcast tile.
        this.bindOwnerButtons();
        this.loadSimulcastCount();
      });
  }

  // ---- Channel ----

  get channelTitlePill(): string {
    return this.channel?.enabled ? 'On' : 'Off';
  }

  get channelSub(): string {
    const c = this.channel;
    if (!c?.enabled) return `Off · ${this.freeVideoCount} free videos ready`;
    const n = c.videoIds.length;
    return `On · ${n} ${n === 1 ? 'video' : 'videos'} · ${c.loopActive ? 'loops' : 'plays once'}`;
  }

  get viewerChannelSub(): string {
    const c = this.viewerChannel;
    if (!c?.on) return 'Nothing playing';
    if (c.locked) return 'For subscribers';
    return `${c.count} ${c.count === 1 ? 'video' : 'videos'}${c.loop ? ' on a loop' : ''}`;
  }

  isOnChannel(video: Video | null): boolean {
    return !!video && !!this.channel?.videoIds.includes(video.id);
  }

  private loadChannel(): void {
    this.channelService.getMine().pipe(first()).subscribe({
      next: c => this.channel = c,
      error: () => this.channel = null,
    });
  }

  openChannel(): void {
    if (!this.channel || !this.canEdit) return;
    const data: ChannelDialogData = {
      channel: this.channel,
      videos: this.videos.filter(v => v.source !== 'YOUTUBE'),
      measured: this.lengths,
    };
    this.dialog.open(ChannelDialog, {
      // Material caps dialogs at 80vw; this one is drawn wider, so the cap matches it.
      panelClass: 'spotlight-panel', autoFocus: false, maxWidth: '94vw', data,
    })
      .afterClosed().pipe(first()).subscribe(saved => {
        if (this.destroyed) return;
        if (saved) this.channel = saved;
        // The dialog took the controller buttons; take them back.
        this.bindOwnerButtons();
        const tile = document.querySelector<HTMLElement>('.tile[data-tile="channel"]');
        if (tile) this.gamepadNavigation.requestFocus(tile);
      });
  }

  // X on a card that visibly has focus: on or off your channel.
  private toggleFocusedOnChannel(): void {
    const video = this.focusedVideo as Video | null;
    const channel = this.channel;
    const active = document.activeElement as HTMLElement | null;
    if (!this.canEdit || !video || !channel || this.savingChannel || this.dialog.openDialogs.length
      || active?.dataset['videoId'] !== String(video.id)) return;

    const on = channel.videoIds.includes(video.id);
    if (!on) {
      const blocker = channelBlocker(video, channel.subscribersOnly);
      if (blocker) {
        this.snack.open(CHANNEL_BLOCKED[blocker], 'Dismiss', { duration: 5000 });
        return;
      }
    }
    const videoIds = on ? channel.videoIds.filter(id => id !== video.id) : [...channel.videoIds, video.id];
    const durations: Record<string, number> = {};
    if (!on && !video.durationSeconds && this.lengths[video.id]) durations[video.id] = this.lengths[video.id];

    this.savingChannel = true;
    this.channel = { ...channel, videoIds };
    this.channelService.update({ videoIds, durations }).pipe(first()).subscribe({
      next: saved => {
        this.savingChannel = false;
        this.channel = saved;
      },
      error: () => {
        this.savingChannel = false;
        this.channel = channel;
        this.snack.open('Couldn’t change your channel. Try again.', 'Dismiss', { duration: 5000 });
      },
    });
  }

  private bindOwnerButtons(): void {
    this.gamepadNavigation.setAuxButtonActions({
      x: () => this.toggleFocusedOnChannel(),
      y: () => this.playFocusedVideo(),
      lb: () => this.pressVisibilityKey(VISIBILITY_KEYS.lb),
      rb: () => this.pressVisibilityKey(VISIBILITY_KEYS.rb),
      lt: () => this.pressVisibilityKey(VISIBILITY_KEYS.lt),
      rt: () => this.pressVisibilityKey(VISIBILITY_KEYS.rt),
    }, { y: () => this.deleteFocusedVideo() });
  }

  // Account (subscription price, YouTube Channels, help, Log Out) - behind "+ Menu",
  // and the profile button in the header.
  openAccount(): void {
    this.accountMenu.open();
  }

  icon(name: string): string {
    return `url(/assets/icons/tv/${name}.svg)`;
  }

  badgeFor(video: any) {
    const option = VIDEO_VISIBILITY_OPTIONS.find(o => o.value === video?.visibility);
    if (!option) return null;
    return {
      // A viewer sees Subscribers videos as locked (handoff mockup 30).
      icon: option.value === 'subscribers' && !this.isOwnProfile ? 'lock' : option.icon,
      label: (option.value === 'rent_buy' && formatPrices(video)) || option.chip || option.label,
      light: option.value === 'private',
    };
  }

  // Next to who can watch: the sparkle once it's enhanced, and on your own how that's going.
  enhancementChip(video: Video): { label: string; text: string } | null {
    switch (video.enhancement) {
      case 'waiting': return { label: 'Waiting to be enhanced', text: 'Waiting' };
      case 'running': return { label: 'Enhancing', text: 'Enhancing…' };
      case 'failed': return { label: 'Couldn’t enhance it', text: 'Failed' };
      default: return video.processedPath ? { label: 'Enhanced', text: '' } : null;
    }
  }

  // One press of LB/RB/LT/RT: that type, or Private when it already is that
  // type (handoff mockup 02, whose key line then reads "Private").
  keyLabel(type: VideoVisibility): string {
    const value = this.focusedVideo?.visibility === type ? 'private' : type;
    return VIDEO_VISIBILITY_OPTIONS.find(o => o.value === value)!.label;
  }

  pressVisibilityKey(type: VideoVisibility): void {
    // Only for a card that visibly has focus: not from the tiles, and not
    // from a dialog (its confirm buttons keep this page's keys bound).
    const video = this.focusedVideo;
    const active = document.activeElement as HTMLElement | null;
    if (!video || this.dialog.openDialogs.length || active?.dataset['videoId'] !== String(video.id)) return;
    this.setVisibility(video, video.visibility === type ? 'private' : type);
  }

  setVisibility(video: Video, visibility: VideoVisibility): void {
    if (!this.canEdit || this.savingVisibility.has(video.id)) return;
    this.savingVisibility.add(video.id);
    this.videoService.setVisibility(video.id, visibilityChange(video, visibility)).pipe(first()).subscribe({
      next: saved => {
        this.savingVisibility.delete(video.id);
        const { rentPriceCents, buyPriceCents } = saved;
        Object.assign(video, { visibility: saved.visibility, rentPriceCents, buyPriceCents });
        // Still on that card: straight to the prices (handoff mockup 03).
        if (saved.visibility === 'rent_buy' && this.focusedVideo === video && !this.dialog.openDialogs.length) {
          this.openVisibility(video, true);
        }
      },
      error: () => {
        this.savingVisibility.delete(video.id);
        this.snack.open('Couldn’t change who can watch. Try again.', 'Dismiss', { duration: 5000 });
      },
    });
  }

  openVisibility(video: Video, prices = false): void {
    if (!this.canEdit) return;
    this.dialog.open(VisibilityDialog, {
      ...VISIBILITY_DIALOG_CONFIG, data: { video, prices },
    }).afterClosed().pipe(first()).subscribe(result => {
      // The dialog took the controller buttons and focus; take them back.
      if (this.destroyed) return;
      this.bindOwnerButtons();
      // X there changes your channel.
      this.loadChannel();
      if (result === 'delete') this.deleteVideo(video);
      else this.focusCard(video);
    });
  }

  private focusCard(video: Video): void {
    const card = this.cardOf(video);
    if (card) this.gamepadNavigation.requestFocus(card);
  }

  // Hold Y on a card that visibly has focus: delete, which asks first.
  private deleteFocusedVideo(): void {
    const video = this.focusedVideo;
    const active = document.activeElement as HTMLElement | null;
    if (!this.canEdit || !video || this.dialog.openDialogs.length || active?.dataset['videoId'] !== String(video.id)) return;
    this.deleteVideo(video);
  }

  private cardOf(video: Video): HTMLElement | null {
    return document.querySelector<HTMLElement>(`.card[data-video-id="${video.id}"]`);
  }

  private get canEdit(): boolean {
    return this.isOwnProfile && !!this.deviceAuth.getAccessToken();
  }

  // What A does on the focused card, for the viewer key line.
  viewerAction(video: any): string {
    if (video?.visibility === 'subscribers') return 'Subscribe to watch';
    if (video?.visibility === 'rent_buy') return 'Rent or buy';
    return 'Play';
  }

  likeFocusedVideo(): void {
    const video = this.focusedVideo;
    if (!video || video.liked || !this.deviceAuth.getAccessToken()) return;
    this.videoService.addLike(video.id).pipe(first()).subscribe(() => {
      video.liked = true;
      video.likeCount = (video.likeCount ?? 0) + 1;
    });
  }

  openOptions(video: any): void {
    this.focusedVideo = video;
    this.dialog.open(VideoOptionsDialog, {
      panelClass: 'spotlight-panel',
      autoFocus: false,
      data: { videoId: video.id, ownerName: this.ownerName || 'this creator', duration: this.durations[video.id] ?? null },
    });
  }

  // The API's length, as the cards show it: locked videos have no metadata to read.
  lengthOf(video: Video): string | null {
    const secs = Math.round(video.durationSeconds ?? 0);
    if (secs <= 0) return null;
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  onMetadata(video: any, event: Event): void {
    const exact = (event.target as HTMLVideoElement).duration;
    const secs = Math.round(exact);
    if (!isFinite(secs) || secs <= 0) return;
    this.lengths[video.id] = exact;
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');
    this.durations[video.id] = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  private loadSimulcastCount(): void {
    this.userService.getStreamKeys().pipe(first()).subscribe({
      // Destinations with a key that are switched on for the next live.
      next: keys => this.simulcastCount = (keys ?? [])
        .filter(k => !!k.streamKey && k.enabled !== false).length,
      error: () => this.simulcastCount = 0,
    });
  }

  playFocusedVideo(): void {
    if (this.dialog.openDialogs.length) return;
    const video = this.focusedVideo && this.cardOf(this.focusedVideo)?.querySelector<HTMLVideoElement>('video.video-player');
    if (!video) return;
    if (video.paused) { void video.play(); } else { video.pause(); }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];
    this.isUploading = true;
    this.videoService
      .uploadToPresignedUrl(file)
      .catch(() => { this.isUploading = false; })
      .then(() => {
        this.isUploading = false;
        this.deviceAuth.user$.pipe(
          first(),
          concatMap(user => user ? this.videoService.getUserVideos(`${user.sub}`) : [])
        ).subscribe(videos => { this.videos = videos as any[]; });
      });
  }

  deleteVideo(video: any): void {
    const dialogRef = this.dialog.open(ConfirmEndStreamDialog, {
      panelClass: 'spotlight-panel',
      data: {
        title: 'Delete Video',
        body: 'Are you sure you want to delete this video? This cannot be undone.',
        confirmBtnText: 'Delete',
        cancelBtnText: 'Cancel',
      },
    });

    dialogRef.afterClosed().pipe(first()).subscribe((confirmed) => {
      if (!confirmed) {
        if (!this.destroyed) this.focusCard(video);
        return;
      }
      this.videoService.deleteVideo(video.id).pipe(first()).subscribe(() => {
        this.videos = this.videos.filter((v) => v.id !== video.id);
      });
    });
  }

  // A/Enter activation target (GamepadNavigationService.activateCurrent()
  // just calls .click() on the focused element, which for a video tile is
  // this handler). The event.target check is what keeps this from firing a
  // second time when a real mouse click bubbles up from something inside
  // the tile that already handles its own click - the native <video
  // controls> scrubber/play button, or the delete button above - since
  // those clicks target a descendant, not .video-item itself. A synthetic
  // .click() called directly on .video-item (the gamepad/keyboard path)
  // always targets .video-item itself, so it always passes this check.
  //
  // Looks up the tile's own <video> via querySelector at click time rather
  // than a #template-ref variable - the <video> is inside *ngIf, and *ngIf
  // desugars to its own <ng-template>, which puts a template-ref declared
  // on an element inside it out of scope for bindings outside that *ngIf
  // (an Angular NG9 template error, not a runtime one - this fixes it by
  // not needing a compile-time reference across that boundary at all).
  onTileClick(event: MouseEvent, item: Video): void {
    if (event.target !== event.currentTarget) return;
    if (this.canEdit) {
      // Your own video: A (or a click) is "More" - who can watch. Y plays.
      this.focusedVideo = item;
      this.openVisibility(item);
      return;
    }
    if (item.locked) {
      const who = this.ownerName || 'this creator';
      this.snack.open(`Subscribers only. Subscribe to ${who} in the skriin app to watch.`, 'Dismiss', { duration: 5000 });
      return;
    }
    const tile = event.currentTarget as HTMLElement;
    const video = tile.querySelector<HTMLVideoElement>('video.video-player');
    if (!video) return; // YouTube tiles have no native <video> to toggle
    if (video.paused) { void video.play(); } else { video.pause(); }
  }
}
