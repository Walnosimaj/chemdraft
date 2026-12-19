# ChemDraft Plans

This file describes **the slice currently in flight** — nothing else. Completed slices move to
`docs/shipped/README.md` when they land, so that an agent told to "follow docs/plans/PLANS.md" gets the work
in progress rather than a changelog.

---

# In flight

## ChemDraft 1.2.5 (branch `release/1.2.5`)

1.2.5 is a maintenance release with no new features. It fixes the open bug reports once, in the
shape the next feature release builds on, so that those fixes are not rewritten. That release, 1.3,
brings several document windows, stored stereochemistry and native atom maps, and rewrites much of
the code these bugs live in. 1.2.5 also carries the second part of the structural job that 1.2.4
began: taking `apps/desktop/src/MainWindow.tsx` apart by ownership, stages 2 to 5. The file is about
25,000 lines, and the `MainWindow()` component alone is about 23,000. The aim is that adding a
gesture or changing how a document is saved needs fewer unrelated things understood. A smaller line
count is not the aim.

Work for 1.2.5 lands on `release/1.2.5` by pull request with green checks, and the branch merges
back into `main` at release. Linux beta work and the Office editing branch
(`wip/office-editing`) follow their own schedules.

### Four structural jobs

Each job replaces a group of single patches by one rule.

| Lane | Job | Where the code goes | Left for a later release |
|---|---|---|---|
| M | **One ownership rule for electron marks:** a charge or radical mark drawn beside an atom belongs to the atom its anchor names, or to nothing. | `packages/document-workflow-core/src/electronMarks.ts` | Left for 1.3: one function that moves marks; removing the passes that pin marks in place |
| R | **MainWindow stages 2 to 5**, in the order under "Stages", and after them the held-drag fixes, made in the code's new home. | See the stage table | See the stage table |
| P | **One strict molfile reader:** every field of a V2000 or V3000 block is understood, or warned about by name, or the paste is refused. | `packages/clipboard-adapter` | Fields that 1.3 adds (atom maps, multi-center bonds) become new rows of the reader |
| A | **The 3D engine as WebAssembly:** a WebAssembly build of the open-source Avogadro library replaces the per-platform 3D sidecar. | A WebAssembly build (new) in place of the native sidecar built from `native/avogadro3d-sidecar/` | — |

**Lane M.** A mark belongs to the atom its anchor (the place stored on the mark) names, or to
nothing. Distance decides only inside the gesture that places or drops a mark, and once when an
older file is read. The rule fixes a mark left behind when its atom or molecule is deleted, which can
then jump to a neighbor; a loose mark that charges a molecule pasted or drawn beside it; a charge
given to the wrong atom after the molecule is rotated; and an older drawing whose charge changes,
with no Undo step, when a drag on it is canceled. It comes in five steps: contract tests; one owner
function (new: `electronMarkOwner`) that the app, the command-line tool, the MCP server and the
plugin checks all call; deleting an atom or a molecule deletes its marks; every commit writes
explicit owners; an older file is resolved once when it is opened, and with that
`preserveElectronMarks`, the option that lets opening a file keep its stored marks unreconciled, is
removed.

**Lane R.** The held-drag fixes come after stages 2 to 5 and are made in the code's new home: a
document change during a held Bond press must not save the preview bond as real chemistry; Undo and
Redo during a table column-boundary drag, during a Spin 3D rotation drag, during a Lasso or Select
press before the drag threshold, and during a held Bond press in the web build when there is
nothing to undo or redo; Undo reaching the state before a drag when another write lands during it;
finishing a polyline after Undo must not bring back the undone object; Save during a preview, with
the Spin 3D overlay open, or with a typed Rotate box open; canceling an arrow edit; guards for a tab
that is not showing; picture-drop work that outlives its closed tab and holds up later drops; and
the Undo label of an Assistant request, which repeats the plugin name, while the request stays one
Undo step.

