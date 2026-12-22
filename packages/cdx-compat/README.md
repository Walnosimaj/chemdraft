# @chemdraft/cdx-compat

Owns CDXML/CDX import, export, intermediate models, unknown-object preservation, and compatibility warnings.

This package must not become the native document model and must not depend on GPL or AGPL code without an explicit project decision.

Native payloads share chem-core's feature-versioned writer and tolerant reader. `openChemDraftPayload`
forwards named native warnings (including `path` and `originalValue`) and exposes
`nativeDocumentVersions` when the payload has an explicit version envelope. The CDXML writer calls
`prepareNativeDocumentForSerializationWithWarnings` after validation, keeping its embedded JSON compact while
restoring future fields and avoiding a second schema pass. Export warnings include
`NATIVE_EXTENSION_DATA_DROPPED` when edits invalidate preservation of identity-free arrays. See
[the native compatibility contract](../../docs/architecture/native-document-compatibility.md).

Plain CDXML and CDX carry standard lone pairs as Symbol graphics. An atom attachment uses the exported node ID in a represent child. Import resolves the attachment after reading the page, including when the symbol comes first. A free pair stays at its drawn position. Independently styled or non-square native marks still receive the appearance warning when their dimensions cannot be expressed by a symbol's single size handle.

Legacy unknown chemistry enum strings survive exactly in the embedded native payload; the visible
CDXML layer reports `cdxml.native_enum_payload_only` when it cannot represent them. Unknown-order
bonds write `Order="any"` with `cdxml.unknown_bond_order`, never a single-bond guess. Binary CDX uses the same native compatibility contract.

`importCdx(bytes)` decodes binary CDX into CDXML and calls `openChemDraftPayload`, returning the same
document, warnings, source and optional native-payload conflict. Pass a `Uint8Array`, including for
clipboard data; decoding binary CDX as text first corrupts it. Malformed files return a
`cdx.invalid_binary` warning with the property/object and reason when available.

`exportDocumentToCdx(document, { embedNativePayload: false })` returns `{ bytes, warnings }`, using
`exportDocumentToCdxml` for the visible document. Unsupported CDXML attributes, elements or values
produce compatibility warnings. Export defaults to omitting native metadata.
CDXML embeds native metadata by default; `{ embedNativePayload: false }` omits it, including the
root hash-version attribute `attrib4345`. Warnings about
unsupported data say explicitly when that data is not written because no payload is embedded.

Straight native reaction arrows and semantic art arrows export as real `<arrow>` elements in
CDXML and Arrow objects (`0x8021`) in binary CDX. `Tail3D` is the native start; `Head3D` is the
native end. Direction comes from these endpoints, independently of the normalized `BoundingBox`.
All forms carry `FillType="None"`, stroke color, line style and representable line width.

| Native form | `ArrowheadHead` | `ArrowheadTail` | `ArrowheadType` | `ArrowShaftSpacing` |
| --- | --- | --- | --- | --- |
| Forward, including bold/dashed variants | Full | omitted | Solid | omitted |
| Resonance / double-headed | Full | Full | Solid | omitted |
| Fishhook / half-head | HalfLeft | omitted | Solid | omitted |
| Equilibrium | HalfLeft | HalfLeft | Solid | 300 |
| Retrosynthesis | Full | omitted | Angle | 600 |
| Open full head | Full | omitted | Angle | omitted |
| Imported hollow full head | Full | omitted | Hollow | omitted |

Art-arrow markers override the defaults in this table, preserving edited head sides and removed
heads. Retrosynthesis uses its native parallel-shaft path head. The dual-shaft attribute conventions
also appear in the independent [Indigo exporter](https://github.com/epam/Indigo/blob/master/core/indigo-core/molecule/src/molecule_cdxml_saver.cpp).
Their exact head dimensions and shaft gaps remain appearance approximations. Half heads are not
handed in the native model; export uses HalfLeft. Imported Hollow heads display with the native
open marker and a named approximation warning; unchanged marker kinds retain Hollow on export.
Mixed solid/open end types and decorative markers retain the existing named export warnings.

Legacy Graphic Line + ArrowType input remains supported. No recognized semantic arrow kind needs
a legacy Graphic export exception. An unknown reaction-arrow kind still writes an unheaded
Graphic line with its existing warning rather than inventing chemistry. Curved arrows retain the
existing curve export path.

Native multi-atom labels are encoded as standard `GenericNickname` nodes with label text on the
existing atom; its bond endpoints stay unchanged. Import also accepts unexpanded nickname, formula,
fragment and monomer text nodes, including a `GenericNickname` property without a text object.
R-group text takes precedence over `GenericNickname="R"`: `R1` and `R2` keep those numbers,
including when the number is in a separate subscript run. Imports record the label and atom anchor
in native `rGroups`; visible CDXML and CDX exports write the full label on a `GenericNickname`
node. Bare `R`, `R'`, and `R''` keep their text without acquiring a numeric index.
`cdx.atom_label_unexpanded` names each label exported without an expanded atom graph: the text and
drawn attachments are preserved, but the file does not supply an explicit chemical expansion to
other readers. Whether a node reads its own label or its `Element` decides it is one rule,
`cdxmlNodeLabelRead`, shared by the import, the CDX writer's label choice and the acylium warning
below. A node's own label is its text, or its `GenericNickname` when the text is blank. The first
case that applies decides:
1. a node stating both an `Element` that names an element and an `Isotope` reads no label of its own;
2. a node holding a fragment reads its own label, or none when it has none;
3. a label kind (`Nickname`, `Fragment`, `Formula`, `GenericNickname`, `Monomer`) reads its own label,
   or the unknown atom `*` when it has none;
4. an `Unspecified` node whose `Element` names no element reads its own label when it has one;
5. every other node, a plain node (no `NodeType`) included, reads no label of its own.

Where a node reads no label of its own, its `Element` decides what it is: a plain node with
`Element="Ar"` and the text `Ph` is aryl, so CDX writes `Ar` and the warning names the text that was
not read. On import,
`cdxml.atom_label_text_not_read` names such a node and the text it did not import, whatever its
`Element`: `Ph` on `Element="8"` (oxygen), on an isotopic node (`Element="Pr" Isotope="141"`), or on
a node whose `Element` names no element (`1x`, `+6`), which imports as the unknown atom `*`. Text that
only draws the atom the node imports as, its isotope, charge and hydrogens as the import reads them
included (`OH` on an oxygen with one hydrogen, `141Pr` on praseodymium-141, `Na+` on sodium with
`Charge="1"`), loses nothing and is not named; element text that disagrees with the imported atom
(`13CH3` on an ordinary carbon, `Na+` on a neutral sodium, `NH` on a nitrogen with three hydrogens)
is named. Text that says less than the atom loses nothing and is not named: text with no isotope on
an isotopic atom (`CH3` on carbon-13), text with no hydrogens whatever the atom's count, stated or
derived (`C` on a carbon with `NumHydrogens="3"`), and text with no charge or radical on an atom that
has one (`C` on a carbon with `Charge="1"`). A charge the text draws, a drawn zero included, must be
the atom's: `C0+` or `C-0` on a carbon with `Charge="1"` is named, on a neutral carbon it is not. A
different element is always named. An unknown atom `*`
read from CDXML reopens from binary CDX as a literal `*` label, because CDX cannot hold a non-literal
unknown atom. The warning names the format the node was read from
(CDX or CDXML). A node inside an
expanded abbreviation is not named: the abbreviation's stored source keeps its text, and a CDXML save
writes it back. A numeric `Element` is written to CDX as the import reads it: an atomic number, or,
for a spelling the import reads as no element (`+6`, `6.0`, `-6`), the unknown atom `*`, which
`cdx.element_spelling_not_written` names, so CDX never reopens such a node as carbon. A textual
`Element` the import reads as naming no element (`1x`) on a node that reads no label of its own (a
plain node, or one holding a fragment) is written as `*` too, with the same warning, never as the
label `1x`. When an edit makes an unexpanded group's kept fragment expandable, the fragment is not
written (`cdxml.abbreviation_expansion_not_written`) and the node keeps its typed kind (`Nickname`,
`Fragment`, `Unspecified`) when its text still reads as the live label; otherwise the live node's kind,
`Element` and label are written. After an isotope edit, a kept label's mass number (`13CH3`) is
rewritten in its own run, or dropped when the isotope is cleared; text that cannot be read as the
element's label is written unchanged and named (`cdxml.atom_snapshot_attribute_not_written`).
`cdx.acylium_label_not_preserved` names a node whose `Element="Ac"` with charge +1 ChemDraft reads as
the acylium ion. CDX holds only an atomic number in `Element`, so the visible CDX layer holds the
nickname `Ac` with charge +1: where the file embeds the ChemDraft document, ChemDraft reopens the
acylium ion intact; other readers receive only that nickname with charge +1 and no atomic number,
and ChemDraft opening the file without the embedded document reads an ungrouped text label. A CDXML save keeps the reading for ChemDraft.
A rebuilt expanded abbreviation carries its source connection point's declared atom (`Element`,
`Isotope`, `Charge`, `Radical`) only from its one source connection point, when the `Element` names an
atom; otherwise (an `Element` naming no element, several connection points or a shared id, or a group
that does not attach) `cdxml.connection_point_declaration_not_written` names the declaration that
was not written. A connection point inside a node is never written to CDX as a nickname. A nameless unexpanded node imports as an unknown atom with a warning, never carbon.
Text-only `Unspecified` nodes also retain their literal label, charge and source annotations on
visible export, without creating superatom records. Nested `AnonymousAlternativeGroup` and
`NamedAlternativeGroup` nodes cannot be ordinary superatoms: `cdxml.abbreviation_not_expanded`
names the source node and unsupported alternative-group semantics. Their label and original
expansion remain compatibility data and are written back through CDXML and CDX.
Synthetic coverage includes chain formulas, a ring NMe, a repeated-formula linker, a metal fragment,
peptide labels, and nested fragment connection points; it is not a claim of general peptide or
multi-attachment fragment expansion.

