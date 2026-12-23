import { Component, Inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { first } from 'rxjs';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { ChannelService } from '../../services/channel.service';
import { Video, videoSrc } from '../../models/video.model';
import { VIDEO_VISIBILITY_OPTIONS } from '../../models/video-visibility.model';
import {
  channelBlocker,
  formatClock,
  formatLength,
  MyChannel,
  MyChannelChange,
} from '../../models/channel.model';
import { ConfirmEndStreamDialog } from '../dialogs/confirm-stream.dialog';

export interface ChannelDialogData {
  channel: MyChannel;
  /** All your videos. */
  videos: Video[];
  /** Lengths the profile has already read from the videos, by id, in seconds. */
  measured: Record<number, number>;
}

type Setting = 'enabled' | 'loop' | 'adBreaks' | 'autoAddFree' | 'subscribersOnly';

/**
 * Your channel (handoff mockup: channel). Left: its switches and how close it is to looping.
 * Right: the lineup — what's on it, in order, then below the line everything that isn't.
 *
 * Below the line, A puts a video on (at the end). Above it, A picks a video up: up and down
 * move it, A puts it down (saved then), B puts it back. X takes it off. B closes.
 * Every change is saved as it's made; the dialog closes with the channel as saved.
 */
@Component({
  standalone: true,
  selector: 'app-channel-dialog',
  templateUrl: './channel.dialog.html',
  styleUrl: './channel.dialog.scss',
  imports: [CommonModule, MatDialogModule, GamepadFocusableDirective],
})
export class ChannelDialog implements OnInit, OnDestroy {
  channel: MyChannel;
  /** Lengths in seconds, from the API or read here. */
  lengths: Record<number, number> = {};
  saving = false;
  error: string | null = null;
  /** The lineup row with focus, for X. */
  focused: Video | null = null;
  /** A lineup video picked up with A, and where it was, to put it back with B. */
  moving: { video: Video; from: number[] } | null = null;

  readonly formatLength = formatLength;

  constructor(
    @Inject(MAT_DIALOG_DATA) private data: ChannelDialogData,
    private ref: MatDialogRef<ChannelDialog, MyChannel>,
    private channels: ChannelService,
    private dialog: MatDialog,
    private gamepadNav: GamepadNavigationService,
  ) {
    this.channel = data.channel;
    for (const video of data.videos) {
      const seconds = video.durationSeconds ?? data.measured[video.id];
      if (seconds) this.lengths[video.id] = seconds;
    }
  }

  ngOnInit(): void {
    this.gamepadNav.clearFocus();
    this.claimButtons();
    // Start on the Channel switch.
    setTimeout(() => this.focusEl('[data-setting="enabled"]'));
  }

  ngOnDestroy(): void {
    this.gamepadNav.setBackAction(null);
    this.gamepadNav.clearAuxButtonActions();
    this.gamepadNav.clearDpadActions();
  }

  private get byId(): Map<number, Video> {
    return new Map(this.data.videos.map(v => [v.id, v]));
  }

  /** On the channel, in order. */
  get lineup(): Video[] {
    const byId = this.byId;
    return this.channel.videoIds.flatMap(id => (byId.has(id) ? [byId.get(id)!] : []));
  }

  /** Everything else, newest first. */
  get notOn(): Video[] {
    return this.data.videos
      .filter(v => !this.channel.videoIds.includes(v.id))
      .sort((a, b) => b.id - a.id);
  }

  /** Known lengths of what's on it; the API's total while any are still unknown here. */
  get total(): number {
    const lineup = this.lineup;
    if (lineup.some(v => !this.lengths[v.id])) return Math.max(this.channel.totalSeconds, this.sum(lineup));
    return this.sum(lineup);
  }

  get min(): number { return this.channel.loopMinSeconds; }
  get canLoop(): boolean { return this.total >= this.min; }
  get looping(): boolean { return this.channel.loop && this.canLoop; }
  /** The bar runs a quarter past what Loop needs, so the mark is something to reach. */
  get fill(): number { return Math.min(this.total / (this.min * 1.25), 1) * 100; }
  get mark(): number { return 80; }

  get channelSub(): string {
    if (!this.channel.enabled) return 'Off · not on the watch page';
    return this.looping ? 'On · loops' : 'On · plays once';
  }

  label(video: Video): string {
    const option = VIDEO_VISIBILITY_OPTIONS.find(o => o.value === video.visibility);
    return option?.chip ?? option?.label ?? '';
  }

  /** The chip on a row below the line that can't simply go on. */
  blockedChip(video: Video): string | null {
    const blocker = channelBlocker(video, this.channel.subscribersOnly);
    if (blocker === 'private' || blocker === 'rent_buy') return 'Unavailable';
    if (blocker === 'subscribers') return 'Subscribers only';
    return null;
  }

  /** Where a title would go: videos have no titles yet, so their length. */
  lengthText(video: Video): string {
    const seconds = this.lengths[video.id];
    return seconds ? formatClock(seconds) : '–:––';
  }

  readonly src = videoSrc;

  measure(video: Video, event: Event): void {
    const seconds = (event.target as HTMLVideoElement).duration;
    if (Number.isFinite(seconds) && seconds > 0 && !this.lengths[video.id]) this.lengths[video.id] = seconds;
  }

  // ---- Settings ----

  toggle(setting: Setting): void {
    if (this.saving) return;
    if (setting === 'loop' && !this.canLoop) {
      this.error = `Loop opens at ${formatLength(this.min)} of video. Put ${formatLength(this.min - this.total)} more on.`;
      return;
    }
    if (setting === 'subscribersOnly' && this.channel.subscribersOnly) {
      this.openToEveryone();
      return;
    }
    const change: MyChannelChange = { [setting]: !this.channel[setting] };
    // Looping needs the lengths read here, so the API can tell it's long enough.
    if (setting === 'loop') Object.assign(change, this.withLengths(this.channel.videoIds));
    this.save(change, `[data-setting="${setting}"]`);
  }

  /** Subscribers only off: subscriber videos have to come off first, so ask. */
  private openToEveryone(): void {
    const subscriberIds = this.lineup.filter(v => v.visibility === 'subscribers').map(v => v.id);
    if (!subscriberIds.length) {
      this.save({ subscribersOnly: false }, '[data-setting="subscribersOnly"]');
      return;
    }
    const n = subscriberIds.length;
    this.confirm(
      'Open your channel to everyone?',
      `${n} subscriber ${n === 1 ? 'video comes' : 'videos come'} off it: they’re only for subscribers.`,
      'Open to everyone',
      () => this.save(
        { subscribersOnly: false, ...this.withLengths(this.channel.videoIds.filter(id => !subscriberIds.includes(id))) },
        '[data-setting="subscribersOnly"]',
      ),
      '[data-setting="subscribersOnly"]',
    );
  }

  // ---- Lineup ----

  /** A on a lineup row: pick it up, or put it down. */
  pick(video: Video): void {
    if (this.saving) return;
    if (this.moving) {
      this.drop();
      return;
    }
    this.moving = { video, from: [...this.channel.videoIds] };
    this.gamepadNav.setDpadActions({
      up: () => this.shift(-1),
      down: () => this.shift(1),
      left: () => {},
      right: () => {},
      // The stick (and W A S D) too, so nothing moves focus off the video being carried.
    }, { includeStick: true });
  }

  private shift(by: -1 | 1): void {
    if (!this.moving) return;
    const ids = [...this.channel.videoIds];
    const at = ids.indexOf(this.moving.video.id);
    const to = at + by;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    this.channel = { ...this.channel, videoIds: ids };
    this.focusRow(this.moving.video);
  }

  private drop(): void {
    const moving = this.moving;
    if (!moving) return;
    this.moving = null;
    this.gamepadNav.clearDpadActions();
    const ids = this.channel.videoIds;
    if (ids.join() === moving.from.join()) return;
    this.save({ videoIds: ids }, () => this.rowSelector(moving.video), moving.from);
  }

  /** B while moving: back where it was, nothing saved. */
  private putBack(): void {
    const moving = this.moving;
    if (!moving) return;
    this.moving = null;
    this.gamepadNav.clearDpadActions();
    this.channel = { ...this.channel, videoIds: moving.from };
    this.focusRow(moving.video);
  }

  /** X on a lineup row: off the channel. Focus stays where the row was. */
  takeOffFocused(): void {
    const video = this.focused;
    if (this.saving || this.moving || !video || !this.channel.videoIds.includes(video.id)) return;
    const lineup = this.lineup;
    const at = lineup.indexOf(video);
    const after = lineup[at + 1] ?? lineup[at - 1] ?? null;
    const ids = this.channel.videoIds.filter(id => id !== video.id);
    this.save({ videoIds: ids }, () => (after ? this.rowSelector(after) : this.rowSelector(video)));
  }

  /** A below the line: on at the end. Focus moves to the row that takes its place. */
  add(video: Video): void {
    if (this.saving || this.moving) return;
    const blocker = channelBlocker(video, this.channel.subscribersOnly);
    if (blocker === 'private') {
      this.error = 'Private videos can’t be on your channel. Publish it first.';
      return;
    }
    if (blocker === 'rent_buy') {
      this.error = 'Rent or buy videos can’t be on your channel. Make it free to put it on.';
      return;
    }
    const notOn = this.notOn;
    const next = notOn[notOn.indexOf(video) + 1] ?? notOn[notOn.indexOf(video) - 1] ?? null;
    const ids = [...this.channel.videoIds, video.id];
    const focus = () => this.rowSelector(next ?? video);
    if (blocker === 'subscribers') {
      this.confirm(
        'Make your channel subscribers only?',
        'Subscriber videos can only be on a channel that’s for subscribers only.',
        'Subscribers only',
        () => this.save({ subscribersOnly: true, ...this.withLengths(ids) }, focus),
        this.rowSelector(video),
      );
      return;
    }
    this.save(this.withLengths(ids), focus);
  }

  // ---- Saving ----

  /** Shows the change at once, saves it, and puts it back if it doesn't save. */
  private save(change: MyChannelChange, focus: string | (() => string), revertIds?: number[]): void {
    const before = revertIds ? { ...this.channel, videoIds: revertIds } : this.channel;
    const { durations: _, ...shown } = change;
    this.channel = { ...this.channel, ...shown };
    this.saving = true;
    this.error = null;
    this.focusEl(typeof focus === 'string' ? focus : focus());
    this.channels.update(change).pipe(first()).subscribe({
      next: saved => {
        this.saving = false;
        this.channel = saved;
        this.focusEl(typeof focus === 'string' ? focus : focus());
      },
      error: (e: HttpErrorResponse) => {
        this.saving = false;
        this.channel = before;
        const message = e.status === 400 ? [e.error?.message].flat()[0] : null;
        this.error = message ?? 'Couldn’t save your channel. Try again.';
        this.focusEl(typeof focus === 'string' ? focus : focus());
      },
    });
  }

  /** The list, with lengths read here that the API doesn't have yet. */
  private withLengths(ids: number[]): MyChannelChange {
    const byId = this.byId;
    const durations: Record<string, number> = {};
    for (const id of ids) {
      const video = byId.get(id);
      if (video && !video.durationSeconds && this.lengths[id]) durations[id] = this.lengths[id];
    }
    return { videoIds: ids, durations };
  }

  private sum(videos: Video[]): number {
    return videos.reduce((total, v) => total + (this.lengths[v.id] ?? 0), 0);
  }

  // ---- Controller and focus ----

  private claimButtons(): void {
    this.gamepadNav.setBackAction(() => {
      if (this.moving) this.putBack();
      else this.close();
      return true;
    });
    this.gamepadNav.setAuxButtonActions({ x: () => this.takeOffFocused() });
  }

  private confirm(title: string, body: string, confirmBtnText: string, yes: () => void, returnTo: string): void {
    this.dialog.open(ConfirmEndStreamDialog, {
      panelClass: 'spotlight-panel',
      data: { title, body, confirmBtnText, cancelBtnText: 'Cancel' },
    }).afterClosed().pipe(first()).subscribe(confirmed => {
      // The confirm takes B and the aux buttons; take them back.
      this.claimButtons();
      if (confirmed) yes();
      else this.focusEl(returnTo);
    });
  }

  trackId(_: number, video: Video): number {
    return video.id;
  }

  rowSelector(video: Video): string {
    return `[data-video="${video.id}"]`;
  }

  private focusRow(video: Video): void {
    this.focusEl(this.rowSelector(video));
  }

  /** After Angular has drawn the change. */
  private focusEl(selector: string): void {
    setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`app-channel-dialog ${selector}`);
      if (el) {
        this.gamepadNav.requestFocus(el);
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  close(): void {
    if (this.moving) this.putBack();
    this.ref.close(this.channel);
  }
}
