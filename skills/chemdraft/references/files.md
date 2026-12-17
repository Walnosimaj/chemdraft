# Names, exports and human editing

CLI batch files, native document files (also MCP `documentPath`), and the plugin
trust file accept UTF-8 with or without a leading BOM, plus BOM-marked UTF-16LE
and UTF-16BE. LF and Windows CRLF are accepted. For malformed UTF-16, save the
file as UTF-8 (`Set-Content -Encoding UTF8` in PowerShell).

## Chemical name to structure

`name` and MCP `name_to_structure` check ChemDraft built-in structure templates
first, then the bundled OPSIN 2.9.0 runtime, then the offline Wikidata dictionary
after an OPSIN parse miss. No online lookup is used. Use a template name such as
`beta-cyclodextrin`, `β-CD`, `cucurbit[7]uril` or `18-crown-6` rather than
writing SMILES for these hosts. Template names work without Java. Matching is
exact after case/Greek/synonym normalization, never fuzzy. Results report
`source: "template" | "opsin" | "dictionary"`. Templates add `templateId` and
`templateName`; dictionary matches add `matchedName` or `matchedCas`.
`--render` uses their original layout at default document size. Coordinate-less
SMILES drawing/export paths use that layout only for an exact canonical isomeric
SMILES match, with stereo and charge included, reporting `layout: "template:<id>"`
(per cell/component for grids/reactions). Different or missing stereo never
substitutes. Native/MOL/CDXML coordinates are preserved.
The dictionary handles known trivial/trade names and checksum-valid CAS registry
numbers, such as `50-78-2`. It loads on the first parse miss. It does not replace
a missing, failed or timed-out OPSIN engine. Dictionary queries over 200 characters
do not match. Name keys ignore case, spaces and hyphens, normalize prime typography,
and retain primed locants. Lookup is exact after normalization, never fuzzy;
conflicting normalized name identities are excluded. Neither source covers every name.
When only a name is known, run `name` before drawing. When the full lookup fails,
do one of these, never a guess:

- Look the compound up in PubChem and cite the CID with the figure or
  number. The PUG REST property URL
  `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/<name>/property/Title,MolecularFormula,SMILES/JSON`
  (or `.../compound/cid/<CID>/...`) returns the CID, formula and SMILES;
  recipe 12 fetches one with Node, and `scripts/ring-style.mjs pubchem`
  (recipe 11) takes a name or CID and also keeps PubChem's InChIKey for
  the identity check.
- Supply the systematic name yourself, say that it came from memory, and
  convert it with `name`.

Then confirm the formula with `analyze` (method `rdkit.composition`)
against the database or expected formula, and the stereocenters with
`stereo`. Otherwise request a systematic name or confirmed SMILES.

