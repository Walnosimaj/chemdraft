# @chemdraft/chemdraft-mcp

`@chemdraft/chemdraft-mcp` exposes ChemDraft's headless CLI operations as a local stdio MCP server. It invokes the CLI command modules in-process, so the RDKit WASM stays warm between tool calls.

## Register with Claude Code

```bash
claude mcp add chemdraft -- pnpm -s --dir <path-to-your-ChemDraft-checkout> chemdraft-mcp
```

For Claude Desktop, add this stanza to `claude_desktop_config.json`:

```json
{"mcpServers":{"chemdraft":{"command":"pnpm","args":["-s","--dir","<path-to-your-ChemDraft-checkout>","chemdraft-mcp"]}}}
```

## Document style

`render_structure`, `render_grid`, `render_reaction`, and `render_document` accept optional
`style: "fit" | "document"` (default `fit`) and `dpi` (document PNG, default 300,
range 72–1200). `dpi` is rejected when no PNG is written, including `build_document`.
`build_document` also accepts `style`, so building and rendering native JSON
can use the same geometry. Document style rejects `width`, `bondLength`, and `padding` where
those parameters exist; conflicts are returned as tool errors.

The fixed document style uses 14.4 pt bonds, 1.134 pt lines, 2.268 pt bold bonds/wedges,
18% double-bond spacing, 2.5 pt hash spacing, 1.6 pt bond margins, 120° chains, Arial 10 pt
formula labels with subscripted counts, Arial 10 pt captions/conditions, and a fixed 4 pt
outer margin. Grid cells grow rather than shrinking molecules. SVG dimensions and viewBox
are in points: **insert SVG at natural size (100%) and never resize it**. For PNG, use the
reported `widthPt`/`heightPt` as the insertion size (72 pt = 1 inch); its pixel scale comes
from `dpi` (60 pixels per bond at 300 dpi). JSON results record `style`, figure physical size,
and PNG `dpi`. `render_document` document style supports SVG/PNG/both, not PDF or ChemDraft
saves. Document style scales the whole first page uniformly, including molecules, object
frames, arrow endpoints/control points, graphics, captions and page size. It uses each molecule’s
median bond length; if those lengths differ by more than 2%, it uses the median across molecules and
emits a warning naming that value. Colours, appearance toggles and all per-atom/per-bond style maps
are preserved. Arrows and plain graphic strokes use 1.134 pt; text uses Arial, Helvetica, sans-serif
at 10 pt unless an explicit object/span size is present, which scales with the page. See the [CLI
details](../chemdraft-cli/README.md#fixed-scale-document-figures).

## Tools

- `render_structure` — render a SMILES structure as PNG, SVG, or both.
- `build_document` — build editable native JSON from `smiles`, returning it inline and as a host
  file with atom/bond ids, input atom indices, ring keys and ring centers. Optional `bondLength`
  and `outDir` match the CLI document builder.
  Unspecified stereogenic double bonds stay open by default, with native `stereo: "either"`
  and matching stored MOL markers. `CC=CC` remains `CC=CC` through `render_document` and
  SMILES export; specified `C/C=C/C` stays E. The E/Z warning counts only open bonds.
- `render_document` — render a native JSON document or `.chemdraft` envelope supplied through
  exactly one of `documentPath` (host file) or `documentJson` (inline JSON text). Optional `format`
  is `svg|png|pdf|chemdraft|both` (default PNG); `width`, `background`, `padding` and `outDir`
  follow the CLI. The first result block includes canonical SMILES and stereo counts from each
  current molecule graph, plus structured export warnings; PNGs are images, SVG/native files
  are inline text, and PDFs are embedded resources. Inline input and files have a 5 MB input
  limit; the CLI's object/atom limits also apply.
- `render_grid` — render named SMILES structures in a PNG or SVG grid.
- `render_reaction` — render reaction SMILES, or role arrays that keep dot-joined salts together, as a PNG or SVG scheme; agent display text is recorded. Optional `above` and `below` string arrays place lines around the arrow, and `caption` adds a note under the scheme. `conditions` remains supported. Agent labels are formulas; a radical agent is refused, so give a radical as a reactant or product or name it in the conditions.
- `analyze_structure` — run the property and prediction suite with status-bearing summary values.
- `name_to_structure` — check ChemDraft built-in structure templates before OPSIN, optionally rendering it (no Java needed for template names).
- `check_stereo` — inspect tetrahedral R/S centres and E/Z double bonds with 0-based indices.
- `predict_nmr` — predict 1H/13C shifts and optional spectra. The NMR predictor checkout must be
  listed in `~/.config/chemdraft/trusted-plugins.json`. `CHEMDRAFT_NMR_PLUGIN_DIR` only selects a
  checkout. If its manifest declares `model.load`, bundled files go through the shared CLI loader's
  path, file identity, and 256 MiB size checks. It refuses remote URLs and `model.download`.
  See the [CLI trust-file rules](../chemdraft-cli/README.md#plugin-trust-file).
- `export_structure` — write CDXML, PDF, SDF, MOL, or SMILES. For CDXML, the optional
  `styleReference` argument names a file on the server that supplies drawing settings. It takes
  precedence over the server's `CHEMDRAFT_CDXML_STYLE_REFERENCE` environment variable. If neither
  names a file, the export uses ChemDraft's built-in style and omits the `styleReference` result
  field. When a reference is used, the result includes `styleReference` with its `path` and
  `source` (`"argument"` or `"environment"`). The argument must name an existing regular `.cdxml`
  file (any case; a Windows 8.3 short name ending `.CDX` is accepted when the file is CDXML) up to
  5 MB, with no `..` segment. Its final path component must not be a symbolic link; on Windows, an
  agent-supplied path is checked part by part before the file is opened and refused if any part is a
  link. Network (UNC) and device-namespace paths are refused
  on Windows, for the environment variable too, as is a relative path whose
  working directory is a network share; mapped network drive letters are not refused by this rule (to use a file on
  a share, copy it to a local folder). Output
  filename rules do not apply to it. References are parsed with CDXML import limits. An invalid
  reference fails the call before any output is created.
  Other formats ignore the environment variable and reject the argument.
  [CDXML drawing settings](../chemdraft-cli/README.md#cdxml-style-reference)

Exported MOL/SDF use a 1.5 Angstrom median bond length per CTAB/record. In the desktop,
MOL pasted (including RXN MOL blocks) or recognized from an image is scaled by its median bond
to the document's bond length. SMILES depictions, name-to-structure and templates retain mean-based sizing.

Reaction labels allow at most 6 `above` and 6 `below` entries, a non-empty `caption` of at most 300 characters, and 2000 characters combined across above, below, caption and legacy `conditions`.

Radicals with one or two unpaired electrons on an atom are drawn with editable radical dots and exported only when their identity is verified; any other radical is refused rather than silently changed.
When RDKit has not read a SMILES (it is unavailable, failed to load, or cannot parse it), any '[' or '|' anywhere in the SMILES is refused, naming the first one and its character position, because its radicals cannot be checked; only SMILES with neither may then use the OpenChemLib fallback.
Isotope labels and their positions are preserved. check_stereo and predict_nmr still refuse radicals:
a radical SMILES is refused, naming the atom that carries it, rather than silently changed.
Analysis values retain their method contracts and reported pKa intervals; NMR J values and
multiplicities are estimates.

For styled figures, call `build_document`, edit its returned JSON using the reported ids and ring
centers, then call `render_document` with `documentJson`. Ring fills, bold/hashed bonds, sketch
effects, text and art use the existing native renderer; compare the returned canonical SMILES
with the build result to confirm chemistry after styling. Ordinary separately written `[H]`
atoms are removed by existing depiction. SVG/PNG/PDF render the first page (SVG/PNG are
cropped to their content; PDF draws the page, grown where its content reaches past it, as the app's
Page export does); ChemDraft saves retain all pages. Unknown art and omitted reflection effects carry
export warnings. See the [CLI README](../chemdraft-cli/README.md#render-document) for the native
style example and limits.

Each tool invocation writes into a fresh per-call directory beneath the server's temporary root, so
simultaneous or repeated structures with the same readable filename cannot overwrite one another.
The server removes per-call directories older than 24 hours when its temporary root starts and then
checks at most once per minute. A caller-supplied `outDir` is also treated as a root and receives a
fresh `call-*` child directory for each invocation.

PNG files are returned as MCP image content, SVG and text exports are returned inline as text, and
PDF exports are returned as embedded `application/pdf` resources. The JSON result remains the first
text block and records the retained host path. Any individual returned payload is limited to 5 MB.

Use `pnpm -s` when launching either CLI or MCP scripts: bare `pnpm <script>` prints a script banner
to stdout, which corrupts JSON Lines and stdio MCP framing.

Use template names such as `beta-cyclodextrin`, `β-CD`, `cucurbit[7]uril` or
`18-crown-6` with `name_to_structure` rather than writing SMILES for these hosts.
Name results report `source` and, for templates, `templateId` and `templateName`.
SMILES drawing tools inherit exact canonical isomeric template matching from the CLI
and report `layout: "template:<id>"` (per cell/component for grids/reactions).
Stereo and charge must match; template drawings use the default document bond length, except
that a CDXML `export_structure` with a style reference rescales them to its bond length.
`render_document` preserves the coordinates in its native JSON input.

Name-to-structure preserves built-in template lookup, then tries local OPSIN, then the offline
Wikidata dictionary for trivial/trade names and CAS registry numbers. Dictionary matches carry
`source: "dictionary"` and `matchedName` or `matchedCas`; OPSIN matches carry `source: "opsin"`.
CLI `name` and MCP `name_to_structure` return this provenance in JSON. No online lookup is used.
The dictionary loads only on the first OPSIN parse miss; engine failures remain distinct.

Invalid native drawings still render and save with the CLI's shared atom warnings, including
suppressed badges (`export.invalid_structure`, e.g. `C1 has unsupported valence 5.`).
An unparseable molecule returns `chemistryStatus: "unverified"`, with `canonicalSmiles` and
all stereo counts set to `null`. Treat this as an unverified drawing, never as verified
chemistry. `export_structure` retains its SMILES-input identity checks.

`render_document` uses the app's tolerant native reader for both `documentJson` and `documentPath`.
The first JSON text block includes `minAppVersion` (effective minimum; `1.1.1` for legacy files)
and structured `documentWarnings` with `code`, `message`, and native-warning `path`/`originalValue`.
These fields remain available on rendering failures after a successful read. Existing `warnings`
and `exportWarnings` also include the open warnings. Newer visual content may use a preview fallback;
`format: "chemdraft"` preserves its unknown data and source minimum on save. Unsupported chemistry
still fails. Compatibility notices are machine-readable results, with no interactive prompt.
