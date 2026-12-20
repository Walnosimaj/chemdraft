# OCSR accuracy fixtures

Images with a known correct structure, for checking the local MolScribe recognition engine
(docs/architecture/ocsr-engine.md) against a real installed model. They are **not** used by
`pnpm test`: CI has no model. Run the check by hand:

```bash
pnpm test:ocsr-real
# or choose the engine:
CHEMDRAFT_OCSR_ENGINE_DIR="/path/to/<app data>/ocsr-engine" pnpm test:ocsr-real
```

Without `CHEMDRAFT_OCSR_ENGINE_DIR`, `run-real-engine-check.mjs` searches the app data folders of the
stable app (`org.chemdraft.desktop`), the shared dev app (`org.chemdraft.desktop.dev`), and legacy
worktree dev builds (`org.chemdraft.desktop.dev.*`), then uses the most recently installed engine. It
starts `real_engine_check.py` with that engine's own venv interpreter, which runs this checkout's
sidecar exactly as the app does. The check only reads the engine folder, which it makes absolute
first (the sidecar runs inside it). It uses the model file the engine's `install.json` receipt
names: the float16 `swin_base_char_aux_1m.fp16.pth` of new installs (194,273,060 bytes) or the float32
`swin_base_char_aux_1m.pth` of older ones. The hash and size the receipt records must together be one
of those two models, and before anything runs the file must be a regular file (not a directory or a
symbolic link) of that model's size and SHA-256. An engine with no receipt uses the first of the two
files present, after the same check.

Each fixture is tried in three variants, and `expected.json` says what each must produce:

| Variant | What it simulates | Expects |
| --- | --- | --- |
| `file` | the file as shipped | `majority` |
| `retina-2x-on-white` | the drawing shown 700 points wide on a 2x (Retina) display: on white, long side 1400 px | `majority` |
| `1x-on-white-20px-margin` | the same on a 1x display, cropped with a 20 px white border: long side 740 px | `exactLowOrFailed` |

- `majority`: the RDKit canonical isomeric SMILES matches exactly, and more than half of the sizes
  the sidecar tried gave it.
- `exactLowOrFailed`: either that exact answer with the host's review tier capped at low, or a failed
  result. A wrong structure fails at any tier.

For each case the check prints one character per size, read from the sidecar's log (`Y` the expected
structure, `.` another valid one, `x` unparsable, `-` not run because the vote stopped early), then
the agreement, the tier cap and the time taken.

## Files

| File | What it is |
| --- | --- |
| `brevetoxin-a.svg` | Source drawing of brevetoxin A |
| `brevetoxin-a-1920.png` | Wikimedia's 1920 × 690 PNG rendering of that SVG: 8-bit gray + alpha, transparent background |
| `cinnamaldehyde-cho.png`, `methyl-r-mandelate-co2me.png`, `s-methoxyphenylethanol-me-ome.png` | Our own 1000 × 640 gray renderings with abbreviations drawn as text (see below) |
| `generate_abbreviation_figures.py` | Renders those three PNGs with RDKit and checks their structures (`--check` verifies without rewriting) |
| `abbreviation_expansion_check.py` | Model-free check of the sidecar's corrected abbreviation expansion (see below) |
| `toluene-relabelled-macbook.json` | MolScribe's output (atom symbols and positions as fractions of its white-cropped box, bonds, SMILES) for four of our own toluene figures with the methyl relabelled Me, Ph, OMe, Boc (456 × 408 px), recorded from the real engine on a MacBook |
| `toluene-wholepage-windows.json` | The same for two of our own whole-page exports (1632 × 2112 px: toluene, and toluene with the methyl relabelled Me), with each page's ink box, recorded from the real engine on Windows |
| `expected.json` | Expected structure per fixture and the variants to try |
| `run-real-engine-check.mjs` | Finds an installed engine and starts the check (`pnpm test:ocsr-real`) |
| `real_engine_check.py` | The check itself; needs Pillow and RDKit, so it runs in the engine venv |
| `engine_model.py`, `engine-model.mjs` | Choose and verify the engine's model file (Python and Node sides, same rules) |
| `engineModel.test.ts` | Tests both against small stand-in models (runs in `pnpm test`) |

