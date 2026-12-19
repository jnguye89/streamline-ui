import { VideoVisibility } from './video-visibility.model';

export interface Video {
    user: string | null;
    videoPath: string;
    processedPath: string;
    id: number;
    resumeTimestamp?: number;
    viewCount?: number;
    likeCount?: number;
    liked?: boolean;
    source?: string;
    title?: string;
    thumbnailUrl?: string;
    // Who can watch, and what renting or buying costs (US cents; null = not offered).
    visibility?: VideoVisibility;
    createdAt?: string;
    rentPriceCents?: number | null;
    buyPriceCents?: number | null;
    // Seconds, when the API knows the length (null until it's been read).
    durationSeconds?: number | null;
    // A Subscribers video you don't subscribe to: listed, but videoPath is empty and there's
    // no processedPath, so there's nothing to play.
    locked?: boolean;
}