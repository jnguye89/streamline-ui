import { TvModeService } from './tv-mode.service';

describe('TvModeService', () => {
  const clear = () => ['skriin.tvMode', 'skriin.tvBox'].forEach((key) => sessionStorage.removeItem(key));

  beforeEach(clear);
  afterEach(() => {
    clear();
    document.documentElement.classList.remove('tv-mode');
  });

  it('knows the box by its launcher, and still does after a reload', () => {
    const referrer = spyOnProperty(document, 'referrer').and.returnValue('http://127.0.0.1:5757/');
    expect(new TvModeService().isBox).toBeTrue();
    referrer.and.returnValue('');
    const reloaded = new TvModeService();
    expect(reloaded.isBox).toBeTrue();
    expect(reloaded.isTv()).toBeTrue();
  });

  it('is not the box just because a gamepad is connected', () => {
    const service = new TvModeService();
    window.dispatchEvent(new Event('gamepadconnected'));
    expect(service.isTv()).toBeTrue();
    expect(service.isBox).toBeFalse();
    expect(new TvModeService().isBox).toBeFalse();
  });
});
