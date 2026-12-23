import { HttpClient } from "@angular/common/http";
import { Injectable, NgZone } from "@angular/core";
import { environment } from "../../environments/environment";
import { LiveStream } from "../models/live-stream.model";
import { exhaustMap, firstValueFrom, map, Observable, Subject, takeUntil, timer } from "rxjs";
import { AgoraTokenResponse } from "../models/agora/agora.model";
import { PublishResponse } from "../models/multistream.model";
import { StreamPlatform } from "../models/stream-key.model";
import { VideoVisibilityState } from "../models/video-visibility.model";

/** What ending a live or podcast saved; empty when it wasn't recorded. */
export interface SavedRecording {
    filename?: string;
    videoId?: number;
}

export type StreamUpdate = { id: number; phase: string; wowzaState?: string; errorMessage?: string; };

@Injectable({ providedIn: 'root' })
export class StreamService {
    private apiUrl = environment.baseUrl;
    private stop$ = new Subject<void>();
    constructor(private http: HttpClient, private zone: NgZone) { }

    ensureReady(channelName: string): Observable<AgoraTokenResponse> {
        return this.http.post<AgoraTokenResponse>(`${this.apiUrl}/stream/ensure`, { channelName });
    }

    /**
     * `multistream` lists the platforms to also restream to (using the user's saved stream keys).
     * `whoCanWatch` is saved with the live and given to its recording.
     */
    async start(channelName: string, uid?: number, isStreaming: boolean = true, multistream: StreamPlatform[] = [], whoCanWatch?: VideoVisibilityState): Promise<PublishResponse> {
        // stop any existing heartbeat
        // this.stop();
        console.log('start stream service, channel: ', channelName, ' isStreaming: ', isStreaming);
        const response = await this.publish(channelName, isStreaming, multistream, whoCanWatch);

        if (isStreaming) {
            // fire immediately, then every 10s
            timer(0, 10_000).pipe(
                takeUntil(this.stop$),
                // exhaustMap prevents overlapping requests if one takes >10s
                exhaustMap(() =>
                    firstValueFrom(this.http.post(`${this.apiUrl}/stream/heartbeat`, { channelName, uid })
                    )
                )
            ).subscribe();
        }
        return response;
    }

    private publish(channelName: string, isStreaming: boolean, multistream: StreamPlatform[] = [], whoCanWatch?: VideoVisibilityState): Promise<PublishResponse> {
        return firstValueFrom(this.http.put<PublishResponse>(`${this.apiUrl}/stream/publish`, { channelName, isStreaming, multistream, whoCanWatch }));
    }

    async stop(channelName?: string): Promise<SavedRecording> {
        console.log('in stream service stop, channel: ', channelName);
        this.stop$.next();
        return await firstValueFrom(this.http.put<SavedRecording>(`${this.apiUrl}/stream/unpublish`, { channelName }));
    }

    getLiveStreams(): Observable<LiveStream[]> {
        // Change '/api/live/streams' to your actual endpoint path
        return this.http.get<LiveStream[]>(`${this.apiUrl}/stream/agora`).pipe(map(r => { return r.map(r => ({ ...r, type: 'live' } as LiveStream)); }));

    }
}
