/** One picture on a poster: a photo or a (muted) video. */
export interface PosterItem {
  id: string;
  kind: 'image' | 'video';
  url: string;
}

/** A poster as the phone set it up (the API's PosterDto). */
export interface Poster {
  id: number;
  name: string;
  /** In play order. */
  items: PosterItem[];
  /** The picture picked on the phone; the TV starts (or jumps) here. */
  currentItemId: string | null;
  secondsPerPicture: number;
  alternate: boolean;
  loop: boolean;
  onTv: boolean;
}

/**
 * What the TV should show (the API's PosterTvDto): from GET /poster/tv, and pushed as
 * "poster:tv" on the socket whenever it may have changed. Always the whole state.
 */
export interface PosterTvState {
  /** The poster on the TV; null when none is. */
  poster: Poster | null;
  /** Posters taking turns (Alternate on), in order; empty when only `poster` shows. */
  rotation: Poster[];
  /** When the API made it (ms); an older one than the TV has is ignored. */
  at: number;
}
