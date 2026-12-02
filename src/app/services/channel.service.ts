import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { Channel, MyChannel, MyChannelChange } from '../models/channel.model';

/** Channels: some of a user's videos, played back to back on the watch page. */
@Injectable({ providedIn: 'root' })
export class ChannelService {
  private apiUrl = environment.baseUrl;

  constructor(private http: HttpClient) {}

  getMine(): Observable<MyChannel> {
    return this.http.get<MyChannel>(`${this.apiUrl}/channel/me`);
  }

  /** Saves a change; returns all of it as saved. A 400 carries the reason in `error.message`. */
  update(change: MyChannelChange): Observable<MyChannel> {
    return this.http.patch<MyChannel>(`${this.apiUrl}/channel/me`, change);
  }

  /** One user's channel; 404 when they don't have one on. */
  getForUser(userId: string): Observable<Channel> {
    return this.http.get<Channel>(`${this.apiUrl}/channel/user/${encodeURIComponent(userId)}`);
  }

  /** Channels for the watch feed, in random order. */
  getFeed(limit = 5): Observable<Channel[]> {
    return this.http.get<Channel[]>(`${this.apiUrl}/channel`, { params: { limit } });
  }
}
