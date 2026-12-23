import { CommonModule } from "@angular/common";
import { Component, Inject } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from "@angular/material/dialog";
import { channelKind } from "../../models/channel-kind";

// accept-call.modal.ts (pseudo)
@Component({
  selector: 'app-accept-call-modal',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, CommonModule],
  template: `
    <ng-container [ngSwitch]="kind">
      <ng-container *ngSwitchCase="'call'">
        <h2 mat-dialog-title>{{data.from}} is calling…</h2>
        <mat-dialog-content>Join {{data.media === 'video' ? 'video' : 'audio'}} call? It's private and not saved.</mat-dialog-content>
      </ng-container>
      <ng-container *ngSwitchCase="'podcast'">
        <h2 mat-dialog-title>{{data.from}} invited you to a podcast</h2>
        <mat-dialog-content>You will be recorded. Join?</mat-dialog-content>
      </ng-container>
      <ng-container *ngSwitchDefault>
        <h2 mat-dialog-title>{{data.from}} invited you to their live</h2>
        <mat-dialog-content>Lives can be public, and you will be recorded. Join?</mat-dialog-content>
      </ng-container>
    </ng-container>
    <mat-dialog-actions align="end">
      <button mat-button (click)="decline()">Decline</button>
      <button mat-raised-button color="primary" (click)="accept()">Accept</button>
    </mat-dialog-actions>
  `
})
export class AcceptCallModal {
  constructor(private ref: MatDialogRef<AcceptCallModal>, @Inject(MAT_DIALOG_DATA) public data: { from: string, media: string, channel: string }) { }

  /** Invites to calls, podcasts and lives all ring here; only calls are private and unrecorded. */
  readonly kind = channelKind(this.data.channel);

  accept() { this.ref.close(true); }
  decline() { this.ref.close(false); }
}
