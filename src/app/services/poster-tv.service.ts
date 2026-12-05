import { HttpClient } from '@angular/common/http';
import { Inject, Injectable, PLATFORM_ID, effect, signal, untracked } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { combineLatest, interval } from 'rxjs';
import { environment } from '../../environments/environment';
import { PosterTvState } from '../models/poster.model';
import { DeviceAuthService } from './device-auth.service';
import { RecordingSocketService } from './socket/recording.service';
import { TvModeService } from './tv-mode.service';

/** How often the TV checks in case it missed a push (a dropped socket, say). */
const REFRESH_MS = 60_000;

/**
 * What this account's TV should show, kept current: read from the API when the TV signs in or
 * its socket (re)connects, then followed through "poster:tv" pushes, with a check every minute
 * as a backstop. Only on the TV box; signed out, there's nothing to show.
 */
@Injectable({ providedIn: 'root' })
export class PosterTvService {
  readonly state = signal<PosterTvState | null>(null);
  private signedIn = false;

  constructor(
    private http: HttpClient,
    private deviceAuth: DeviceAuthService,
    private socket: RecordingSocketService,
    private tvMode: TvModeService,
    @Inject(PLATFORM_ID) platformId: object,
  ) {
    if (!isPlatformBrowser(platformId)) return;

    this.socket.posterTv$.subscribe((state) => this.apply(state));

    combineLatest([this.deviceAuth.isAuthenticated$, this.socket.connected$]).subscribe(
      ([signedIn, connected]) => {
        this.signedIn = signedIn;
        if (!signedIn) this.state.set(null);
        else if (connected) this.refresh();
      },
    );

    interval(REFRESH_MS).subscribe(() => this.refresh());

    // A page that turns into the TV after loading (a gamepad connects) reads it at once.
    effect(() => {
      if (this.tvMode.isTv()) untracked(() => this.refresh());
    });
  }

  /** Reads the current state from the API. */
  refresh(): void {
    if (!this.signedIn || !this.tvMode.isTv()) return;
    this.http.get<PosterTvState>(`${environment.baseUrl}/poster/tv`).subscribe({
      next: (state) => this.apply(state),
      error: (e) => console.warn("Couldn't read what the TV should show:", e),
    });
  }

  /** Takes a state unless it's older than the one the TV has (a slow reply after a push). */
  private apply(state: PosterTvState): void {
    if (!this.signedIn) return;
    const current = this.state();
    if (current && state.at < current.at) return;
    this.state.set(state);
  }
}
