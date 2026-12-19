// The switch for clipping bonds at round glyphs' ovals, kept out of the package's main entry: only the
// test-only entry (`./testing`) re-exports the setter, so no app code can turn it off.

let atomLabelOvalClipping = true;

/** Whether a bond to a label is clipped at its round glyphs' ovals (`atomLabelRunClipShapes`); off only in tests. */
export function atomLabelOvalClippingEnabled(): boolean {
  return atomLabelOvalClipping;
}

/**
 * Testing only: turns oval clipping off or on, so a cost test can time the render with every run clipped
 * at its ink box, as bonds were clipped before ovals. Returns a function that restores the previous setting.
 */
export function setAtomLabelOvalClippingForTesting(enabled: boolean): () => void {
  const previous = atomLabelOvalClipping;
  atomLabelOvalClipping = enabled;
  return () => { atomLabelOvalClipping = previous; };
}