| CLI flag | Meaning / default |
|---|---|
| `--name` | One chemical name, exclusive with batch |
| `--batch` | JSON array of `{name, query}` jobs |
| `--render` | Optional single `.png` file; forbidden with batch |
| `--allow-ambiguous` | Accept OPSIN's ambiguous result; default false |
| `--help` | Print help |

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft name --name '2-acetoxybenzoic acid' --render "$scratch/aspirin.png"
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft name --name '50-78-2'
```

An ambiguous result is refused by default. `--allow-ambiguous` is for a
user deliberately requesting that OPSIN interpretation, with the ambiguity
disclosed and the structure checked. Do not use it to bypass uncertainty
in an answer key, identity-sensitive dataset or assignment of stereochemistry.
MCP uses `name`, `render` boolean and `allowAmbiguous` boolean.

Batch example; `name` is the safe output label, `query` the chemical name:

```json
[{"name":"ethanol","query":"ethanol"},{"name":"acetic-acid","query":"acetic acid"}]
```

Labels follow the common trimmed, case-insensitively unique batch-name
rules. Names cannot contain tabs, newlines/control characters; the
name parser limits chemical queries to 2000 characters. Preserve warnings
and the returned SMILES with the original query. The Java runtime is
host-specific; see [setup](setup.md) if missing.

## Export

`export` / MCP `export_structure` supports these formats:

| Format | Use |
|---|---|
| `cdxml` | Editable structure interchange for the ChemDraft desktop app |
| `pdf` | Page-oriented figure for a document |
| `sdf` | Structure dataset with one record per molecule |
| `mol` | One molecule's connection table and coordinates |
| `smi` | Canonical SMILES with a tab-separated name |

| CLI flag | Meaning / default |
|---|---|
| `--smiles` | Single SMILES, exclusive with batch |
| `--batch` | JSON array of `{name, smiles}` |
| `--out` | Required single file; combined batch `sdf`/`smi` destination |
| `--out-dir` | Batch per-job destination for `cdxml`, `pdf`, `mol` |
| `--format` | One format above; infer single extension, required in batch |
| `--style-reference` | CDXML only: take bond length, line widths and label font/size from this CDXML file |
| `--help` | Print help |

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --smiles 'CCO' --out "$scratch/ethanol.cdxml"
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --smiles 'CCO' --out "$scratch/ethanol.pdf"
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --batch "$scratch/choices.json" --out "$scratch/choices.sdf" --format sdf
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --batch "$scratch/choices.json" --out-dir "$scratch/mols" --format mol
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --batch "$scratch/choices.json" --out "$scratch/choices.smi" --format smi
```

CDXML exports use a style file only when named. Pass the user's path via
`--style-reference` in the CLI or `styleReference` in MCP `export_structure`.
Either takes precedence over the `CHEMDRAFT_CDXML_STYLE_REFERENCE` variable
in its process environment. With neither, CDXML uses ChemDraft's built-in
style and omits the `styleReference` result field. A result that uses a
reference includes its `path` and `source` (`"flag"`, `"argument"`, or
`"environment"`) in that field. [Environment setup](setup.md)

The reference supplies bond length, line widths, hash and bond spacing,
chain angle and label font, size and face. ChemDraft scales the molecule,
template layouts included, so its typical bond matches that bond length, and
declares the settings in the exported file. Report any
warning naming settings the reference left unset.

```sh
pnpm -s --config.shell-emulator=true --dir "$checkout" chemdraft export --smiles 'CCO' --out "$scratch/ethanol.cdxml" --style-reference "$scratch/house-style.cdxml"
```

MCP takes one `smiles`, required `format`, an optional `outDir` root and,
for CDXML only, an optional `styleReference` path. The path must point to an
existing regular `.cdxml` file (or a Windows 8.3 short name ending in `.CDX` whose content is CDXML) up to 5 MB on the server. Its final component must not be a symbolic link,
and on Windows an agent-supplied path is checked part by part before the file is opened and refused if any part is a link. It must have no `..` segment (network (UNC) and device-namespace paths, and a relative path whose working directory is a network share, are refused on Windows; mapped network drive letters are not refused by this rule, so copy a file on a share to a local folder); output filename rules do not apply to it. An invalid
reference fails before MCP creates its output directory. MCP has no batch input, so a multi-record SDF or
SMILES dataset needs the CLI `--batch` form above. SDF records include
`SMILES`, `Index` and `Name`.
For a batch combined dataset, a failed job is omitted from the written
records and reported as failed; do not claim a partial dataset is complete.

Chemical exports check that canonical SMILES equals the input's. CDXML
is reopened and checked; MOL/SDF/SMILES representations are checked through
the engine. A mismatch fails the job. PDF is a visual export after source
identity validation, not a chemical file that can be parsed back from a
picture. Never claim a PDF chemical round trip. Isotope labels and positions are preserved.
Radicals with one or two unpaired electrons on an atom are drawn with
editable radical dots and exported only when their identity is verified;
any other radical is refused rather than silently changed. When RDKit
has not read a SMILES (it is unavailable, failed to load, or cannot
parse it), any '[' or '|' anywhere in the SMILES is refused, naming the
first one and its character position, because its radicals cannot be
checked; only SMILES with neither may then use the OpenChemLib fallback. Never remove radical notation to force success. `analyze` accepts radicals and keeps
them in its composition and masses; report an export refusal and the
computed numbers separately.

