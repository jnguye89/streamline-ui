import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TvModeService } from './tv-mode.service';
import { BirthdayDialog } from '../components/dialogs/birthday.dialog';
import { HOLD_MS, RemoteButtonsService } from './remote-buttons.service';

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

  const setUp = async (isBox = false) => {
    escapes = 0;
    now = 1000;
    router = { url: '/profile', navigateByUrl: jasmine.createSpy('navigateByUrl').and.resolveTo(true) };
    popups = [{ componentInstance: {}, close: jasmine.createSpy('close') }];
    remote = Object.assign(new EventTarget(), {
      vendorId: 0x1915, opened: false, open: jasmine.createSpy('open').and.resolveTo(),
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: TvModeService, useValue: { isBox } },
        { provide: MatDialog, useValue: { openDialogs: popups } },
      ],
    });
    service = TestBed.inject(RemoteButtonsService);
    const hid = Object.assign(new EventTarget(), { getDevices: async () => [remote] });
    (service as unknown as { hid: unknown }).hid = hid;
    service.start();
    window.addEventListener('keydown', onKey);
    await settle();
  };
  beforeEach(async () => {
    spyOn(performance, 'now').and.callFake(() => now);
    spyOn(document, 'hasFocus').and.returnValue(true);
    await setUp();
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

  describe('holding Delete', () => {
    let reload: jasmine.Spy;
    let fetched: jasmine.Spy;
    const wait = () => new Promise((done) => setTimeout(done, 30));
    /** The browser's own look at what it saved takes as long as it takes. */
    const reloaded = async () => {
      for (let i = 0; i < 100 && !reload.calls.any(); i++) await wait();
      await wait();
    };
    const restart = async (isBox: boolean) => {
      window.removeEventListener('keydown', onKey);
      service.ngOnDestroy();
      TestBed.resetTestingModule();
      await setUp(isBox);
      (service as unknown as { reload: unknown }).reload = reload;
    };
    async function hold(ms: number): Promise<void> {
      key('Backspace');
      now += ms;
      key('Backspace', true);
      key('Backspace', true);
      await wait();
    }

    beforeEach(async () => {
      reload = jasmine.createSpy('reload');
      fetched = spyOn(window, 'fetch').and.resolveTo(new Response(''));
      await restart(true);
    });

    it('opens Watch and loads Skriin again, once, and not after a shorter press', async () => {
      await hold(HOLD_MS - 1);
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      await hold(HOLD_MS);
      expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/watch');
      await reloaded();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves a live that is kept going alone', async () => {
      router.navigateByUrl.and.resolveTo(false);
      await hold(HOLD_MS);
      expect(fetched).not.toHaveBeenCalled();
      // And can be tried again.
      router.navigateByUrl.and.resolveTo(true);
      await hold(HOLD_MS);
      await reloaded();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('only erases while typing, in a field or on the on-screen keyboard', async () => {
      for (const tag of ['input', 'app-glider-keyboard']) {
        const el = document.body.appendChild(document.createElement(tag));
        for (const repeat of [false, true]) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', repeat, bubbles: true }));
          now += HOLD_MS;
        }
        el.remove();
        // Still held as the field closes.
        key('Backspace', true);
      }
      await wait();
      expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('does nothing without internet, and is not there on a computer', async () => {
      fetched.and.rejectWith(new TypeError('offline'));
      await hold(HOLD_MS);
      expect(fetched).toHaveBeenCalledTimes(1);
      await restart(false);
      await hold(HOLD_MS);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
    });
  });

  it('on the TV box, going back a page is Back, and the page never changes', async () => {
    window.removeEventListener('keydown', onKey);
    service.ngOnDestroy();
    TestBed.resetTestingModule();
    await setUp(true);
    spyOnProperty(navigator, 'userActivation').and.returnValue({ hasBeenActive: true, isActive: true });
    const others = jasmine.createSpy('others');
    window.addEventListener('popstate', others);
    const url = location.href;
    key('ArrowDown');
    for (const presses of [1, 2]) {
      now += 1000;
      history.back();
      await new Promise((done) => setTimeout(done, 200));
      expect(escapes).toBe(presses);
      expect(history.state?.skriinBackStop).toBeUndefined();
    }
    expect(location.href).toBe(url);
    expect(others).not.toHaveBeenCalled();
    window.removeEventListener('popstate', others);
  });
});
