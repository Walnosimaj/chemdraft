# @chemdraft/chemdraft-cli

chemdraft is the shared command-line entry point for headless ChemDraft workflows. Always call
pnpm -s chemdraft ...; -s keeps stdout pure JSON. The package is private and its source modules
are intended for workspace tools that need the same document and rendering path.

## Fixed-scale document figures

`render`, `grid`, `reaction`, `render-document`, and `document` accept `--style fit|document`.
`fit` is the unchanged default. Use `--style document` for the fixed document style:

| Setting | Physical value |
| --- | --- |
| Bond length | 14.4 pt |
| Plain line width | 1.134 pt |
| Bold bond / wedge width | 2.268 pt |
| Double-bond spacing | 18% of bond length |
| Hash spacing | 2.5 pt |
| Bond margin width | 1.6 pt |
| Chain angle | 120° |
| Atom labels, grid captions, reaction conditions | Arial 10 pt |
| Outer figure margin | 4 pt |

Formula labels retain subscripted counts. Native preset data lives in chem-core, while layout-engine
converts its 22 native units per bond at 14.4/22 pt per unit, including native documents drawn on the canvas.
Grid cells grow to the largest molecule; molecules are never shrunk to fit a cell.

```bash
pnpm -s chemdraft render --smiles 'CCO' --out ethanol.svg --style document
pnpm -s chemdraft render --smiles 'CCO' --out ethanol.png --style document --dpi 300
pnpm -s chemdraft document --smiles 'CCO' --out ethanol.json --style document
pnpm -s chemdraft render-document --document ethanol.json --out ethanol.svg --style document
```

Insert document-style SVG at its **natural size (100%) and never resize it**: root dimensions
and viewBox are in points, so every bond retains its physical length. PNG uses the same SVG
at `--dpi <n>` (default 300, range 72–1200), giving 60 pixels per bond at 300 dpi. When inserting
PNG, set its physical size to the returned `widthPt` and `heightPt` (72 pt = 1 inch); some word
processors ignore image resolution. `--dpi` is valid only with document style when PNG is written;
SVG-only and build-only commands reject it with exit 2. `--width`,
`--bond-length`, and `--padding` conflict with document style and return exit 2.
Native building retains editable geometry; `render-document --style document` applies the preset
only to molecule size/geometry keys, preserves all colours, appearance toggles and per-atom/per-bond
style maps, and scales the whole first page uniformly before cropping. The scale uses the median
bond length of each molecule; when those lengths differ by more than 2%, it uses the median across
molecules and emits a warning naming that value. Atom coordinates, object frames, arrows and control
points, graphics, captions and page size scale together, preserving contacts and relative placement.
Arrows and plain graphic strokes use 1.134 pt. Text uses Arial, Helvetica, sans-serif at 10 pt
unless an explicit object/span size is present, in which case that size scales with the page.
This option supports SVG/PNG/both; PDF draws the document's first page (grown only where its content reaches past
it) and ChemDraft saves keep the page as it is, so neither takes document style.

Result lines include `style`. Document-style figures also report `widthPt` and `heightPt`,
and PNG results report `dpi`. Build-only `document` results report the physical content size;
the saved native coordinates and inventory retain native units.

## Common contract

`render-document` reads newer native JSON and ChemDraft envelopes with the same tolerant reader
as the app. Its JSON result includes `minAppVersion` (the file's effective minimum, `1.1.1` for
legacy files) and `documentWarnings`: objects with `code`, `message`, and, for native forward
reading, `path` and `originalValue`. These fields are also retained if rendering fails after a
successful read. Existing `warnings` strings and `exportWarnings` include the open warnings too.
Unknown visual content is preserved when saving with `--format chemdraft`, together with at least
its source minimum app version; a preview can use a fallback. Unsupported chemistry still fails.
All compatibility information stays inside the JSON result; the CLI shows no update prompt.

Commands write machine-readable JSON lines to stdout and human-readable progress to stderr. A
successful line has ok: true, a name, command inputs, command outputs, and warnings: []; a failed
line has ok: false, its identifying inputs, and an error string. Commands exit 0 when all jobs
succeed, 1 when any attempted job fails, and 2 when arguments or batch input are invalid.

