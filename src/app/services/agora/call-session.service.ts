import { Injectable, NgZone, OnDestroy } from '@angular/core';
import { Observable, Subject, catchError, firstValueFrom, of, takeUntil } from 'rxjs';
import { Auth0User } from '../../models/auth0-user.model';
import { ChannelKind, channelKind } from '../../models/channel-kind';
import { UserService } from '../user.service';
import { AgoraService } from './agora.service';
import { RtcService } from './rtc.service';
import { RtmService } from './rtm.service';

export interface CallPerson {
  user: Auth0User;
  status: 'ringing' | 'joined';
}

/**
 * The call on the Live page: who is ringing, who has joined, and for how long.
 * It sends the page's own picture and sound. Calls are private: nothing here
 * records or publishes, and the API refuses to for call_ channels.
 */
@Injectable()
export class CallSessionService implements OnDestroy {
  /** 'on' once we are in the channel, also while everyone is still ringing. */
  status: 'idle' | 'starting' | 'on' = 'idle';
  kind: ChannelKind = 'call';
  channel = '';
  people: CallPerson[] = [];
  /** "0:09": since the first person joined; null while ringing. */
  elapsed: string | null = null;
  /** The call is over and its tracks are closed; the reason, when there is something to say. */
  readonly ended$ = new Subject<string | null>();

  private startedAt = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly destroy$ = new Subject<void>();

  constructor(
    private readonly rtc: RtcService,
    private readonly rtm: RtmService,
    private readonly tokens: AgoraService,
    private readonly users: UserService,
    private readonly zone: NgZone,
  ) {
    this.on(this.rtc.remoteUids$, (uids) => this.onRemotes(uids));
    // The last person leaving hangs up for us.
    this.on(this.rtc.left$, () => {
      if (this.status !== 'on') return;
      this.reset();
      this.ended$.next('Call ended.');
    });
    this.on(this.rtm.callSignals$, (signal) => {
      if (signal.type !== 'CALL_DECLINE' || signal.channel !== this.channel) return;
      const person = this.people.find((p) => `${p.user.agoraUserId}` === signal.from);
      if (person?.status !== 'ringing') return;
      this.people = this.people.filter((p) => p !== person);
      if (this.people.length === 0) void this.end(`${person.user.username} can't take the call.`);
    });
  }

  /** Agora may call back outside Angular, which would leave the page stale. */
  private on<T>(events: Observable<T>, handle: (event: T) => void): void {
    events.pipe(takeUntil(this.destroy$)).subscribe((event) => this.zone.run(() => handle(event)));
  }

  get active(): boolean {
    return this.status !== 'idle';
  }

  /** Call someone: open a private channel, then ring them. */
  async start(myUid: number, user: Auth0User, stream: MediaStream): Promise<void> {
    if (this.active) return;
    const channel = `call_${crypto.randomUUID()}`;
    if (!(await this.enter(myUid, channel, stream))) return;
    try {
      await this.ring(user);
    } catch (error) {
      await this.end();
      throw error;
    }
  }

  /** Join a call (or a podcast or live) we were invited to. */
  async join(myUid: number, channel: string, from: string, stream: MediaStream): Promise<void> {
    if (this.active) return;
    if (await this.enter(myUid, channel, stream)) await this.rtm.sendAccept(from, channel, true);
  }

  async ring(user: Auth0User): Promise<void> {
    if (this.status !== 'on' || this.find(user)) return;
    await this.rtm.sendInvite([`${user.agoraUserId}`], this.channel, 'video');
    if (!this.find(user)) this.people = [...this.people, { user, status: 'ringing' }];
  }

  /** Take a ring back. */
  async cancel(user: Auth0User): Promise<void> {
    if (this.find(user)?.status !== 'ringing') return;
    await this.rtm.sendCancel(`${user.agoraUserId}`, this.channel);
    this.people = this.people.filter((p) => p.user.agoraUserId !== user.agoraUserId || p.status !== 'ringing');
  }

  find(user: Auth0User): CallPerson | undefined {
    return this.people.find((p) => p.user.agoraUserId === user.agoraUserId);
  }

  async end(message: string | null = null): Promise<void> {
    if (!this.active) return;
    const { channel } = this;
    const ringing = this.people.filter((p) => p.status === 'ringing');
    this.reset();
    await Promise.all(
      ringing.map((p) => this.rtm.sendCancel(`${p.user.agoraUserId}`, channel).catch(() => undefined)),
    );
    await this.rtc.leave().catch(() => undefined);
    this.ended$.next(message);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    void this.end();
  }

  /** False when the call was ended, or the page left, while it was connecting. */
  private async enter(myUid: number, channel: string, stream: MediaStream): Promise<boolean> {
    this.status = 'starting';
    this.channel = channel;
    this.kind = channelKind(channel);
    const over = () => this.channel !== channel;
    try {
      const { appId, rtcToken } = await firstValueFrom(this.tokens.createTokens(myUid, channel));
      if (over()) return false;
      await this.rtc.join(appId, channel, myUid, rtcToken, true, stream);
      if (over()) {
        await this.rtc.leave();
        return false;
      }
      this.status = 'on';
      return true;
    } catch (error) {
      await this.rtc.leave().catch(() => undefined);
      if (over()) return false;
      this.reset();
      this.ended$.next(null);
      throw error;
    }
  }

  private onRemotes(uids: number[]): void {
    if (!this.active) return;
    this.people = this.people
      .filter((p) => p.status === 'ringing' || uids.includes(p.user.agoraUserId))
      .map((p) => (uids.includes(p.user.agoraUserId) ? { ...p, status: 'joined' as const } : p));
    if (uids.length && !this.timer) this.startTimer();

    const { channel } = this;
    for (const uid of uids) {
      if (this.people.some((p) => p.user.agoraUserId === uid)) continue;
      // Someone else's guest, or the person who called us.
      this.users
        .getAgoraUser(`${uid}`)
        .pipe(catchError(() => of({ auth0UserId: '', username: 'Guest', agoraUserId: uid } as Auth0User)))
        .subscribe((user) => {
          const here = this.channel === channel && this.rtc.remoteUids$.value.includes(uid);
          if (here && !this.people.some((p) => p.user.agoraUserId === uid)) {
            this.people = [...this.people, { user: { ...user, agoraUserId: uid }, status: 'joined' }];
          }
        });
    }
  }

  private startTimer(): void {
    this.startedAt = Date.now();
    this.elapsed = '0:00';
    this.timer = setInterval(() => {
      const total = Math.floor((Date.now() - this.startedAt) / 1000);
      const pad = (n: number) => `${n}`.padStart(2, '0');
      const [h, m, s] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
      this.elapsed = h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
    }, 1000);
  }

  private reset(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.elapsed = null;
    this.status = 'idle';
    this.channel = '';
    this.people = [];
  }
}
