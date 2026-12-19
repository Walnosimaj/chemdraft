# Structure images, grids and reaction schemes

Contents: common inputs; render options; grid options; reaction options;
image/stereo checks; styled figures and what still needs the desktop app.

Use the `checkout` and external `scratch` variables established in
[recipes](recipes.md). Commands below work in POSIX shells and PowerShell.
SMILES encodes chemical identity; a dot separates disconnected components.
Rendering uses the shared document/rendering code, not an independent sketch.

## Render

Choose exactly one of `--smiles` and `--batch`. A batch is a JSON array:

```json
[{"name":"ethanol","smiles":"CCO"},{"name":"acetone","smiles":"CC(=O)C"}]
```

Every render flag, with its default or requirement:

| Flag | Meaning / default |
|---|---|
| `--smiles` | One SMILES; no default |
| `--batch` | File containing named SMILES jobs; no default |
| `--out` | Required in single mode; image filename or base for `both` |
| `--out-dir` | Required in batch mode; incompatible with single mode |
| `--format` | `png`, `svg`, `both`; infer single `.png`/`.svg`, batch defaults to `png` |
| `--style` | `fit` (default) or document fixed physical style |
| `--dpi` | Document-style PNG resolution, 72–1200; default 300 |
| `--width` | PNG width, default 600 px; 16–4000 |
| `--background` | `white` (default) or `transparent` |
| `--bond-length` | Depicted bond length, default 28 px; positive |
| `--padding` | Crop margin, default 24 px; nonnegative |
| `--help` | Print help and exit |

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft render --smiles 'CCO' --out "$scratch/ethanol" --format both
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft render --batch "$scratch/choices.json" --out-dir "$scratch/choices" --format both --width 600
```

For a figure placed in a Word document, handout, exam, report or slide, use
`--style document` with SVG and insert it at 100%. Never scale, zoom, stretch
or crop it; change the surrounding layout instead, and keep every structure
in that document at the same scale. Document-style SVG reports `widthPt` and
`heightPt`. If SVG is unavailable, render PNG with `--style document --dpi
300` and insert it at that reported physical size. `--width` is only for a
one-off `--style fit` image requested at a particular size.
Use `--background transparent` for slide backgrounds; view on the actual
slide background to check contrast. `both` writes `.svg` and `.png`.
Atom labels draw no outline by default: bonds end a small gap before each
label's letters, so with `--background transparent` nothing is painted
behind the labels and the slide shows through. A label background set in the
document (an atom's entry in `atomLabelBackgroundColors`, or a molecule-wide
`atomLabelBackgroundColor` other than white) still draws, as an outline of
that color around the letters; check it against the slide ([art](art.md)).
Render results include specified and unspecified stereo counts and warnings.

## Grid

`grid` requires a named SMILES batch. It validates every entry before
writing one image; any invalid SMILES fails the whole grid. Input order
determines choice labels. Automatic columns fit the widest measured cell
and gutter within the default page width; specify `--columns` for an exam layout.

| Flag | Meaning / default |
|---|---|
| `--batch` | Required JSON file, same shape as render |
| `--out` | Required `.png` or `.svg`; extension selects format |
| `--columns` | Positive integer; default automatic |
| `--labels` | `none`, `letters` (default), `names` |
| `--style` | `fit` (default) or document fixed physical style |
| `--dpi` | Document-style PNG resolution, 72–1200; default 300 |
| `--width` | PNG width, default 600 px; ignored for SVG |
| `--gutter` | Space between cells, default 32 px; nonnegative |
| `--padding` | Margin around content, default 24 px; nonnegative |
| `--background` | `white` (default) or `transparent` |
| `--help` | Print help and exit |

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft grid --batch "$scratch/choices.json" --out "$scratch/question.png" --columns 2 --labels letters --width 1000
```

Keep an answer key tied to that input order. Do not replace failed choices
with guessed drawings. MCP `render_grid` takes the array as `items` rather
than a batch filename and selects `format` separately.

## Reaction

Reaction JSON exposes `alignmentWarnings` with `reaction.alignment_skipped` (no qualifying shared
core or refused alignment) or `reaction.alignment_timeout` (search canceled or budget exhausted).
`component.role` is `product`; `component.index` is its zero-based input index. Small or unrelated
products also report skipped alignment. With no reactants no alignment warning is emitted.
Timeouts may retain an earlier completed alignment. The assistant's insertion tool returns the
same structured diagnostics; messages also appear in `warnings`.

