// confirm-end-stream.dialog.ts
import { CommonModule } from '@angular/common';
import { AfterViewInit, Component, ElementRef, Inject, OnDestroy, ViewChild } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { GamepadFocusableDirective } from '../../directives/gamepad-focusable.directive';
import { GamepadNavigationService } from '../../services/gamepad-navigation.service';

export interface ConfirmDialogData {
  title: string;
  body: string;
  /** Left out: an info box that closes on its own (or with B). */
  confirmBtnText?: string;
  /** Left out or empty: only the confirm button. */
  cancelBtnText?: string;
}

/** Words on a confirm button that mean something can't be taken back: drawn red, and focus starts on Cancel. */
const DESTRUCTIVE = /^(delete|remove|log out|end)/i;

/**
 * The app's one confirm / notice box, drawn like the other TV dialogs (Simulcast, Account):
 * a dark card that brings its own background, so it reads the same over any page and with or
 * without a caller's panelClass. Closes with true (confirm) or false (Cancel, or B).
 */
@Component({
  standalone: true,
  template: `
    <div class="confirm" role="alertdialog" [attr.aria-label]="data.title">
      <h2 class="confirm-title">{{ data.title }}</h2>
      <p class="confirm-body">{{ data.body }}</p>
      <div class="confirm-actions" *ngIf="data.confirmBtnText || data.cancelBtnText">
        <button #cancelBtn *ngIf="data.cancelBtnText" gamepadFocusable type="button"
          class="confirm-btn" (click)="close(false)">{{ data.cancelBtnText }}</button>
        <button #confirmBtn *ngIf="data.confirmBtnText" gamepadFocusable type="button"
          class="confirm-btn confirm-btn--primary" [class.confirm-btn--danger]="destructive"
          (click)="close(true)">{{ data.confirmBtnText }}</button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .confirm {
      box-sizing: border-box;
      width: min(680px, 90vw);
      padding: 32px 36px 28px;
      border: 2px solid #2e2e33;
      border-radius: 24px;
      background: #19191c;
      color: #fff;
      font-family: Inter, system-ui, sans-serif;
    }
    .confirm-title { margin: 0; font-size: 30px; font-weight: 600; line-height: 1.2; }
    .confirm-body {
      margin: 12px 0 0;
      color: rgba(255, 255, 255, 0.72);
      font-size: 20px;
      font-weight: 500;
      line-height: 1.4;
    }
    .confirm-actions { display: flex; justify-content: flex-end; gap: 16px; margin-top: 28px; }
    .confirm-btn {
      min-width: 140px;
      padding: 14px 26px;
      border: 0;
      border-radius: 14px;
      background: #26262a;
      color: #fff;
      font: 600 20px Inter, system-ui, sans-serif;
      cursor: pointer;
    }
    .confirm-btn--primary { background: #4f46e5; }
    .confirm-btn--danger { background: #e11d48; }
    /* !important: beats the app-wide faint .gamepad-focused ring. */
    .confirm-btn:focus-visible,
    .confirm-btn.gamepad-focused {
      outline: none;
      transform: none;
      box-shadow: 0 0 0 4px #fff !important;
    }
  `],
  imports: [MatDialogModule, CommonModule, GamepadFocusableDirective]
})
export class ConfirmEndStreamDialog implements AfterViewInit, OnDestroy {
  @ViewChild('confirmBtn') confirmBtn?: ElementRef<HTMLElement>;
  @ViewChild('cancelBtn') cancelBtn?: ElementRef<HTMLElement>;

  readonly destructive: boolean;
  /** What B did before this opened; put back on close. */
  private previousBack: (() => boolean) | null;

  constructor(
    private ref: MatDialogRef<ConfirmEndStreamDialog>,
    @Inject(MAT_DIALOG_DATA) public data: ConfirmDialogData,
    private gamepadNav: GamepadNavigationService,
  ) {
    this.destructive = DESTRUCTIVE.test(data.confirmBtnText ?? '');
    // The card draws itself, so Material's own box must not show around it.
    ref.addPanelClass('spotlight-panel');
    this.previousBack = gamepadNav.getBackAction();
    gamepadNav.setBackAction(() => { this.close(false); return true; });
  }

  ngAfterViewInit(): void {
    // Start where a wrong press costs least: Cancel when confirming can't be undone.
    const start = this.destructive ? this.cancelBtn ?? this.confirmBtn : this.confirmBtn ?? this.cancelBtn;
    setTimeout(() => {
      this.gamepadNav.clearFocus();
      if (start) this.gamepadNav.requestFocus(start.nativeElement);
    });
  }

  ngOnDestroy(): void {
    this.gamepadNav.setBackAction(this.previousBack);
  }

  close(v: boolean) { this.ref.close(v); }
}