**Lane P.** One line tokenizer for V2000 and V3000, so tabs, spaces and quotes are handled in one
place. Every field is understood, or warned about by name, or the paste is refused, and declared
counts are checked. The inputs it must handle this way: today's gaps in the reader, such as a
malformed quoted bond order in a V3000 bond line, a V2000 bond line with shifted columns that is
read as a bond of unknown order with no warning, an unreadable V3000 bond line that is skipped
instead of refused, and V3000 bond properties that are ignored without a warning; hand-made inputs
that lose chemistry silently today; a V3000 atom list with trailing text, which is refused today as
a list that was never closed; a polymer repeat-unit bracket; MOL blocks of both versions embedded in
an RXN file; multi-record SDF and mixed RXN records, where every record is handled or the whole paste
is refused, and each unreadable MOL block is named; and two remaining 3D-paste stereo cases, an
integer depth read as an atom map and a depth that is not a finite number. The tests of pull request
#593 are the contract; its code is rebuilt in small pull requests.

**Lane A.** The WebAssembly build replaces the helper program (`avogadro3d-sidecar`) that the
Interactive 3D Workspace starts today through `apps/desktop/src/engine3dSidecar.ts` and the
`packages/engine3d-api` protocol. The Interactive 3D Workspace keeps its interactions and its
chemistry checks through the swap. Standalone Spin 3D does not use the helper program and keeps its
behavior. It keeps using the conformer worker: it first tries the valid session conformer, then the
valid model saved on the molecule, and generates a new conformer if neither can be reused. If the
worker is unavailable or repeatedly crashes, the in-page fallback is limited to molecules with at
most 30 atoms. The checks that build, package and start the native helper, in the pull request
checks and in the `pnpm smoke:engine3d-*` scripts, are ported to the WebAssembly build first. After
that the helper, its process bridge in `apps/desktop/src-tauri/src/lib.rs`, its packaging, its four
per-platform executables and the placeholder for Linux arm64 in `apps/desktop/src-tauri/binaries/`
are removed. The Avogadro WebAssembly module is built in the pull request checks from a pinned
upstream commit. If the shape of the `packages/engine3d-api` protocol changes, its version is
bumped. The BSD-3-Clause dependency and its attribution are recorded in `NOTICE` and the dependency
inventory.

### Ordinary fixes

- Typed charged labels, fixed in the pure label grammar in `packages/layout-engine`: a typed `NH3+`
  gets a false valence warning; relabeling a charged atom keeps the old charge beside the new one; a
  typed `Ac+` ion turns into acetyl when it gains its first bond. What a typed `NH3+` and `Ac+` mean
  is the owner's decision, settled before this work starts.
- Gaps in the commit chemistry guard (`apps/desktop/src/commitChemistryGuard.ts`). Four gaps that do
  not depend on geometry are closed: a dative bond reversed or turned into a plain single bond, a
  scheme label that loses its abbreviation, a lost superatom expansion or R-group attachment, and the
  bond side of a singly bonded SCN label. The guard also stops copying an atom's bond list on every
  added bond, a copy that grows with the square of the atom's bond count. For the four cases that
  depend on geometry (E/Z across a bond of unknown order, a tiny uniform scale, allene axial stereo,
  the translation tolerance), the guard only runs its read-back check (it reads the stereochemistry
  of the committed molecule back and compares) instead of skipping it, with no new tolerance; the
  rest waits for stored stereochemistry in 1.3.
- Benzene fusion: an odd peri closure that turns a ring carbon sp3 without a warning (as in
  9bH-phenalene); an exocyclic =CH2 counted toward the ring; fusion onto a lone dashed C-N bond; a
  dashed double bond in a Kekule benzene re-paired to single; a refusal on the first side that ends
  the search before the other side is tried; the odd phenalene intermediate in a bay closure.
- Text boxes: the caret takes the style of the letter to its left; a box takes its new height after
  a font-size or script change; a fixed-width box near the page edge no longer shrinks when its text
  is edited; deleting one of two identical letters that differ in formatting leaves the letter that
  stays with its own formatting; a long box no longer runs off the page, out of reach of its right
  handle.
- Window placement on Windows and Linux, through one shared clamp-to-work-area function (new). On
  Windows: a color popover that runs under the taskbar; popovers and tooltips that open on the wrong
  monitor, or at the wrong size right after a monitor move, on mixed-DPI setups; the Customize Main
  Toolbar window's Done button pushed past the screen edge at Text size 150 percent; floating
  toolbars that grow past the bottom of the work area, or keep their old content size and clip their
  buttons, after a live Text-size change; and a document window that opens larger than the screen.
  On Linux: a file dropped quickly that is lost with no message; the main toolbar, hanging off the
  left edge, jumping back after a dialog; and the main toolbar vanishing while a large text box is
  moved.
