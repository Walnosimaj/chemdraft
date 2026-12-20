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
