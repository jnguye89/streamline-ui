import { Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { catchError, first, map, of, switchMap } from 'rxjs';
import { AccountChoice, AccountDialog } from '../components/profile/account.dialog';
import { ConfirmEndStreamDialog } from '../components/dialogs/confirm-stream.dialog';
import { YoutubeChannelsDialog } from '../components/dialogs/youtube-channels.dialog';
import { DeviceAuthService } from './device-auth.service';
import { UserService } from './user.service';

/**
 * Your account dialog (subscription price, YouTube Channels, help, Log Out), from the profile
 * button in the header and from "+ Menu" on your profile.
 */
@Injectable({ providedIn: 'root' })
export class AccountMenuService {
  constructor(
    private readonly dialog: MatDialog,
    private readonly deviceAuth: DeviceAuthService,
    private readonly users: UserService,
    private readonly router: Router,
  ) {}

  open(): void {
    // Already open (a second press of the button): leave it be.
    if (this.dialog.openDialogs.some((d) => d.componentInstance instanceof AccountDialog)) return;
    this.deviceAuth.user$
      .pipe(
        first(),
        switchMap((user) => {
          const fallback = user?.['nickname'] ?? user?.name ?? user?.email ?? 'Your account';
          if (!user?.sub) return of(fallback);
          // Your skriin username, as everyone else sees it.
          return this.users.getAuth0User(user.sub).pipe(
            map((u) => u?.username || fallback),
            catchError(() => of(fallback)),
          );
        }),
      )
      .subscribe((name) => {
        this.dialog
          .open<AccountDialog, { name: string }, AccountChoice>(AccountDialog, {
            panelClass: 'spotlight-panel',
            autoFocus: false,
            data: { name },
          })
          .afterClosed()
          .pipe(first())
          .subscribe((choice) => {
            if (choice === 'youtube') {
              this.dialog.open(YoutubeChannelsDialog, { panelClass: 'spotlight-panel', autoFocus: false });
            }
            if (choice === 'logout') this.confirmLogout();
          });
      });
  }

  private confirmLogout(): void {
    this.dialog
      .open(ConfirmEndStreamDialog, {
        panelClass: 'spotlight-panel',
        data: {
          title: 'Log Out',
          body: 'Are you sure you want to log out?',
          confirmBtnText: 'Log Out',
          cancelBtnText: 'Cancel',
        },
      })
      .afterClosed()
      .pipe(first())
      .subscribe((confirmed) => {
        if (!confirmed) return;
        this.deviceAuth.logout();
        this.router.navigate(['/']);
      });
  }
}
