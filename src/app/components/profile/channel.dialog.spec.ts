import { ComponentFixture, TestBed, fakeAsync, flush } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { Subject, of, throwError } from 'rxjs';
import { ChannelDialog, ChannelDialogData } from './channel.dialog';
import { ChannelService } from '../../services/channel.service';
import { MyChannel, MyChannelChange } from '../../models/channel.model';
import { Video } from '../../models/video.model';

const video = (id: number, visibility: Video['visibility'], durationSeconds: number | null = 3600): Video => ({
  id, user: 'me', videoPath: `v${id}.mp4`, processedPath: '', visibility, durationSeconds, title: `Video ${id}`,
});

describe('ChannelDialog', () => {
  let fixture: ComponentFixture<ChannelDialog>;
  let dialog: ChannelDialog;
  let channels: jasmine.SpyObj<ChannelService>;
  let keys: Subject<KeyboardEvent>;
  let ref: jasmine.SpyObj<MatDialogRef<ChannelDialog, MyChannel>>;
  let confirmResult: boolean;

  const channel: MyChannel = {
    enabled: true, loop: false, loopActive: false, adBreaks: false, autoAddFree: false, subscribersOnly: false,
    videoIds: [1, 2], totalSeconds: 7200, missingDurations: 0, loopMinSeconds: 6 * 3600,
  };

  function setup(videos: Video[], start: Partial<MyChannel> = {}, measured: Record<number, number> = {}) {
    channels = jasmine.createSpyObj('ChannelService', ['update']);
    // Saves echo back what was sent.
    channels.update.and.callFake((change: MyChannelChange) => {
      const { durations, ...rest } = change;
      return of({ ...dialog.channel, ...rest });
    });
    ref = jasmine.createSpyObj('MatDialogRef', ['close', 'backdropClick', 'keydownEvents']);
    ref.backdropClick.and.returnValue(new Subject<MouseEvent>());
    keys = new Subject<KeyboardEvent>();
    ref.keydownEvents.and.returnValue(keys);
    confirmResult = true;
    const matDialog = { open: () => ({ afterClosed: () => of(confirmResult) }) };
    const data: ChannelDialogData = { channel: { ...channel, ...start }, videos, measured };

    TestBed.configureTestingModule({
      imports: [ChannelDialog],
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: ref },
        { provide: ChannelService, useValue: channels },
        { provide: MatDialog, useValue: matDialog },
      ],
    });
    // MatDialogModule in the dialog's imports brings its own MatDialog; use the fake.
    TestBed.overrideProvider(MatDialog, { useValue: matDialog });
    fixture = TestBed.createComponent(ChannelDialog);
    dialog = fixture.componentInstance;
    fixture.detectChanges();
  }

  const escape = () => keys.next(new KeyboardEvent('keydown', { key: 'Escape' }));
  const press = (key: string) =>
    (fixture.nativeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key }));
  const byId = (id: number) => dialog.lineup.concat(dialog.notOn).find(v => v.id === id)!;

  it('splits the lineup, in order, from what is not on it', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(3, 'private'), video(4, 'free')], { videoIds: [2, 1] });
    expect(dialog.lineup.map(v => v.id)).toEqual([2, 1]);
    expect(dialog.notOn.map(v => v.id)).toEqual([4, 3]);
    expect(dialog.blockedChip(byId(3))).toBe('Unavailable');
    flush();
  }));

  it('picking below the line puts a free video on the end', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(4, 'free_ads')]);
    dialog.add(byId(4));
    flush();
    expect(channels.update).toHaveBeenCalledWith(jasmine.objectContaining({ videoIds: [1, 2, 4] }));
    expect(dialog.channel.videoIds).toEqual([1, 2, 4]);
  }));

  it('never puts private or rent/buy videos on', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(3, 'private'), video(5, 'rent_buy')]);
    dialog.add(byId(3));
    dialog.add(byId(5));
    flush();
    expect(channels.update).not.toHaveBeenCalled();
    expect(dialog.error).toContain('Rent or buy');
  }));

  it('a subscriber video asks, then makes the channel subscribers only', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(6, 'subscribers')]);
    dialog.add(byId(6));
    flush();
    expect(channels.update).toHaveBeenCalledWith(jasmine.objectContaining({ subscribersOnly: true, videoIds: [1, 2, 6] }));
  }));

  it('Take off removes the focused lineup video', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free')]);
    dialog.focused = byId(1);
    dialog.takeOffFocused();
    flush();
    expect(channels.update).toHaveBeenCalledWith(jasmine.objectContaining({ videoIds: [2] }));
  }));

  it('takes off a video that was clicked, and so picked up, without saving the move', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(3, 'free')], { videoIds: [1, 2, 3] });
    dialog.focused = byId(1);
    dialog.pick(byId(1));
    press('ArrowDown');
    dialog.takeOffFocused();
    flush();
    expect(dialog.moving).toBeNull();
    expect(channels.update).toHaveBeenCalledOnceWith({ videoIds: [2, 3] });
  }));

  it('picks a video up, moves it with the arrows, puts it down and saves', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free'), video(3, 'free')], { videoIds: [1, 2, 3] });
    dialog.pick(byId(1));
    press('ArrowDown');
    press('ArrowDown');
    expect(dialog.channel.videoIds).toEqual([2, 3, 1]);
    expect(channels.update).not.toHaveBeenCalled();
    dialog.pick(byId(1));
    flush();
    expect(channels.update).toHaveBeenCalledWith({ videoIds: [2, 3, 1] });
  }));

  it('Escape while moving puts it back without saving', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free')]);
    dialog.pick(byId(1));
    press('ArrowDown');
    escape();
    expect(dialog.channel.videoIds).toEqual([1, 2]);
    expect(dialog.moving).toBeNull();
    expect(ref.close).not.toHaveBeenCalled();
    flush();
    expect(channels.update).not.toHaveBeenCalled();
  }));

  it('keeps Loop locked under the minimum', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free')]);
    expect(dialog.canLoop).toBeFalse();
    dialog.toggle('loop');
    flush();
    expect(channels.update).not.toHaveBeenCalled();
    expect(dialog.error).toContain('Loop opens at 6 h');
  }));

  it('opens Loop at 6 h, sending lengths read on the TV', fakeAsync(() => {
    setup([video(1, 'free', 3 * 3600), video(2, 'free', null)], {}, { 2: 3 * 3600 });
    expect(dialog.canLoop).toBeTrue();
    dialog.toggle('loop');
    flush();
    expect(channels.update).toHaveBeenCalledWith({ loop: true, videoIds: [1, 2], durations: { 2: 3 * 3600 } });
  }));

  it('puts a change back when it does not save', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free')]);
    channels.update.and.returnValue(throwError(() => ({ status: 500 })));
    dialog.toggle('adBreaks');
    flush();
    expect(dialog.channel.adBreaks).toBeFalse();
    expect(dialog.error).toContain('Couldn’t save');
  }));

  it('Escape closes with the channel as saved', fakeAsync(() => {
    setup([video(1, 'free'), video(2, 'free')]);
    dialog.toggle('autoAddFree');
    flush();
    escape();
    expect(ref.close).toHaveBeenCalledWith(jasmine.objectContaining({ autoAddFree: true }));
  }));
});
