import { Component, Inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef, MatDialogState } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Subject, combineLatest, filter, firstValueFrom, map, startWith, take, takeUntil } from 'rxjs';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { DeviceAuthService } from '../../services/device-auth.service';
import { UserService } from '../../services/user.service';
import { RtmService } from '../../services/agora/rtm.service';
import { CallOrchestratorService } from '../../services/agora/call-orchestrator.service';
import { CallSessionService } from '../../services/agora/call-session.service';
import { Auth0User } from '../../models/auth0-user.model';
import { avatarColor } from '../../models/avatar-color';
import { channelKind } from '../../models/channel-kind';
import { TextKeyboardDialogComponent, TextKeyboardSuggestion } from '../search/text-keyboard-dialog.component';

export interface InvitePeopleData {
  /** The live's, podcast's or call's channel. Left out to call someone: it closes with who. */
  channel?: string;
  /** The call to add people to, or take them out of. */
  call?: CallSessionService;
}

/** Who to call, when opened without a channel. */
export interface CallChoice {
  user: Auth0User;
  myUid: number;
}

interface InviteRow {
  user: Auth0User;
  online: boolean;
  /** Asked to join: A again takes the ask back. */
  asked: boolean;
  /** In the call already. */
  joined: boolean;
}

const HEADINGS = {
  start: ['Call someone', 'Who do you want to call? It is private and nothing is saved.'],
  call: ['Invite people', 'They join your call. It is private and nothing is saved.'],
  podcast: ['Invite people', 'They join your podcast. It is recorded, and they are told so before they join.'],
  live: ['Invite people', 'They join your live. It is public, and they are told so before they join.'],
} as const;

/**
 * Invite people, or Call someone (handoff). Search, then one row per person: Call if
 * they are on now, Invite if not. A asks them; A again takes it back. B closes.
 * The "Anyone else" QR / join code column is not built yet.
 */
@Component({
  standalone: true,
  selector: 'app-invite-people-dialog',
  templateUrl: './invite-people.dialog.html',
  styleUrl: './invite-people.dialog.scss',
  imports: [CommonModule, MatDialogModule, MatIconModule, GamepadFocusableDirective],
})
export class InvitePeopleDialog implements OnInit, OnDestroy {
  rows: InviteRow[] = [];
  loading = true;
  error: string | null = null;
  readonly search = new FormControl('');
  readonly heading = HEADINGS[this.data.channel ? channelKind(this.data.channel) : 'start'];

  private myUid: number | undefined;
  private readonly asked = new Set<number>();
  private readonly destroy$ = new Subject<void>();

  constructor(
    @Inject(MAT_DIALOG_DATA) private readonly data: InvitePeopleData,
    private readonly ref: MatDialogRef<InvitePeopleDialog, CallChoice>,
    private readonly dialog: MatDialog,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly deviceAuth: DeviceAuthService,
    private readonly userService: UserService,
    private readonly rtm: RtmService,
    private readonly orchestrator: CallOrchestratorService,
  ) {}

  ngOnInit(): void {
    this.gamepadNav.clearFocus();
    this.gamepadNav.clearAuxButtonActions();
    this.claimBack();
    void this.load();
  }

  private claimBack(): void {
    this.gamepadNav.setBackAction(() => {
      this.ref.close();
      return true;
    });
  }

  /** The people whose name has what was typed; everyone when nothing was. */
  get shown(): InviteRow[] {
    const term = (this.search.value ?? '').trim().toLowerCase();
    return term ? this.rows.filter((r) => r.user.username.toLowerCase().includes(term)) : this.rows;
  }

  /** The app's on-screen keyboard, with matches as you type. Picking one acts like its row. */
  openSearch(): void {
    const keyboard = this.dialog.open(TextKeyboardDialogComponent, {
      width: '560px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      position: { top: '6%' },
      panelClass: 'spotlight-panel',
      backdropClass: 'spotlight-backdrop',
      autoFocus: false,
      data: {
        control: this.search,
        placeholder: 'Search people…',
        doneLabel: 'Done',
        // Nothing until something is typed, so the first press moves on the keyboard.
        suggestions$: this.search.valueChanges.pipe(
          startWith(this.search.value),
          map((term) =>
            (term ?? '').trim()
              ? this.shown.slice(0, 8).map((r) => ({ id: r.user.agoraUserId, label: r.user.username }))
              : [],
          ),
        ),
        onSelectSuggestion: (item: TextKeyboardSuggestion) => {
          const row = this.rows.find((r) => r.user.agoraUserId === item.id);
          keyboard.close();
          if (row) void this.toggle(row);
        },
      },
    });
    // The keyboard gives B up as it goes.
    keyboard.afterClosed().subscribe(() => {
      if (this.ref.getState() === MatDialogState.OPEN) this.claimBack();
    });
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
      await this.orchestrator.ensureSignedIn(account.agoraUserId).catch(() => undefined);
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
              ...this.askState(user),
            }))
            .sort((a, b) => Number(b.online) - Number(a.online) || a.user.username.localeCompare(b.user.username));
        },
        error: () => {
          this.loading = false;
          this.error = "Couldn't load people. Close and try again.";
        },
      });
  }

  private askState(user: Auth0User): { asked: boolean; joined: boolean } {
    const status = this.data.call?.find(user)?.status;
    return {
      asked: status === 'ringing' || this.asked.has(user.agoraUserId),
      joined: status === 'joined',
    };
  }

  /** A on a row: call / invite them, or take it back. */
  async toggle(row: InviteRow): Promise<void> {
    const { channel, call } = this.data;
    if (!channel) {
      if (this.myUid) this.ref.close({ user: row.user, myUid: this.myUid });
      return;
    }
    if (row.joined) return;
    const uid = `${row.user.agoraUserId}`;
    this.error = null;
    try {
      if (call) {
        await (row.asked ? call.cancel(row.user) : call.ring(row.user));
      } else if (row.asked) {
        await this.rtm.sendCancel(uid, channel);
        this.asked.delete(row.user.agoraUserId);
      } else {
        await this.rtm.sendInvite([uid], channel, 'video');
        this.asked.add(row.user.agoraUserId);
      }
      Object.assign(row, this.askState(row.user));
    } catch {
      this.error = `Couldn't reach ${row.user.username}. Try again.`;
    }
  }

  actionLabel(row: InviteRow): string {
    if (row.joined) return 'Joined';
    if (row.asked) return row.online ? 'Calling…' : 'Invited';
    return row.online ? 'Call' : 'Invite';
  }

  presence(row: InviteRow): string {
    if (row.joined) return 'In the call';
    if (row.asked) return row.online ? 'Ringing · A to hang up' : 'Invited · A to take back';
    return row.online ? 'On skriin now' : 'Not on right now';
  }

  initial(user: Auth0User): string {
    return (user.username?.[0] ?? 'U').toUpperCase();
  }

  readonly avatarColor = avatarColor;

  trackRow(_: number, row: InviteRow): number {
    return row.user.agoraUserId;
  }

  close(): void {
    this.ref.close();
  }
}