Labelled `Nickname` and `Fragment` nodes with a supported nested expansion import as native
`MoleculeObject.superatoms`: the label, expanded atom membership, attachment anchor and a V3000
expansion snapshot are retained. Their real atoms and bonds stay in the molecule's live graph,
so formula, mass, SMILES, MOL, analysis and CLI identity consumers count the expansion once.
Visible CDXML/CDX export groups those live atoms back into a labelled node with an inner fragment
and external connection point. Source `Nickname` versus `Fragment` is retained; a newly authored
native group writes `Nickname`. Native serialization and both Save As payloads retain all metadata.
Source nesting depth and each superatom's source-record association preserve nested labels and node
kinds even when multiple groups contain exactly the same atoms; synthetic coverage includes two and
three nesting levels with equal and differing memberships.
Edits to expansion atoms export their current chemistry, rather than restoring the source snapshot.

`compatibility.unknown.cdxmlAbbreviations` retains source nodes, including unsupported
expansions. Fragment captions and local display objects lifted into native objects are removed
from these snapshots, so restoring an unsupported expansion cannot duplicate them on export.
Lifted captions and ordinary page-level text retain their source `<t>` element in
`compatibility.unknown.cdxmlTextElement`, including every text attribute and styled `<s>` run.
`cdxmlTextNativeState` detects edits; `cdxmlTextFontTable` and `cdxmlTextColorTable` retain the
referenced font and color definitions. Unedited text exports that source element once through
both CDXML and binary CDX; moving it translates the source coordinates while keeping its runs.
Raw text before, between and after styled runs retains its order in labels and captions. Binary
CDX encodes each raw segment as a default-style run in its original position.
Edited content, spans, style, size or rotation export the current native text instead, with
`cdxml.text_source_formatting_not_kept` naming the native object and original source id. Conflicting
source font or color indices from combined documents produce named warnings. CDX retains its
ordinary numeric precision and supported attribute limits; CDXML-only attributes still produce
the binary codec's omission warnings.
Multiple external connection points, ambiguous attachment bonds, wrapper charge and
other unrepresentable states emit `cdxml.abbreviation_not_expanded`; they retain the literal atom
label and original source expansion instead of silently flattening it. Original `BeginAttach` and
`EndAttach` values survive unchanged bond endpoints. A stale or overlapping native group that
cannot be collapsed safely exports its live graph with `cdxml.superatom_not_collapsed`.
Synthetic coverage includes biphenyl/Ph, Boc-NH, OTBS, OMe and three independent Me groups.

### Node label positions (`LabelJustification`) and bond margins (`MarginWidth`)

A node label's `<t>` without a `BoundingBox` is placed from its text position `p`, the baseline point of its
first line at the text's own `Justification`. Its `LabelJustification` says which part stands over the atom:
the first element symbol for `Left` (the O of `OH`, all of `Ag`), the last for `Right` (the O of `HO`), the
whole text for `Center` (`cdxmlNodeLabelAnchorOffsetPt`). Element symbols are read by layout-engine's label
grammar (`nativeLabelWords`): upright capitalised words that spell one element, so `MeO` set `Left` still
stands its O over the atom; a label spelling none (`Me`, `Ph`) takes its first or last capitalised word, and
one with none its whole text. Advances and cap height are layout-engine's text metrics (`measureTextRun`,
`nativeTextMetrics`), the ones ChemDraft draws labels with. A label of several lines is read by its first line
alone. The label opens at that symbol's centre (the atom's `labelOffset`); atom coordinates and chemistry are
never changed by it, and a label with no justification read this way keeps `p` itself as its centre. An
unmoved label writes its source position back unchanged.

`MarginWidth` (points) is the gap between a bond's end and a label. Import takes the one in force for each
fragment, its own over its enclosing group's, page's and root's, and sets it on the molecule as both its bond
margin and its label clearance (`bondMarginWidthPx`, `atomLabelBondClearancePx`), from CDXML and binary CDX
alike. A value that is not a number from 0 to 50 is not imported: `cdxml.margin_width_invalid` names the
element and its value, and the enclosing margin (or ChemDraft's own, where none is) applies. CDXML export
writes a molecule's bond margin back as its fragment's `MarginWidth`, so opening and saving a file keeps it; a
molecule whose style states no margin writes none, and one whose margin is the root's (the document style's, below)
inherits it rather than repeating it on its fragment.

### Document drawing settings on the root (`BondLength`, `LineWidth`, `LabelSize`, …)

