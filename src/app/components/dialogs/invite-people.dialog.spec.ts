import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { BehaviorSubject, of } from 'rxjs';
import { CallOrchestratorService } from '../../services/agora/call-orchestrator.service';
import { RtmService } from '../../services/agora/rtm.service';
import { DeviceAuthService } from '../../services/device-auth.service';
import { UserService } from '../../services/user.service';
import { InvitePeopleData, InvitePeopleDialog } from './invite-people.dialog';

describe('InvitePeopleDialog', () => {
  const user = (agoraUserId: number, username: string) => ({ auth0UserId: username, agoraUserId, username });
  let fixture: ComponentFixture<InvitePeopleDialog>;
  let ref: jasmine.SpyObj<MatDialogRef<InvitePeopleDialog>>;
  let rtm: { sendInvite: jasmine.Spy; sendCancel: jasmine.Spy };
  let open: jasmine.Spy;

  async function show(data: InvitePeopleData): Promise<void> {
    ref = jasmine.createSpyObj('MatDialogRef', ['close', 'getState']);
    rtm = jasmine.createSpyObj('RtmService', ['sendInvite', 'sendCancel']);
    open = jasmine.createSpy('open');
    TestBed.configureTestingModule({
      imports: [InvitePeopleDialog],
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: ref },
        { provide: DeviceAuthService, useValue: { user$: of({ sub: 'me' }) } },
        {
          provide: UserService,
          useValue: {
            getAuth0User: () => of(user(1, 'me')),
            getUsers: () => of([user(1, 'me'), user(2, 'nora88'), user(3, 'maya.k')]),
          },
        },
        { provide: RtmService, useValue: Object.assign(rtm, { onlineMap$: new BehaviorSubject(new Map([['3', 'online']])) }) },
        { provide: CallOrchestratorService, useValue: { ensureSignedIn: () => Promise.resolve() } },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: { open } });
    fixture = TestBed.createComponent(InvitePeopleDialog);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const names = () => Array.from(el().querySelectorAll('.inv-name')).map((n) => n.textContent?.trim());

  it('calls someone: people on now first, and closes with who was picked without ringing yet', async () => {
    await show({});
    expect(el().textContent).toContain('Call someone');
    expect(el().textContent).toContain('It is private and nothing is saved.');
    expect(names()).toEqual(['maya.k', 'nora88']);
    (el().querySelector('.inv-row') as HTMLElement).click();
    expect(ref.close).toHaveBeenCalledOnceWith({ user: jasmine.objectContaining({ username: 'maya.k' }), myUid: 1 });
    expect(rtm.sendInvite).not.toHaveBeenCalled();
  });

  it('searches by name, and picking a match calls them', async () => {
    await show({});
    const close = jasmine.createSpy('close');
    open.and.returnValue({ close, afterClosed: () => of(undefined) });
    (el().querySelector('.inv-search') as HTMLElement).click();
    const { data } = open.calls.mostRecent().args[1];
    let matches: { id: number; label: string }[] = [];
    data.suggestions$.subscribe((m: typeof matches) => (matches = m));
    expect(matches).toEqual([]);
    data.control.setValue('NOR');
    fixture.detectChanges();
    expect(names()).toEqual(['nora88']);
    expect(matches).toEqual([{ id: 2, label: 'nora88' }]);
    data.onSelectSuggestion(matches[0]);
    expect(close).toHaveBeenCalled();
    expect(ref.close).toHaveBeenCalledWith(jasmine.objectContaining({ myUid: 1 }));
  });

  it('says who can see it when inviting', async () => {
    await show({ channel: 'podcast_1' });
    expect(el().textContent).toContain('It is recorded');
    expect(el().textContent).not.toContain('public');
  });

  it('still says a live is public, and rings right away', async () => {
    await show({ channel: 'host-1' });
    expect(el().textContent).toContain('It is public');
    (el().querySelector('.inv-row') as HTMLElement).click();
    expect(rtm.sendInvite).toHaveBeenCalledOnceWith(['3'], 'host-1', 'video');
  });
});