**Source and licence.** Wikimedia Commons, [File:Brevetoxin_A.svg](https://commons.wikimedia.org/wiki/File:Brevetoxin_A.svg),
author Minutemen. Licence: **Public domain**. The PNG is Wikimedia's own rendering of that file.

**Expected structure.** From PubChem CID 10865808 (brevetoxin A, all stereocentres), with the
`CH2C(=CH2)CHO` side chain replaced by `*` because the drawing shows it as `R`. Written as RDKit
canonical isomeric SMILES:

```text
*[C@@H]1C[C@H](O)[C@@H]2O[C@@H]3C[C@]4(C)O[C@@H]5/C=C\C[C@@H]6O[C@H]7[C@H](C/C=C\C[C@H]6O[C@H]5CCC[C@H]4O[C@H]3C[C@H]2O1)O[C@@H]1C[C@@H]2O[C@@H]3CC(=O)O[C@H]3C[C@@H](C)C[C@@]2(C)O[C@H]1C[C@@H]7C
```

## Why this molecule

It is large (70 heavy atoms, 22 stereocentres, two cis double bonds) and Wikimedia ships it on a
transparent background, which is how it exposed two engine defects: OpenCV drops the alpha channel,
so the transparent PNG was read as noise (confidence 0.087), and the answer on a white background
changed with the image size — sometimes wrong with a confidence as high as a right one. See the
engine doc for what the sidecar does about each.

## Abbreviation figures

MolScribe reads a text label such as CHO, CO2Me, Me or OMe as one abbreviation atom and expands it
into atoms after recognition. Upstream's expansion read bond orders from bonds it had already
removed (every such figure failed) and dropped stereo next to the label; the sidecar replaces it
(see the engine doc, "Abbreviation expansion patch"). These figures check the whole path with a real
model, each expecting `majority` on the file as shipped:

| Fixture | Drawn as | Expected (RDKit canonical isomeric SMILES) |
| --- | --- | --- |
| `cinnamaldehyde-cho` | (E)-cinnamaldehyde with CHO as a label | `O=C/C=C/c1ccccc1` |
| `methyl-r-mandelate-co2me` | methyl (R)-mandelate with CO2Me as a label, hashed bond to it | `COC(=O)[C@H](O)c1ccccc1` |
| `s-methoxyphenylethanol-me-ome` | (S)-1-(4-methoxyphenyl)ethan-1-ol with Me and OMe as labels, hashed bond to Me | `COc1ccc([C@H](C)O)cc1` |

**Source and licence.** ChemDraft's own renderings, made by `generate_abbreviation_figures.py`
with RDKit's MolDraw2DCairo (RDKit 2026.03.6) and saved as 8-bit gray; Apache-2.0 like the rest of
the repository, with no third-party content. Each expected SMILES is written from the compound's
name. Before drawing, the script checks that writing each group back in place of its label gives
exactly that SMILES and that RDKit's CIP labeler assigns the named E, R or S. Regenerate with
`python -I -B packages/fixtures/ocsr/generate_abbreviation_figures.py` in any venv with RDKit and
Pillow; PNG bytes may differ between RDKit versions, so only regenerate deliberately.

These expectations have not yet been measured against a real installed engine; record the first
`pnpm test:ocsr-real` result here.

## Model-free expansion check

```bash
<venv with RDKit, numpy, SmilesPE>/bin/python -I -B packages/fixtures/ocsr/abbreviation_expansion_check.py \
  --molscribe-src <unpacked MolScribe source at the pinned commit>
```

It loads `molscribe/chemistry.py` from the source tree without running `molscribe/__init__.py`
(which imports torch), installs the sidecar's patch as the sidecar does, and prints one line per
case: the sidecar's `EXPANSION_CASES`, `STEREO_ATOM_CASES` and `FALLBACK_CASES` (SMILES in,
canonical SMILES compared), then the check's own wedge cases (a wedge or hash bond set by hand and
expanded directly: one beginning at a CH label must be logged and recorded as a dropped atom-stereo
mark, one from a stereocentre to Me is carried), then drawings passed through upstream's own
`_convert_graph_to_smiles`,
where a drawing with an abbreviation must give a valid reading with a molfile and the same SMILES
as the same drawing written out in atoms. The fallback cases and the drawings with a wedge to an E
alkene carbon beside Me or CHO cover stereo the patch cannot carry: the reading must stay valid,
that mark must be handled as upstream handles it, and exactly one stderr line ending `handled as
upstream MolScribe does` must name it (any other case must log none). Each case also checks the
dropped-mark kinds recorded for the result's `warnings` (a lost E/Z or atom stereo mark on or next
to an abbreviation, each kind under its own warning code; an E/Z the bond directions still carry
records nothing, and any other case must
record none). It exits non-zero on any
failure. `--unpatched` runs upstream's function instead, to show what the patch fixes. The
sidecar's `--selftest` runs the SMILES and fallback cases too wherever `molscribe.chemistry` imports.

