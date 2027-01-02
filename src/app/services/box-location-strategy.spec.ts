import { PlatformLocation } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { BoxLocationStrategy } from './box-location-strategy';
import { TvModeService } from './tv-mode.service';

describe('BoxLocationStrategy', () => {
  for (const isBox of [true, false]) {
    it(isBox ? 'keeps no earlier pages on the TV box' : 'keeps them in a normal browser', () => {
      const platform = jasmine.createSpyObj('PlatformLocation', ['pushState', 'replaceState', 'getBaseHrefFromDOM']);
      platform.getBaseHrefFromDOM.and.returnValue('/');
      TestBed.configureTestingModule({
        providers: [
          BoxLocationStrategy,
          { provide: PlatformLocation, useValue: platform },
          { provide: TvModeService, useValue: { isBox } },
        ],
      });
      TestBed.inject(BoxLocationStrategy).pushState(null, '', '/watch', '');
      expect(platform.replaceState).toHaveBeenCalledTimes(isBox ? 1 : 0);
      expect(platform.pushState).toHaveBeenCalledTimes(isBox ? 0 : 1);
    });
  }
});
