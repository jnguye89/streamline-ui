/** Who can watch a video. The API enforces private; the others are labels for now. */
export type VideoVisibility = 'private' | 'free' | 'free_ads' | 'subscribers' | 'rent_buy';

export interface VideoVisibilityState {
  visibility: VideoVisibility;
  /** US cents; null means not for rent / not for sale. */
  rentPriceCents: number | null;
  buyPriceCents: number | null;
}

export interface VideoVisibilityOption {
  value: VideoVisibility;
  label: string;
  /** Shorter wording for the chip on a card. */
  chip?: string;
  sub: string;
  icon: string;
}

export const VIDEO_VISIBILITY_OPTIONS: readonly VideoVisibilityOption[] = [
  { value: 'private', label: 'Private', sub: 'only you', icon: 'lock' },
  { value: 'free', label: 'Free', sub: 'Everyone', icon: 'globe' },
  { value: 'free_ads', label: 'Free with ads', chip: 'Free · ads', sub: 'You earn from ads', icon: 'ads' },
  { value: 'subscribers', label: 'Subscribers', sub: 'Your subscribers', icon: 'star' },
  { value: 'rent_buy', label: 'Rent or buy', sub: 'You set the price', icon: 'tag' },
];

/** The four controller keys that set a type in one press. */
export const VISIBILITY_KEYS = {
  lb: 'free',
  rb: 'free_ads',
  lt: 'subscribers',
  rt: 'rent_buy',
} as const satisfies Record<string, VideoVisibility>;

export const RENT_PRICES = [99, 199, 299, 499] as const;
export const BUY_PRICES = [499, 999, 1499, 1999] as const;
export const DEFAULT_RENT_CENTS = 299;
export const DEFAULT_BUY_CENTS = 999;

/** Turns a picked price off, or picks another; null when that would leave no price at all. */
export function togglePrice(
  state: VideoVisibilityState,
  kind: 'rentPriceCents' | 'buyPriceCents',
  cents: number,
): VideoVisibilityState | null {
  const next = { ...state, [kind]: state[kind] === cents ? null : cents };
  return next.rentPriceCents === null && next.buyPriceCents === null ? null : next;
}

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "$2.99 · $9.99", or just the one that is set; empty when neither is. */
export function formatPrices(video: Partial<VideoVisibilityState>): string {
  return [video.rentPriceCents, video.buyPriceCents]
    .filter((cents): cents is number => cents != null)
    .map(formatPrice)
    .join(' · ');
}

/** What to save when switching a video to a type: rent/buy starts from its last prices, else the defaults. */
export function visibilityChange(
  video: Partial<VideoVisibilityState>,
  visibility: VideoVisibility,
): VideoVisibilityState {
  const rent = video.rentPriceCents ?? null;
  const buy = video.buyPriceCents ?? null;
  const unpriced = visibility === 'rent_buy' && rent === null && buy === null;
  return {
    visibility,
    rentPriceCents: unpriced ? DEFAULT_RENT_CENTS : rent,
    buyPriceCents: unpriced ? DEFAULT_BUY_CENTS : buy,
  };
}