Last come the molfile cases. MolScribe writes its molfile before expanding labels, so a label stays
a `*` atom that the app cannot insert; the sidecar returns a molfile of the expanded molecule
instead (engine doc, "The expanded molfile"). Through the wrapped `_convert_graph_to_smiles`, CHO on
(E)-cinnamaldehyde (E kept), CO2Me beside a stereocentre (hash kept), OMe, Ph, Boc, two
abbreviations and an R group beside OMe must each return a V2000 molfile that RDKit reads as exactly
the returned SMILES, with no `*` left for an expanded label, every drawn atom at its exact
coordinates, and each group's first atom one drawing bond length from its label's drawn neighbour,
towards the label; drawings without a label, and an R group alone, must return upstream's molfile
byte for byte (upstream called with the shape of MolScribe's crop of the image, as the sidecar calls
it); and a molfile that disagrees with its SMILES must make the reading invalid.

MolScribe predicts atom positions as fractions of the box its `CropWhite(pad=5)` cuts from the image,
but its own conversion scales x by the whole image's width / height; the sidecar hands it the crop's
shape instead (engine doc, "The crop's aspect ratio"). The crop cases load `molscribe/augment.py`
from the same source (against small stand-ins for albumentations and cv2 when those are not
installed; CropWhite's own box code runs as written) and require the sidecar's box and crop shape to
equal CropWhite's on about two hundred small arrays. The Windows cases rebuild the two readings in
`toluene-wholepage-windows.json` on a 1632 × 2112 white page whose non-white pixels fill the
recorded ink box, as exported and resized as the sidecar resizes it; the MacBook cases rebuild the
four readings in `toluene-relabelled-macbook.json` on a 456 × 408 white image with ink in columns
34-359 and rows 124-284, at the PNG's size and the sidecar's, plus toluene with a plain methyl. Each
must give the recorded SMILES, a molfile that reads as it with the drawn atoms where upstream puts
them given the crop's shape, and every ring bond within one coordinate step at each end of the
ring's mean (MolScribe's grid is 128 steps per side of its crop), where the whole image's ratio
makes the ring 1.58-1.96 times longer one way than the other; whether each is within 5% is
printed. An expanded reading must also have every bond (ring and group) 0.8-1.25 times the median
with no atom on another atom or bond and no crossing (or the crowded warning), and the
`abbreviation_expanded` warning naming the label. Toluene drawn regular on a wide and a tall image
must keep a regular ring, and an exception while computing the crop box must give MolScribe's own
reading, logged once.

The layout cases check where an expansion's added atoms stand (each group's first atom included),
measured from the molfile alone: no added atom within half the drawing's median bond length of
another atom or bond, no added bond
crossing another, added bonds 0.8-1.25 bond lengths. Every abbreviation in MolScribe's
`ABBREVIATIONS` is swept over five host drawings (on a ring, at the end of a chain, close to the
ring, in a bay between ortho groups, inside the ring). A placement that fails must carry the
sidecar's `abbreviation_layout_crowded` warning and one that passes must not, and the label inside
the ring always falls back to the warning. A constructed case forces both an alternative placement
and the fallback. The condensed labels COCH3, NHCOCH3, OCOCH3 and N3, whose upstream expansion
cannot match its own SMILES, must make the reading invalid.

Add a fixture only when it is legally redistributable (see `../README.md`), and record its source,
licence and how the expected SMILES was derived here.
