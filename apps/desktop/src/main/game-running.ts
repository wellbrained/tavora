// Whether the games a module's manifest names run (game.running, the game.changed event): yes or no, only for those games,
// from the same game watch panels that run with their game use (host.ts feeds it the running games' ids). While any
// panel listens, the host keeps the watch running (`watched`), so an answer never comes from a watch that is off.
import type { GameChange } from "@tavora/sdk/protocol";
import { HostError } from "./errors";

export interface GameRunningOptions {
  /** Panels started or stopped listening: the host starts or stops its game watch to match (`watched`). */
  listenersChanged(): void;
}

/** What one panel's module reaches: only the games `games()` names, for the copy installed now. */
export interface ModuleGames {
  running(game: string): boolean;
  onChange(listener: (change: GameChange) => void): () => void;
}

export class GameRunning {
  /** The games running now, by every id Tavora knows them by. */
  private ids = new Set<string>();
  private readonly listeners = new Set<(change: GameChange) => void>();

  constructor(private readonly options: GameRunningOptions) {}

  /** Whether a panel listens, so the game watch has to run. */
  get watched(): boolean {
    return this.listeners.size > 0;
  }

  /** The ids of the games running now; each game that started or stopped is told to every listener, once. */
  update(next: ReadonlySet<string>): void {
    const before = this.ids;
    this.ids = new Set(next);
    const changes: GameChange[] = [
      ...[...this.ids].filter((id) => !before.has(id)).map((game) => ({ game, running: true })),
      ...[...before].filter((id) => !this.ids.has(id)).map((game) => ({ game, running: false })),
    ];
    for (const change of changes) for (const listener of [...this.listeners]) listener(change);
  }

  /**
   * game.running for a module: only the games `games()` names now (PERMISSION_DENIED for any other, and for every game when
   * it names none: a module for any game gets none), and only their changes.
   */
  of(games: () => readonly string[]): ModuleGames {
    // A game the user added by name has an id of its own on this PC (`local-<name>`): never one a module can know, so a
    // module can't probe for the user's own games by guessing names.
    const asks = (game: string) => !game.startsWith("local-") && games().includes(game);
    return {
      running: (game) => {
        if (!asks(game)) throw new HostError("PERMISSION_DENIED", "A module may only ask about the games its manifest names.");
        return this.ids.has(game);
      },
      onChange: (listener) => {
        const relay = (change: GameChange) => void (asks(change.game) && listener(change));
        this.listeners.add(relay);
        this.options.listenersChanged();
        return () => {
          if (this.listeners.delete(relay)) this.options.listenersChanged();
        };
      },
    };
  }
}
