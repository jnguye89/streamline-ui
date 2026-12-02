import { channelBlocker, formatClock, formatLength, mixChannels } from './channel.model';

describe('channel model', () => {
  it('keeps private and rent/buy videos off any channel', () => {
    expect(channelBlocker({ visibility: 'private' }, true)).toBe('private');
    expect(channelBlocker({ visibility: 'rent_buy' }, true)).toBe('rent_buy');
  });

  it('lets subscriber videos on only a subscribers-only channel', () => {
    expect(channelBlocker({ visibility: 'subscribers' }, false)).toBe('subscribers');
    expect(channelBlocker({ visibility: 'subscribers' }, true)).toBeNull();
  });

  it('lets free videos on', () => {
    expect(channelBlocker({ visibility: 'free' }, false)).toBeNull();
    expect(channelBlocker({ visibility: 'free_ads' }, false)).toBeNull();
    expect(channelBlocker({}, false)).toBeNull();
  });

  it('writes lengths in words', () => {
    expect(formatLength(45)).toBe('45 s');
    expect(formatLength(37 * 60)).toBe('37 m');
    expect(formatLength(5 * 3600 + 23 * 60 + 10)).toBe('5 h 23 m');
    expect(formatLength(6 * 3600)).toBe('6 h');
  });

  it('writes clip lengths like a card', () => {
    expect(formatClock(504)).toBe('8:24');
    expect(formatClock(3730)).toBe('1:02:10');
  });

  it('slots channels in after the 2nd video, then every 6', () => {
    const videos = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(mixChannels(videos, ['A', 'B', 'C'])).toEqual([1, 2, 'A', 3, 4, 5, 6, 7, 8, 'B', 9, 10]);
  });

  it('leaves the feed alone with no channels, and holds a channel back until its spot exists', () => {
    expect(mixChannels([1, 2, 3], [])).toEqual([1, 2, 3]);
    expect(mixChannels([1], ['A'])).toEqual([1]);
  });
});