Batch files are JSON arrays of named jobs. Names are trimmed and must match
^[A-Za-z0-9][A-Za-z0-9 _-]{0,99}$; names must be unique without regard to case. A batch may contain
at most 500 jobs and 32 MB. Windows device names (`CON`, `CONIN$`, `CONOUT$`, `PRN`, `AUX`, `NUL`,
`COM1`–`COM9` and `COM¹`–`COM³`, `LPT1`–`LPT9` and `LPT¹`–`LPT³`) are rejected on every platform. Empty input is rejected; chemical input is limited to 5000 characters and 500
heavy atoms. Fit-style PNG output is limited to a width of 16–4000 pixels;
document-style PNG size follows the physical extent and DPI.

User text files (batches, native documents, and the plugin trust file) accept UTF-8 with or
without a leading byte-order mark (BOM), and BOM-marked UTF-16LE or UTF-16BE. LF and Windows
CRLF line endings are accepted. This includes files saved by Windows PowerShell 5.1.
Malformed UTF-16 is refused with an encoding-specific error; save as UTF-8 with
`Set-Content -Encoding UTF8` to convert it. Document input limits count bytes before decoding.

Every chemical file export is checked so that the canonical SMILES written equals the input's; if it
does not, the job fails.
Query bonds (for example `C~CO`, or MOL bond type 8) are refused before MOL identity verification:
matching query SMILES cannot establish a chemical bond order. The failure names the affected bonds.

## render

Render one SMILES string or a JSON batch to cropped SVG, PNG, or both.

~~~bash
pnpm -s chemdraft render --smiles 'CCO' --out ethanol.svg
pnpm -s chemdraft render --smiles 'CCO' --out ethanol --format both
pnpm -s chemdraft render --batch jobs.json --out-dir rendered --format both
~~~

Batch input is a JSON array of {"name":"aspirin","smiles":"CC(=O)Oc1ccccc1C(=O)O"}. Names are
trimmed; blank/duplicate names, path separators, and names beginning with a dot are rejected.

Options: --width <px> is the PNG width (16–4000, default 600); --background white|transparent
defaults to white; --bond-length <px> defaults to 28 (the CLI figure default); --padding <px>
defaults to 24; and --format png|svg|both normally infers the extension in single mode. One JSON
line per structure is written to stdout and progress to stderr. stereoCenters counts specified
centers; unspecifiedStereoCenters counts constitutional centers without a specified descriptor;
unspecifiedDoubleBonds counts unknown E/Z double bonds. Exit 0 is used when every structure
succeeds, 1 when any render fails, and 2 for bad arguments.

## document

Build the same editable native document that `render` depicts, as plain JSON with
`schema: "chemdraft.document.v1"`. This is the starting point for styled figures without the GUI.

~~~bash
pnpm -s chemdraft document --smiles 'C1CCC2CCCCC2C1' --out decalin.json
pnpm -s chemdraft document --batch jobs.json --out-dir documents
~~~

Batch jobs use the usual `{ "name": "decalin", "smiles": "C1CCC2CCCCC2C1" }` shape.
`--bond-length <px>` defaults to 28, just as `render` does. The JSON result contains `document`
(the host path), `files`, `pages` (id, width, height), and `molecules`. Each molecule reports
`objectId`, `pageId`, atoms (`id`, `element`, `x`, `y`, `inputAtomIndex`), bonds (`id`, `fromAtomId`,
`toAtomId`, `order`, `display`), and rings (`ringKey`, `atomIds`, `bondIds`, `center: {x,y}`, `size`).
Coordinates and ring centers are in page pixels. Ring keys are sorted bond ids joined by `|`;
use the reported keys instead of guessing them. Atom and bond ids are local to their molecule.

Unspecified stereogenic double bonds stay unspecified by default: `CC=CC` keeps native
`stereo: "either"` and matching stored MOL markers (V2000 stereo 3 / V3000 `CFG=2`).
`render-document` and SMILES exports retain that open E/Z; specified `C/C=C/C` stays E.
The `E/Z unspecified for N double bond(s)` warning counts only the input's open bonds.

