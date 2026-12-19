import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, HostListener, Inject, OnDestroy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import {
  digitsToPrice,
  formatSubscriptionPrice,
  isAllowedPrice,
  MAX_SUBSCRIPTION_PRICE_CENTS,
  MIN_SUBSCRIPTION_PRICE_CENTS,
  priceChoices,
  priceToDigits,
} from '../../models/subscription.model';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { SubscriptionService } from '../../services/subscription.service';

export interface SubscriptionPriceDialogData {
  /** The price saved now, in cents. */
  priceCents: number;
}

type View = 'pick' | 'own';

/**
 * Your monthly subscription price (handoff: subscription price, your own price). The prices
 * a press away, where A on one saves it; and your own, set one digit at a time with the
 * arrows: up and down change the digit, left and right go to the next, A saves, B goes back.
 * Closes with the price as saved.
 */
@Component({
  selector: 'app-subscription-price-dialog',
  standalone: true,
  imports: [CommonModule, MatDialogModule, GamepadFocusableDirective],
  templateUrl: './subscription-price.dialog.html',
  styleUrl: './subscription-price.dialog.scss',
})
export class SubscriptionPriceDialog implements AfterViewInit, OnDestroy {
  view: View = 'pick';
  price: number;
  saving = false;
  error: string | null = null;
  /** Your own price, a digit per box, and the box being changed. */
  digits: number[] = [];
  cursor = 0;

  readonly format = formatSubscriptionPrice;
  readonly min = formatSubscriptionPrice(MIN_SUBSCRIPTION_PRICE_CENTS);

  /** What B did before this opened; put back on close. */
  private readonly previousBack: (() => boolean) | null;

  constructor(
    private readonly ref: MatDialogRef<SubscriptionPriceDialog, number>,
    private readonly subscriptions: SubscriptionService,
    private readonly gamepadNav: GamepadNavigationService,
    private readonly host: ElementRef<HTMLElement>,
    @Inject(MAT_DIALOG_DATA) data: SubscriptionPriceDialogData,
  ) {
    this.price = data.priceCents;
    // B is back one step here, so Material mustn't also close on Escape.
    ref.disableClose = true;
    ref.backdropClick().subscribe(() => this.close());
    this.previousBack = gamepadNav.getBackAction();
    gamepadNav.setBackAction(() => {
      this.back();
      return true;
    });
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.focusPick());
  }

  ngOnDestroy(): void {
    this.leaveOwn();
    this.gamepadNav.setBackAction(this.previousBack);
  }

  get choices(): number[] {
    return priceChoices(this.price);
  }

  /** The dollar boxes before the first non-zero one are shown dimmed: $04.99 reads as $4.99. */
  dim(index: number): boolean {
    const dollarBoxes = this.digits.length - 2;
    if (index >= dollarBoxes - 1) return false;
    return this.digits.slice(0, index + 1).every((d) => d === 0);
  }

  /** The boxes before the cents, for the point between them. */
  get dollarBoxes(): number {
    return this.digits.length - 2;
  }

  // ---- Pick ----

  pick(cents: number): void {
    if (this.saving) return;
    if (cents === this.price) return;
    this.save(cents, () => this.focusPick());
  }

  openOwn(): void {
    if (this.saving) return;
    this.error = null;
    this.digits = priceToDigits(this.price);
    // Start on the dollars that matter: the last dollar box.
    this.cursor = this.dollarBoxes - 1;
    this.view = 'own';
    this.gamepadNav.clearFocus();
    this.gamepadNav.setDpadActions(
      {
        up: () => this.change(1),
        down: () => this.change(-1),
        left: () => this.moveCursor(-1),
        right: () => this.moveCursor(1),
      },
      // The stick (and W A S D) too, so nothing moves focus off the boxes.
      { includeStick: true },
    );
    this.gamepadNav.setActivateAction(() => {
      this.saveOwn();
      return true;
    });
  }

  // ---- Your own price ----

  change(by: 1 | -1, index = this.cursor): void {
    if (this.saving) return;
    this.cursor = index;
    this.error = null;
    this.digits[index] = (this.digits[index] + by + 10) % 10;
  }

  moveCursor(by: 1 | -1): void {
    this.cursor = Math.min(this.digits.length - 1, Math.max(0, this.cursor + by));
  }

  select(index: number): void {
    this.cursor = index;
  }

  /** Typing a digit on a keyboard fills the box and goes on to the next. */
  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (this.view !== 'own' || this.saving || !/^[0-9]$/.test(event.key)) return;
    event.preventDefault();
    this.error = null;
    this.digits[this.cursor] = Number(event.key);
    this.moveCursor(1);
  }

  saveOwn(): void {
    if (this.saving) return;
    const cents = digitsToPrice(this.digits);
    if (!isAllowedPrice(cents)) {
      this.error = `Pick a price from ${this.min} to ${formatSubscriptionPrice(MAX_SUBSCRIPTION_PRICE_CENTS)} a month.`;
      return;
    }
    if (cents === this.price) {
      this.backToPick();
      return;
    }
    this.save(cents, () => this.backToPick());
  }

  // ---- Both ----

  back(): void {
    if (this.view === 'own') this.backToPick();
    else this.close();
  }

  close(): void {
    this.ref.close(this.price);
  }

  private backToPick(): void {
    this.leaveOwn();
    this.error = null;
    this.view = 'pick';
    setTimeout(() => this.focusPick());
  }

  private leaveOwn(): void {
    this.gamepadNav.clearDpadActions();
    this.gamepadNav.clearActivateAction();
  }

  private save(cents: number, done: () => void): void {
    this.saving = true;
    this.error = null;
    this.subscriptions.setPrice(cents).subscribe({
      next: ({ priceCents }) => {
        this.saving = false;
        this.price = priceCents;
        done();
      },
      error: () => {
        this.saving = false;
        this.error = 'Couldn’t save that. Check your connection and try again.';
      },
    });
  }

  /** The price you have now, else the first. */
  private focusPick(): void {
    const root = this.host.nativeElement;
    const el = root.querySelector<HTMLElement>('.sp-price[aria-pressed="true"]')
      ?? root.querySelector<HTMLElement>('.sp-price');
    if (el) this.gamepadNav.requestFocus(el);
  }
}