PDF output currently misplaces atom labels and text: labels are drawn off
their atoms (and sometimes twice), "HO" splits into separate letters, and
fonts are replaced, even for unstyled molecules such as aspirin. View every
PDF before delivering it, and prefer SVG or PNG figures until this is fixed.

## Hand-edit loop and compatibility

`render-document` / MCP `render_document` read native JSON and `.chemdraft`
envelopes through the app's tolerant native reader. The result reports `minAppVersion`
(legacy baseline `1.1.1`) and structured `documentWarnings`, even if output later fails.
Warnings have `code` and `message`; native compatibility warnings retain `path` and
`originalValue`. Unknown fields and visual fallbacks are preserved when saving with
`format: "chemdraft"`. Preserve the source file and inspect the warnings; a preview
fallback is not full feature support. Unsupported chemical identity still fails.
These are machine-readable notices, with no interactive compatibility question.

Native drawings with chemistry problems can still render and save through `render-document`
(MCP `render_document`). Always report the returned per-atom `export.invalid_structure`
warnings, such as `C1 has unsupported valence 5.`, including when the user hid the canvas badge.
For an unparseable molecule, `chemistryStatus` is `"unverified"`, and `canonicalSmiles`,
`stereoCenters`, `unspecifiedStereoCenters` and `unspecifiedDoubleBonds` are `null`.
Do not treat a null count as zero or claim its identity was verified. SMILES-input exports
still refuse when identity cannot be preserved; do not remove chemistry to force success.

Export CDXML. Tell the human to save the current drawing first. Then have them open
the file through ChemDraft **File > Open** and edit the actual structure.
A styled `.chemdraft` file from `render-document` opens the same way
([art](art.md)). On Windows use File > Open or Open with;
ChemDraft registers `.chemdraft` only, not `.cdxml`. Save the edited native
document; regenerate the final figure from the confirmed edited chemistry.
The headless tools do not read back a user's edited CDXML as a new CLI input.
Binary CDX import and browser structure search are app-only; neither has a CLI command or MCP tool.
If the next agent operation needs SMILES, obtain the confirmed edited SMILES
from the user/app instead of using the stale pre-edit string.

File-format compatibility is fixture-driven. Supported basic atoms, bonds,
coordinates, charges, isotope/radical/stereo representations, superatoms,
basic R-groups, text, simple arrows, plus signs, brackets and styles do not
imply that every headless input or interchange can preserve every case.
More complex S-groups, polymers, mapping and reaction arrows require
fixtures; complex graphics/images/fonts may need preservation or warnings.
Never claim perfect CDXML compatibility or broad CDX writing. Inspect the
actual export warnings and reopened file. See
[AGENTS.md §11](../../../AGENTS.md#11-file-format-compatibility).

## Repeat-unit exports

Headless callers can add paired round or square brackets and a repeat label to native
JSON, then render SVG/PNG/PDF or save `.chemdraft` with `render-document` / `render_document`
([art](art.md)). The atoms still describe one drawn copy; no polymer formula is computed.

The app's MOL V2000/V3000 copy and MOL export paths encode representable repeat units
as SRU SGroups with atom membership, crossing bonds and the repeat label. Incomplete
membership, rotated/projected brackets or an unrepresentable label warn and write the
bare structure. SMILES cannot encode SRU groups: app copy/export reports
`export.repeat_unit_not_represented` and writes the bare structure. It never expands `n`
into extra atoms. A multiple group (`bracketUsage: "multiple"`, `repeatCount`) is also
not an SRU and warns when its semantics cannot be represented.

CLI `export` and MCP `export_structure` accept SMILES, not an edited native document.
They cannot export those authored brackets to MOL/SDF/SMILES. Do not offer that as a
headless conversion or treat the bare-graph SMILES as a complete polymer representation.
