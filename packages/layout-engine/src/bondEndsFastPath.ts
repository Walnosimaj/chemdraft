// The switch for the molecule drawing's exact fast paths, kept out of the package's main entry: only the
// test-only entry (`./testing`) re-exports the setter, so no app code can turn it off.

let bondEndsFastPath = true;

/**
 * Whether the drawing takes its exact shortcuts (results shared per bond list, work skipped where it
 * provably returns the unchanged result). Off only in tests, which draw both ways and compare.
 */
export function bondEndsFastPathEnabled(): boolean {
  return bondEndsFastPath;
}

/**
 * Testing only: turns the fast paths off or on, so a test can prove they draw exactly what the full
 * computation draws. Returns a function that restores the previous setting.
 */
export function setBondEndsFastPathForTesting(enabled: boolean): () => void {
  const previous = bondEndsFastPath;
  bondEndsFastPath = enabled;
  return () => { bondEndsFastPath = previous; };
}

/**
 * What the fast paths have answered since the process started, counted where they answer, so a test can tell that
 * a shortcut ran rather than only that both ways agree. Each is a plain increment; nothing reads them but tests.
 */
export const bondEndsFastPathWork = {
  /** Double bonds `isDefaultCenteredDoubleBond` answered from its bond list's shared bridge set, not its walk. */
  centredByBridgeSet: 0
};

/** Testing only: a copy of the counts (`bondEndsFastPathWork`) as they stand. */
export function bondEndsFastPathWorkForTesting(): Readonly<typeof bondEndsFastPathWork> {
  return { ...bondEndsFastPathWork };
}
