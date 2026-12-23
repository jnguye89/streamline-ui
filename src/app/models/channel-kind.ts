/** What an Agora channel is for, from its name. The API follows the same names. */
export type ChannelKind = 'call' | 'podcast' | 'live';

/** Only calls are private and never recorded. */
export function channelKind(channel: string): ChannelKind {
  if (channel.startsWith('call_')) return 'call';
  return channel.startsWith('podcast_') ? 'podcast' : 'live';
}
