import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NEVER, of } from 'rxjs';
import { TEST_PROVIDERS } from '../../../testing/test-providers';
import { ChessService } from '../../services/chess/chess.service';
import { DeviceAuthService } from '../../services/device-auth.service';
import { RecordingSocketService } from '../../services/socket/recording.service';
import { ChessGameComponent } from './chess-game.component';

describe('ChessGameComponent', () => {
  it('asks before resigning', () => {
    const open = jasmine.createSpy('open');
    TestBed.configureTestingModule({
      imports: [ChessGameComponent],
      providers: [
        ...TEST_PROVIDERS,
        { provide: MatDialog, useValue: { open } },
        { provide: ChessService, useValue: {} },
        { provide: DeviceAuthService, useValue: { getCurrentUserId: () => null } },
        {
          provide: RecordingSocketService,
          useValue: {
            chessMove$: NEVER, chessEnded$: NEVER, chessJoined$: NEVER, chessDrawOffered$: NEVER,
            chessDrawDeclined$: NEVER, connected$: NEVER, leaveRoom: () => undefined,
          },
        },
      ],
    });
    const game = TestBed.createComponent(ChessGameComponent).componentInstance;
    const resign = spyOn(game, 'resign');
    game.state = { id: 1, status: 'active' } as never;

    open.and.returnValue({ afterClosed: () => of(false) });
    game.askToResign();
    expect(resign).not.toHaveBeenCalled();

    open.and.returnValue({ afterClosed: () => of(true) });
    game.askToResign();
    expect(resign).toHaveBeenCalledTimes(1);

    // Over by the time they answered.
    game.state = { id: 1, status: 'finished' } as never;
    game.askToResign();
    expect(resign).toHaveBeenCalledTimes(1);
  });
});
