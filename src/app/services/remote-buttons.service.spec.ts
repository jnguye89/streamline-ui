import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { BirthdayDialog } from '../components/dialogs/birthday.dialog';
import { RemoteButtonsService } from './remote-buttons.service';

describe('RemoteButtonsService', () => {
  let service: RemoteButtonsService;
  let router: { url: string; navigateByUrl: jasmine.Spy };
  let popups: { componentInstance: unknown; close: jasmine.Spy }[];
  let remote: EventTarget & { vendorId: number; opened: boolean; open: jasmine.Spy };
  let escapes: number;
  let now: number;
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && escapes++;
  const settle = () => new Promise((done) => setTimeout(done));

  const key = (k: string, repeat = false) =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, repeat, bubbles: true, cancelable: true }));
  function report(usage: number, reportId = 2): void {
    const data = new DataView(new ArrayBuffer(2));
    data.setUint16(0, usage, true);
    remote.dispatchEvent(Object.assign(new Event('inputreport'), { reportId, data }));
  }

  beforeEach(async () => {
    escapes = 0;
    now = 1000;
    spyOn(performance, 'now').and.callFake(() => now);
    spyOn(document, 'hasFocus').and.returnValue(true);
    router = { url: '/profile', navigateByUrl: jasmine.createSpy('navigateByUrl').and.resolveTo(true) };
    popups = [{ componentInstance: {}, close: jasmine.createSpy('close') }];
    remote = Object.assign(new EventTarget(), {
      vendorId: 0x1915, opened: false, open: jasmine.createSpy('open').and.resolveTo(),
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: MatDialog, useValue: { openDialogs: popups } },
      ],
    });
    service = TestBed.inject(RemoteButtonsService);
    const hid = Object.assign(new EventTarget(), { getDevices: async () => [remote] });
    (service as unknown as { hid: unknown }).hid = hid;
    service.start();
    window.addEventListener('keydown', onKey);
    await settle();
  });

  afterEach(() => {
    window.removeEventListener('keydown', onKey);
    service.ngOnDestroy();
  });

  it('Home opens Watch and closes popups, from the key or straight from the remote', async () => {
    expect(key('BrowserHome')).toBeFalse();
    key('BrowserHome', true);
    await settle();
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/watch');
    expect(popups[0].close).toHaveBeenCalledTimes(1);
    now += 1000;
    expect(remote.open).toHaveBeenCalledTimes(1);
    report(0x223);
    report(0);
    await settle();
    expect(router.navigateByUrl).toHaveBeenCalledTimes(2);
  });

  it('Home stays put when a live is kept going, and only closes popups on Watch', async () => {
    router.navigateByUrl.and.resolveTo(false);
    key('BrowserHome');
    await settle();
    expect(popups[0].close).not.toHaveBeenCalled();

    router.navigateByUrl.calls.reset();
    router.url = '/watch/12';
    key('BrowserHome');
    await settle();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(popups[0].close).toHaveBeenCalledTimes(1);
  });

  it('Home leaves the date of birth prompt open', async () => {
    popups[0].componentInstance = Object.create(BirthdayDialog.prototype);
    key('BrowserHome');
    await settle();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(popups[0].close).not.toHaveBeenCalled();
  });

  it('Back is Escape, once when it comes both ways', () => {
    expect(key('BrowserBack')).toBeFalse();
    report(0x224);
    expect(escapes).toBe(1);
    now += 1000;
    report(0x224);
    report(0x224);
    expect(escapes).toBe(3);
  });

  it('ignores other reports, and the remote while another window is in front', () => {
    report(0xe9);
    report(0x224, 3);
    (document.hasFocus as jasmine.Spy).and.returnValue(false);
    report(0x224);
    expect(escapes).toBe(0);
  });
});