A file's root drawing settings are the opened document's drawing style (`readCdxmlOpenedDocumentStyle`), from CDXML
and binary CDX alike: `BondLength`, `LineWidth`, `BoldWidth`, `HashSpacing`, `MarginWidth`, `BondSpacing`,
`ChainAngle`, `LabelFont`, `LabelSize` and `LabelFace` style the structures, and `CaptionFont`, `CaptionSize` and
`CaptionFace` the document's text default. They apply as choosing a preset applies them: every structure takes the
style (`stylePresetToObjectStyle`), and the document's drawing and text defaults are set as `setDrawingDefaults`
stores them. Opening never moves an atom, and never changes chemistry; captions keep the fonts their runs state.

- When every setting the file states matches a core preset (ACS 1996, RSC journal, Document style, ChemDraft
  Synthetic; `cdxmlPresetMatchTolerance`: lengths within the larger of 0.01 pt and 0.5 % of the preset's value,
  bond spacing within 0.5 percent points, chain angle within 0.5°, a label font among the preset's font-stack names,
  the label face's bold and italic bits the preset's), the document gets that preset exactly. A file drawn with ACS
  1996 settings (14.4 pt bonds, 0.6 pt lines, 10 pt Arial labels) opens in ACS 1996.
- Otherwise its stated settings apply over the preset with its bond length (its base; Document style when none has
  it), under the preset id `imported.cdxml` (over Document style) or `imported.cdxml.<base preset id>`
  (`cdxmlImportedStylePresetId`); a stated setting equal to that preset's keeps the preset's exact value.
- A page, group or fragment `MarginWidth` that differs from the root's stays that molecule's (see above).
- A file that states no usable `BondLength` opens as it did before: the scale every other setting is drawn at is
  missing, and `cdxml.document_style_without_bond_length` names the settings it stated. An unusable value is named
  by `cdxml.document_style_value_invalid` and left out; the others still apply.

Before #655 b round 21 these settings were read only by the CLI's `--style-reference`, and an opened file's
structures took the base style (15 px labels, 2 px lines) at the file's own bond length, so an ACS 1996 drawing's
bonds beside labels had no room.

