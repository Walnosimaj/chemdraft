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

/**
 * What label planning has done since the process started, counted where it is done, so a cost test can bound the
 * work (`atomLabelPlanningWorkForTesting`) instead of timing it: wall or CPU time on a shared machine is noisy,
 * these counts are not. Each is a plain increment; nothing reads them but that test.
 */
export const atomLabelPlanningWork = {
  /** Bonds looked at for a charged label's sign (`atomLabelBondDirections`): its own and those its bond index finds near. */
  signBondsExamined: 0,
  /** Charge signs placed clear of bonds (`elementChargeRunClearOfBonds` past its early return). */
  signPlacements: 0,
  /** Bond bands a sign was kept clear of (`signBondBand` within reach of its places). */
  signBands: 0,
  /** One band read against one place of the sign, at one move (`bandMarginAt`). */
  signBandReads: 0,
  /** A bond's band measured into one clip shape of a label (`bandReachIntoClipShape`): bond ends and signs alike. */
  clipReaches: 0,
  /** A far label laid out to tell how far short of it a bond under a kept sign stops (`signBondFarEndClearance`). */
  farLabelLayouts: 0
};

/** Testing only: a copy of the counts (`atomLabelPlanningWork`) as they stand. */
export function atomLabelPlanningWorkForTesting(): Readonly<typeof atomLabelPlanningWork> {
  return { ...atomLabelPlanningWork };
}