- Two keyboard-focus fixes: a settings field that keeps the keyboard after Return, and Select All in
  the save panel reaching the canvas.
- The Bond button's long-press flyout closes again on a second click (a 1.2.4 regression).
- Small independent fixes: a hardening pass on app handoff before the Crystal Builder plugin ships;
  the comment and metadata segments of dropped JPEG pictures kept in saved documents and SVG
  exports;
  embedded JPEG pictures in CDX and
  CDXML import; an imported antibody figure that opens broken, where the fix covers its embedded
  pictures and its shapes wait for the source file; radical species such as TEMPO that cannot be
  drawn; the "What's new" window missing after a macOS update; no window left when the Windows
  update permission prompt is canceled; a plugin that fails to load and cannot be removed; the
  status bar cutting off long plugin messages; an inaccurate Crystal Builder linker R-group warning;
  the `\\?\` path shown in Crystal Builder's own file field on Windows; Crystal Builder file sends
  that skip the tested-version check; Crystal Builder status text; Cmd/Ctrl-wheel zoom drifting
  sideways; stale verification steps in the Windows update notes; cleaning up stale branches after
  1.2.4.
- A last sweep of wording and tests: the charge sign's clearance from wedges and label letters, Clean
  Up messages and its status during the RDKit wait, picture-drop follow-ups, and the wording for
  dropped files.

Out of scope: the fixes that 1.3 features rewrite anyway move to 1.3 and become tests of those
features. They are a bond color chooser that recolors another tab; a bond length change with two
pending commits; Undo during a drag of a palette header in the web build, of an inspector style
control, of the Assistant overlay, and of the tab scrollbar; the About window opening behind the
inspector on Windows; a wait on a plugin's asynchronous embedder that has no time limit; the Edit
menu's Undo labels; a Save As case that the new format chooser rewrites; a stereo summary that does
not tell "not analyzed" from "none"; the guard's geometry cases beyond the read-back check; three
3D-paste stereo cases (atropisomers given only by geometry, phosphaallene, NH ketenimine); the
direction of a dative bond to a nonmetal acceptor in molfiles; and atom-map notices on paste. Two
rare Windows placement cases, popover clamping at the screen edge and a scale change while a window
opens, wait for 1.2.6. One duplicate report is closed. Of the three waiting reports, one belongs in
the Crystal Builder plugin manifest, one concerns a possible Crystal Builder behavior and requires
owner approval before it is raised upstream, and one waits for its reporter. The release
ledger holds the full list, and an item it does not assign to 1.2.5 is out of scope here.

### Rules

- **A move and a behavior change never share one change.** A move changes no behavior and no text
  apart from imports and exports. A fix moves nothing.
- **A move is proven, not eyeballed.** Moved declarations are byte-identical, and a verifier checks
  every step. `MainWindow.tsx` keeps exporting every name it exported before, so tests keep their
  imports. Tests that read the main window's code as text read it through one helper that joins
  `MainWindow.tsx` with the files split out of it, so a move changes no test file.
- **One commit path.** Document changes are installed by `installDocumentHistory`, one labelled undo
  entry each. No new code writes document history another way, and no feature gets its own document
  state.
- **No giant hook.** The state of `MainWindow()` is not gathered into one hook or one context that
  everything reads.
- **Chemistry and rendering math stay in their packages** (`AGENTS.md` sections 7 and 9).
- **Command IDs and the command registry's identity do not change** (`AGENTS.md` section 10).
- **The refactor leaves native code alone.** No stage 2 to 5 change moves a function between Rust
  files or adds, removes or re-signs a native command, so `build.rs`, the permission and capability
  files and `apps/desktop/src/perf/commandSignatures.json` stay out of every move. Native fixes are
  separate changes with their own reviews.
- **A refactor change edits no `package.json`, lock file or `Cargo.toml`.**

### Rules for every 1.2.5 change

The next release rebuilds on this code, and these rules keep it from undoing the 1.2.5 fixes.

1. No new check for the window label `main`. 1.3 has to replace the existing ones; add none.
2. Per-document state is keyed by the tab's id, never held in one module-level value.
3. Window geometry goes only through the shared functions in
   `apps/desktop/src-tauri/src/monitor_query.rs`, `apps/desktop/src-tauri/src/panel_window_frame.rs`
   and `apps/desktop/src/window-manager/popoverPlacement.ts`. No placement math at call sites.
4. No new distance-based ownership of an electron mark, no new pass that pins marks in place, and no
   new exemption.
5. No molfile parsing outside the reader, and no second copy of it.
6. No new tolerance that derives stereochemistry from geometry: check it, or refuse.
7. Tests state behavior, not the text of `lib.rs` or `MainWindow.tsx`.

### Stages

| Stage | Release | Scope | Where the code goes | Left for a later release |
|---|---|---|---|---|
| 2 | 1.2.5 | The gesture slots report to one trait table and registry, and the hand-kept session lists are derived from it. One handler family moves as a pilot: arrow edit. | `apps/desktop/src/interaction/sessions/` (new) | Every other gesture family |
| 3 | 1.2.5 | One recorder for undo entries, one primitive for writing into a tab that is not showing, and a test that nothing bypasses the commit path. | `apps/desktop/src/documentHistoryBudget.ts`, `apps/desktop/src/workspace/` (new) | Extracting the save, session and file hooks |
| 4 | 1.2.5 | The self-contained blocks of `coreCommandBindings` move out as register functions called in their original order. | `apps/desktop/src/commands/bindings/` (new) | App and tab commands, arrange, quick actions, nudge, keyboard dispatch |
| 5 | 1.2.5 | The picture half of file drop moves out; opening documents stays in `MainWindow.tsx`. | `apps/desktop/src/imageDrop/` | The document-open half |

Stages 0 and 1 shipped in 1.2.4; see `docs/shipped/README.md`.

The order is the stage 3 recorder, stage 2, the rest of stage 3, the second hands-on pass and
checkpoint 2, then stage 5, stage 4 and checkpoint 3. Stages 2 to 5 keep the scope in the table.
Their work packages are rewritten against the tree 1.2.4 shipped. The functions stages 2 to 5
introduce take the document's key (the tab's id) and, for a gesture, the owner captured when the
gesture starts, as parameters, so that 1.3 can build on them. At checkpoint 3 the integrator has a
checked tree for reassessing the ledger. After it, the held-drag fixes land in the code's new home.
A change may start when its wave is open, any checkpoint it waits for has passed, and it is next in
the queue of every one of the five files under "Order" that it edits. A change that edits a queued
file but is unnamed in its queue takes the last place. The reader and guard files are reserved for
their named jobs. Any other work on either file requires a plan update before it starts. Changes
that touch none of the five files run beside the rest once their wave is
open. The checkpoints certify the combined tree at each stage.

### Order

One builder at a time works on each of five files; lanes on different files run side by side. Each
file's queue, in order:

| File | Who edits it, in order |
|---|---|
| `apps/desktop/src/MainWindow.tsx` | MainWindow stages through checkpoint 2; the mark rule's steps 3 to 5 (their call sites), between checkpoint 2 and stage 5; stages 5 and 4 and checkpoint 3; the held-drag fixes; the fix that keeps the selection when a molfile paste is refused |
| `apps/desktop/src/documentWorkflow.ts` | The mark rule; typed charged labels; benzene fusion; text boxes; the molfile reader's call sites |
| `apps/desktop/src-tauri/src/lib.rs` | Window placement, in this order: pull request #527, mixed-DPI placement, the third part of the toolbar text-scale fix, the shared clamp-to-work-area function; after that the two focus fixes, the updater fix, and the removal of the 3D sidecar |
| `packages/clipboard-adapter/src/index.ts` | The molfile reader alone |
| `apps/desktop/src/commitChemistryGuard.ts` | The chemistry guard fixes alone |

Before the waves, the pull requests that are ready land first, each after a catch-up with the
release branch and a review: #521, #520 and #552. Also before the first wave, the stage 2 to 5 work
packages are rewritten against the tree that shipped in 1.2.4, the release ledger is brought in line
with this plan (the reports moved to 1.3 and to 1.2.6, the closed duplicate, and the
reports split between releases), and the author of the 1.3 plan reads the work packages of stages 2
to 5 once, for the names and parameters 1.3 builds on; that reading adds no scope.

The work runs in three waves. The first wave opens the MainWindow stages, the mark rule's first two
steps, window placement, the molfile reader, the 3D engine, the guard, the two focus fixes and the
small fixes. File queues still govern when each change may start. The second wave opens after
checkpoint 2 while first-wave work continues. It opens the mark rule's steps 3 to 5, followed by
typed charged labels, benzene fusion and text boxes in queue order. The held-drag fixes and the
sweep wait for checkpoint 3. The molfile refusal fix in MainWindow waits for the held-drag fixes, as
its
queue specifies. Last, the joint release gate, which covers the three release
builds (macOS Apple silicon, macOS Intel, Windows x64). The Linux beta build and its 3D checks run
separately and never hold the release; publishing the Linux beta follows its own schedule.

1.2.5 is one release: the fixes and the refactor ship together, with no release in between. No work
for 1.3 edits `apps/desktop/src/MainWindow.tsx` or `apps/desktop/src-tauri/src/lib.rs` before
checkpoint 3. After 1.2.5 ships, the 1.3 branches are ported onto this tree.

### What the moves must not change

Switching tabs during a preview, Undo during a drag, a plugin write during an edit, Save during a
preview, and a late pointer-up after a cancel. Stage 1 moved only code outside `MainWindow()`, so
the handlers behind these stay where they are until stages 2, 3 and 5 move them, and tests pin each
behavior before its handler moves. Each is checked by hand on macOS and Windows together with
focus, shortcuts and file handling (`docs/manual-stress-checklist.md`).

### Verification

- **Electron marks:** contract tests that owners are unchanged by every move, that atom fields equal
  the sum over anchors, and that save, reopen and the first commit change nothing, each at rotation
  0, 37, 90 and 180 degrees. By hand: a sodium ion with a plus mark beside ethane, where deleting
  the ion must leave the ethane uncharged.
- **MainWindow stages:** the move verifier and checkpoints 2 and 3, with the five behaviors in "What
  the moves must not change" checked by hand on macOS and Windows.
- **Molfile reader:** the tests of pull request #593, the paste tests and the paste fixtures; every
  refusal names the block or atom.
- **Window and toolbar work:** checks on Windows at Text 100, 125 and 150 percent.
- **3D engine:** the Spin 3D suites `AGENTS.md` section 9 names and the `pnpm smoke:engine3d-*`
  scripts, on the three release builds; on Linux they run separately and never hold the release.
- **Everything:** the `AGENTS.md` section 14 gauntlet in the pull request checks, and `pnpm lint`
  before each push. At closeout every ledger item assigned to 1.2.5 is done, and no item of any
  version is left in testing.
- **Release gate:** the joint release gate covers macOS Apple silicon, macOS Intel and Windows x64
  from the same commit and version. The Linux beta build and its checks run separately and never
  hold that gate.
- **Reviews:** changes in the lanes that can change chemistry or commit paths (the mark rule, the
  MainWindow stages, the molfile reader and the guard) get two independent reviews each.
- **Round limit:** a job that has not produced a change fit to land after three rounds of fix and
  review stops for a rethink before a fourth.

# ChemDraft Assistant plugin (active, branches claude/assistant-*)

## Objective

Add a document-aware Assistant plugin harness for local Claude Code and Codex. It can read the
current document and selection and place results directly on the page through typed host tools.

## Design decisions

- The host owns CLI discovery, pinning, install, sign-in, consent, command rendering, process
  lifetime, and local MCP; the plugin owns provider choice, prompt, transcript, and UI.
- Results land directly, with no approval window. Send fixes the write scope: selected objects and
  objects inserted by that request. Each request is one labeled undo entry, selects what changed,
  and redo never calls AI.
- A canvas overlay is allowed alongside the floating assistant panel. Consent names the receiving
  company and says document/page content leaves the computer.
- PRs B/C update AGENTS.md §4.4 and §12 with their corresponding behavior.

## Delivery sequence

1. **PR A — runner (merged, #186):** external-tool catalog, pins, probe/install/sign-in, consent,
   supervised runs, plugin API tools, dialog/controller, and documentation.
2. **PR B — assistant tools + local tool server (current):** batch/write scope, direct assistant
   writes and request transaction, document tools, shared reaction/grid layout, API 0.1.9
   `assistant`, run-to-session binding, and the hardened loopback MCP server. Owner decisions are
   applied: writes need no approval window; scope is the Send selection plus request insertions;
   each request is one undo entry; provider web access is open.
3. **PR C — panel input + canvas overlay (complete):** plugin input sections, panel action routing, and the
   viewport prompt overlay.
4. **Plugin repository:** `org.chemdraft.assistant`, providers, system prompt, transcript, tests,
   and release.
5. **PR D — catalog + docs:** official catalog entry, release URLs, agent documentation, and slice
   closeout.

## Verification

- macOS and Windows probe/install/sign-in/cancel paths; no batch shims or console flash.
- Pinned download checksum, archive-entry, signature, and rollback tests; release pin check.
- Consent is per plugin/tool and revocable; the host accepts no plugin argv, environment, or paths.
- Cancel/quit kills process trees (including the Windows Job Object); output limits and typed errors
  are reported. Assistant writes obey scope, group into one undo, and select touched objects.

---

# Parked

These items are not in flight; reopening any item needs a reason recorded here first.

The analyzers slice shipped and moved to
[`docs/shipped/analyzers-property-prediction-suite.md`](docs/shipped/analyzers-property-prediction-suite.md).
What remains open from it:

- **The prospective applicability protocol**, `docs/benchmarks/pka-applicability-prospective-protocol.md`.
  §7 — the rule deciding when a prediction is shown with an interval, without one, or not at all — is
  deliberately blank, and the evaluation set it will be judged on has not been assembled. Order of
  operations is enforced by three commits in sequence: the sealed set's hash, then the rule, then the
  scores. Writing the rule after seeing the set voids the result.
- **OpenClatura silent omission.** A validated patch exists at `docs/benchmarks/openclatura-patch`; it
  has not been submitted upstream.
- **The pKa model itself is frozen** at SHA-256 `79061c4d…`. Model research is stopped, not paused for
  lack of ideas: the measured gap is not where feature or optimizer work reaches. Reopening it needs a
  reason recorded here first.

Other parked work:

- **Structure naming on the CLI and MCP (jgassens/ChemDraft#165 follow-up).** The policy is shared in
  `document-workflow-core/structureName.ts`; a headless caller needs the engine directory listed in the
  user's trust file (§5), never an environment variable alone.
- **MolScribe engine install on the `engineInstall` dialog kind.** The OCSR install still uses its own
  flow; moving it onto the shared dialog kind the naming engine introduced is parked.

---

# Known open items (not in flight)

These are standing gaps left by the toolbar,
palette, and arrow bug-fixes slice (shipped 2026-08-02, PR #26, merge `2fa4c21` — see
`docs/shipped/README.md`), not active work. Two of its three original open items have since been
fixed; they are noted under the one that remains.

1. **Art inspector still styles only graphics and molecules.** `ArtInspectorStyleObject` is
   `GraphicObject | MoleculeObject` (search for the type in `apps/desktop/src/artInspectorModel.ts`),
   so Color Controls and Object Settings route a bracket or mechanism-arrow selection to a status message
   rather than a working panel. Widening it is its own slice.

(Fixed since: the stale comment in the CDXML importer, which said equilibrium and retrosynthesis arrows
stay legacy `reaction-arrow` objects, was removed on 2026-11-09 by commit `0646687b0`; the third
original open item — that electron-pushing arrows were art, not mechanism annotations, and `tool.mechanismArrow` was a retired stub — was resolved 2026-08-12 by PR #32,
merge `a4477da`. `tool.mechanismArrow` and `tool.mechanismFishhook` are now live, atom/charge-anchored
`mechanism-arrow` document objects; see `docs/shipped/README.md`. `packages/mechanism-tools` is
still only shared types, but the working feature lives in `chem-core`, `documentWorkflow.ts`, and
`layout-engine`, not that package.)

Work scoped to a branch other than `main` carries its own plan, unless a section of this file names that branch.

---

Repo-wide scope lives in `docs/plans/PLAN.md`. Two further scoped documents apply inside their areas:
`docs/plans/spin3d-forcefields.md` (Phase 3 blocked on owner decisions) and
`docs/plans/textbox-behavior.md` (the text box editing spec; each line carries a test ID). The
selection-architecture plan
finished and moved to `docs/shipped/selection-policy-refactor.md`.
