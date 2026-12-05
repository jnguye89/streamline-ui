import { firstSlot, itemAt, nextSlot, posterLineup, restartKey } from './poster-playback';
import { Poster, PosterTvState } from './poster.model';

function poster(id: number, itemIds: string[], extra: Partial<Poster> = {}): Poster {
  return {
    id,
    name: `Poster ${id}`,
    items: itemIds.map((i) => ({ id: i, kind: 'image', url: `https://x/${i}.jpg` })),
    currentItemId: itemIds[0] ?? null,
    secondsPerPicture: 10,
    alternate: false,
    loop: true,
    onTv: false,
    ...extra,
  };
}

function state(onTv: Poster | null, rotation: Poster[] = []): PosterTvState {
  return { poster: onTv, rotation, at: 1 };
}

describe('poster playback', () => {
  it('has nothing to show without a poster with pictures on the TV', () => {
    expect(firstSlot(null)).toBeNull();
    expect(firstSlot(state(null))).toBeNull();
    expect(firstSlot(state(poster(1, [], { onTv: true })))).toBeNull();
  });

  it('starts at the picture picked on the phone', () => {
    const p = poster(1, ['a', 'b', 'c'], { onTv: true, currentItemId: 'b' });
    const slot = firstSlot(state(p));
    expect(slot).toEqual({ posterIndex: 0, itemIndex: 1 });
    expect(itemAt([p], slot)?.item.id).toBe('b');
  });

  it('goes round with Loop on, and stops at the end with it off', () => {
    const looping = [poster(1, ['a', 'b'])];
    expect(nextSlot(looping, { posterIndex: 0, itemIndex: 0 }, false)).toEqual({
      posterIndex: 0,
      itemIndex: 1,
    });
    expect(nextSlot(looping, { posterIndex: 0, itemIndex: 1 }, false)).toEqual({
      posterIndex: 0,
      itemIndex: 0,
    });
    const once = [poster(1, ['a', 'b'], { loop: false })];
    expect(nextSlot(once, { posterIndex: 0, itemIndex: 1 }, false)).toBeNull();
  });

  it('takes turns, starting with the poster on the TV, whatever Loop says', () => {
    const one = poster(1, ['a'], { alternate: true, loop: false });
    const two = poster(2, ['b', 'c'], { alternate: true, onTv: true, currentItemId: 'c' });
    const s = state(two, [one, two]);
    const lineup = posterLineup(s);
    expect(firstSlot(s)).toEqual({ posterIndex: 1, itemIndex: 1 });
    expect(nextSlot(lineup, { posterIndex: 1, itemIndex: 1 }, true)).toEqual({
      posterIndex: 0,
      itemIndex: 0,
    });
    expect(nextSlot(lineup, { posterIndex: 0, itemIndex: 0 }, true)).toEqual({
      posterIndex: 1,
      itemIndex: 0,
    });
  });

  it('starts over only for a new pick or new pictures, not new seconds', () => {
    const p = poster(1, ['a', 'b'], { onTv: true });
    const key = restartKey(state(p));
    expect(restartKey(state({ ...p, secondsPerPicture: 30, loop: false }))).toBe(key);
    expect(restartKey(state({ ...p, currentItemId: 'b' }))).not.toBe(key);
    expect(restartKey(state({ ...p, items: [...p.items].reverse() }))).not.toBe(key);
  });
});
