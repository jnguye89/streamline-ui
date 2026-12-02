// models/play-item.model.ts
export type PlayItem =
  | {
      type: 'live';
      id: number;
      title: string;
      user?: string;
      wssUrl: string;
      thumbnail?: string;
      applicationName: string;
      streamName: string;
    }
  | {
      type: 'vod';
      id: string | number;
      title: string;
      user?: string;
      src: string; // <-- map from your Video model (e.g., video.url)
      thumbnail?: string;
      isProcessed?: boolean;
      resumeTimestamp?: number;
      viewCount?: number;
      likeCount?: number;
      liked?: boolean;
      source?: string;
    }
  | {
      /** A creator's channel: their videos back to back, in their order. */
      type: 'channel';
      /** `channel:<id>`, so it can never match a video's id. */
      id: string;
      title: string;
      user: string;
      /** Start over after the last video instead of moving on. */
      loop: boolean;
      videos: VodItem[];
    };

export type VodItem = Extract<PlayItem, { type: 'vod' }>;
export type ChannelItem = Extract<PlayItem, { type: 'channel' }>;