CDXML and CDX export write the document's own drawing style back on the root (`cdxmlDocumentStyleFromNativeDrawing`,
from `document.styles.drawing`, which opening a file or choosing a preset for the whole document stores):
`BondLength`, `LineWidth`, `BoldWidth`, `HashSpacing`, `MarginWidth`, `BondSpacing`, `ChainAngle`, `LabelFont` (the
font stack's first, plain family), `LabelSize` and `LabelFace` (the formula face, 96, with the style's bold and
italic bits). So a file exported without the embedded native document reopens in the same style: an ACS 1996
drawing in ACS 1996, a file's own style as that style. A setting outside the range the reader accepts is left out.
A document with no drawing style writes none, as before; a `documentStyle` passed to the export is written instead
of the document's. A curve stating no width of its own writes its width where the root's `LineWidth` or `BoldWidth`
would otherwise give it another on reopening. Layout-engine draws a file's own style by the rules of its base preset
(#655 b round 23; `cdxmlImportedStyleBasePresetId`): wedges at its `BoldWidth`; double-bond inner lines at Document
style's fixed inset over Document style, by the publisher presets' geometric rule over ACS 1996 or RSC journal; and
bold bonds resized exactly as the base preset resizes them (a `BoldWidth` that is the base's follows the line width
and bond length, another is kept).

The root states one drawing style for the whole file, and a fragment carries only its margin, so a structure in
another style than the document's opens in the document style when the file is read without the embedded ChemDraft
document. When the root states the document's own style, export names each such structure in `cdxml.molecule_style_not_document_style` (one warning, up to 20 ids
and a count of the rest) instead of restyling it silently; its chemistry and positions do not change. Only the
settings the root states are compared (`sameCdxmlDrawingStyle`, #655 b round 24): bond length, line, bold and hash
widths, margin, bond spacing, chain angle, and label font, size and face. A structure that differs only in colours
(its own or some bonds'), display indicators or effects (a Sketch document) is not named. Per-fragment
styles are neither written nor read. A caller's explicit `documentStyle` (the CLI's `--style-reference`) is not
checked: the caller styles its structures to match.

### Stated hydrogen counts (`NumHydrogens`)

`NumHydrogens` is kept as the atom field `hydrogenCount` where it carries information:

- on an atom of an `Order="1.5"` bond, a literal label, or a snapshotted abbreviation atom, always
  (it settles a ring N–H or stands for the source constraint);
- on an ordinary atom, when it disagrees with the count ChemDraft derives from the atom's bonds,
  charge and radicals (layout-engine's `atomDerivedHydrogenCount`). Owner ruling, 1.2.3: the
  file's count is kept exactly as written, the atom shows the red (!) badge (document-workflow-core's
  `nativeAtomValidationState`, `statedHydrogens`), and `cdxml.atom_hydrogen_count_kept` names each
  such atom and both counts. A count that agrees is not stored. The kept count is the one the atom
  has everywhere, exactly as if the atom had been made under-filled by hand (a typed literal "O"):
  the drawn label ("O", not "OH"), the formula, the mass and SMILES count the stated hydrogens, and
  RDKit receives them through the typed label's own route, the molfile's explicit valence (chem-core's
  `atomStatedHydrogenCount`). The badge says how the stated count differs from the derived one, and
  the atom-problem fix is "Use the derived hydrogen count", which drops the stated one. A carbon
  bonded only datively is such an atom too: its label draws no H, but its formula counts the derived
  ones (a dative bond costs its donor nothing), so a count that differs is kept, flagged and drawn as
  a typed "C" … "CH4" would be;
- on a hydrogen atom (H, D or T) stating 0, always: that is what a typed H, D or T label means, and
  the atom is drawn, counted and written as that typed label is. Every hydrogen atom derives zero
  hydrogens (bonded, its one bond is spent; lone, bond-less and neutral, it is one atom with one
  radical electron, H•, owner decision 2026-11-23), so a stated 0 never draws a count mismatch
  warning; a lone H stating 0 is still flagged, as a typed literal H is, since it shows no radical.
  Any nonzero count on a hydrogen atom, lone or bonded, is not kept, since no typed label draws a
  hydrogen atom carrying hydrogens of its own: `cdxml.atom_hydrogen_count_not_kept` names each such
  atom and its count. A lone H stating 1 is therefore not H2: its count is dropped and it opens as
  H• (formula H, SMILES `[H]`);
- on an atom whose label is not an element, always, for the file's sake; nothing counts hydrogens on it.
  On the unknown atom `*` (an `Element` naming nothing, an unlabeled nickname node, a `*` generic
  label) a count other than 0 is therefore also reported: its label draws none, the formula counts
  none, the molfile writes the dummy atom `*` with no valence field and RDKit gives a dummy atom no
  hydrogens, so its SMILES is `*` whatever the file states. The same holds for any other label naming
  no element (no element symbol starts it): the generic labels `A`, `Q`, `M`, `X` and R-groups such
  as `R1`. And it holds for an abbreviation (`OMe`, `Ph`, `Bu`, `CF3`, `TMS`), whose hydrogens come
  from what it stands for: its label, formula and SMILES read the expansion, never the stated count.
  `cdxml.atom_hydrogen_count_not_counted` names each such atom with its label ("kept as
  stored but not counted"), the atom is badged, and the count still round-trips. A stated 0 is what
  such an atom counts anyway and is not reported. This is chem-core's
  `atomIgnoresStatedHydrogenCount`, read from the same decision as `atomStatedHydrogenCount` (stored,
  but not counted), so no label list decides it: "naming no element" is read from chem-core's element
  table, and "an abbreviation" from template-library's abbreviation table, which chem-core reads
  itself (`isTableAbbreviationLabel`, the table the label grammar reads). The badge, the native open
  report (`document.atom_hydrogen_count_not_counted`) and the plugin-host refusal share it. A label that names an element and spells its hydrogens (`NH2`,
  `CH3`, `NHMe`) states its own count and is not reported.

A value that is not a non-negative integer is not imported and is reported as
`cdxml.atom_hydrogen_count_invalid`. Every kept count is written back as `NumHydrogens` on CDXML and
CDX export, with or without the embedded native document, so a reopened atom keeps it. The count
lasts until a chemical edit of that atom (element, charge, a bond added or removed at it, a bond
order or dative change at it); moves, rotations, alignment and edits of other atoms keep it.

### Merging source atom snapshots

Visible CDXML and CDX export starts from the imported atom node. An unchanged snapshot keeps its
attributes and children verbatim (object ids may be remapped); an edited atom overwrites only its
changed charge, isotope, radical, hydrogen constraint, element or label text. Unchanged `AS`,
`NodeType`, annotations, styled label runs and unexpanded fragments stay intact. Supported R/S edits
update `AS` too. Each snapshot records the imported native values in `cdxmlAbbreviations.nativeState`,
so comparisons use the same native interpretation on import and export. Every snapshotted atom
retains an explicit source `NumHydrogens` constraint, including nonliteral atoms and D/T labels;
absent counts stay absent, leaving ordinary implicit hydrogens engine-derived. Older snapshots
can also retain a source-only count without mistaking the absent native constraint for an edit.
Rebuilt superatoms use live body atoms with the same merge and retain unchanged wrapper labels and
annotations. Older snapshots use the original import policy as their comparison baseline. Warnings
name the source node and actual loss, such as run formatting that cannot follow edited label text;
changing charge alone no longer discards the source node or warns about retained stereo.

Save As uses `{ embedNativePayload: true }`. User-defined property `0x4344` contains a namespaced
`org.chemdraft/cdx-envelope.v1` envelope with the existing CDXML payload tags. Its visible hash covers
the actual binary-normalized CDXML, and a second hash covers every raw file byte except the envelope
property itself, including both legacy and UTF-8 text copies. Unchanged files restore the exact native
document; external edits to either copy use the existing conflict path. Both the binary hash and the
stored visible XML hash must match. Every new payload-embedded CDXML envelope has root attribute
`attrib4345="|x|32"`: the opaque binary-property notation for user-defined CDX property `0x4345`,
whose UTF-8 value is the hash-semantics version `"2"`. Save As CDX preserves that property beside
`0x4344` and also records `visibleHashVersion: "2"` in the envelope JSON; both copies must agree.
An absent version selects only the frozen released canonicalization, which left numeric references
literal and used the old whitespace escaping. Version `"2"` selects only current canonicalization;
unknown versions require conflict review. No file is checked against both semantics.

Known, accepted legacy limitation: the frozen canonicalization aliases a line break encoded as
`&#10;` with the literal text `&#10;` encoded as `&amp;#10;` (and similarly for other numeric
references). This cosmetic substitution never changes chemistry. Unversioned files whose legacy
hash matches restore silently, including unchanged text with line breaks; no new prompt or conflict
is introduced. CDX still requires its binary integrity hash to match, so this substitution alone
does not bypass that check. Saving a legacy document again writes version `"2"`, whose current
canonicalization distinguishes the two forms and rejects cross-semantics substitutions.

The root version attribute is included in the visible XML hash, and binary property `0x4345` is
included in the raw binary hash. Removing, adding or changing it therefore changes the hash, even
when text edits collide across the two canonicalizations. Recomputing the binary hash cannot bypass
the independently stored XML hash. The envelope JSON alone is outside the binary hash, so its version
must agree with the hashed property. Interchange CDX Export omits both native properties.
Older readers preserve unknown root attributes and raw binary properties in their visible hashes
and ignore unknown envelope JSON fields. The existing tag names, envelope format, native document
and its hash remain unchanged, so old readers retain their existing hash behavior (including their
existing numeric-reference limitations); no new native tag trips their CDX tag whitelist.
Native-payload, schema and codec checks still apply. Older envelopes
without the binary hash also require conflict review. This property is ChemDraft-specific; other readers
can consume the standard visible objects without interpreting it.

Page fitting retains the source root `PrintMargins` and all source page attributes, including the
original `BoundingBox` text, `WidthPages`, `HeightPages`, headers, footers, trim marks, orientation
and opaque attributes. When native paper settings are unchanged and the visible content still fits,
export writes that setup back verbatim (object ids may be reassigned). Binary CDX retains the same
settings within its ordinary numeric precision and supported attribute set. `PrintMargins` is
top/left/bottom/right in both CDXML text and binary CDX, including asymmetric margins.

On import, a counted page box plus margins determines the physical paper size: divide the box by
the page counts and add the margins. Recognised paper sizes map to native presets and orientation;
other unambiguous sizes map to custom paper. Uncounted boxes without margins describe paper.
With margins but no counts, native size is inferred only when a recognised paper size distinguishes
the paper-box and printable-box conventions. Ambiguous settings remain in compatibility data.
Page counts stay in compatibility data; native `pages` are separate logical pages.

For new drawings, changed paper settings, or content that outgrows a source setup, export derives
the printable width and height from the actual native paper dimensions minus its margins. Each
page writes `WidthPages = ceil(contentRight / printableWidth)` and
`HeightPages = ceil(contentBottom / printableHeight)`, with a minimum of one, after origin fitting.
Its `BoundingBox` is `0 0 WidthPages*printableWidth HeightPages*printableHeight`; root `PrintMargins`
comes from the native margins. No conflicting fixed `Width`/`Height` attributes are generated.
This applies to landscape, A4, custom paper and documents with multiple native pages. Different
margins across native pages produce `cdxml.page_margins_conflict`, naming the affected pages: the
shared root and every printable-area grid use the first page's margins. Margins are compared
numerically within 0.00005 points, so equivalent source spellings do not warn. If any page uses a
printable-area grid, its margins are written at the root even when the first page retains an
uncounted source box. Source root margins are retained only when numerically equal to the effective
margins. The plain `<page BoundingBox="0 0 612 792">` form, without page counts or print
margins, is retained for a new single-page Letter portrait drawing with default native margins
whose content fits that paper.

If visible coordinates are negative, every visible coordinate on that page receives the same
offset, placing its minimum 18 points inside the fitted area, including nested molecule labels,
graphics, curve controls, arrow axes and bracket geometry. Positive coordinates stay stationary.
If the fitted offset, extent, or shifted coordinates would overflow, `cdxml.page_fit_unrepresentable`
warns and the entire page keeps its original coordinates. The page remains finite and at least letter
size, retaining representable unshifted extents where possible; some content may lie outside it.

Page compatibility feature table (under `DocumentPage.compatibility.unknown`):

| Key | Preserved data / purpose |
| --- | --- |
| `cdxmlPageAttributes` | All source page attributes and their original text, including page counts and the existing `attrib4346` origin offset. |
| `cdxmlRootPageAttributes` | Root print setup: `PrintMargins`, `MacPrintInfo`, `WinPrintInfo`, `Orientation`, `PageOrientation`, `Width`, `Height`, `WidthPages`, `HeightPages`, `DrawingSpace`, `PageOverlap`, `Header`, `HeaderPosition`, `Footer`, `FooterPosition`, `PrintTrimMarks`. |
| `cdxmlPageNativeSetup` | Stable field-value snapshot of imported native size, margins and layout, used to detect subsequent paper-setting edits. |

The only native schema addition is optional `DocumentPage.compatibility`, using the existing
compatibility metadata schema. Existing documents need no migration or backfill; native dimensions,
margins and layout fields keep their existing meanings. Synthetic coverage exercises source setup
preservation and growth, Letter portrait/landscape, A4, asymmetric margins, native multi-page
documents, exact printable boundaries, finite overflow fallback and origin restoration in both
CDXML and CDX. No independent-reader or interactive platform verification is claimed here.

Page attribute `attrib4346` (user-defined binary CDX property `0x4346`) records the offset as
hex-encoded UTF-8 JSON `[dx,dy]` in CDXML points, independently of the native payload. ChemDraft
subtracts it before importing visible objects and their source compatibility attributes, so repeated
CDXML/CDX interchange cycles restore the original origin and relative layout within the formats'
ordinary coordinate precision. Embedded saves still restore the exact native document. Other readers
can ignore the attribute and display the shifted drawing on its fitted page. If another reader
removes that property, the original absolute origin cannot be recovered; relative layout remains
intact. Invalid origin metadata warns and leaves visible positions unchanged.

Unsupported source `<graphic>` types, including Orbital and Symbol, retain **every** source attribute
in `compatibility.unknown.cdxmlGraphicAttributes`, alongside the existing compatibility keys. Unedited
graphics export with the same element, type and attributes, including opaque attributes and raw CDX
properties. Moves and resizes update only the coordinate attributes; subtype, color, Z, line width
and other source data stay intact. Source color-table indices are preserved; combining incompatible
source palettes produces a named warning. Binary attributes retain CDX's normal enum spelling and
fixed-point precision (for example, the binary orbital enum names `dz2Plus`/`dz2Minus`). Arbitrary
CDXML-only attributes that CDX cannot encode still produce the codec's named omission warnings.

Export never invents `GraphicType="Unknown"`. Native Bezier chains, open/closed polylines, polygons
and quadratic bends write real `<curve>` elements, with full/open/half arrowheads at their respective
ends. Supported object-local SVG path commands are `M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `Z` and their relative
forms for one subpath. Quadratics elevate exactly to cubics. Native circular arrows use cubic curve
segments with a named approximation warning; imported standalone `<arrow>` objects retain that form.
Paths without a faithful supported representation, including uncached variable-width freehand
outlines and unsupported SVG syntax, are omitted from the visible layer with `cdxml.graphic_not_written`,
naming the object and explicitly saying it is **NOT written**. The embedded native payload retains
all native geometry exactly; no native schema fields were added.
Curves receive the same styling limitation warnings as other native graphics, including non-oval
gloss and reflection; those effects survive exactly only in embedded saves.

An `<embeddedobject>` (CDX 0x8009) whose `PNG` or `JPEG` data is valid opens as a ChemDraft picture at
its BoundingBox (`embeddedPictures.ts`). Its source element, the element a placeholder keeps in `raw`, is
kept in `compatibility.unknown.cdxmlEmbeddedObject` with its picture text replaced by
`EMBEDDED_PICTURE_DATA_MARKER`: the picture's bytes are stored once, as the picture, and
`compatibility.unknown.cdxmlEmbeddedPictureSource` records what rebuilds the text from them byte for byte
(its hex case, its white space, the SHA-256 of the source bytes, the length and SHA-256 of the attribute
text itself, and a JPEG's removed segments). `embeddedObjectSourceElement` returns the element as the importer parsed it, the
one a placeholder keeps in `raw` (its attributes, the picture text among them byte for byte, and its
children), not the file's original serialization; its rebuilt text is checked against the recorded lengths
and both SHA-256s, so a record whose bytes, hex case or white space has changed is damaged and gives none.
The recorded text length must be the one the byte count and white space give, and at most 64 Mi characters
(the largest file ChemDraft opens), before any text is built.
An object whose hex text would not rebuild exactly (digits of both cases, or white space too irregular to
record) is not shown: it stays the placeholder release keeps, its text unchanged, so its picture is never
stored twice and its saves are release's. A JPEG is read by chem-core's `readKeepableJpegSource`, the reader
a dropped JPEG goes through, and stored in the same SVG form.

Before a picture is shown its image data is checked without a webview (`embeddedPictureChecks.ts`): a PNG's
chunk types (an unknown critical chunk is refused, an unknown ancillary one skipped), critical CRCs, IHDR
depth and colour type, a PLTE chunk the colour type allows (none in greyscale; whole entries, at most 256,
and in an indexed PNG no more than its bit depth can index), and its image data inflated (fflate's
streaming `Inflate`; each stored block's NLEN is checked as well, which fflate does not do) to the size IHDR
implies, with at most 64 KiB of surplus (some encoders write it, and the drop path accepts it), valid
filter bytes, a zlib header PNG allows and the Adler-32 found where the deflate stream ends (bytes after it
are accepted, as libpng accepts them). The image data goes to the inflater 1 KiB at a time, and inflating
stops after the first 1 KiB that takes it past that size. One 1 KiB slice can inflate to about 1 MiB, so a
picture may inflate up to `MAX_INFLATE_OVERSHOOT_BYTES` (1 KiB × 1044, plus one stored block of at most
65,535 bytes) more than that size before it is stopped.

Known limitation: fflate may accept some incomplete Huffman codes (code lengths that do not fill the code
space) that zlib refuses. zlib itself accepts a few incomplete codes, such as a single one-bit code. No
check is added for this. Such data is still refused when its size, a filter byte or its Adler-32 is wrong,
but a PNG like that whose rows, filter bytes and Adler-32 are all intact is shown, even though zlib-based
viewers may refuse it.

PNG pixel data is not decoded: an indexed PNG whose pixels name a palette entry its PLTE chunk does not
have is not detected. A
JPEG's quantization and Huffman tables (code counts a decoder can build, no all-ones code; DC values up to
15, or 16 in a lossless frame), frame and scan headers (in a progressive frame, a DC scan codes no AC
coefficients and an AC scan has one component), DRI segments of exactly a two-byte restart interval, and a
first scan holding at least the bits its blocks take with the shortest codes of the Huffman tables in
force when it starts (a lower bound: each block's DC code and, in a sequential scan, at least one AC code,
with their extra bits). JPEG scan data is not decoded: a JPEG whose compressed data is damaged may display
partly.

One budget per import (`EMBEDDED_PICTURE_CHECK_BUDGET_BYTES`, 256 MiB) limits the work of checking all of
a document's pictures, and that work never exceeds 256 MiB. It counts two things: the bytes PNG image data
inflates to, and each JPEG's declared width × height × components (a JPEG is not decoded; its declared size
is charged instead). Before each 1 KiB slice of PNG data is inflated, the most it can inflate to (at most
`MAX_INFLATE_OVERSHOOT_BYTES`, about 1.1 MiB) is reserved from the budget, and the unused part is given back
afterwards unless inflating the slice failed. A slice whose reservation does not fit in what is left is not
inflated, and its picture stays a placeholder, as a picture over the budget does. A PNG is charged what
its slices took, or the size its IHDR gives its image data when that is more; a picture whose IHDR size is
more than is left is not checked. A PNG is also refused once it inflates past the size its IHDR gives plus
the 64 KiB surplus. The budget does not count reading the compressed data: walking PNG chunks and checking their CRCs, setting up Huffman
tables, and walking a JPEG's markers and scan data. That work grows with the size of the file, not of the
picture, and the 64 MB limit on the files ChemDraft opens bounds it.

Every other embedded object, and PNG or JPEG data that cannot be shown (damaged, cut short, over a
picture limit, a PNG whose image data is split into more than `MAX_PNG_IDAT_CHUNKS` (65,536) IDAT chunks, a CMYK JPEG, a JPEG of more than `MAX_JPEG_SEGMENTS` marker segments, a JPEG whose SVG form
exceeds the 20 MiB picture-source limit, hex text that would not rebuild exactly, which is kept but not
shown because its data layout is unusual, a picture past the import's check budget, rotated, or a
BoundingBox under 1 page unit on a side), stays the unknown-object placeholder box, the latter with a
`cdxml.embedded_picture_not_shown` warning that says why (and, for pictures past the budget, one
`cdxml.embedded_pictures_over_check_budget` warning that counts them). These warnings are in the open
result for the user, and are not stored in the document's compatibility warnings, so a document of
placeholders saves (.chemdraft and CDX alike) byte for byte as release saves it. Export is unchanged: the
visible CDX and CDXML layers are byte for byte what they were when these objects were placeholders, and no
`<embeddedobject>` is written; the picture travels in ChemDraft data only, like any picture, so a CDX or
CDXML export without ChemDraft data has no picture where the embedded object was.

A `<bioshape>` (CDX 0x8025: an antibody, receptor, enzyme, membrane, ribosome and the like) is preserved and
written back. Eleven types are **drawn** as real shapes: Immunoglobin (a Y-shaped antibody), Receptor,
1SubstrateEnzyme, 2SubstrateEnzyme, GProteinAlpha, GProteinBeta, GProteinGamma, Cloud, IonChannel (subunits
around a gated pore), MembraneLine (a lipid bilayer) and DNA (a double helix with base-pair rungs). Each opens as a
native `graphic`: a closed Bezier path (`artPathKind: "bezier"`, `pathNodes`, `pathClosed`) with ChemDraft's
own outline for the type (`bioshapeGeometry.ts`; original geometry built from the frame, never traced or copied
from another program's art), stroked in its `color`, filled with its `bgcolor` (white when it names none; no
fill when its `FillType` is None) at its `LineWidth`, with a `cdxml.bioshape_drawn_approximation` note that the outline is ChemDraft's own.
NeckWidth sets an antibody's or receptor's stem and EnzymeReceptorSize the receptor's or enzyme's pocket;
CylinderDistance an ion channel's pore, MembraneElementSize the spacing of a membrane's lipids, and
DNAWaveLength and DNAWaveOffset the length of a turn of DNA and the shift of its second strand; other
proportions (and the other per-type parameters, which are still written back) follow the frame. DNA is drawn
with at least one full turn along its length, and its second strand never within a fifth of a turn of half a
turn, where the two strands would lie on each other: a DNAWaveLength longer than the helix or a DNAWaveOffset
near half a turn is drawn adjusted, with a `cdxml.bioshape_parameters_adjusted` note, and still written back as
the file had it. A membrane and DNA run along the frame's longer side; a near-square frame (sides within 0.1%)
runs along its width, so a move or a CDXML or CDX round trip, which can change a side by a rounding error, never
turns one by 90 degrees. Each shape is one closed outline, since a native path holds a single
subpath: a channel's subunits meet at its gate, a membrane's two leaflets hang on its midplane, and DNA's two
strands are joined at both ends (they cross, and every region between them is filled under either fill rule;
rungs are drawn out and back, enclosing nothing). A long membrane draws at most 32 lipids per leaflet and DNA at
most 16 turns, the parts widening beyond that, so no outline has more than 520 nodes
(`BIOSHAPE_MAX_OUTLINE_NODES`): a drawn bioshape keeps its nodes twice, in its path and as imported, in every
saved document. Placed by oriented axes (Center3D and MajorAxisEnd3D, with
MinorAxisEnd3D), its frame is twice the major axis wide and twice the minor axis high, centred on Center3D and
turned to the major axis (a minor axis counterclockwise of the major one mirrors the outline); placed by a
BoundingBox alone, the box is its frame, unturned (a RotationAngle given with a box alone is not applied, and
the note says so). It draws, selects, moves, resizes, recolors, deletes and groups like any native path, with
the same path on the canvas and in SVG and PDF; a resize scales its nodes with the frame, so it still draws
correctly. Its nodes are in page space, so chem-core's `moveObject` (and an `updateObject` that changes only
x/y) carries them, with every other page-space point a graphic holds, by the same offset as the frame. A drawn
type with no box or axes (p alone, Head3D and Tail3D alone, or nothing) stays a placeholder.

One import draws at most 200,000 outline nodes for all of its bioshapes together, CDXML or binary CDX, on
every page and in every group and fragment (`BIOSHAPE_OUTLINE_NODE_BUDGET`): at least 384 of the largest
membranes or DNA strands, and thousands of the smaller types, far more than any real figure holds. Each shape
is checked against the limit before its outline is built, as if it had the largest outline any type can have.
Past the limit, every remaining bioshape opens as a placeholder box like an undrawn type, kept and written back
unchanged, and the import gives one `cdxml.bioshape_drawing_limit` warning with how many there are, in place
of a warning for each. A document under the limit opens exactly as before.

Every other type opens as a placeholder box (`bioshapes.ts`), at its BoundingBox or, when it has none, the box
its oriented axes span, with a `cdxml.bioshape_not_drawn` warning that names its type, or says the type is
one the format does not define (or, for a drawn type, that the file gives it no area to draw in). Its source
element stays in `raw`; a drawn bioshape keeps it in `compatibility.unknown.cdxmlBioshape`. Every visible
CDXML and CDX export writes it back from there, with ChemDraft data embedded or not, under a new id: its
type, per-type shape parameters (0x0AC1-0x0ACF) and other attributes as the file had them. A move shifts
BoundingBox and every position point by the same offset (an axis point written "x y" is fitted to the page and
restored as one, in CDXML and CDX alike); a color set in ChemDraft replaces `color` and `bgcolor` through the
color table, read as the renderer reads it (an explicit fill or stroke paint over the color; for a drawn
bioshape, only a paint changed from the one it was drawn in). No Fill is written as `FillType="None"`, a fill
on a shape the file left unfilled as `FillType="Solid"`, and a changed stroke width of a drawn bioshape as
`LineWidth`.
Only its object tags are written among its children; any other child is reported
(`cdxml.bioshape_children_not_written`), a malformed child node kept in a damaged ChemDraft document (null,
a number or an array, at any depth) is skipped with a warning (`cdxml.bioshape_children_malformed`), as are a resize or rotation it cannot carry
(`cdxml.bioshape_transform_not_written`: written at its original size and orientation, centred where it now
stands), an X/Y tilt (`cdxml.bioshape_tilt_not_written`), no outline or a gradient or other non-color paint
(`cdxml.bioshape_paint_not_written`: written with its original outline or fill), an edit of a drawn outline's own nodes (`cdxml.bioshape_outline_not_written`: any node or control point that
is not the imported one carried by a move or resize, compared on each axis to arithmetic rounding only, so a
flip across a long thin shape or a sub-pixel control-point drag counts) and a type binary CDX
cannot store (`cdxml.bioshape_type_not_written`). ChemDraft writes only the bioshape's description;
another program that opens the file draws its own art for a written `<bioshape>`.

CDXML text and attributes decode decimal and hexadecimal numeric character references and the five
XML entities once. Named HTML entities remain literal. Text CR and attribute CR/TAB/LF export as
numeric references so XML whitespace normalization cannot change them on reopen.

The binary codec accepts either byte order, fixed-point coordinates and legacy/UTF-8 text copies.
Limits are 64 MB, 64 nested child-object levels, one million objects and one million properties.
Diagnostics retain at most 1000 warnings plus one summary counting omitted warnings. A malformed typed
property is skipped with a warning; unsupported binary properties retain their raw bytes where possible.
Point3D bytes are x/y/z, matching independent CDX/CDXML twins and the Octet Draw codec. This applies
to atom `xyz` and every object's `Head3D`, `Tail3D`, `Center3D`, `MajorAxisEnd3D` and `MinorAxisEnd3D`.
Point2D and rectangle bytes retain their separate y/x convention. Page fitting and origin restoration
translate only the x/y components of 3D attributes, preserving z. `extent3D` and `CurvePoints3D`
remain opaque binary properties; this codec does not decode their components.

Older ChemDraft development builds wrote Point3D in z/y/x order. Only root property `0x4347` with
the exact UTF-8 value `xyz` (`attrib4347="|x|78797A"`) selects corrected x/y/z order by marker.
An unexpected value produces `cdx.point3d_order_marker_unrecognized`, naming the value, and is
ignored for order selection. Files with an absent or unrecognized marker are read with
legacy order only when `CreationProgram` is exactly `ChemDraft` or their native envelope has
format `org.chemdraft/cdx-envelope.v1`. Detection happens after the entire tree is read, including
metadata following child objects. New binary output with producer metadata or an envelope carries
`attrib4347="|x|78797A"` (UTF-8 `xyz`); it participates in both visible integrity hashes. Resaving a
legacy file writes corrected x/y/z bytes. Old interchange files with a custom `CreationProgram`
and no native envelope cannot be distinguished reliably and use x/y/z; their 3D geometry may open
with x/z swapped. No released ChemDraft build ever wrote binary CDX; the writer was first added for
1.2, so this custom-`CreationProgram` ambiguity affects only development builds.
Removing provenance or the order marker in an external editor can likewise lose
this distinction. Native document data and CDXML coordinate meanings are unchanged.

Legacy text uses the declared font charset;
zero-style strings use ISO Latin-1. Unrepresentable characters produce specific encoding warnings.
Compatibility remains fixture-driven, with the same visible-subset limits as CDXML. Doublet and
triplet atom radicals round-trip; electron states the native model cannot express are refused with
a warning rather than converted to a different radical.

Synthetic-fixture-covered `<scheme>/<step>` import uses native `reaction` objects, one per step in
source order. `components` holds reactant/product/agent roles; `conditionsTextObjectIds` links text
above or below the arrow; optional `arrowObjectIds` and `plusObjectIds` link shared drawables.
Scheme-less steps, including direct page children, use the same native import and link resolver.
A step without a resolved arrow or native reactant/product participant stays an unknown compatibility
object with `cdxml.reaction_step_preserved`, naming the step; conditions or plus signs alone never
create an empty native reaction.
Visible export places them in standard scheme containers without inventing participants or links.
Groups resolve to their members, and an intermediate used by two steps remains one molecule.
Explicit reactant/product text labels remain participants; decorative group members do not acquire
chemical roles and produce a named warning while retaining their source references. Multiline
conditions retain their exact text through visible CDXML and CDX export; XML indentation is added
only before serialized objects, never inside their text.
Unresolved participant ids produce `cdxml.reaction_reference_unresolved` and are ignored.
Step arrow references follow legacy graphics' `SupersededBy` chains to imported arrows. Cycles and
missing targets produce `cdxml.reaction_reference_unresolved`; the original list text remains in
`compatibility.unknown.cdxmlStepAttributes`. Newly imported native reactions now populate
`arrowObjectIds` for these references, where older imports left the list empty; no schema change or
migration of previously saved native documents is performed.
Headed `Line` graphics become native editable arrows independently of `LineType`, including
`Solid`, absent and unknown values. Mapped dash, bold and wave styles remain native; explicit
solid and unmapped line-type text survive visible export in `cdxmlLineType` compatibility data.
Line graphics may state their heads with `ArrowType` or separate `ArrowheadHead`/`ArrowheadTail`
properties. Separate heads use the standalone-arrow importer, retaining the headed ends and full
versus half heads. Unheaded `NoHead` lines (including no-head aliases) stay plain graphics and retain
their source `ArrowType` on visible export. Both headed-line import paths warn about unmapped line
styles. Synthetic tests construct binary property records directly and exercise three
visible CDX round trips, including `FullHead` and separate heads with solid, absent and dashed lines.
Unknown binary line-type bits retain their complete numeric value. Unmapped styles produce
`cdxml.arrow_line_type_approximation` while keeping the arrowhead and reaction link.
Unresolved-link warnings name the source step id, attribute, target id and link role (arrow,
reactants, products or conditions), including links on scheme-less steps.
Legacy `<graphic>` arrow twins carrying `SupersededBy` are intentionally not imported or written
back. The modern `<arrow>` they point to is kept, and reaction steps reference that arrow.

Visible export writes schemes for native reaction objects. Compatibility metadata retains source
scheme membership, step order, above/below placement and source attributes; unchanged valid source
object ids and step lists round-trip, including group references. Edited native roles regenerate
the affected lists. New reactions use their native links and place agents/conditions above or below
according to their positions relative to the arrow. This does not infer a reaction from loose
drawings: the CLI's current visual layout builder still produces loose drawing objects.
Superseded arrow references export the imported arrow's id. Empty reaction-step id lists, including
arrow, above/below, participant, plus and opaque atom-map lists, are omitted instead of written empty.
Atom maps and other unmapped `ReactionStep*` attributes are retained opaquely with a named warning;
they do not become native atom mapping. The embedded native payload round-trips the full document.
This fixture coverage does not claim general CDXML reaction compatibility or exact arrowhead sizing.

CDXML double bonds with `Order="2" Display="Wavy"` import as native `stereo: "either"` and export
with the same attributes, preserving unknown E/Z even when the coordinates suggest an isomer.
`DoublePosition` controls line placement and does not assign stereo. Ordinary double bonds retain
their coordinate-derived E/Z. A double bond with `Display2="Dash"` and no `Display` (or
`Display="Solid"`) imports as native `bondStyle: "dashed-second-line"`, a double bond with only its
second line dashed, and exports as `Display2="Dash"` with no `Display`; with `Display="Dash"` it
imports as the native double bond with both lines dashed. These are display only and never change the
bond order or E/Z. Other double-bond `Display2` values or combinations, and `BS`, produce warnings
naming the attribute and value. If an either bond also has a native bond style, visible export uses
`Wavy` and warns that the additional style remains only in the native payload.

CDXML `Order="1.5"` stays native `aromatic` and exports as `1.5`, including on open chains and
exocyclic bonds. This preserves the stated delocalised order without inferring ring aromaticity or
choosing a Kekulé structure. Unsupported order values stay native `unknown`; their original strings
are kept per bond in `compatibility.unknown.cdxmlUnknownBondOrdersByBondId` and restored on CDXML
export while the bond remains unknown. A native unknown bond without a preserved source value
exports as `Order="any"`. Both cases warn; neither is exported as a single bond.

CDXML `<curve>` arrows import as editable native art-arrow graphics (`graphicKind: "path"`,
`data.artPathKind: "bezier"`, `data.pathNodes`, `markerStart` and `markerEnd`). Full, angle and
half heads retain their endpoint; a half head remains a fishhook. Cubic chains and incoming/knot/
outgoing spline triples retain every segment and control point; a quadratic is elevated exactly
to cubic. Unheaded curves use the same native path without arrow markers. Source curves return as
`<curve>`, while existing `<arrow>` objects keep their export form. Curves carry explicit line
widths and custom colors through the visible CDXML, including when the native payload is removed.

Curve `FillType="Solid"` imports as a native solid fill in the curve's color; `None` imports
with no fill, and absent or `Unspecified` retains the unfilled default. Numeric CDXML spellings
0/1/2 are accepted too. Shaded (4) uses a solid approximation with
`cdxml.curve_fill_type_approximation`; other unsupported fill types warn and use no fill. Source
fill types remain in compatibility data for unchanged export; native fill edits regenerate
`FillType`. Filled closed native polylines therefore retain their fill through payload-free
CDXML and binary CDX.

`compatibility.unknown.cdxmlCurveAttributes` retains the source attributes, including the original
`CurvePoints` text, head sizing, `LineType` and `Z`. Unchanged geometry and head attributes export
verbatim; edited Bezier nodes export their current controls. Native head dimensions, half-head
handedness and hollow-head appearance can differ from the source: named import warnings describe
these approximations, and export restores the original source attributes. Unsupported line types
also warn and remain in the source attributes. Invalid or unsupported point layouts stay as unknown
compatibility objects with `cdxml.curve_points_preserved` and export their source curve. Rotation,
tilt, or edited head dimensions that standard export cannot express warn and remain in the native
payload. Binary CDX uses the shared CDXML mapping.

Edited closed Beziers export incoming/knot/outgoing triples, including the first incoming and last
outgoing controls that define the closing segment. CDXML's per-end heads specify `Full`, `HalfLeft`
or `HalfRight`; `Solid`, `Hollow` and `Angle` belong to the shared `ArrowheadType` (see the
[CDXML enum mappings](https://github.com/epam/Indigo/blob/master/core/indigo-core/molecule/CDXCommons.h#L109-L114)).
An edited curve with mixed filled/open ends therefore exports using the end head's type and emits
`cdxml.arrow_marker_payload_only`, naming the start (tail) style that is approximated. The native
payload retains both original marker styles. Curve-specific `Half`/`Angle` aliases do not affect
standalone `<arrow>` import: its legacy full-head fallback and resulting `Full`/`Solid` export for
`ArrowheadHead="Half"`, `ArrowheadType="Half"` or `ArrowheadHead="Angle"` remain unchanged.

Untilted, unrotated square and round brackets write real `graphic` elements and native editable
pairs. `bracketedgroup` maps `SRU` to `bracketUsage: "sru"` plus `repeatUnit`, `MultipleGroup` to
`"multiple"`, absent usage to `"generic"`, and other usages to `"unknown"` with a named warning.
Graphic-level usage fills in an absent group usage. `SRULabel`, safe positive integer `RepeatCount`,
whole-fragment membership, and molecule-scoped crossing bonds round-trip through CDXML and CDX.
Native partial repeat units write atom-level `BracketedObjectIDs` using chem-core's shared
`resolveRepeatUnitAtomMembership`, so UI member counts and visible export describe the same atoms.
Rotated pairs use the renderer's planar rotation convention for enclosure. If the pair's frame is
unknown, export writes no geometry-based members; original native data and source references remain
available through their existing preservation paths.
`cdxml.bracket_membership_unresolved` names any repeat unit whose atom membership cannot be
resolved, including an empty native repeat unit or inconsistent crossing bonds; source references
are retained where possible.
Atom-level or unresolved membership and unresolved crossing references remain compatibility data
with warnings; they do not prevent native pair import. No multiplier expands the molecular graph.
Invalid counts retain their original text and source group as compatibility data, with native usage
`unknown` and a warning. CDXML writes that text verbatim; CDX export refuses an invalid count rather
than writing a rounded binary value. Unsupported glyph transforms or shapes use an axis-aligned
bracket approximation with a geometry warning; valid pairs still write their group semantics.

Graphic attributes including `LipSize`, `Z`, `IgnoreWarnings`, `Warning`, line width and colour stay
in compatibility data and are written back. Native appearance may approximate unmapped styling,
which warns on import. Side assignment compares centre X, centre Y (top opens), then bounding box,
independently of attachment order. Indistinguishable glyphs retain their imported sides and the
group remains compatibility data with a warning. Unedited `BoundingBox` text is written verbatim;
edited geometry is regenerated.
`InnerAtomID` survives unchanged crossing bonds; retopologised bonds drop that opaque association.
Independent text beside a group without `SRULabel` remains independent and still warns.
Membership edits retain surviving source object and atom references; dropped references are named
in warnings. Unresolved crossings survive unrelated label or membership edits. Source references
resolve through the recorded native object and atom, so duplicate source ids cannot retarget them.
Copying a complete pair and every referenced object carries and remaps its compatibility records;
incomplete copies drop those records with user-visible warnings.

These are synthetic-fixture-covered paths, not a general Tier B polymer claim. Groups with missing
or non-pair attachments still use unknown-object preservation. `cdxml.bracket_group_preserved`
names each source group whose usage, repeat count, members and crossing bonds have no native group
representation; its glyphs remain independent and its group is omitted from visible export.
Unsupported source glyph kinds, including `Curly`, use `cdxml.bracket_type_preserved`, naming the
source graphic and the omitted native glyph/visible export. Nested bracket groups remain raw source
children of an exportable outer pair, with `cdxml.bracket_nested_group_preserved` naming every group
whose native semantics are not imported. These warnings also apply to binary CDX.
No independent-reader or interactive
platform verification is claimed. See [the bracket handoff](../../docs/architecture/brackets-repeat-units.md).
