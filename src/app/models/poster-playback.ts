import { Poster, PosterItem, PosterTvState } from './poster.model';

/** Where the TV is in the show: which poster of the line-up, and which of its pictures. */
export interface PosterSlot {
  posterIndex: number;
  itemIndex: number;
}

/**
 * The posters the TV plays, in order: the ones taking turns (Alternate), else just the one on the
 * TV. Posters without pictures are left out, so an empty list means there's nothing to show.
 */
export function posterLineup(state: PosterTvState | null): Poster[] {
  if (!state) return [];
  const posters = state.rotation.length ? state.rotation : state.poster ? [state.poster] : [];
  return posters.filter((p) => p.items.length > 0);
}

/** Where the show starts: the picture picked on the phone, on the poster that's on the TV. */
export function firstSlot(state: PosterTvState | null): PosterSlot | null {
  const lineup = posterLineup(state);
  if (!lineup.length) return null;
  const posterIndex = Math.max(
    lineup.findIndex((p) => p.id === state?.poster?.id),
    0,
  );
  const poster = lineup[posterIndex];
  const itemIndex = Math.max(
    poster.items.findIndex((i) => i.id === poster.currentItemId),
    0,
  );
  return { posterIndex, itemIndex };
}

/**
 * What comes after `slot`, or null to stay where it is. On its own (`rotating` false) a poster
 * goes through its pictures and starts over only with Loop on. Taking turns, each poster plays
 * through once and hands over to the next, round and round. The same slot back means play it again.
 */
export function nextSlot(lineup: Poster[], slot: PosterSlot, rotating: boolean): PosterSlot | null {
  const poster = lineup[slot.posterIndex];
  if (!poster) return null;
  if (slot.itemIndex + 1 < poster.items.length) {
    return { posterIndex: slot.posterIndex, itemIndex: slot.itemIndex + 1 };
  }
  if (rotating) return { posterIndex: (slot.posterIndex + 1) % lineup.length, itemIndex: 0 };
  return poster.loop ? { posterIndex: slot.posterIndex, itemIndex: 0 } : null;
}

/** The picture at a slot, and the poster it's on. */
export function itemAt(
  lineup: Poster[],
  slot: PosterSlot | null,
): { poster: Poster; item: PosterItem } | null {
  if (!slot) return null;
  const poster = lineup[slot.posterIndex];
  const item = poster?.items[slot.itemIndex];
  return poster && item ? { poster, item } : null;
}

/**
 * Changes to the state that start the show again from the phone's pick: a different poster on
 * the TV, a different pick, or a different set or order of pictures or posters. Anything else
 * (seconds, Loop) carries on from where the TV is.
 */
export function restartKey(state: PosterTvState | null): string {
  const lineup = posterLineup(state);
  return JSON.stringify([
    state?.poster?.id ?? null,
    state?.poster?.currentItemId ?? null,
    lineup.map((p) => [p.id, p.items.map((i) => i.id)]),
  ]);
}
