import { TestBed } from '@angular/core/testing';
import { TvInputService as BackgammonInput } from '../../backgammon/tv-input.service';
import { TvInputService as CheckersInput } from '../../checkers/tv-input.service';
import { TvInputService as MahjongInput } from '../../mahjong/tv-input.service';
import { TvInputService as PokerInput } from '../../poker/tv-input.service';
import { TvInputService as SharedInput } from './tv-input.service';

describe('held keys in the games', () => {
  for (const [name, type] of Object.entries({ BackgammonInput, CheckersInput, MahjongInput, PokerInput, SharedInput })) {
    it(`${name}: Enter and X count once, arrows repeat`, () => {
      TestBed.configureTestingModule({ providers: [type] });
      const heard: string[] = [];
      (TestBed.inject(type as never) as SharedInput).on((a) => heard.push(a));
      for (const key of ['Enter', 'x', 'ArrowLeft']) {
        for (const repeat of [false, true, true]) {
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
        }
      }
      expect(heard).toEqual(['select', name === 'MahjongInput' ? 'sort' : 'undo', 'left', 'left', 'left'] as string[]);
    });
  }
});
