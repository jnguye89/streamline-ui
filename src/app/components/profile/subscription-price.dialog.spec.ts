import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { of, Subject, throwError } from 'rxjs';
import { SubscriptionPriceDialog } from './subscription-price.dialog';
import { SubscriptionService } from '../../services/subscription.service';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';
import { digitsToPrice, priceChoices, priceToDigits } from '../../models/subscription.model';

describe('subscription price helpers', () => {
  it('splits a price into a digit per box', () => {
    expect(priceToDigits(499)).toEqual([0, 4, 9, 9]);
    expect(priceToDigits(1499)).toEqual([1, 4, 9, 9]);
    expect(priceToDigits(12_500)).toEqual([1, 2, 5, 0, 0]);
    expect(digitsToPrice([0, 7, 5, 0])).toBe(750);
  });

  it('offers your own price among the presets', () => {
    expect(priceChoices(499)).toEqual([299, 499, 999, 1499]);
    expect(priceChoices(750)).toEqual([299, 499, 750, 999, 1499]);
  });
});

describe('SubscriptionPriceDialog', () => {
  let fixture: ComponentFixture<SubscriptionPriceDialog>;
  let dialog: SubscriptionPriceDialog;
  let subscriptions: jasmine.SpyObj<SubscriptionService>;
  let nav: jasmine.SpyObj<GamepadNavigationService>;
  let ref: jasmine.SpyObj<MatDialogRef<SubscriptionPriceDialog, number>>;
  const previousBack = () => false;

  beforeEach(() => {
    subscriptions = jasmine.createSpyObj('SubscriptionService', ['setPrice']);
    subscriptions.setPrice.and.callFake((priceCents: number) => of({ priceCents }));
    nav = jasmine.createSpyObj('GamepadNavigationService', [
      'clearFocus', 'getBackAction', 'setBackAction', 'setDpadActions', 'clearDpadActions',
      'setActivateAction', 'clearActivateAction', 'requestFocus', 'register', 'unregister',
    ]);
    nav.getBackAction.and.returnValue(previousBack);
    ref = jasmine.createSpyObj('MatDialogRef', ['close', 'backdropClick']);
    ref.backdropClick.and.returnValue(new Subject<MouseEvent>());

    TestBed.configureTestingModule({
      imports: [SubscriptionPriceDialog],
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: { priceCents: 499 } },
        { provide: MatDialogRef, useValue: ref },
        { provide: SubscriptionService, useValue: subscriptions },
        { provide: GamepadNavigationService, useValue: nav },
      ],
    });
    fixture = TestBed.createComponent(SubscriptionPriceDialog);
    dialog = fixture.componentInstance;
    fixture.detectChanges();
  });

  const backAction = () => nav.setBackAction.calls.mostRecent().args[0]!;
  const dpad = () => nav.setDpadActions.calls.mostRecent().args[0];
  const activate = () => nav.setActivateAction.calls.mostRecent().args[0]!;

  it('saves a preset when picked', () => {
    dialog.pick(999);
    expect(subscriptions.setPrice).toHaveBeenCalledWith(999);
    expect(dialog.price).toBe(999);
  });

  it('doesn’t save the price you already have', () => {
    dialog.pick(499);
    expect(subscriptions.setPrice).not.toHaveBeenCalled();
  });

  it('keeps the old price and says so when saving fails', () => {
    subscriptions.setPrice.and.returnValue(throwError(() => new Error('offline')));
    dialog.pick(999);
    expect(dialog.price).toBe(499);
    expect(dialog.error).toContain('Couldn’t save');
  });

  it('sets your own price with the arrows and saves it with A', () => {
    dialog.openOwn();
    expect(dialog.digits).toEqual([0, 4, 9, 9]);
    expect(dialog.cursor).toBe(1); // on the dollars
    dpad().up!(); // $5.99
    dpad().up!(); // $6.99
    dpad().right!(); // to the dimes
    dpad().down!(); // $6.89
    expect(dialog.digits).toEqual([0, 6, 8, 9]);
    activate()();
    expect(subscriptions.setPrice).toHaveBeenCalledWith(689);
    expect(dialog.price).toBe(689);
    expect(dialog.view).toBe('pick');
    expect(nav.clearDpadActions).toHaveBeenCalled();
  });

  it('wraps a digit from 9 to 0 and stops at the ends', () => {
    dialog.openOwn();
    dpad().right!();
    dpad().right!();
    dpad().right!();
    dpad().right!();
    expect(dialog.cursor).toBe(3);
    dpad().up!(); // the cents' 9 wraps to 0
    expect(dialog.digits[3]).toBe(0);
  });

  it('refuses a price under $2.99', () => {
    dialog.openOwn();
    dialog.digits = [0, 2, 9, 8];
    dialog.saveOwn();
    expect(subscriptions.setPrice).not.toHaveBeenCalled();
    expect(dialog.error).toContain('$2.99');
  });

  it('takes typed digits, box by box', () => {
    dialog.openOwn();
    dialog.cursor = 0;
    for (const key of ['1', '2', '5', '0']) dialog.onKey(new KeyboardEvent('keydown', { key }));
    expect(dialog.digits).toEqual([1, 2, 5, 0]);
  });

  it('goes back from your own price to the list with B, then closes with the price', () => {
    dialog.openOwn();
    backAction()();
    expect(dialog.view).toBe('pick');
    expect(ref.close).not.toHaveBeenCalled();
    backAction()();
    expect(ref.close).toHaveBeenCalledWith(499);
  });

  it('puts back what B did before when it closes', () => {
    fixture.destroy();
    expect(nav.setBackAction).toHaveBeenCalledWith(previousBack);
  });
});
