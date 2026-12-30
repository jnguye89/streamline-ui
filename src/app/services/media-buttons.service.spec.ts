import { TestBed } from '@angular/core/testing';
import { MediaButtonsService } from './media-buttons.service';

describe('MediaButtonsService', () => {
  let service: MediaButtonsService;
  let handlers: Record<string, (() => void) | null>;
  let pressed: string[];
  let now: number;
  let play: jasmine.Spy;
  let pause: jasmine.Spy;
  const key = (k: string, repeat = false) =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, repeat, cancelable: true }));

  beforeEach(() => {
    handlers = {};
    pressed = [];
    now = 1000;
    spyOn(performance, 'now').and.callFake(() => now);
    spyOn(navigator.mediaSession, 'setActionHandler').and.callFake((action, handler) => {
      handlers[action] = handler as () => void;
    });
    play = spyOn(HTMLMediaElement.prototype, 'play').and.rejectWith(new Error('not yet'));
    pause = spyOn(HTMLMediaElement.prototype, 'pause');
    service = TestBed.inject(MediaButtonsService);
    service.start({
      next: () => pressed.push('next'),
      previous: () => pressed.push('previous'),
      playPause: () => pressed.push('playPause'),
    });
  });

  afterEach(() => service.stop());

  it('hears the buttons from the system', () => {
    for (const action of ['nexttrack', 'previoustrack', 'play', 'pause']) {
      handlers[action]!();
      now += 1000;
    }
    expect(pressed).toEqual(['next', 'previous', 'playPause', 'playPause']);
  });

  it('hears them as keys, once however long they are held or if they come both ways', () => {
    key('MediaTrackNext');
    handlers['nexttrack']!();
    now += 1000;
    key('MediaTrackNext', true);
    key('MediaTrackPrevious');
    now += 1000;
    key('MediaPlayPause');
    now += 1000;
    key('n');
    expect(pressed).toEqual(['next', 'previous', 'playPause']);
  });

  it('plays silence while something plays, trying again once the page is used', () => {
    service.playing(true);
    expect(play).toHaveBeenCalledTimes(1);
    const silence = play.calls.mostRecent().object as HTMLAudioElement;
    expect(silence.loop).toBeTrue();
    window.dispatchEvent(new KeyboardEvent('keyup'));
    expect(play).toHaveBeenCalledTimes(2);

    service.playing(false);
    expect(pause).toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keyup'));
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('lets go of everything when stopped', () => {
    service.playing(true);
    service.stop();
    expect(Object.values(handlers)).toEqual([null, null, null, null]);
    key('MediaTrackNext');
    window.dispatchEvent(new KeyboardEvent('keyup'));
    expect(pressed).toEqual([]);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('makes a sound file that browsers accept, long enough to count', async () => {
    service.playing(true);
    const silence = play.calls.mostRecent().object as HTMLAudioElement;
    if (!silence.duration) await new Promise((loaded) => (silence.onloadedmetadata = loaded));
    expect(silence.duration).toBeCloseTo(10, 1);
  });
});
