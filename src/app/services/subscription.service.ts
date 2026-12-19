import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';
import { DEFAULT_SUBSCRIPTION_PRICE_CENTS, SubscriptionSettings } from '../models/subscription.model';

function read(body: Partial<SubscriptionSettings> | null): SubscriptionSettings {
  const cents = body?.priceCents;
  return {
    priceCents: typeof cents === 'number' && Number.isInteger(cents) ? cents : DEFAULT_SUBSCRIPTION_PRICE_CENTS,
  };
}

/** Your monthly subscription price, shared with the mobile app. */
@Injectable({ providedIn: 'root' })
export class SubscriptionService {
  private readonly url = `${environment.baseUrl}/user/me/subscription`;

  constructor(private readonly http: HttpClient) {}

  get(): Observable<SubscriptionSettings> {
    return this.http.get<Partial<SubscriptionSettings>>(this.url).pipe(map(read));
  }

  /**
   * Stripe's billing page for everyone you subscribe to (cancel, renew, change card,
   * receipts), coming back to returnUrl. Errors with status 404 if you've never subscribed.
   */
  manage(returnUrl: string): Observable<string> {
    return this.http
      .post<{ url: string }>(`${environment.baseUrl}/subscriptions/manage`, { returnUrl })
      .pipe(map(({ url }) => url));
  }

  /** Saves it; the API answers with what it saved. */
  setPrice(priceCents: number): Observable<SubscriptionSettings> {
    return this.http.put<Partial<SubscriptionSettings>>(this.url, { priceCents }).pipe(map(read));
  }
}
