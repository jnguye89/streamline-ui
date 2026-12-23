import { Injectable } from "@angular/core";
import { HttpClient } from "@angular/common/http";
import { firstValueFrom, Observable } from "rxjs";
import { environment } from "../../environments/environment";
import { Enhancement, Video } from "../models/video.model";
import { VideoVisibilityState } from "../models/video-visibility.model";
import { StreamStatus } from "../models/sttream-status.model";

@Injectable({
  providedIn: "root",
})
export class VideoService {
  private apiUrl = environment.baseUrl;

  constructor(private http: HttpClient) {}

  getUserVideos(id: string): Observable<Video[]> {
    return this.http.get<any[]>(`${this.apiUrl}/video/user/${id}`);
  }

  getVideos(limit?: number): Observable<Video[]> {
    const params: Record<string, string> = {};
    if (limit) params['limit'] = String(limit);
    return this.http.get<Video[]>(`${this.apiUrl}/video`, { params });
  }

  getContinueWatching(): Observable<Video | null> {
    return this.http.get<Video | null>(`${this.apiUrl}/video/continue-watching`);
  }

  // Fetches one exact video by id, regardless of whether it's in whatever
  // random page getVideos() happens to have served - see the API's own
  // VideoService.getVideoById for why that distinction matters for a deep
  // link to one specific video.
  getVideoById(id: number): Observable<Video> {
    return this.http.get<Video>(`${this.apiUrl}/video/${id}`);
  }

  getStreamStatus(): Observable<StreamStatus> {
    return this.http.get<StreamStatus>(`${this.apiUrl}/video/status`);
  }

  /** Who can watch, and the rent/buy prices. Owner only. */
  setVisibility(id: number, change: VideoVisibilityState): Observable<VideoVisibilityState & { id: number }> {
    return this.http.patch<VideoVisibilityState & { id: number }>(`${this.apiUrl}/video/${id}/visibility`, change);
  }

  /** Starts enhancing it, or tries again. Owner only. */
  enhance(id: number): Observable<{ enhancement: Enhancement }> {
    return this.http.post<{ enhancement: Enhancement }>(`${this.apiUrl}/video/${id}/enhance`, {});
  }

  deleteVideo(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/video/${id}`);
  }

  updateProgress(id: number | string, timestamp: number): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/video/${id}/progress`, { timestamp });
  }

  addView(id: number | string): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/video/${id}/view`, {});
  }

  addLike(id: number | string): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/video/${id}/like`, {});
  }

  async uploadToPresignedUrl(
    file: File
  ): Promise<{ user: string; videoPath: string }> {
    // 1. Get the presigned URL
    const { uploadUrl, key } = await firstValueFrom(
      this.http.post<{ uploadUrl: string; key: string }>(
        `${this.apiUrl}/video/presign`,
        {
          fileName: file.name,
          mimeType: file.type,
        }
      )
    );

    // 2. Upload directly to S3
    await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": file.type,
      },
      body: file,
    });

    return await firstValueFrom(
      this.http.post<{ user: string; videoPath: string }>(
        `${this.apiUrl}/video`,
        { key }
      )
    );

    // 3. Optionally: notify your backend of the upload
    // return key; // or call another endpoint to save metadata in DB
  }
}
