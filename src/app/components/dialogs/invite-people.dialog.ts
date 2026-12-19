import { Component, Inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Subject, combineLatest, filter, firstValueFrom, take, takeUntil } from 'rxjs';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { DeviceAuthService } from '../../services/device-auth.service';
import { UserService } from '../../services/user.service';
import { RtmService } from '../../services/agora/rtm.service';
import { CallOrchestratorService } from '../../services/agora/call-orchestrator.service';
import { Auth0User } from '../../models/auth0-user.model';

export interface InvitePeopleData {
  /** The live's channel: the people asked are invited to join it. */
  channel: string;
}

interface InviteRow {
  user: Auth0User;
  online: boolean;
  /** Asked to join: A again takes the ask back. */
  asked: boolean;
}

const AVATAR_COLORS = ['#7c3aed', '#14b8a6', '#d97706', '#2563eb', '#16a34a', '#db2777', '#0891b2'];

/**
 * Invite people (handoff: live, Invite people). One row per person: Call if
 * they are on now, Invite if not. A asks them; A again takes it back. B closes.
 * The "Anyone else" QR / join code column is not built yet.
 */
@Component({
  standalone: true,
  selector: 'app-invite-people-dialog',
  templateUrl: './invite-people.dialog.html',
  styleUrl: './invite-people.dialog.scss',
  imports: [CommonModule, MatDialogModule, GamepadFocusableDirective],
})
export class InvitePeopleDialog implements OnInit, OnDestroy {
  rows: InviteRow[] = [];
  loading = true;
  error: string | null = null;

  private myUid: number | undefined;
  private readonly asked = new Set<number>();
  private readonly destroy$ = new Subject<void>();

  constructor(
    @Inject(MAT_DIALOG_DATA) private readonly data: InvitePeopleData,
    private readonly ref: MatDialogRef<InvitePeopleDialog>,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly deviceAuth: DeviceAuthService,
    private readonly userService: UserService,
    private readonly rtm: RtmService,
    private readonly orchestrator: CallOrchestratorService,
  ) {}

  ngOnInit(): void {
    this.gamepadNav.clearFocus();
    this.gamepadNav.clearAuxButtonActions();
    this.gamepadNav.setBackAction(() => {
      this.ref.close();
      return true;
    });
    void this.load();
  }

  ngOnDestroy(): void {
    this.gamepadNav.setBackAction(null);
    this.destroy$.next();
    this.destroy$.complete();
  }

  private async load(): Promise<void> {
    try {
      const me = await firstValueFrom(this.deviceAuth.user$.pipe(filter((u) => !!u?.sub), take(1)));
      const account = await firstValueFrom(this.userService.getAuth0User(me!.sub!));
      this.myUid = account.agoraUserId;
      // Presence and invites go over RTM; sign in if this page hasn't yet.
      if (!this.rtm.isLoggedIn) {
        await this.orchestrator.initForUser(account.agoraUserId).catch(() => undefined);
      }
    } catch {
      this.error = "Couldn't load your account. Close and try again.";
      this.loading = false;
      return;
    }

    combineLatest([this.userService.getUsers(), this.rtm.onlineMap$])
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: ([users, online]) => {
          this.loading = false;
          this.rows = users
            .filter((u) => u.agoraUserId !== this.myUid)
            .map((user) => ({
              user,
              online: online.get(`${user.agoraUserId}`) === 'online',
              asked: this.asked.has(user.agoraUserId),
            }))
            .sort((a, b) => Number(b.online) - Number(a.online) || a.user.username.localeCompare(b.user.username));
        },
        error: () => {
          this.loading = false;
          this.error = "Couldn't load people. Close and try again.";
        },
      });
  }

  /** A on a row: call / invite them, or take it back. */
  async toggle(row: InviteRow): Promise<void> {
    const uid = `${row.user.agoraUserId}`;
    this.error = null;
    try {
      if (row.asked) {
        await this.rtm.sendCancel(uid, this.data.channel);
        this.asked.delete(row.user.agoraUserId);
      } else {
        await this.rtm.sendInvite([uid], this.data.channel, 'video');
        this.asked.add(row.user.agoraUserId);
      }
      row.asked = !row.asked;
    } catch {
      this.error = `Couldn't reach ${row.user.username}. Try again.`;
    }
  }

  actionLabel(row: InviteRow): string {
    if (row.asked) return row.online ? 'Calling…' : 'Invited';
    return row.online ? 'Call' : 'Invite';
  }

  presence(row: InviteRow): string {
    if (row.asked) return row.online ? 'Ringing · A to hang up' : 'Invited · A to take back';
    return row.online ? 'On skriin now' : 'Not on right now';
  }

  initial(user: Auth0User): string {
    return (user.username?.[0] ?? 'U').toUpperCase();
  }

  avatarColor(user: Auth0User): string {
    return AVATAR_COLORS[Math.abs(user.agoraUserId) % AVATAR_COLORS.length];
  }

  trackRow(_: number, row: InviteRow): number {
    return row.user.agoraUserId;
  }

  close(): void {
    this.ref.close();
  }
}
