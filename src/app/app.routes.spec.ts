import { routes } from './app.routes';

describe('routes', () => {
  for (const path of ['stream', 'podcast']) {
    it(`asks the ${path} page before leaving it`, () => {
      const canLeave = jasmine.createSpy().and.returnValue(false);
      const guards = routes.find((r) => r.path === path)?.canDeactivate ?? [];
      expect(guards.map((guard) => guard({ canLeave }))).toEqual([false]);
    });
  }
});
