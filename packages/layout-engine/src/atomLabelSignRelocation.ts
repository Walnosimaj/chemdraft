// The switch for sign relocation, kept out of the package's main entry: only the test-only entry
// (`./testing`) re-exports the setter, so no app code can turn it off.

let atomLabelSignRelocation = true;

/** Whether a charged label's sign keeps clear of its bonds and its neighbours' ink; off only in tests. */
export function atomLabelSignRelocationEnabled(): boolean {
  return atomLabelSignRelocation;
}

/**
 * Testing only: turns sign relocation (a charged label's sign kept clear of its bonds and of the other
 * labels' ink) off or on, so a cost test can time the labels as they were planned before it. Returns a
 * function that restores the previous setting.
 */
export function setAtomLabelSignRelocationForTesting(enabled: boolean): () => void {
  const previous = atomLabelSignRelocation;
  atomLabelSignRelocation = enabled;
  return () => { atomLabelSignRelocation = previous; };
}
