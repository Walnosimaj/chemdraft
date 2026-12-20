# Ring fills and atom labels

Ring fills use the original atom-center polygon for every paint and visual effect. They have no
label cutouts, compound subpaths or evenodd fill rule. Label colors and molecular data are unchanged.

## No label outline by default

An atom label draws no outline (no halo or knockout under its letters) by default, on paper or on a
ring fill. Bonds end a small gap before each label's letters instead, so nothing under the letters
needs hiding. All of this is layout-engine's math (`labelEndpointClearance`), which the canvas, SVG,
PNG and PDF share:

- Each bond end stops short of the label's drawn ink (every glyph run, its charge sign included;
  round letters such as O and S as ovals) by the label's bond gap (`atomLabelBondGapPx`: the bond
  margin, widened to a clearance the style stores, never more than 0.2 em of the label's font). The
  gap is measured across the whole band the bond draws: both lines of a double, all three of a
  triple, a bold band or a wedge at its width.
- Every line of a bond that ends at a label keeps its floor (`atomLabelBondMinimumDrawnLength`: 3 pt or
  30% of the bond, whichever is more; the offset line of a double bond too). Where the gaps would leave
  less, they give way first, each down to half the line width from the ink
  (`atomLabelBondMinimumGapPx`). Only where the letters themselves leave less room than the floor and
  those least gaps is the line shorter, down to a hair (`atomLabelBondMinimumVisibleLength`), and only
  where even that does not fit does it reach toward the ink.

## Ring corners and chain bends

Bonds are butt-ended lines. Where two or more plain lines meet at an unlabelled carbon, their join is a
polygon (`carbonJunctionJoinPolygon`): it fills the notch between their square ends out to the point
where their outer edges meet (a miter), or a bevel where they meet at under 30 degrees, and covers the
seam between them, with no ink past that outline. A disc half a line wide plus 8% stood here before
and showed as a small round knob past the outer edges at thick widths. Where a wedge, hashed, wavy or
bold bond meets the carbon, or a centred double bond's join has moved a line off it, the disc remains.

A label background the user sets is still drawn: an atom's own colour (`atomLabelBackgroundColors`,
paper white included) or a molecule-wide `atomLabelBackgroundColor` other than paper white, which
every preset and CLI document stores as its default. It is a stroked copy of the label's own text in
that solid colour under its letters (`native-atom-label-halo`, as wide as `atomLabelHaloWidthPx`).
A transparent background draws none. A ring fill under a label is never composited into an outline.

## Charge signs

A bare charged element's sign ("N+", "O-") is placed by `elementChargeRunClearOfBonds`. Raised after
the symbol, its ink starts 0.124 em (a `+`) or 0.069 em (a `-`) past the letter's ink and is centred
0.093 em below an N's ink top (a `+`) or 0.176 em below an O's (a `-`). It stays there when the only
bonds reaching that place are the atom's own bonds leaving up and to the right and each such bond,
clipped at the sign's ink plus the margin instead, still keeps its floor. Otherwise its four
places, in order, are raised after the symbol, lowered after it, raised before it, and lowered before
it, with every bond read, so another atom's bond passing by still moves it. A place is clear where the
sign's glyph ink keeps the label's bond gap from every bond's drawn band
(the atom's own bonds and any other bond passing near the label, each at its own stroke, bold, wedge
and multiple-line width) and never meets a bond's path. A bond at the label's atom draws no ink
within the label's letters, so there the sign only keeps off its path. Bonds are read from the atom,
which a label drawn off its atom (a `labelOffset`, such as a CDXML file's text position gives) is not
on. A blocked place may move by up to 0.2 em away from the symbol's middle line, outward from the symbol,
or both, and is taken at the least move that clears it. A double bond the molecule draws centred counts at
its centred width. The sign takes the first place in order that is clear of the bonds and of other
labels' ink, else the first clear of the bonds.
Where none of the four clears the bonds (an "N+" with level bonds both ways, as in an azide), it tries
two more places, centred over the letters and then under them, its ink its own gap from theirs, each
moved by the same steps.
Where none is, it takes the least-bad place: the one whose ink comes nearest to keeping every bond's
gap (ink inside a band counts by how deep it reaches), the earlier place and the smaller move on a tie.

## SVG, PNG and PDF

SVG and PNG draw the canvas's own plan. The PDF writer converts that same SVG with svg2pdf.js; with no
default outline there is no paint server on text to convert, so it needs no tiling pattern or soft
mask, and a set background's outline is ordinary stroked text. Ring fills are PDF polygon fills.

## Tests

- layout-engine: `bondLabelEnds.test.ts` (bond ends a gap from the letters, outlines only where set),
  `ringFillHalos.test.ts` (labels straight on light, solid and vivid fills; set and transparent
  backgrounds; byte-identical unfilled and toluene plans) and `chargeSignBondClearance.test.ts` (signs
  against every bond's drawn ink, including nitrobenzenes opened from CDXML with their labels off
  their atoms, and bond ends against the letters).
- export-engine: `bondFloorCornerJoins.test.ts` (in the exported SVG at the default and ACS 1996 presets:
  every line of a bond at a label keeps its floor and half a line width from the ink in nitrobenzene,
  methanesulfonate, methyl azide, pyridine N-oxide and Ca2+-C at many angles, each sign off the bonds to
  other labels; benzene and zigzag corners with no ink 0.05 pt past the mitered outline),
  `labelBondEnds.test.ts` (the export draws the canvas's bond ends and no outline) and
  `pdf.test.ts` (actual PDF polygon fills, no stroked glyphs or masks for unset backgrounds).
- tools/agent-skill: `ringStyle.test.ts` compares the skill's ring-style figures with golden SVGs
  rendered through the real CLI; the skill applies luminance-based text colors to ring labels and
  rejects non-polygon ring fills.

Fixtures come from real CLI documents for pyridinium, CBPQT4+ (the blue box), 1,3,5-oxathiazinane and
toluene. The hands-on checks are in `docs/manual-stress-checklist.md` (ring-fill labels; label bond
ends and charge signs) and are to be run on both macOS and Windows.