Provide one input mode: `--rxn`, repeated role flags, or `--batch`.
Reaction SMILES has exactly two `>` separators: reactants, agents, products.
`--rxn` splits each role on dots. To keep a salt as one molecule object,
use repeated `--reactant`, `--agent`, `--product`; each flag value stays
whole. MCP `render_reaction` has equivalent `reactants`, `agents`,
`products` arrays; do not mix them with `reactionSmiles`.

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft reaction --reactant '[Na+].[O-]C(=O)C' --agent 'Cl' --product 'CC(=O)O' --conditions 'aqueous acid workup' --out "$scratch/salt.svg"
```

Agents are validated and shown above the arrow. Agent labels are
formulas; a radical agent is refused, so give a radical as a reactant or
product or name it in the conditions. `--conditions` appends text. Carbon-free formulas use conventional order
(such as HCl); ionic charges are superscripts, and hydroxide displays OH⁻.
`agentTexts[].hillFormula` retains the exact Hill formula (carbon, hydrogen,
then other elements alphabetically). Current source **fails** an agent
whose composition cannot be computed; do not promise a SMILES fallback.
The scheme arranges supplied species; it does not predict products, infer
reaction feasibility, or balance the equation.

| Flag | Meaning / default |
|---|---|
| `--rxn` | One reaction SMILES; no default |
| `--reactant` | Repeat for each reactant; at least one in role mode |
| `--agent` | Repeat for optional agents |
| `--product` | Repeat for products; at least one in role mode |
| `--out` | Required single-mode `.png`/`.svg`; extension selects format |
| `--batch` | Named reaction jobs file |
| `--conditions` | Additional text; default empty |
| `--above` | Repeated lines above the arrow |
| `--below` | Repeated lines below the arrow |
| `--caption` | Note under the scheme |
| `--arrow` | `forward` (default), `equilibrium`, `resonance`, `retrosynthesis` |
| `--style` | `fit` (default) or document fixed physical style |
| `--dpi` | Document-style PNG resolution, 72–1200; default 300 |
| `--width` | PNG width, default 1000 px; 16–4000 |
| `--background` | `white` (default) or `transparent` |
| `--out-dir` | Batch directory; needed for jobs without `out` |
| `--format` | Batch `png` (default) or `svg` when jobs omit `out` |
| `--help` | Print help and exit |

For example: `pnpm -s chemdraft reaction --reactant 'CCO' --product 'CCO' --above 'Ti(OiPr)4 (5 mol%)' --above '(+)-DET (6 mol%)' --above 't-BuOOH' --below 'CH2Cl2' --below '−20 °C' --below '4 h' --caption 'Sharpless-style example' --out scheme.svg`.
Use above for reagents and catalysts, below for solvent, temperature and time; formula subscripts are automatic. MCP `render_reaction` accepts `above` and `below` string arrays and a `caption` string.
Captions are not formula-formatted; mechanism names such as SN2 are never subscripted.
Reaction labels (CLI, batch and MCP) allow at most 6 above and 6 below entries, a non-empty caption of at most 300 characters, and 2000 characters combined across above, below, caption and legacy conditions.
The formatted reaction-conditions dialog and its editing preference are app-only.

Retrosynthesis puts products (the target) on the left and reactants
(precursors) on the right: target ⇒ precursors. Other kinds use reactants
left and products right. Species, plus signs and arrows use equal gaps of 1.25 bond lengths, measured between drawn ink bounds.

Reaction batch shape:

```json
[
  {"name":"ester","rxn":"CC(=O)O.CCO>OS(=O)(=O)O>CC(=O)OCC","conditions":"reflux"},
  {"name":"workup","reactants":["[Na+].[O-]C(=O)C"],"agents":["Cl"],"products":["CC(=O)O"]}
]
```

Each job may override `out`, `format`, `conditions`, `above`, `below`, `caption`, `arrow`, `width`,
`background`. An explicit `out` extension selects that job's format.
Role arrays preserve dot-joined salts. Use one scheme per step for a
multi-step synthesis, then place the verified steps in order in the document.

## Check images and stereochemistry

View once at the intended placement size. Check labels, charges, atom and
bond counts, stereo wedges/hashes, clipping, conditions, choice labels and
reaction roles. Preserve the SMILES/options with the figure.
`stereoCenters` counts specified centers; `unspecifiedStereoCenters` counts
constitutional centers lacking a descriptor; `unspecifiedDoubleBonds`
counts unknown E/Z double bonds. For an asserted fully specified
stereoisomer, both unspecified counts must be zero. Do not silently add
stereochemistry to make that true.

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft stereo --smiles 'C[C@H](O)C(=O)O'
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft stereo --smiles 'C/C=C/C'
```

Use the returned R/S and E/Z assignments. Indices are 0-based molfile
order. `stereo` reports `stereoCenters` and `doubleBonds` arrays, with
`specifiedCount` and `unspecifiedCount` across both kinds; those differ
from a render's numeric `stereoCenters` field. SMILES `@`/`@@` is
ordering-dependent and must not be read as R/S.

## Styled figures and the desktop app

`render`, `grid` and `reaction` accept `fit`/`document` sizing, but no named
native preset or detailed art options. Styling is available headlessly.
`document` (MCP `build_document`) writes the native
document with atom, bond and ring ids; edit its JSON and render it with
`render-document` (MCP `render_document`). That covers ring fills and
gradients, ring letters, bond and atom-label colors and weights, bold or
hashed bonds, wavy single bonds, explicit H and Me, the Sketch handwriting,
shadow and glow effects, text, lines, curved arrows, mechanism arrows and
fishhooks, electron marks, and paired round brackets with repeat labels.
Read [art](art.md) before answering any appearance or "in the style of"
request, and never call a visual style impossible without trying it there.

The desktop app is still the place for interactive fine-tuning: save the
result as `.chemdraft` and have the human open it ([files](files.md)).
Reaction arrows from `reaction` are the four kinds above; electron-pushing
arrows are separate art objects. Do not invent a canvas API or edit
through the test bridge.