`inputAtomIndex` is the 0-based atom token index in the supplied SMILES, including separately
written H tokens. It is verified against RDKit's parse order and the depicted graph; unavailable
mappings (including OCL fallbacks) are `null` with a warning. Existing depiction removes ordinary
separately written hydrogen atoms: `[H]OC([H])([H])C` produces O, C, C with indices 1, 2, 5,
and no H objects. This command does not force hydrogens into the depiction.

## render-document

Invalid native drawings can still be rendered or saved as `.chemdraft`. The result's
`warnings` and `exportWarnings` include one `export.invalid_structure` warning per problem
atom (for example, `C1 has unsupported valence 5.`), even when its canvas badge is suppressed.
If the structure cannot be parsed, that molecule reports `chemistryStatus: "unverified"` and
`null` for `canonicalSmiles`, `stereoCenters`, `unspecifiedStereoCenters` and
`unspecifiedDoubleBonds`; those nulls are not zero counts or verified chemical identity.
SMILES-input export commands retain their identity-preserving refusals.

Render a styled native JSON document or a desktop `.chemdraft` envelope through the same native
loader and SVG exporter as the app. It supports ring interiors, ring letters supplied as text
objects, bold/hashed/wedge/wavy bond displays, per-bond/per-atom style maps, sketch visual effects,
text, and art objects to the extent supported by the existing exporter.

~~~bash
pnpm -s chemdraft render-document --document styled.json --out figure.svg
pnpm -s chemdraft render-document --document styled.json --out figure --format both
pnpm -s chemdraft render-document --document styled.json --out figure.pdf
pnpm -s chemdraft render-document --document styled.json --out figure.chemdraft
pnpm -s chemdraft render-document --document figure.chemdraft --out reopened.png
~~~

