import { VideoVisibility } from './video-visibility.model';

/** How far enhancing a video (cleaner sound, steadier picture) has got. */
export type Enhancement = 'none' | 'waiting' | 'running' | 'done' | 'failed';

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
    // Set while a recording's file is still on its way: videoPath is empty until it's there.
    savingSince?: string | null;
    // Only on your own videos, and only on ones that can be enhanced.
    enhancement?: Enhancement;
    // A Subscribers video you don't subscribe to: listed, but videoPath is empty and there's
    // no processedPath, so there's nothing to play.
    locked?: boolean;
}

/** What plays it, from the start; null when there's nothing to play yet. */
export function videoSrc(video: Video): string | null {
    const path = video.processedPath || video.videoPath;
    return path ? `${path}#t=0.1` : null;
}

/** Something is happening to it on the server, so it's worth looking again. */
export function isBusy(video: Video): boolean {
    return !!video.savingSince || video.enhancement === 'waiting' || video.enhancement === 'running';
}

/** Takes on what the server did to a video, leaving any choices made here alone. */
export function takeUpdate(video: Video, latest: Video): void {
    const { videoPath, processedPath, savingSince, durationSeconds, title, enhancement } = latest;
    // Links are new every time; swapping one for the same file would restart it.
    if (!video.savingSince !== !savingSince || !video.processedPath !== !processedPath) {
        Object.assign(video, { videoPath, processedPath });
    }
    Object.assign(video, { savingSince, durationSeconds, title });
    // An answer from before you asked for it.
    if (video.enhancement !== 'waiting' || enhancement !== 'none') video.enhancement = enhancement;
}
