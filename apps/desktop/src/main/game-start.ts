// What a change in the running games means for "When a game starts" (host.ts, gamesRunning): which games run now, the
// order they started in, and which one started or closed. A game running when the watcher began started nothing,
// unless that look was Tavora's start: the user started the game first, or Tavora started with Windows after it.
// After an update Tavora comes back where the user was, and switched or asked before the update already.

export interface GameLook {
  /** The games running now, the one started last at the end. */
  running: string[];
  /** The game to switch to or ask about, if any: the last of those that started. */
  started?: string;
  /** Games that stopped, whose workspace may go back to the personal one. */
  closed: string[];
}

export interface LookKind {
  /** The watcher's first report since it began (game-watch.ts `initial`). */
  initial: boolean;
  /** That first report is Tavora's own start. */
  atStart: boolean;
  /** Tavora was started by the installer right after an update. */
  afterUpdate: boolean;
}

export function lookAtGames(before: readonly string[], running: ReadonlySet<string>, look: LookKind): GameLook {
  const started = [...running].filter((id) => !before.includes(id));
  const next = [...before.filter((id) => running.has(id)), ...started];
  if (look.initial) {
    const counts = look.atStart && !look.afterUpdate && started.length > 0;
    return counts ? { running: next, started: started.at(-1)!, closed: [] } : { running: next, closed: [] };
  }
  const closed = before.filter((id) => !running.has(id));
  // Several at once is rare; the last one counts.
  return started.length ? { running: next, started: started.at(-1)!, closed } : { running: next, closed };
}
