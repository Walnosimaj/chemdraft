`paclitaxel-filled.svg` is a real `render-document` output of `paclitaxel-doc.json`
from the full ring polygon renderer. It replaces the old before/after notch fixtures.
It was re-rendered on 2026-12-19, when labels stopped drawing a default outline (halo):
bonds now end a gap before each label's letters, so its halo markup is gone. The same
re-render also moved the H of its "HO" labels: earlier rounds of the same work (J2b)
changed how a hydrogen drawn before its element is spaced from it.

`golden-14459a46/identity.json` retains the original CLI molecule identity capture
from the pre-grouping recipe-11 code at 14459a46. Its chemistry expectations are unchanged.
The six artwork SVGs were regenerated on 2026-10-24 from this branch: call the current
`style(doc, build.molecules[0])` with default options for cholesterol, morphine and
strychnine, then render both returned variants through the real CLI (default 24 px
padding, white background). This updates the artwork for full polygon fills and the
ring-label luminance rule. The folder name records the original identity provenance.
They were regenerated the same way on 2026-12-19 for the no-outline default: labels draw no
halo (no stroked copy of their text, no halo paint or clip definitions), bonds and hashed
wedges end a gap before each label's letters, and the picture's bounds no longer include
the halo's stroke. One more change follows from the bond ends: strychnine's hashed wedge
`b_h_a8` draws 2 hashes instead of 3 in both strychnine SVGs, because its end moved back
from the label and the shorter wedge fits one hash fewer. Nothing else in them changed.
They were regenerated the same way again on 2026-12-19 (#655 b round 12), when bonds began to end
the margin before each glyph's own ink (its ink box, corners rounded to its outline) rather than
its advance box or the oval inscribed in it. Only bond ends at labels moved: line ends and wedge
points in all six, and in both morphine SVGs two hashed wedges to labels grew long enough for a
third hash each. The repeated `data-structure` attributes are stripped as before.
They were regenerated the same way once more on 2026-12-19 (#655 b round 13), when the label glyph
ink table was read from Liberation Sans Regular and the Core14 AFM boxes in place of Arial's and
Helvetica's outlines: glyph corners round differently, so only line ends, wedge points and hash
positions at labels moved, the largest coordinate change measured being 0.25 units (in both strychnine
SVGs; at most 0.23 units in the cholesterol and morphine ones). No hash count changed.
They were regenerated the same way on 2026-12-19 (#655 b round 14), when that table was read from
Liberation Sans Regular 2.1.5: a few glyph corners round by 0.001 to 0.002 em more or less, so only
two wedge points in `cholesterol-picture.svg` moved, each by under 0.01 units. Nothing else changed.
They were regenerated the same way on 2026-12-20 (#655 b round 17). Every unlabelled carbon's join, a
disc of 1.16 units that stood 0.16 past the lines' outer edges, is now a polygon that meets the lines'
outer edges at their miter (or a bevel under 30 degrees) and adds no ink past them: in all six SVGs each
`circle` join became a `polygon`. Strychnine's picture bounds follow its ink (0.16 units lower at the top,
0.08 wider at the right, where the miter of a five-membered ring corner reaches 1.24 units from its atom). One bond end moved: in both
morphine SVGs `b20`, a short bond to a label, keeps the new 3 pt floor every bond at a label keeps,
growing from 3.24 to 4.00 units. Nothing else changed.
They were regenerated the same way on 2026-12-20 (#655 b round 18). Every unlabelled carbon's join is
drawn as a `path` where it was the `polygon` hull of the lines' corners, which could reach across the empty
inner side of a bend where line widths differ: at a ring corner or chain bend one pentagon, from each line's
axis half a width in, out to its outer edge and along it to the miter (a bevel under 30 degrees); at a branch
point the polygon through the lines' corners at the atom. In all six SVGs each junction `polygon` became a
`path`; with the bond lines it fills the same miter-joined outline at these equal widths. The
picture bounds are unchanged (the CLI reads a junction path's corners as it read the polygon's). One bond end
moved: in both morphine SVGs `b20`, the short bond to a label, keeps the floor every bond at a label now keeps,
3 pt or 40% of the bond (30% in r17), growing from 4.00 to 5.13 units. Nothing else changed.
They were regenerated the same way on 2026-12-20 (#655 b round 28), when that floor became max(3 pt, 20% of
the bond's length). Only one bond end moved: in both morphine SVGs `b20`, the short bond to a label, draws
4.00 units again (its 3 pt floor, which 20% of the bond does not pass), its end at the label moving back from
(440.254, 486.617) to (441.071, 485.843). The other four SVGs did not change.

Only repeated `data-structure` CTAB attributes are stripped from captured SVGs.
Tests compare all artwork attributes except molecule-specific decoration IDs, and
rasterize the captures using the current host fonts for a portable SVG/PNG comparison.
The original chemistry results are checked separately and must not be regenerated
when updating visual fixtures.
