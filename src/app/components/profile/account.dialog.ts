import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, Inject, OnDestroy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { first } from 'rxjs';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { formatSubscriptionPrice } from '../../models/subscription.model';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { SubscriptionService } from '../../services/subscription.service';
import { SubscriptionPriceDialog, SubscriptionPriceDialogData } from './subscription-price.dialog';

export type AccountChoice = 'youtube' | 'logout' | undefined;

// Account (handoff mockup 06_account): from your profile button, or "+ Menu" on your profile.
@Component({
  standalone: true,
  imports: [CommonModule, MatDialogModule, GamepadFocusableDirective],
  template: `
    <div class="account">
      <h2 class="account-name">{{ data.name }}</h2>
      <p class="account-sub">Your account. The stream keys moved to Simulcast.</p>

      <button gamepadFocusable class="row row--price" data-subscription
        [disabled]="price === null && !loadFailed" (click)="openSubscription()">
        <span class="row-text">
          <span class="row-title"><span class="ic" style="--ic: url(/assets/icons/tv/star.svg)"></span>Subscription price</span>
          <span class="row-sub" [class.row-sub--error]="loadFailed">{{ priceSub }}</span>
        </span>
        <span class="pill" *ngIf="price !== null">{{ format(price) }}</span>
      </button>

      <button gamepadFocusable class="row" data-manage [disabled]="opening" (click)="manageSubscriptions()">
        <span class="row-title"><span class="ic" style="--ic: url(/assets/icons/tv/star.svg)"></span>Manage subscriptions</span>
        <span class="row-sub" [class.row-sub--error]="manageError">{{ manageSub }}</span>
      </button>

      <button gamepadFocusable class="row" (click)="ref.close('youtube')">
        <span class="row-title"><span class="ic" style="--ic: url(/assets/icons/tv/youtube_channels.svg)"></span>YouTube Channels</span>
      </button>

      <a gamepadFocusable class="row" href="mailto:him&#64;skriin.com">
        <span class="row-title">Need help?</span>
        <span class="row-sub">him&#64;skriin.com</span>
      </a>

      <button gamepadFocusable class="row row--danger" (click)="ref.close('logout')">
        <span class="row-title"><span class="ic" style="--ic: url(/assets/icons/tv/log_out.svg)"></span>Log Out</span>
      </button>
    </div>
  `,
  styles: [`
    .account {
      padding: 32px 36px 28px; color: #fff; min-width: min(680px, 90vw); box-sizing: border-box;
      background: #19191c; border: 2px solid #2e2e33; border-radius: 24px;
    }
    .account-name { margin: 0; font: 600 32px/1.2 Inter, system-ui, sans-serif; }
    .account-sub { margin: 8px 0 20px; color: rgba(255,255,255,.72); font: 500 18px/1.3 Inter, system-ui, sans-serif; }
    .row {
      display: flex; flex-direction: column; align-items: flex-start; gap: 4px;
      width: 100%; box-sizing: border-box; margin-top: 12px; padding: 16px 22px;
      background: #26262a; border: 0; border-radius: 12px; color: #fff;
      text-align: left; text-decoration: none; cursor: pointer; font-family: Inter, system-ui, sans-serif;
    }
    .row:disabled { cursor: progress; }
    .row:focus, .row.gamepad-focused { outline: 4px solid #fff; outline-offset: 2px; }
    .row:focus:not(.gamepad-focused):not(:focus-visible) { outline: none; }
    .row--price { flex-direction: row; align-items: center; justify-content: space-between; gap: 16px; }
    .row-text { display: flex; flex-direction: column; gap: 4px; }
    .row-title { display: flex; align-items: center; gap: 12px; font-size: 22px; font-weight: 600; }
    .row-sub { font-size: 16px; color: rgba(255,255,255,.72); font-weight: 500; }
    .row-sub--error { color: #ff8a9e; }
    .row--danger { color: #ff5c7a; padding: 22px; }
    .pill {
      flex: none; padding: 8px 16px; border-radius: 999px; background: #3a3a40;
      font: 600 18px/1 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums;
    }
    .ic {
      width: 24px; height: 24px; flex: none; background: currentColor;
      -webkit-mask: var(--ic) center / contain no-repeat; mask: var(--ic) center / contain no-repeat;
    }
  `],
})
export class AccountDialog implements AfterViewInit, OnDestroy {
  /** Your subscription price in cents, once loaded. */
  price: number | null = null;
  loadFailed = false;

  /** Stripe's billing page is on its way. */
  opening = false;
  /** Why it couldn't open, in words for the person. */
  manageError: string | null = null;

  readonly format = formatSubscriptionPrice;

  /** What B did before this opened; put back on close. */
  private readonly previousBack: (() => boolean) | null;

  constructor(
    public ref: MatDialogRef<AccountDialog, AccountChoice>,
    @Inject(MAT_DIALOG_DATA) public data: { name: string },
    private readonly subscriptions: SubscriptionService,
    private readonly dialog: MatDialog,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly host: ElementRef<HTMLElement>,
  ) {
    this.previousBack = gamepadNav.getBackAction();
    gamepadNav.setBackAction(() => {
      ref.close();
      return true;
    });
    this.loadPrice();
  }

  get priceSub(): string {
    if (this.loadFailed) return 'Couldn’t load it. Press to try again.';
    if (this.price === null) return 'Loading…';
    return `${this.format(this.price)}/mo · one price for everything subscribers get`;
  }

  get manageSub(): string {
    if (this.opening) return 'Opening Stripe…';
    return this.manageError ?? 'Cancel, renew or change your card, on Stripe';
  }

  /** Off to Stripe's billing page in this tab; Stripe sends you back to this page. */
  manageSubscriptions(): void {
    this.opening = true;
    this.manageError = null;
    this.subscriptions.manage(window.location.href).pipe(first()).subscribe({
      next: (url) => window.location.assign(url),
      error: (e) => {
        this.opening = false;
        if (e?.status === 404) {
          this.manageError = 'You haven’t subscribed to anyone yet.';
        } else {
          console.warn('Couldn’t open Stripe’s billing page:', e);
          this.manageError = 'Couldn’t open Stripe. Press to try again.';
        }
      },
    });
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.focusPrice());
  }

  ngOnDestroy(): void {
    this.gamepadNav.setBackAction(this.previousBack);
  }

  /** Opens the price on top of this, or, after a failed load, tries the load again. */
  openSubscription(): void {
    if (this.price === null) {
      if (this.loadFailed) this.loadPrice();
      return;
    }
    const data: SubscriptionPriceDialogData = { priceCents: this.price };
    this.dialog
      .open(SubscriptionPriceDialog, { panelClass: 'spotlight-panel', autoFocus: false, data })
      .afterClosed()
      .pipe(first())
      .subscribe((saved) => {
        if (typeof saved === 'number') this.price = saved;
        setTimeout(() => this.focusPrice());
      });
  }

  private loadPrice(): void {
    this.loadFailed = false;
    this.subscriptions.get().pipe(first()).subscribe({
      next: ({ priceCents }) => (this.price = priceCents),
      error: (e) => {
        console.warn('Couldn’t load the subscription price:', e);
        this.loadFailed = true;
      },
    });
  }

  private focusPrice(): void {
    const el = this.host.nativeElement.querySelector<HTMLElement>('[data-subscription]');
    if (el) this.gamepadNav.requestFocus(el);
  }
}
