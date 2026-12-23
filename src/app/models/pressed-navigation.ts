import { Router } from '@angular/router';

/**
 * Whether the page being opened was asked, by a button press on another page
 * (navigate(..., { state: { [ask]: true } })), to do something at once. Back,
 * Forward and reload bring the same state back, and must not do it again.
 */
export function wasPressed(router: Router, ask: string): boolean {
  const nav = router.getCurrentNavigation();
  return nav?.trigger === 'imperative' && !!nav.previousNavigation && nav.extras.state?.[ask] === true;
}
