// Tells the open overlay pages that their module's build changed: the windows over a game, the previews and the live
// frames of the Overlay page each keep their page loaded, so without this they would draw the build they started with
// until something made them again. The signal is the one a module's panels get (module-panels.ts reloadViews): a
// development folder or `pnpm dev` built the module again, or a catalog update replaced it.

/** What an overlay page's source offers (game-overlay-page.ts `reloaded`): `fn` runs when the module's pages must load its new build. */
export type OverlayReloaded = (fn: () => void) => () => void;

export class OverlayReloads {
  private readonly listeners = new Set<(moduleId: string) => void>();

  /** `fn` hears every module whose pages must load again. Returns a function that stops it. */
  listen(fn: (moduleId: string) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** The same, for the pages of one module. */
  of(moduleId: string): OverlayReloaded {
    return (fn) => this.listen((id) => id === moduleId && fn());
  }

  /** A module's pages must load its new build. */
  reload(moduleId: string): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(moduleId);
      } catch (error) {
        // One page that fails to load again must not keep the others from it.
        console.error("[tavora] reloading an overlay page failed", error);
      }
    }
  }
}
