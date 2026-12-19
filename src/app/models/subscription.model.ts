/**
 * Your one monthly subscription price, in US cents (499 is $4.99): what subscribers pay for your
 * Subscribers videos, Subscribers lives and Subscribers channel. Saved with your account, the
 * same one the mobile app sets (`/user/me/subscription`).
 */
export interface SubscriptionSettings {
  priceCents: number;
}

export const DEFAULT_SUBSCRIPTION_PRICE_CENTS = 499;
/**
 * The range the API accepts: $2.99 to $999.99. Below $2.99, card and payout fees eat most of
 * each payment.
 */
export const MIN_SUBSCRIPTION_PRICE_CENTS = 299;
export const MAX_SUBSCRIPTION_PRICE_CENTS = 99_999;
/** The prices offered a press away; any other is set as your own. */
export const PRESET_SUBSCRIPTION_PRICES = [299, 499, 999, 1499] as const;

/** "$4.99" */
export function formatSubscriptionPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function isPresetPrice(cents: number): boolean {
  return (PRESET_SUBSCRIPTION_PRICES as readonly number[]).includes(cents);
}

/**
 * The prices to pick from: the presets, plus your own price in its place when it isn't one of
 * them, so it can be picked again after trying another.
 */
export function priceChoices(current: number | null): number[] {
  const all: number[] = [...PRESET_SUBSCRIPTION_PRICES];
  if (current !== null && !isPresetPrice(current)) all.push(current);
  return all.sort((a, b) => a - b);
}

export function isAllowedPrice(cents: number): boolean {
  return Number.isInteger(cents) && cents >= MIN_SUBSCRIPTION_PRICE_CENTS && cents <= MAX_SUBSCRIPTION_PRICE_CENTS;
}

/**
 * A price as one digit per box, dollars then cents: $4.99 is [0, 4, 9, 9]. Two boxes for the
 * dollars, or three for a price of $100 or more (which the phone can set).
 */
export function priceToDigits(cents: number): number[] {
  const dollars = Math.floor(cents / 100);
  const width = Math.max(2, String(dollars).length);
  const text = String(dollars).padStart(width, '0') + String(cents % 100).padStart(2, '0');
  return [...text].map(Number);
}

export function digitsToPrice(digits: number[]): number {
  return digits.reduce((total, d) => total * 10 + d, 0);
}
