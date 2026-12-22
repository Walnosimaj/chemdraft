/**
 * The source stamp: one value, written by hand at closeout (AGENTS.md section 16, Closeout and
 * report). scripts/ci/require-build-stamp-bump.sh and two perf tests read the declaration below by
 * its exact text, so it stays on one line that starts with `const`, and the export is a separate
 * line.
 *
 * This is not the bundle stamp. `__BUILD_STAMP__` is computed by buildStamp() in
 * apps/desktop/vite.config.ts when the bundle is built (worktree label, build time, commit). The
 * window shows both, joined by " · ".
 *
 * Only the document window's module imports this file; buildStamp.test.ts keeps the list. Other
 * windows never import it: the document window hands them the value (the About snapshot, clock
 * replies; docs/architecture/perf-probe.md, "One monotonic clock across webviews").
 *
 * Nothing else belongs here, so a merge conflict in this file is only ever two stamps: resolve it
 * by writing a new one.
 */
const CURRENT_BUILD_STAMP = "12.22.10.26-dasheddouble";

export { CURRENT_BUILD_STAMP };
