import { HttpClient } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { SubscriptionService } from './subscription.service';

describe('SubscriptionService', () => {
  it('asks for Stripe’s billing page, coming back to the given page', (done) => {
    const http = jasmine.createSpyObj<HttpClient>('HttpClient', ['post']);
    http.post.and.returnValue(of({ url: 'https://billing.stripe.com/p/x' }));
    new SubscriptionService(http).manage('http://localhost:4200/profile').subscribe((url) => {
      expect(http.post).toHaveBeenCalledWith(`${environment.baseUrl}/subscriptions/manage`, {
        returnUrl: 'http://localhost:4200/profile',
      });
      expect(url).toBe('https://billing.stripe.com/p/x');
      done();
    });
  });

  it('passes on the API’s error, so a 404 can say there’s nothing to manage', (done) => {
    const http = jasmine.createSpyObj<HttpClient>('HttpClient', ['post']);
    http.post.and.returnValue(throwError(() => ({ status: 404 })));
    new SubscriptionService(http).manage('http://localhost:4200/').subscribe({
      error: (e) => {
        expect(e.status).toBe(404);
        done();
      },
    });
  });
});
