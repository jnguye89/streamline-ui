import { Video } from './video.model';

/** Your own channel, as you set it up (the API's MyChannelDto). */
export interface MyChannel {
  enabled: boolean;
  /** What you chose. */
  loop: boolean;
  /** Whether it actually loops: chosen, and long enough. */
  loopActive: boolean;
  adBreaks: boolean;
  autoAddFree: boolean;
  subscribersOnly: boolean;
  /** In play order. */
  videoIds: number[];
  /** Of the videos on it, counting only lengths the API knows. */
  totalSeconds: number;
  missingDurations: number;
  /** How long it has to be before it can loop (6 h unless the API is set otherwise). */
  loopMinSeconds: number;
}

export type MyChannelChange = Partial<
  Pick<MyChannel, 'enabled' | 'loop' | 'adBreaks' | 'autoAddFree' | 'subscribersOnly' | 'videoIds'>
> & {
  /** Lengths read on the TV for videos the API doesn't know the length of, by id. */
  durations?: Record<string, number>;
};

/** Someone's channel as the watch page plays it (the API's ChannelDto). */
export interface Channel {
  id: number;
  user: string;
  loop: boolean;
  subscribersOnly: boolean;
  adBreaks: boolean;
  totalSeconds: number;
  // Subscribers only, and you don't subscribe: videos is then empty.
  locked?: boolean;
  videos: Video[];
}

/** Why a video can't go on a channel: never private or rent/buy; subscribers only on a subscribers-only channel. */
export function channelBlocker(
  video: Pick<Video, 'visibility'>,
  subscribersOnly: boolean,
): 'private' | 'rent_buy' | 'subscribers' | null {
  if (video.visibility === 'private') return 'private';
  if (video.visibility === 'rent_buy') return 'rent_buy';
  if (video.visibility === 'subscribers' && !subscribersOnly) return 'subscribers';
  return null;
}

/** A length in words: 45 s, 37 m, 5 h 23 m, 6 h. */
export function formatLength(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, (m || !h) && `${m} m`].filter(Boolean).join(' ');
}

/** A clip's length as on its card: 8:24, 1:02:10. */
export function formatClock(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Where channels go in the watch feed: after the 2nd video, then after every 6 more (as on mobile). */
export const CHANNEL_AFTER = 2;
export const CHANNEL_EVERY = 6;

/**
 * Slots channels in among the feed's videos at fixed spots, so their places don't move
 * as more videos are paged in. A channel with no spot yet waits for more videos.
 */
export function mixChannels<V, C>(videos: V[], channels: C[], after = CHANNEL_AFTER, every = CHANNEL_EVERY): (V | C)[] {
  const out: (V | C)[] = [];
  let next = 0;
  videos.forEach((video, i) => {
    out.push(video);
    const count = i + 1;
    if (next < channels.length && count >= after && (count - after) % every === 0) out.push(channels[next++]);
  });
  return out;
}