`--format svg|png|pdf|chemdraft|both` normally infers the extension; `both` writes SVG and PNG.
`--width <px>` (16–4000, default 600), `--background white|transparent` (default white), and
`--padding <px>` (default 24) control SVG/PNG output; width, background and padding do not change
PDF or native saves. SVG and PNG are cropped to their content with `--padding`, so the page's size
never cuts them off. PDF draws the first page at its own size, grown where its content reaches past
it (a CDXML page saved around its drawing, then drawn in a larger style) by the 16 px export-frame
margin, with the same `exportPageGrownToContent` from `@chemdraft/document-workflow-core` the app's
Page export uses, so no glyph or bond is cut off; a document whose content fits its page renders
exactly as before. `.chemdraft` saves keep the page as it is. SVG, PNG and PDF render only
the first page and warn when more pages exist. `.chemdraft` retains the complete native document
using the desktop's CDXML envelope codec, including style data the visible compatibility layer
may approximate.
PDF and PNG draw SVG pictures (rasterised with resvg, at 300 dpi of their drawn size in PDF and at the
output's own size in PNG, within one pixel budget per export); one that cannot be rendered is skipped
with a warning naming its object. A picture first passes the shared SVG safety check from
`@chemdraft/export-engine` (the one the desktop drop uses) and is refused if it declares entities,
nests another SVG, or refers to anything but an element of itself or an inline PNG, JPEG, GIF or
WebP whose bytes and size check out, so a document opened from disk cannot make the renderer read
files on this machine. resvg does not draw WebP: a picture embedding one gets a
`export.<format>.svg_picture_bitmap_not_drawn` warning.

The input read is capped at 5 MB before parsing. Limits are 100 pages, 2000 objects per page,
500 heavy atoms per molecule, and 2000 total atoms / 4000 bonds per molecule. Output filenames
use the existing portable batch-name policy; parent traversal and Windows device names are
refused. Parent directories, absolute paths and spaces in paths are supported.

The result has `files`, `molecules` (`objectId`, `canonicalSmiles`, `stereoCenters`,
`unspecifiedStereoCenters`, `unspecifiedDoubleBonds`, `exportWarnings`), `warnings` (messages),
and `exportWarnings` (code, message, severity and object id where applicable). Canonical SMILES
is regenerated from current atoms and bonds. Source-only unknown E/Z flags are retained only
when the regenerated connection table matches the stored one; otherwise a warning records
that reported double-bond stereo follows edited coordinates. Compare it with
the build result after styling; editing wedge/hashed stereo displays can change chemistry.
All exporter warnings are retained, including `export.svg.graphic_fallback` and
`export.svg.graphic_effect_approximation`. Unknown art gets the exporter placeholder; the native
reflection effect is omitted with a warning. Existing format limitations are not repaired by this
command. Invalid JSON, schema violations, input limits and unsafe destinations exit 2; rendering
or chemistry failures return `ok:false` and exit 1. Success exits 0.

For example, after building decalin, edit its JSON using the returned ring key and center:

~~~js
const molecule = document.pages[0].objects.find(object => object.type === "molecule");
molecule.style.ringStyles = {
  [ring.ringKey]: { fillColor: "#ffcc66", fillOpacity: 0.4 }
};
molecule.bonds.find(bond => bond.id === ring.bondIds[0]).display = { bondStyle: "bold" };
molecule.style.visualEffects = [{ kind: "sketch", seed: 42, roughness: 1.3 }];
document.pages[0].objects.push({
  id: "ring-letter", type: "text", text: "A", spans: [],
  x: ring.center.x - 6, y: ring.center.y - 9, width: 12, height: 18,
  rotation: 0, style: { fontSizePx: 18 }
});
~~~

Here `document` is the parsed output file and `ring` is a ring from the build result.
The full native style and art schemas are defined in `packages/chem-core/src/schemas.ts`.

## grid

Render a named SMILES batch as one multiple-choice PNG or SVG grid. Every entry is validated before
the image is written; a bad SMILES fails the entire grid.

~~~bash
pnpm -s chemdraft grid --batch jobs.json --out questions.svg --columns 2 --labels letters
~~~

Batch input is a JSON array of {"name":"aspirin","smiles":"CC(=O)Oc1ccccc1C(=O)O"}. Options:
--columns <N> (default automatic), --labels none|letters|names (default letters), --width <px>
(PNG width, default 600; ignored for SVG), --gutter <px> (default 32), --padding <px> (default 24),
and --background white|transparent (default white). One JSON result line is written to stdout and
progress to stderr. Exit 0 is used on success, 1 when the grid cannot be rendered, and 2 for bad
arguments.

## reaction

Render a reaction scheme as PNG or SVG.

JSON results include `alignmentWarnings`: `reaction.alignment_skipped` for a product without a
qualifying shared core (a complete ring or six heavy atoms) or a refused alignment, and
`reaction.alignment_timeout` for a canceled search or exhausted scheme budget. The component is
identified by `role: "product"` and zero-based input `index`. Small/unrelated products also report
skipped alignment; no warning is emitted when there are no reactants. An earlier completed match
may still be used after a later search times out. Messages also appear in `warnings`.

Use repeated `--above` and `--below` for lines above and below the arrow, and `--caption` for a note beneath the scheme. Batch jobs accept `above` and `below` arrays and a `caption` string. Formula counts are subscripted automatically; `--conditions` still appends to the agent formula line.

Reaction labels allow at most 6 `--above` and 6 `--below` entries, a non-empty `--caption` of at most 300 characters, and 2000 characters combined across above, below, caption and legacy `--conditions`; batch jobs use the same caps.

~~~bash
pnpm -s chemdraft reaction --rxn 'CC(=O)O.OCC>OS(=O)(=O)O>CC(=O)OCC' --out ester.png
pnpm -s chemdraft reaction \
  --reactant '[Na+].[O-]C(=O)C' --agent 'OS(=O)(=O)O' --product 'CC(=O)O' \
  --out scheme.svg
~~~

Reaction SMILES must contain exactly two > separators. Each side is split on ., so a dot-joined
salt is drawn as two species. Repeated --reactant/--agent/--product flags preserve each value as one
molecule object, including dot-joined salts. Agents are validated and shown above the arrow as
composition formulas; an agent whose composition cannot be computed fails the job, and so does a
radical agent: give a radical as a reactant or product, or name it in --conditions. --conditions
appends text there. Agent formulas carry net ionic charge as a superscript; hydroxide is written OH⁻. Carbon-free
formulas use conventional written order rather than strict Hill order (H2SO4, HCl, NH3); each
exact Hill formula is kept in agentTexts[].hillFormula. Species, plus signs, and the arrow use
equal gaps of 1.25 bond lengths, measured between drawn ink bounds.

Batch jobs contain either rxn or reactants/agents/products arrays. Array entries preserve . as one
molecule object. Each job may supply out; otherwise --out-dir is required and files are named from
the job name (PNG by default). Options: --conditions <text>; --arrow
forward|equilibrium|resonance|retrosynthesis (default forward); --width <px> (default 1000);
--background white|transparent (default white); --out-dir <dir>; and --format <kind> for batch
output when jobs omit out (default png). One JSON line per reaction is written to stdout and
progress to stderr. Exit 0 is used when every reaction succeeds, 1 when any render fails, and 2
for bad arguments.

## analyze

Analyze SMILES with ChemDraft's property and prediction suite.

~~~bash
pnpm -s chemdraft analyze --smiles 'CC(=O)Oc1ccccc1C(=O)O'
pnpm -s chemdraft analyze --batch jobs.json --methods rdkit.composition,rdkit.crippen-logp
~~~

--smiles <SMILES> analyzes one structure. --batch <file> analyzes a JSON array of
{"name":"...","smiles":"..."} jobs. --methods <id,id> runs only the comma-separated method ids.
--format json|md|text defaults to json; --out <file> writes a single job's JSON or rendered report
to a file. Every job emits one JSON result line. For md/text without --out, the rendered report is
carried in that line's report field so stdout remains valid JSON Lines.

The summary object reports the drawn (source) structure where a method ran on it. When a method ran
only on a derived interpretation - the pKa ladder is built on the reference protomer, with every
removable formal charge removed - its field carries interpretationId and interpretationLabel, and
per-site atomIndex is mapped back to the 0-based atom of the drawn SMILES (derivedAtomIndex keeps
the index in the derived form). not-requested means the method was not run at all.

## name

Resolve a chemical name against ChemDraft built-in structure templates first, then the bundled OPSIN runtime, optionally rendering the result. Matching is exact after case/Greek/synonym normalization, never fuzzy. Template names work without Java or OPSIN installed.

~~~bash
pnpm -s chemdraft name --name '2-acetoxybenzoic acid' --render aspirin.png
pnpm -s chemdraft name --batch names.json
~~~

Batch input is a JSON array of {"name":"aspirin","query":"2-acetoxybenzoic acid"}. Names are
trimmed, must match /^[A-Za-z0-9][A-Za-z0-9 _-]{0,99}$/, and must be unique without regard to case.
--name <name> converts one chemical name; --batch <jobs.json> converts named queries; --render
<out.png> renders a single successful result to PNG; and --allow-ambiguous returns OPSIN's result
for an ambiguous name. One JSON line per query is written to stdout and progress to stderr. Exit 0
is used when every query succeeds, 1 when any conversion or render fails, and 2 for bad arguments.

## stereo

Inspect tetrahedral R/S centres and double-bond E/Z geometry.

~~~bash
pnpm -s chemdraft stereo --smiles 'C/C=C/C'
pnpm -s chemdraft stereo --batch jobs.json
~~~

--smiles <SMILES> inspects one structure; --batch <jobs.json> inspects a JSON array of
{"name":"alanine","smiles":"C[C@H](N)C(=O)O"} jobs. Atom and bond indices are 0-based molfile
order. Tetrahedral centres and stereogenic double bonds are reported separately; constitutionally
stereogenic units without a descriptor count as unspecified. One JSON line per structure is written
to stdout and progress to stderr. Exit 0 is used when every structure succeeds, 1 when any structure
fails, and 2 for bad arguments.

## nmr

Predict ¹H/¹³C shifts using the separately checked-out ChemDraft NMR predictor plugin.

~~~bash
pnpm -s chemdraft nmr --smiles 'CCO' --nuclei 1H,13C --spectrum ethanol.svg
pnpm -s chemdraft nmr --batch jobs.json --spectrum-dir spectra --spectrum-format png
~~~

Options: --nuclei <list> (comma-separated nuclei, 1H and/or 13C, default 1H,13C); --name <name>
(default structure); --spectrum <file.svg|.png> (single mode; multiple nuclei use -1H/-13C
suffixes); --spectrum-dir <dir> (batch naming <dir>/<name>-<nucleus>.<format>);
--spectrum-format svg|png (default svg); --width <px> (default 1280); --statistic median|mean
(default median); and --ignore-labile (omit exchangeable O-H, N-H and S-H protons). The plugin is
loaded from $CHEMDRAFT_NMR_PLUGIN_DIR (default: ~/programming/chemdraft-nmr-plugin). It is a
separate repository and is not bundled here.

### Plugin trust file

The plugin is code from outside this repository, and it runs in-process with the CLI's full
privileges (and inside the long-lived MCP server, which calls the same command). So the directory
must also be listed in a trust file the owner edits by hand,
`~/.config/chemdraft/trusted-plugins.json`:

~~~json
{
  "version": 1,
  "trustedPlugins": [
    { "id": "org.chemdraft.nmr.predictor", "dir": "/Users/you/programming/chemdraft-nmr-plugin" }
  ]
}
~~~

Why the environment variable alone is not enough: anyone who can set `CHEMDRAFT_NMR_PLUGIN_DIR`
could otherwise point the CLI at any directory and have its `src/index.ts` executed.
`CHEMDRAFT_NMR_PLUGIN_DIR` now only chooses among trusted directories. For the same reason the trust
file's location cannot be changed by an environment variable or a flag, and nothing in the CLI
creates or edits it. Its default location is resolved from the **OS account's home directory**
(`os.userInfo().homedir` — the passwd entry for the effective uid on POSIX, the profile-directory
lookup on Windows), never from `os.homedir()`, `HOME`, or `USERPROFILE`: whoever can set
`CHEMDRAFT_NMR_PLUGIN_DIR` could otherwise also set `HOME` and point the CLI at an allow-list of
their own choosing. If the account's home directory cannot be determined, there is no default — the
CLI refuses every plugin directory with a clear error rather than falling back to the environment.
When a directory is refused, the error names the trust file, the resolved directory, and the exact
entry to add.

Honest limit: this closes the `HOME` route specifically. A caller who controls the process
environment more broadly can still make Node itself run arbitrary code — for example through
`NODE_OPTIONS` — regardless of what this trust file does. The allow-list guards against a wrong or
hostile *plugin directory*; it is not a defense against a hostile *process environment*.

Loading runs in this order (`src/pluginTrust.ts`), and each step stops the load before the next:

1. **Allow-list**, before any plugin file is imported. The trust file is parsed strictly (an unknown
   `version`, unknown keys, relative `dir`, or malformed JSON is refused). The requested directory
   and each listed `dir` are compared by real path, so symlinks to a trusted checkout work; the
   entry (`src/index.ts`) and manifest (`src/manifest.ts`) must also resolve inside the trusted
   directory, so a symlinked file cannot escape it.
2. **Manifest and permissions.** Only `src/manifest.ts` is imported, and its `nmrPredictorManifest`
   export is validated by `@chemdraft/plugin-host`. Its id must be `org.chemdraft.nmr.predictor`,
   and it must not declare any permission the CLI refuses (`document.write`, `filesystem.read`,
   `filesystem.write`, `network.fetch`, `native.execute`, `model.download`,
   `clipboard.read`, `clipboard.write`, `image.read`). This checks what the plugin declares, not what
   its code does; the allow-list is what bounds execution.
3. **Entry.** Only then is `src/index.ts` imported and its exports checked.

A trust-listed plugin that declares `model.load` can read bundled regular files through the shared
CLI and MCP loader. The loader resolves the path within the trusted checkout, then opens the file
once. Before reading through that handle, it resolves the path again and requires the handle's
bigint device and inode IDs to match path stats taken before and after opening. It refuses missing
inode IDs and enforces a 256 MiB per-file limit, including growth during the read. Path and identity
checks use separate filesystem calls. Repeated concurrent path changes or nonunique file IDs,
which some Windows filesystems may report, can defeat verification. For the NMR runtime, the CLI
converts module-relative `file:` asset references to paths. Remote URLs and `model.download` are
refused.

The checkout must export `NMR_PLUGIN_CAPABILITIES` with `constitutional-equivalence-grouping`,
`diastereotopic-disclosure`, and `truthful-spectrum-caption`. Older checkouts are refused; update
the checkout (`git pull`) or set `$CHEMDRAFT_NMR_PLUGIN_DIR` to a current one. Compatible checkouts
with only the HOSE provider continue to use it.

What the numbers are:
  - Shifts are predictions. `source: "gnn"` identifies a bundled model prediction, with its
    `tier` and the result's `model` provenance. `source: "hose-fragment"` identifies a HOSE lookup
    used as a cross-check and fallback. Both use NMRShiftDB2 assignments, which are not marked as
    experimental. `source: "rule-estimated"` identifies an applicable additive-rule estimate
    flagged by an `NMR_RULE_ESTIMATED` warning.
  - 1H multiplicity and J are first-order estimates from bond topology. They are labelled
    estimated ("estimated": true) and are never measured values.
  - nEquivalent (and stick height in the spectrum) is the predicted number of equivalent nuclei.
    It is not an integration.
  - No shift is ever invented for an unmatched environment: it is omitted and a warning
    (NMR_NO_FRAGMENT_MATCH / NMR_PARTIAL_PREDICTION) says so.
  - No confidence percentages are reported; thin matches carry warnings instead.
  - Atoms the predictor finds equivalent by constitution are reported as one resonance;
    nEquivalent counts them. Where such atoms may still differ because the molecule has a
    stereocenter (the two H of a CH2, or two methyls on one carbon), they stay one resonance
    with one shift and an NMR_POTENTIALLY_DIASTEREOTOPIC_HYDROGENS or
    NMR_POTENTIALLY_DIASTEREOTOPIC_METHYLS warning says so.
  - The reference database is a derivative database under the nmrshiftdb2 Database License
    (ODbL-derived: attribution, share-alike). That licence is separate from the code licence;
    each result line names it under "database".

One JSON line per structure is written to stdout and progress to stderr. atomIndices are 0-based
indices into the drawn structure (the molfile ChemDraft depicts from the SMILES); for 1H they are
the atoms carrying the hydrogens. Exit 0 is used when every structure succeeds, 1 when any fails,
and 2 for bad arguments.

## export

Export one SMILES string or a JSON batch to CDXML, PDF, SDF, MOL, or SMILES.

Exported MOL/SDF use a 1.5 Angstrom median bond length per CTAB/record. In the desktop,
MOL pasted (including RXN MOL blocks) or recognized from an image is scaled by its median bond
to the document's bond length. SMILES depictions, name-to-structure and templates retain mean-based sizing.

~~~bash
pnpm -s chemdraft export --smiles 'CC(=O)Oc1ccccc1C(=O)O' --out aspirin.cdxml
pnpm -s chemdraft export --batch jobs.json --out-dir mols --format mol
pnpm -s chemdraft export --batch jobs.json --out combined.sdf --format sdf
~~~

Batch input is a JSON array of {"name":"aspirin","smiles":"CC(=O)Oc1ccccc1C(=O)O"}. Names are
trimmed; blank/duplicate names, path separators, and names beginning with a dot are rejected.
--format sdf and --format smi combine every batch structure into one file written to --out. Every
other format writes one file per structure into --out-dir, named <job name>.<extension>.
--format cdxml|pdf|sdf|mol|smi selects the output format; in single mode it normally infers it from
--out. One JSON line per structure is written to stdout and progress to stderr. Exit 0 is used when
every structure succeeds, 1 when any export fails, and 2 for bad arguments.

Isotope labels and their positions are preserved in native documents, rendering, reaction schemes,
and MOL V2000/V3000, SDF, SMILES and CDXML exports. D/T represent hydrogen-2/3; other isotope
masses are stored per atom. Radicals with one or two unpaired electrons on an atom are drawn with
editable radical dots and exported only when their identity is verified; any other radical is
refused rather than silently changed. The stereo and nmr commands still refuse radical SMILES,
naming the atom that carries the radical. When RDKit has not read a SMILES (it is unavailable, failed
to load, or cannot parse it), any '[' or '|' anywhere in the SMILES is refused, naming the first one
and its character position, because its radicals cannot be checked; only SMILES with neither may then
use the OpenChemLib fallback.

### CDXML style reference

`--style-reference <file.cdxml>` gives CDXML exports the drawing settings of an existing CDXML
file, such as one saved with a journal's document style:

~~~bash
pnpm -s chemdraft export --smiles 'CC(=O)Oc1ccccc1C(=O)O' --out aspirin.cdxml --style-reference house-style.cdxml
~~~

The reference's root `<CDXML>` element supplies `BondLength`, `LineWidth`, `BoldWidth`,
`HashSpacing`, `MarginWidth`, `BondSpacing`, `ChainAngle`, `LabelSize`, `LabelFace` and `LabelFont`
(resolved through its `<fonttable>`); caption settings are carried when present. The molecule is
scaled so its typical bond is `BondLength` points long (individual bonds keep their proportions,
so a stretched bond stays longer), styled to match, and the written file declares the same settings
on its own root element, so a reader draws labels and lines at the reference's sizes. A built-in
template layout is rescaled to the reference's bond length too. Only geometry and display change;
the CDXML identity check still runs.

ChemDraft uses a style file only when you name one. `--style-reference` takes precedence over
`CHEMDRAFT_CDXML_STYLE_REFERENCE`. In the environment variable, a leading `~/` expands to your home
directory. If neither names a file, CDXML exports use ChemDraft's built-in style. ChemDraft searches
no configuration directory for style files. On Windows, network (UNC) and device-namespace paths
(`\\host\share\...`, `\\.\...`, `\\?\...`) are refused from every source before the path is opened,
and so is a relative path whose working directory is a network share. On Windows, every path from
every source is checked before any filesystem call, and each resolved part is refused if it is a
reserved device name, contains one of `: * ? " < > |` or a control character, or ends in a dot or space.
Mapped network drive letters
(`Z:\...`) are not refused by this rule; to use a file on a share, copy it to a local folder.

Each CDXML JSON Lines result reports the selected reference as
`"styleReference": {"path": "house-style.cdxml", "source": "flag"}`. The source is `"flag"` or
`"environment"`. The field is omitted when no reference is used. A structure setting the reference
leaves unset keeps ChemDraft's value and is named in the job's warnings. An unreadable reference,
one larger than 5 MB, or one with an unusable value such as `BondLength="0"` fails the run with exit
2 and the reason before any file is written. Other formats ignore the environment variable and
reject `--style-reference`.

## Built-in structure template layouts

Use a template name such as `beta-cyclodextrin`, `β-CD`, `cucurbit[7]uril`, or
`18-crown-6` rather than writing SMILES for these hosts. The `name` result reports
`source: "template" | "opsin" | "dictionary"`; template results also carry `templateId` and
`templateName`. Existing SMILES fields retain their meaning. `name --render` draws
the template layout at the default document style.

Coordinate-less SMILES input to `render`, `document`, `grid`, `reaction`, and
`export` uses the authored layout only when canonical **isomeric** SMILES matches
exactly, including stereo and charge. Results report `layout: "template:<id>"`
(on grid cells and reaction `layouts` entries for multi-molecule figures).
Templates use the default document bond length, except that a CDXML export with a style
reference rescales them to the reference's `BondLength`; ordinary SMILES sizing is unchanged.
Stereo-free or different stereoisomers do not substitute. Native documents supplied to
`render-document`, MOL/molfile, CDXML and drawn coordinates retain their layouts; a
native document built from SMILES inherits the layout chosen by `document`.

Name-to-structure preserves built-in template lookup, then tries local OPSIN, then the offline
Wikidata dictionary for trivial/trade names and CAS registry numbers. Dictionary matches carry
`source: "dictionary"` and `matchedName` or `matchedCas`; OPSIN matches carry `source: "opsin"`.
CLI `name` and MCP `name_to_structure` return this provenance in JSON. No online lookup is used.
The dictionary loads only on the first OPSIN parse miss; engine failures remain distinct.
