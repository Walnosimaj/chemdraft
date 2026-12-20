"""Check the sidecar's corrected MolScribe abbreviation expansion without a model or torch.

    python -I -B packages/fixtures/ocsr/abbreviation_expansion_check.py --molscribe-src <MolScribe source>

`<MolScribe source>` is an unpacked MolScribe source tree at the pinned commit (the folder holding
`molscribe/chemistry.py`). Only RDKit, numpy and SmilesPE are needed (what chemistry.py imports).
`molscribe/__init__.py` is never run, because it imports torch: a stub `molscribe` package is
registered and `molscribe/chemistry.py` is loaded from the source with importlib.

The check installs the sidecar's patch into that module exactly as the sidecar does, then runs
`EXPANSION_CASES` from the sidecar (SMILES in, canonical isomeric SMILES compared), the wedge
cases below (a molecule with a wedge or hash bond set by hand, expanded directly), and the graph
cases below, which go through upstream's own `_convert_graph_to_smiles` (the function the model's
output passes through): a drawing with an abbreviation must give the same canonical SMILES as the
same drawing with the abbreviation written out as atoms, never an invalid reading or an empty
molfile. Stereo that cannot be carried (for example an E/Z label whose stereo atoms upstream's
`_verify_chirality` cleared) must be handled as upstream handles it, with exactly one stderr line
naming the case, as in the sidecar's `FALLBACK_CASES`. Every case also checks which kinds of
dropped stereo mark the expansion records for the prediction's warnings (the result's "warnings"
field): only the cases that lose a mark next to an abbreviation record one. Prints one line per case and exits
non-zero on any failure. Pass `--unpatched` to see upstream's own results instead (expected to fail;
the molfile cases are skipped).

The molfile cases go through the sidecar's wrapped `_convert_graph_to_smiles`: a reading with an
expanded abbreviation must return a V2000 molfile of the expanded molecule that RDKit reads as
exactly the returned SMILES (stereo included), with no '*' atom left for the expanded label, every
drawn atom on the line upstream wrote for it, and each group's first atom one drawing bond length
from the atom its label was bonded to, towards the label; a reading without one (or with only an
R-group label) must return upstream's molfile unchanged. Upstream is called here as the sidecar
calls it, with the shape of MolScribe's crop of the image.

The crop cases check the sidecar's crop box. MolScribe predicts atom positions as fractions of the
box its CropWhite(pad=5) cuts from the image (non-white pixels, 5 px of white added on each side),
but upstream's `_convert_graph_to_smiles` scales x by the whole image's width / height; the sidecar
hands upstream the crop's shape instead. `molscribe/augment.py` is loaded from the same source
(against small stand-ins for albumentations and cv2 when those are not installed; CropWhite's own
box code runs as written), and the sidecar's `crop_white_box` and `cropped_shape` must equal what
CropWhite chooses and returns on about two hundred small arrays (all white, single pixels at corners and edges,
one channel off white, random ink).

The Windows cases rebuild two real-engine readings of whole-page exports
(`toluene-wholepage-windows.json`): a 1632 x 2112 white page whose non-white pixels fill exactly the
recorded ink box, as exported and as the sidecar resizes it for each first-pass size. The MacBook
cases rebuild four (toluene with the methyl relabelled Me, Ph, OMe, Boc;
`toluene-relabelled-macbook.json`) on a 456 x 408 white image with the ink box MACBOOK_INK_BOX, as
the PNG and at the sizes the sidecar recognizes it at, plus toluene with a plain methyl on the same
coordinates. Through the wrapped `_convert_graph_to_smiles` each must give the recorded SMILES, a
molfile that reads as it with the drawn atoms on the lines upstream writes given the crop's shape,
and even ring bonds (each within one coordinate step at each end of the ring's mean: see
ring_tolerance; whether each is within 5% is printed), where upstream's whole-image conversion of
the same reading is uneven. An expanded reading must also have every bond (ring and group: no
stub) 0.8-1.25 times the median with no atom on another atom or bond and no crossing (or the
crowded warning), and the abbreviation_expanded warning naming the label. Toluene drawn regular on
a wide and a tall image must keep a regular ring; an exception while computing the crop box must
give MolScribe's own reading, logged once.

The layout cases measure, from the molfile alone, where the atoms an expansion added stand: none
closer than half the drawing's median bond length to another atom or bond, no added bond crossing
another, added bonds 0.8-1.25 bond lengths (`layout_problems`). Every expanded molfile case must pass
them with no warning. A sweep puts every abbreviation in MolScribe's ABBREVIATIONS on five host
drawings (on a ring, at the end of a chain, drawn close to the ring, in a bay between ortho groups,
and inside the ring); a reading that fails the checks must carry the sidecar's crowded warning, one
that passes must not, and the label inside the ring must always fall back to it. A constructed case
forces RDKit's placement onto a drawn atom (an alternative must be taken) and then every placement
out of reach (the crowded fallback). Condensed labels whose upstream expansion cannot match its own
SMILES (COCH3, NHCOCH3, OCOCH3, N3) must make the reading invalid.
"""

import argparse
import importlib.util
import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
SIDECAR_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "..", "apps", "desktop", "src-tauri", "resources", "ocsr"))


def load_chemistry(source):
    """molscribe.chemistry from `source` without running molscribe/__init__.py (which imports torch)."""
    package_dir = os.path.join(source, "molscribe")
    chemistry_path = os.path.join(package_dir, "chemistry.py")
    if not os.path.isfile(chemistry_path):
        raise SystemExit("no molscribe/chemistry.py under {}".format(source))
    package = types.ModuleType("molscribe")
    package.__path__ = [package_dir]
    sys.modules["molscribe"] = package
    spec = importlib.util.spec_from_file_location("molscribe.chemistry", chemistry_path)
    chemistry = importlib.util.module_from_spec(spec)
    sys.modules["molscribe.chemistry"] = chemistry
    spec.loader.exec_module(chemistry)
    return chemistry


# Drawings as MolScribe's decoder hands them to `_convert_graph_to_smiles`: atom symbols, 2D
# coordinates (x right, y down, as image fractions) and an edge matrix (1 single, 2 double,
# 5 wedge from the row atom, 6 hash from the row atom; the column atom gets the opposite code).
# Each case is (name, abbreviated drawing, the same drawing written out, fallback, dropped). The
# written-out drawing puts the abbreviation's first atom where the abbreviation was, so both graphs
# are the same molecule; the expanded SMILES must match the written-out one exactly. `fallback` is
# None, or words the one stderr line must hold when the patch handles a mark as upstream does (see
# the sidecar's FALLBACK_CASES); a case logging any other number of such lines fails. `dropped` is
# the kinds of dropped stereo mark the conversion must record for the result's warnings (none for a
# case that keeps every mark); recording any other kinds fails.
def graph(atoms, bonds):
    """atoms: [(symbol, x, y)]; bonds: [(i, j, code)] with code 1, 2, or 5/6 meaning a wedge/hash from i."""
    n = len(atoms)
    edges = [[0] * n for _ in range(n)]
    for i, j, code in bonds:
        edges[i][j] = code
        edges[j][i] = {5: 6, 6: 5}.get(code, code)
    return [symbol for symbol, _, _ in atoms], [[x, y] for _, x, y in atoms], edges


def graph_cases():
    cases = []
    # (E)-1-fluoropropene drawn zig-zag with Me.
    zigzag = [(0.1, 0.6), (0.3, 0.4), (0.5, 0.6), (0.7, 0.4)]
    for name, last in (("graph: E alkene, Me", "[Me]"),):
        atoms = [("F",) + zigzag[0], ("C",) + zigzag[1], ("C",) + zigzag[2], (last,) + zigzag[3]]
        written = [("F",) + zigzag[0], ("C",) + zigzag[1], ("C",) + zigzag[2], ("C",) + zigzag[3]]
        bonds = [(0, 1, 1), (1, 2, 2), (2, 3, 1)]
        cases.append((name, graph(atoms, bonds), graph(written, bonds), None, ()))
    # (Z)-1-fluoropropene: Me on the same side as F.
    atoms = [("F", 0.1, 0.4), ("C", 0.3, 0.6), ("C", 0.5, 0.6), ("[Me]", 0.7, 0.4)]
    written = [("F", 0.1, 0.4), ("C", 0.3, 0.6), ("C", 0.5, 0.6), ("C", 0.7, 0.4)]
    bonds = [(0, 1, 1), (1, 2, 2), (2, 3, 1)]
    cases.append(("graph: Z alkene, Me", graph(atoms, bonds), graph(written, bonds), None, ()))

    # (E)-cinnamaldehyde: Ph ring drawn, CHO abbreviated; written out as C(=O).
    ring = [(0.10, 0.50), (0.15, 0.41), (0.25, 0.41), (0.30, 0.50), (0.25, 0.59), (0.15, 0.59)]
    chain = [(0.40, 0.50), (0.48, 0.41), (0.58, 0.41)]
    atoms = [("C",) + p for p in ring] + [("C",) + chain[0], ("C",) + chain[1], ("[CHO]",) + chain[2]]
    bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1), (3, 6, 1), (6, 7, 2), (7, 8, 1)]
    written_atoms = atoms[:8] + [("C",) + chain[2], ("O", 0.66, 0.50)]
    written_bonds = bonds + [(8, 9, 2)]
    cases.append(("graph: (E)-cinnamaldehyde, CHO",
                  graph(atoms, bonds), graph(written_atoms, written_bonds), None, ()))

    # A wedged stereocentre C(N)(F)(O)(Cl) with one neighbour drawn as Me instead, at every
    # position of the centre's neighbour list, the centre first or last in the atom list, and the
    # wedge to F or to O.
    centre = ("C", 0.5, 0.5)
    around = [("N", 0.3, 0.6), ("F", 0.5, 0.3), ("O", 0.7, 0.6), ("Cl", 0.5, 0.75)]
    for position in range(4):
        for wedge_to in (1, 2):
            ligands = list(around)
            ligands[position] = ("[Me]",) + ligands[position][1:]
            written_ligands = list(around)
            written_ligands[position] = ("C",) + written_ligands[position][1:]
            order_first = position % 2 == 0
            atoms = [centre] + ligands if order_first else ligands + [centre]
            written = [centre] + written_ligands if order_first else written_ligands + [centre]
            c = 0 if order_first else 4
            index = (lambda k: k + 1) if order_first else (lambda k: k)
            # wedge from the centre to ligand `wedge_to`
            bonds = [(c, index(k), 5 if k == wedge_to else 1) for k in range(4)]
            name = "graph: wedge to {}, Me at neighbour {}, centre {}".format(
                around[wedge_to][0], position, "first" if order_first else "last")
            cases.append((name, graph(atoms, bonds), graph(written, bonds), None, ()))

    # Methyl (R)-mandelate with CO2Me abbreviated (condensed formula), hash to OH.
    ring = [(0.20, 0.50), (0.25, 0.41), (0.35, 0.41), (0.40, 0.50), (0.35, 0.59), (0.25, 0.59)]
    atoms = [("C",) + p for p in ring] + [("C", 0.50, 0.50), ("O", 0.50, 0.30), ("[CO2Me]", 0.62, 0.58)]
    bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1), (3, 6, 1), (6, 7, 6), (6, 8, 1)]
    written_atoms = atoms[:8] + [("C", 0.62, 0.58), ("O", 0.62, 0.72), ("O", 0.72, 0.52), ("C", 0.82, 0.58)]
    written_bonds = bonds + [(8, 9, 2), (8, 10, 1), (10, 11, 1)]
    cases.append(("graph: methyl mandelate, CO2Me, hash to OH",
                  graph(atoms, bonds), graph(written_atoms, written_bonds), None, ()))

    # A wedge, an E/Z double bond and an abbreviation beside it: (E)-1-fluorobut-2-en-1-ol drawn as
    # F-CH(OH)-CH=CH-[Me] (and the CHO analogue), the wedge drawn from the stereocentre to the
    # alkene carbon. Upstream's _verify_chirality re-adds that wedge bond, which makes RDKit clear
    # the double bond's stereo atoms but keep its E label, so the written-out drawing reads with no
    # E/Z. The abbreviated one must read the same (valid, stereocentre kept, E/Z not carried), log
    # the case once, and record the dropped E/Z for the result's warnings.
    zigzag = [(0.1, 0.6), (0.3, 0.4), (0.5, 0.6), (0.7, 0.4)]
    for label, extra in (("Me", []), ("CHO", [("O", 0.1, 0.8)])):
        atoms = [("[{}]".format(label),) + zigzag[0], ("C",) + zigzag[1], ("C",) + zigzag[2],
                 ("C",) + zigzag[3], ("F", 0.9, 0.6), ("O", 0.7, 0.2)]
        bonds = [(0, 1, 1), (1, 2, 2), (3, 2, 5), (3, 4, 1), (3, 5, 1)]
        written_atoms = [("C",) + zigzag[0]] + atoms[1:] + extra
        written_bonds = bonds + [(0, 6, 2)] * len(extra)
        cases.append(("graph: wedge to an E alkene carbon, {} at the far end".format(label),
                      graph(atoms, bonds), graph(written_atoms, written_bonds), "without two stereo atoms",
                      ("double_bond",)))
    # The same with the stereocentre one carbon further away: the wedge no longer touches the
    # double bond, so the E/Z beside Me is carried with the stereocentre and nothing is logged or
    # recorded.
    atoms = [("[Me]",) + zigzag[0], ("C",) + zigzag[1], ("C",) + zigzag[2], ("C",) + zigzag[3],
             ("C", 0.9, 0.6), ("F", 1.1, 0.4), ("O", 0.9, 0.8)]
    bonds = [(0, 1, 1), (1, 2, 2), (2, 3, 1), (4, 3, 5), (4, 5, 1), (4, 6, 1)]
    written = [("C",) + zigzag[0]] + atoms[1:]
    cases.append(("graph: wedge one carbon away from an E alkene, Me",
                  graph(atoms, bonds), graph(written, bonds), None, ()))
    return cases


# Wedge or hash bonds that reach the expansion as drawn, each (name, SMILES parsed unsanitized,
# aliases for its dummy atoms in order, wedges [(begin atom, end atom, "wedge" | "hash")], expected
# SMILES, fallback words, dropped kinds), with `fallback` and `dropped` as for the graph cases.
# Upstream's _verify_chirality re-adds wedges only from stereocentres it finds, so a wedge that
# begins at an abbreviation rarely reaches the expansion through the graph; set by hand, it must be
# logged once and recorded as a dropped atom-stereo mark, since the expanded group's attachment atom
# does not get it.
WEDGE_CASES = (
    ("wedge: from CH to F (CHFClBr drawn with a CH label): mark not carried, warned",
     "*(F)(Cl)Br", ("CH",), [(0, 1, "wedge")], "FC(Cl)Br", "begins at abbreviation 'CH'", ("atom",)),
    ("hash: from CH to F: mark not carried, warned",
     "*(F)(Cl)Br", ("CH",), [(0, 1, "hash")], "FC(Cl)Br", "begins at abbreviation 'CH'", ("atom",)),
    ("wedge: from the stereocentre to Me: carried, nothing logged or recorded",
     "[C@@H](*)(F)Cl", ("Me",), [(0, 1, "wedge")], "[C@@H](C)(F)Cl", None, ()),
)


def run_wedge_cases(chemistry, report, sidecar):
    import contextlib
    import io

    from rdkit import Chem

    failures = 0
    expand = chemistry._expand_functional_group
    dropped_stereo = getattr(expand, "dropped_stereo", None) or sidecar.DroppedStereoMarks()
    directions = {"wedge": Chem.BondDir.BEGINWEDGE, "hash": Chem.BondDir.BEGINDASH}
    for name, smiles, aliases, wedges, expected, fallback, want_dropped in WEDGE_CASES:
        try:
            mol = Chem.RWMol(Chem.MolFromSmiles(smiles, sanitize=False))
            dummies = [atom for atom in mol.GetAtoms() if atom.GetSymbol() == "*"]
            for atom, alias in zip(dummies, aliases):
                Chem.SetAtomAlias(atom, alias)
            for begin, end, kind in wedges:
                bond = mol.GetBondBetweenAtoms(begin, end)
                if bond.GetBeginAtomIdx() != begin:
                    raise ValueError("bond {}-{} does not begin at {}".format(begin, end, begin))
                bond.SetBondDir(directions[kind])
            captured = io.StringIO()
            with contextlib.redirect_stderr(captured), dropped_stereo.collect() as dropped:
                got, _ = expand(mol, {})
            fallback_lines = [line for line in captured.getvalue().splitlines() if sidecar.FALLBACK_MARKER in line]
            want_lines = 0 if fallback is None else 1
            got_key = Chem.CanonSmiles(got)
            want_key = Chem.CanonSmiles(expected)
            ok = (got_key == want_key and len(fallback_lines) == want_lines
                  and all(fallback in line for line in fallback_lines)
                  and sorted(dropped) == sorted(want_dropped))
            if ok:
                detail = got_key + ("" if fallback is None else " (logged: {})".format(fallback))
                detail += "" if not dropped else " (warns: {})".format(", ".join(dropped))
            else:
                detail = ("{} (expected {}); fallback lines {!r}, expected {} holding {!r}; dropped marks "
                          "{!r}, expected {!r}").format(got_key, want_key, fallback_lines, want_lines, fallback,
                                                        dropped, list(want_dropped))
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            ok = False
            detail = "raised {!r}".format(problem)
        failures += 0 if ok else 1
        report("{}  {}: {}".format("PASS" if ok else "FAIL", name, detail))
    return failures


def run_graph_cases(chemistry, report, sidecar):
    import contextlib
    import io

    from rdkit import Chem

    failures = 0
    # Unpatched, nothing records: every case then reads as dropping nothing.
    dropped_stereo = (getattr(chemistry._expand_functional_group, "dropped_stereo", None)
                      or sidecar.DroppedStereoMarks())
    for name, (symbols, coords, edges), (w_symbols, w_coords, w_edges), fallback, want_dropped in graph_cases():
        captured = io.StringIO()
        with contextlib.redirect_stderr(captured), dropped_stereo.collect() as dropped:
            got, molfile, ok_got = chemistry._convert_graph_to_smiles(coords, symbols, edges)
        fallback_lines = [line for line in captured.getvalue().splitlines() if sidecar.FALLBACK_MARKER in line]
        want_lines = 0 if fallback is None else 1
        if len(fallback_lines) != want_lines or not all(fallback in line for line in fallback_lines):
            failures += 1
            report("FAIL  {}: fallback lines {!r}, expected {} holding {!r}".format(
                name, fallback_lines, want_lines, fallback))
            continue
        if sorted(dropped) != sorted(want_dropped):
            failures += 1
            report("FAIL  {}: dropped stereo marks {!r}, expected {!r}".format(name, dropped, list(want_dropped)))
            continue
        if ok_got and not molfile:
            failures += 1
            report("FAIL  {}: a valid reading came with an empty molfile".format(name))
            continue
        want, _, ok_want = chemistry._convert_graph_to_smiles(w_coords, w_symbols, w_edges)
        got_mol = Chem.MolFromSmiles(got) if ok_got else None
        want_mol = Chem.MolFromSmiles(want) if ok_want else None
        if want_mol is None:
            failures += 1
            report("FAIL  {}: the written-out drawing did not convert ({})".format(name, want))
            continue
        want_key = Chem.MolToSmiles(want_mol)
        stereo = "@" in want_key or "/" in want_key or "\\" in want_key
        if got_mol is None:
            failures += 1
            report("FAIL  {}: invalid reading {!r} (expected {})".format(name, got, want_key))
            continue
        got_key = Chem.MolToSmiles(got_mol)
        if got_key == want_key and stereo:
            logged = "" if fallback is None else " (logged: {})".format(fallback)
            logged += "" if not dropped else " (warns: {})".format(", ".join(dropped))
            report("PASS  {}: {}{}".format(name, got_key, logged))
        else:
            failures += 1
            report("FAIL  {}: {} (expected {}{})".format(
                name, got_key, want_key, "" if stereo else "; the written-out drawing lost its stereo"))
    return failures


# Molfile cases, through upstream's `_convert_graph_to_smiles` as the sidecar wraps it: when an
# abbreviation is expanded the returned molfile is the expanded molecule's (upstream's still holds a
# '*' atom per label, which the app imports as an R placeholder it cannot insert). Each is
# (name, drawing, image shape or None, expect): `expect` is "expanded" (a molfile with no '*' atom,
# every drawn atom on the line upstream wrote for it, each group's first atom one drawing bond length
# from the label's drawn neighbour towards the label) or "upstream" (the molfile byte-identical to
# upstream's, called with the shape of MolScribe's crop of the image: no abbreviation, or only an
# R-group label, which is not expanded). Every case checks that RDKit reads the molfile as exactly
# the returned SMILES (canonical isomeric, stereo included), and `stereo` names what that SMILES must
# hold: "E/Z", "@" or both, or None.
def molfile_cases():
    cases = []
    by_name = {name: drawing for name, drawing, _, _, _ in graph_cases()}
    # The cinnamaldehyde figure is 1000 x 640 (an all-ink stand-in, so CropWhite keeps all of it and
    # adds its pad); upstream scales x by the shape it is given.
    cases.append(("molfile: (E)-cinnamaldehyde, CHO (E kept)", by_name["graph: (E)-cinnamaldehyde, CHO"],
                  (640, 1000, 3), "expanded", ("E/Z",)))
    cases.append(("molfile: methyl mandelate, CO2Me next to the stereocentre (hash kept)",
                  by_name["graph: methyl mandelate, CO2Me, hash to OH"], None, "expanded", ("@",)))
    cases.append(("molfile: wedge to O, Me at neighbour 0 (wedge kept)",
                  by_name["graph: wedge to O, Me at neighbour 0, centre first"], None, "expanded", ("@",)))
    cases.append(("molfile: wedge to an E alkene carbon, Me at the far end (E/Z not read: written as either)",
                  by_name["graph: wedge to an E alkene carbon, Me at the far end"], None, "expanded", ("@",)))
    ring = [(0.20, 0.50), (0.25, 0.41), (0.35, 0.41), (0.40, 0.50), (0.35, 0.59), (0.25, 0.59)]
    ring_bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1)]
    # Anisole: OMe on a drawn ring.
    atoms = [("C",) + p for p in ring] + [("[OMe]", 0.50, 0.50)]
    cases.append(("molfile: anisole, OMe", graph(atoms, ring_bonds + [(3, 6, 1)]), None, "expanded", ()))
    # Acetophenone with the ring as Ph.
    atoms = [("C", 0.30, 0.60), ("C", 0.40, 0.50), ("O", 0.40, 0.35), ("[Ph]", 0.52, 0.58)]
    cases.append(("molfile: acetophenone, Ph", graph(atoms, [(0, 1, 1), (1, 2, 2), (1, 3, 1)]), None, "expanded", ()))
    # N-Boc piperidine.
    hexagon = [(0.40, 0.40), (0.50, 0.35), (0.60, 0.40), (0.60, 0.52), (0.50, 0.57), (0.40, 0.52)]
    atoms = [("N",) + hexagon[0]] + [("C",) + p for p in hexagon[1:]] + [("[Boc]", 0.30, 0.34)]
    bonds = [(k, (k + 1) % 6, 1) for k in range(6)] + [(0, 6, 1)]
    cases.append(("molfile: N-Boc piperidine, Boc", graph(atoms, bonds), None, "expanded", ()))
    # Two abbreviations: methyl (R)-mandelate with CO2Me at the stereocentre and OMe on the ring.
    # (Two labels on one centre would not do: upstream's _verify_chirality sees two alike '*'
    # neighbours there and assigns no stereo before expansion.)
    atoms = ([("C",) + p for p in ring] + [("C", 0.50, 0.50), ("O", 0.50, 0.30), ("[CO2Me]", 0.62, 0.58),
                                           ("[OMe]", 0.20, 0.32)])
    bonds = ring_bonds + [(3, 6, 1), (6, 7, 6), (6, 8, 1), (1, 9, 1)]
    cases.append(("molfile: methyl mandelate with CO2Me and a ring OMe (two abbreviations, hash kept)",
                  graph(atoms, bonds), None, "expanded", ("@",)))
    # No abbreviation: the written-out cinnamaldehyde, and the written-out mandelate with its hash.
    for name, written in (("cinnamaldehyde", "graph: (E)-cinnamaldehyde, CHO"),
                          ("methyl mandelate", "graph: methyl mandelate, CO2Me, hash to OH")):
        drawing = [w for n, _, w, _, _ in graph_cases() if n == written][0]
        cases.append(("molfile: {} with no abbreviation (upstream's molfile)".format(name), drawing, None, "upstream",
                      ("E/Z",) if name == "cinnamaldehyde" else ("@",)))
    # An R-group label is not expanded: upstream's molfile, R included.
    atoms = [("C",) + p for p in ring] + [("[R]", 0.50, 0.50)]
    cases.append(("molfile: an R group alone is not expanded (upstream's molfile)",
                  graph(atoms, ring_bonds + [(3, 6, 1)]), None, "upstream", ()))
    # An R group beside an expanded OMe: the R stays a labelled '*', the OMe is written out.
    atoms = [("C",) + p for p in ring] + [("[R]", 0.50, 0.50), ("[OMe]", 0.20, 0.32)]
    cases.append(("molfile: R kept beside an expanded OMe",
                  graph(atoms, ring_bonds + [(3, 6, 1), (1, 7, 1)]), None, "expanded-with-R", ()))
    return cases


def molfile_points(molfile):
    """[(x, y)] from a V2000 molfile's atom block."""
    lines = molfile.splitlines()
    return [(float(line[0:10]), float(line[10:20])) for line in lines[4:4 + int(lines[3][0:3])]]


def first_atom_point(upstream_molfile, label, labels):
    """Where the sidecar puts the first atom of the group replacing upstream atom `label`: one median
    bond length (bonds between drawn atoms) from its one drawn neighbour, towards the label; on the
    label when it has any other number of neighbours (or one that is a label too)."""
    import math
    import statistics

    atoms, bonds = molfile_graph(upstream_molfile)
    point = [(x, y) for _, x, y, _ in atoms]
    labels = set(labels)
    lengths = [math.dist(point[u], point[v]) for u, v in bonds if not {u, v} & labels]
    bond_length = statistics.median(lengths)
    neighbours = [v if u == label else u for u, v in bonds if label in (u, v)]
    if len(neighbours) != 1 or neighbours[0] in labels:
        return point[label]
    (ax, ay), (lx, ly) = point[neighbours[0]], point[label]
    span = math.hypot(lx - ax, ly - ay)
    return (ax + (lx - ax) * bond_length / span, ay + (ly - ay) * bond_length / span)


def molfile_atoms(molfile):
    """[(symbol, coordinate columns as written)] from a V2000 molfile's atom block."""
    lines = molfile.splitlines()
    count = int(lines[3][0:3])
    return [(line[31:34].strip(), line[0:30]) for line in lines[4:4 + count]]


def run_molfile_cases(chemistry, augment, report, sidecar):
    import contextlib
    import io

    import numpy
    from rdkit import Chem

    failures = 0
    convert = chemistry._convert_graph_to_smiles
    upstream_convert = getattr(convert, "original", None)
    if upstream_convert is None:
        report("FAIL  molfile: _convert_graph_to_smiles is not the sidecar's wrapper")
        return 1
    recorder = getattr(chemistry._expand_functional_group, "dropped_stereo", None) or sidecar.DroppedStereoMarks()
    for name, (symbols, coords, edges), image_shape, expect, stereo in molfile_cases():
        try:
            args = (coords, symbols, edges) + (() if image_shape is None else (numpy.zeros(image_shape),))
            captured = io.StringIO()
            with contextlib.redirect_stderr(captured), recorder.collect() as kinds:
                smiles, molfile, ok = convert(*args)
            with contextlib.redirect_stderr(captured):
                # Upstream as the sidecar calls it: with the shape of MolScribe's crop of the image.
                upstream_smiles, upstream_molfile, upstream_ok = upstream_convert(
                    *(args[:3] + tuple(as_molscribe_predicts(augment, image) for image in args[3:])))
            problems = []
            if not ok or not molfile:
                problems.append("not a valid reading with a molfile ({!r}, ok={})".format(smiles, ok))
            else:
                parsed = Chem.MolFromMolBlock(molfile)
                got = Chem.MolToSmiles(parsed) if parsed is not None else None
                want = Chem.MolToSmiles(Chem.MolFromSmiles(smiles))
                if got != want:
                    problems.append("molfile reads as {} but the SMILES is {}".format(got, want))
                if "E/Z" in stereo and "/" not in want and "\\" not in want:
                    problems.append("no E/Z in {}".format(want))
                if "@" in stereo and "@" not in want:
                    problems.append("no stereocentre in {}".format(want))
                if "@" in stereo and not any(line[9:12].strip() in ("1", "6") for line in
                                             molfile.splitlines()[4 + len(molfile_atoms(molfile)):] if len(line) >= 12
                                             and not line.startswith(("M ", "A ", "V "))):
                    problems.append("no wedge or hash bond in the molfile")
                if "V2000" not in molfile.splitlines()[3]:
                    # As upstream writes; RDKit 2023.9.6 once wrote V3000 for an empty stereo group.
                    problems.append("not a V2000 molfile")
                atoms = molfile_atoms(molfile)
                upstream_atoms = molfile_atoms(upstream_molfile)
                if expect == "upstream":
                    if molfile != upstream_molfile or smiles != upstream_smiles:
                        problems.append("not upstream's molfile")
                else:
                    labelled = [index for index, (symbol, _) in enumerate(upstream_atoms) if symbol == "R"]
                    kept_r = sum(1 for symbol, _ in atoms if symbol == "R")
                    if kept_r != (1 if expect == "expanded-with-R" else 0):
                        problems.append("{} '*' (R) atoms left in the molfile".format(kept_r))
                    if not labelled:
                        problems.append("upstream's molfile had no abbreviation atom")
                    # Drawn atoms keep their order (abbreviation atoms removed) and their exact lines.
                    expanded_labels = [index for index in labelled
                                       if not (expect == "expanded-with-R" and symbols[index] == "[R]")]
                    drawn = [entry for index, entry in enumerate(upstream_atoms) if index not in expanded_labels]
                    if atoms[:len(drawn)] != drawn:
                        problems.append("a drawn atom moved or changed")
                    # Each group's first atom stands one drawing bond length from the label's drawn
                    # neighbour, towards the label.
                    added = [point for point in molfile_points(molfile)[len(drawn):]]
                    for index in expanded_labels:
                        want = first_atom_point(upstream_molfile, index, expanded_labels)
                        if not any(abs(x - want[0]) <= 2e-4 and abs(y - want[1]) <= 2e-4 for x, y in added):
                            problems.append("no expanded atom stands a bond length from label {}'s atom, at {}".format(
                                symbols[index], want))
                    # Every one of these drawings has room: the added atoms must be placed clear.
                    layout = layout_problems(molfile, upstream_molfile, expanded_labels)
                    if layout or sidecar.LAYOUT_CROWDED_KIND in kinds:
                        problems.append("added atoms crowd the drawing ({}; warnings {})".format(
                            "; ".join(layout[:3]), kinds))
            ok_case = not problems
            failures += 0 if ok_case else 1
            report("{}  {}: {}".format("PASS" if ok_case else "FAIL", name,
                                       smiles if ok_case else "; ".join(problems)))
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            failures += 1
            report("FAIL  {}: raised {!r}".format(name, problem))
    failures += run_molfile_refusal_case(chemistry, report, sidecar)
    return failures


def run_molfile_refusal_case(chemistry, report, sidecar):
    """A molfile that cannot agree with the SMILES is never returned: the reading becomes invalid
    (as upstream returns a failed one) and one stderr line says why."""
    import contextlib
    import io

    from rdkit import Chem

    name = "molfile: an expanded molfile that disagrees with the SMILES makes the reading invalid"
    recorder = sidecar.ExpandedMolecules()
    before = Chem.RWMol(Chem.MolFromSmiles("F/C=C/*"))
    conformer = Chem.Conformer(4)
    for index, (x, y) in enumerate([(0.0, 0.0), (1.0, 0.6), (2.0, 0.0), (3.0, 0.6)]):
        conformer.SetAtomPosition(index, (x, y, 0.0))
    before.AddConformer(conformer)
    expanded = Chem.RWMol(Chem.MolFromSmiles("F/C=C/C"))
    for index in range(3):
        expanded.GetAtomWithIdx(index).SetIntProp(sidecar.SOURCE_ATOM_PROP, index)
    expanded.GetAtomWithIdx(3).SetIntProp(sidecar.REPLACED_ATOM_PROP, 3)

    def upstream(coords, symbols, edges, image=None, debug=False):
        recorder.record(Chem.Mol(before), Chem.Mol(expanded))
        return coords, "upstream molfile", True

    wrapped = sidecar.make_convert_graph_to_smiles(upstream, recorder)
    captured = io.StringIO()
    with contextlib.redirect_stderr(captured):
        agreeing = wrapped("C/C=C/F", None, None)
        disagreeing = wrapped("C/C=C\\F", None, None)  # Z, against the drawn E
        no_coordinates = (Chem.Mol(expanded), before)
    lines = [line for line in captured.getvalue().splitlines() if "no molfile agrees" in line]
    problems = []
    if not (agreeing[2] and Chem.MolToSmiles(Chem.MolFromMolBlock(agreeing[1])) == "C/C=C/F"):
        problems.append("the agreeing reading was not returned with its molfile: {!r}".format(agreeing))
    if disagreeing != ("<invalid>", "", False):
        problems.append("a disagreeing molfile was returned: {!r}".format(disagreeing))
    if len(lines) != 1:
        problems.append("{} log lines, expected 1".format(len(lines)))
    try:
        sidecar.expanded_molfile(Chem.Mol(no_coordinates[0]), Chem.Mol(expanded), "C/C=C/F")
        problems.append("a molecule with no coordinates gave a molfile")
    except sidecar.MolfileError:
        pass
    failures = 1 if problems else 0
    report("{}  {}{}".format("PASS" if not problems else "FAIL", name, "" if not problems else ": " + "; ".join(problems)))
    return failures


# Layout of the atoms an expansion adds (the sidecar's placement checks, measured here from the
# molfile alone): each added atom at least LAYOUT_MIN_SEPARATION drawn bond lengths from every other
# atom and from every bond it is not part of, every drawn atom as far from each added bond unless it
# is bonded to that bond's atoms, each added bond LAYOUT_BOND_RANGE bond lengths long, and no added
# bond crossing another bond. A reading that fails them must carry the crowded warning; one that
# passes must not. The bond length is the median of upstream's molfile's bonds between drawn atoms.
LAYOUT_MIN_SEPARATION = 0.5
LAYOUT_BOND_RANGE = (0.8, 1.25)
LAYOUT_SLACK = 1e-3  # the molfile's coordinates are written to four decimals


def molfile_graph(molfile):
    """([(symbol, x, y, coordinate columns)], [(begin, end)]) from a V2000 molfile, 0-based."""
    lines = molfile.splitlines()
    atom_count, bond_count = int(lines[3][0:3]), int(lines[3][3:6])
    atoms = [(line[31:34].strip(), float(line[0:10]), float(line[10:20]), line[0:30])
             for line in lines[4:4 + atom_count]]
    bonds = [(int(line[0:3]) - 1, int(line[3:6]) - 1)
             for line in lines[4 + atom_count:4 + atom_count + bond_count]]
    return atoms, bonds


def layout_problems(molfile, upstream_molfile, label_indices):
    """What is wrong with where the expanded molfile's added atoms stand (empty: nothing). Drawn atoms
    are upstream's atoms other than `label_indices` (they come first, in order); a remaining atom on
    a label's coordinates stands where the drawing put it; every other atom was added (each group's
    first atom included: the sidecar places it a bond length from the label's drawn neighbour). The
    bond length is the median of the bonds between drawn atoms in `molfile`."""
    import math
    import statistics

    atoms, bonds = molfile_graph(molfile)
    up_atoms, _ = molfile_graph(upstream_molfile)
    labels = set(label_indices)

    drawn = len(up_atoms) - len(labels)

    def length(bond):
        (_, x1, y1, _), (_, x2, y2, _) = atoms[bond[0]], atoms[bond[1]]
        return math.hypot(x1 - x2, y1 - y2)

    lengths = [length(bond) for bond in bonds if max(bond) < drawn] or [length(bond) for bond in bonds]
    bond_length = statistics.median(value for value in lengths if value > 1e-6)
    pinned = set(range(drawn))
    for label in sorted(labels):
        for index in range(drawn, len(atoms)):
            if index not in pinned and atoms[index][3] == up_atoms[label][3]:
                pinned.add(index)
                break
    added = set(range(len(atoms))) - pinned
    point = {index: (x, y) for index, (_, x, y, _) in enumerate(atoms)}

    def distance(p, q):
        return math.hypot(p[0] - q[0], p[1] - q[1])

    def to_segment(p, a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        span = dx * dx + dy * dy
        t = 0.0 if span == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / span))
        return distance(p, (a[0] + t * dx, a[1] + t * dy))

    def crosses(a, b, c, d):
        def side(p, q, r):
            return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0

    near = LAYOUT_MIN_SEPARATION * bond_length * (1 - LAYOUT_SLACK)
    shortest = LAYOUT_BOND_RANGE[0] * bond_length * (1 - LAYOUT_SLACK)
    longest = LAYOUT_BOND_RANGE[1] * bond_length * (1 + LAYOUT_SLACK)
    bonded = {index: set() for index in point}
    for u, v in bonds:
        bonded[u].add(v)
        bonded[v].add(u)
    problems = []
    for atom in sorted(added):
        for other in point:
            if other != atom and distance(point[atom], point[other]) < near:
                problems.append("added atom {} on atom {}".format(atom + 1, other + 1))
        for u, v in bonds:
            if atom not in (u, v) and to_segment(point[atom], point[u], point[v]) < near:
                problems.append("added atom {} on bond {}-{}".format(atom + 1, u + 1, v + 1))
    for u, v in bonds:
        if not {u, v} & added:
            continue
        length = distance(point[u], point[v])
        if not shortest <= length <= longest:
            problems.append("added bond {}-{} is {:.2f} bond lengths".format(u + 1, v + 1, length / bond_length))
        for atom in sorted(pinned - {u, v} - bonded[u] - bonded[v]):
            if to_segment(point[atom], point[u], point[v]) < near:
                problems.append("atom {} on added bond {}-{}".format(atom + 1, u + 1, v + 1))
        for p, q in bonds:
            if not {p, q} & {u, v} and crosses(point[u], point[v], point[p], point[q]):
                problems.append("added bond {}-{} crosses bond {}-{}".format(u + 1, v + 1, p + 1, q + 1))
    return problems


def convert_collecting(chemistry, sidecar, drawing):
    """(sidecar's reading, upstream's reading, warning kinds recorded, stderr) for one graph() drawing."""
    import contextlib
    import io

    symbols, coords, edges = drawing
    args = (coords, symbols, edges)
    convert = chemistry._convert_graph_to_smiles
    recorder = getattr(chemistry._expand_functional_group, "dropped_stereo", None) or sidecar.DroppedStereoMarks()
    captured = io.StringIO()
    with contextlib.redirect_stderr(captured):
        with recorder.collect() as kinds:
            reading = convert(*args)
        upstream = convert.original(*args)
    return reading, upstream, list(kinds), captured.getvalue()


def layout_verdict(reading, upstream, kinds, label_indices, sidecar):
    """(problems, crowded) for an expanded reading; problems is what is wrong with the verdict."""
    smiles, molfile, ok = reading
    crowded = sidecar.LAYOUT_CROWDED_KIND in kinds
    layout = layout_problems(molfile, upstream[1], label_indices)
    if layout and not crowded:
        return ["crowded without the warning: " + "; ".join(layout[:3])], crowded
    if crowded and not layout:
        return ["warned crowded, but the layout passes"], crowded
    return [], crowded


# Host drawings for the sweep over MolScribe's ABBREVIATIONS: (name, atoms, bonds, label index,
# expect) where atoms hold "{label}" for the abbreviation. Hosts with the same atoms and bonds (the
# label drawn at another place on the ring) must read as the same molecule. `expect` is "clear" (every expansion must
# be placed without crowding), "crowded" (a label drawn inside the ring: no placement can pass, so
# every expansion that adds atoms must fall back with the warning), or "either" (a cramped drawing:
# clear, or the warning).
def sweep_hosts():
    ring = [(0.20, 0.50), (0.25, 0.41), (0.35, 0.41), (0.40, 0.50), (0.35, 0.59), (0.25, 0.59)]
    ring_bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1)]
    carbons = [("C",) + p for p in ring]
    hosts = [
        ("on a benzene ring", carbons + [("{label}", 0.50, 0.50)], ring_bonds + [(3, 6, 1)], 6, "clear"),
        ("at the end of a chain", [("C", 0.10, 0.60), ("C", 0.20, 0.43), ("C", 0.30, 0.60), ("{label}", 0.40, 0.43)],
         [(0, 1, 1), (1, 2, 1), (2, 3, 1)], 3, "clear"),
        ("drawn close to the ring (0.4 bond lengths out)", carbons + [("{label}", 0.44, 0.50)],
         ring_bonds + [(3, 6, 1)], 6, "clear"),
        ("in a bay between ortho groups",
         carbons + [("{label}", 0.47, 0.43), ("O", 0.40, 0.32), ("C", 0.50, 0.32), ("F", 0.40, 0.68)],
         ring_bonds + [(3, 6, 1), (2, 7, 1), (7, 8, 1), (4, 9, 1)], 6, "either"),
        ("drawn inside the ring (forces the fallback)", carbons + [("{label}", 0.30, 0.50)],
         ring_bonds + [(3, 6, 1)], 6, "crowded"),
    ]
    return hosts


def run_layout_sweep(chemistry, report, sidecar):
    from rdkit import Chem

    failures = 0
    abbreviations = sorted(chemistry.ABBREVIATIONS)
    reference = {}  # (skeleton, abbreviation) -> the SMILES on the first host with that skeleton
    for host, atoms, bonds, label, expect in sweep_hosts():
        skeleton = (tuple(symbol for symbol, _, _ in atoms), tuple(bonds))
        counts = {"clear": 0, "crowded": 0, "nothing added": 0, "not expanded": 0}
        problems_here = []
        for abbreviation in abbreviations:
            drawing = graph([(symbol.format(label="[{}]".format(abbreviation)), x, y) for symbol, x, y in atoms], bonds)
            try:
                reading, upstream, kinds, _ = convert_collecting(chemistry, sidecar, drawing)
                smiles, molfile, ok = reading
                substitution = chemistry.ABBREVIATIONS[abbreviation].smiles
                if Chem.MolFromSmiles(substitution) is None:
                    # Upstream cannot parse this group's own SMILES (SEM writes Si unbracketed), so
                    # nothing is expanded: the reading and its molfile must be upstream's.
                    if reading != tuple(upstream):
                        problems_here.append("{}: not expanded upstream, but the reading changed".format(abbreviation))
                    counts["not expanded"] += 1
                    continue
                if not ok or not molfile:
                    problems_here.append("{}: invalid reading {!r}".format(abbreviation, smiles))
                    continue
                parsed = Chem.MolFromMolBlock(molfile)
                if parsed is None or Chem.MolToSmiles(parsed) != Chem.CanonSmiles(smiles):
                    problems_here.append("{}: the molfile does not read as {}".format(abbreviation, smiles))
                    continue
                # The same skeleton with the label drawn elsewhere is the same molecule.
                key = (skeleton, abbreviation)
                if reference.setdefault(key, Chem.CanonSmiles(smiles)) != Chem.CanonSmiles(smiles):
                    problems_here.append("{}: {} here, {} on the host's first drawing".format(
                        abbreviation, smiles, reference[key]))
                    continue
                drawn_atoms = sum(1 for symbol, _, _ in atoms if symbol != "{label}")
                if parsed.GetNumAtoms() == drawn_atoms + 1:
                    counts["nothing added"] += 1  # a one-atom group (Me): nothing is placed
                    if sidecar.LAYOUT_CROWDED_KIND in kinds:
                        problems_here.append("{}: warned crowded with no atom added".format(abbreviation))
                    continue
                verdict, crowded = layout_verdict(reading, upstream, kinds, [label], sidecar)
                if expect == "clear" and crowded:
                    verdict.append("crowded on a host with room")
                if expect == "crowded" and not crowded:
                    verdict.append("not crowded with its label inside the ring")
                if verdict:
                    problems_here.append("{}: {}".format(abbreviation, "; ".join(verdict)))
                    continue
                counts["crowded" if crowded else "clear"] += 1
            except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
                problems_here.append("{}: raised {!r}".format(abbreviation, problem))
        summary = ", ".join("{} {}".format(count, kind) for kind, count in counts.items() if count)
        if problems_here:
            failures += len(problems_here)
            for line in problems_here:
                report("FAIL  layout sweep, label {}: {}".format(host, line))
        report("{}  layout sweep, label {}: {} abbreviations ({})".format(
            "FAIL" if problems_here else "PASS", host, len(abbreviations), summary))
    return failures


# Condensed labels whose upstream expansion cannot match its own SMILES (it leaves an atom short of
# hydrogens, a radical the SMILES does not have): each reading is invalid, never wrong chemistry.
CONDENSED_REFUSALS = ("COCH3", "NHCOCH3", "OCOCH3", "N3")


def run_condensed_refusals(chemistry, report, sidecar):
    ring = [(0.20, 0.50), (0.25, 0.41), (0.35, 0.41), (0.40, 0.50), (0.35, 0.59), (0.25, 0.59)]
    bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1), (3, 6, 1)]
    failures = 0
    for label in CONDENSED_REFUSALS:
        drawing = graph([("C",) + p for p in ring] + [("[{}]".format(label), 0.50, 0.50)], bonds)
        try:
            reading, upstream, _, log = convert_collecting(chemistry, sidecar, drawing)
            ok = reading == ("<invalid>", "", False) and "no molfile agrees" in log
            detail = "invalid (upstream read {})".format(upstream[0]) if ok else "returned {!r}".format(reading[:1])
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            ok, detail = False, "raised {!r}".format(problem)
        failures += 0 if ok else 1
        report("{}  condensed label {} on a ring: {}".format("PASS" if ok else "FAIL", label, detail))
    return failures


def run_forced_alternative_case(report, sidecar):
    """RDKit's placement forced onto a drawn atom: an alternative placement (turned or mirrored about
    the label's atom) must be taken, with no warning; and with every placement forced onto it, the
    reading is kept, its molfile still reads as the SMILES, and the crowded warning is recorded."""
    from rdkit import Chem

    # The OMe label (atom 6) is drawn beside ring atom 5, the atom "c1ccccc1*" bonds it to.
    hexagon = [(1.2, 2.08), (0.0, 2.08), (-0.6, 1.04), (0.0, 0.0), (1.2, 0.0), (1.8, 1.04), (3.0, 1.04)]
    before = Chem.RWMol(Chem.MolFromSmiles("c1ccccc1*"))
    conformer = Chem.Conformer(7)
    for index, (x, y) in enumerate(hexagon):
        conformer.SetAtomPosition(index, (x, y, 0.0))
    before.AddConformer(conformer)
    expanded = Chem.RWMol(Chem.MolFromSmiles("c1ccccc1OC"))
    for index in range(6):
        expanded.GetAtomWithIdx(index).SetIntProp(sidecar.SOURCE_ATOM_PROP, index)
    expanded.GetAtomWithIdx(6).SetIntProp(sidecar.REPLACED_ATOM_PROP, 6)
    upstream_molfile = Chem.MolToMolBlock(before)
    real = sidecar._depicted_new_atoms
    problems = []
    # RDKit's placement replaced: first by the methyl on drawn atom 5 (1.8, 1.04), 1.2 from the O, a
    # bond length the checks accept, which turning it about the O can clear; then, from every seed,
    # by the methyl three bond lengths out, which no turn or mirror can shorten.
    for name, forced_seeds, methyl in (("RDKit's placement only", (None,), (1.8, 1.04)),
                                       ("every placement", "all", (6.6, 1.04))):
        calls = []

        def onto_ring_atom(mol, coord_map, scale, seed=None, forced_seeds=forced_seeds, methyl=methyl):
            got = real(mol, coord_map, scale, seed)
            if got is not None and (forced_seeds == "all" or seed in forced_seeds):
                got = {index: methyl for index in got}
            calls.append(seed)
            return got

        crowded = []
        sidecar._depicted_new_atoms = onto_ring_atom
        try:
            molfile = sidecar.expanded_molfile(Chem.Mol(before), Chem.Mol(expanded), "COc1ccccc1",
                                               on_crowded=lambda: crowded.append(True))
        finally:
            sidecar._depicted_new_atoms = real
        layout = layout_problems(molfile, upstream_molfile, [6])
        if Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) != "COc1ccccc1":
            problems.append("{}: the molfile is not anisole".format(name))
        if forced_seeds == "all":
            if crowded != [True] or not layout:
                problems.append("{}: expected the crowded fallback, got warnings {} and layout {}".format(
                    name, crowded, layout))
            if len(calls) != 1 + len(sidecar.PLACEMENT_SEEDS):
                problems.append("{}: {} placements tried, expected RDKit's and one per seed".format(name, len(calls)))
        elif crowded or layout:
            problems.append("{}: no alternative was taken ({}; warnings {})".format(name, layout, crowded))
    name = "layout: a crowded RDKit placement is replaced; with none possible the reading warns"
    report("{}  {}{}".format("FAIL" if problems else "PASS", name, ": " + "; ".join(problems) if problems else ""))
    return 1 if problems else 0


# MolScribe's own CropWhite (molscribe/augment.py), the transform whose crop the model predicts in.
# augment.py imports albumentations and cv2 at the top; where they are not installed (the engine
# venvs here have neither), it is loaded against minimal stand-ins for the names it touches while
# importing, and for the two CropWhite uses at run time: DualTransform (a base whose __init__ takes p
# and whose update_params returns its params) and pad_with_params (constant padding with numpy).
# CropWhite.update_params - the comparison and the loops that choose the box - and CropWhite.apply's
# slicing run as MolScribe wrote them. The stand-ins are removed from sys.modules after the import.
def augment_stand_ins():
    import numpy

    cv2 = types.ModuleType("cv2")
    for code, name in enumerate(("INTER_LINEAR", "INTER_NEAREST", "INTER_AREA", "INTER_CUBIC",
                                 "BORDER_CONSTANT", "BORDER_REFLECT_101")):
        setattr(cv2, name, code)

    class DualTransform:
        def __init__(self, always_apply=False, p=0.5):
            self.p = p

        def update_params(self, params, **kwargs):
            return params

    class Unused(DualTransform):
        """Base for augment.py's classes CropWhite does not need (SafeRotate, GridDistortion)."""

    def unused(*args, **kwargs):
        raise NotImplementedError("albumentations stand-in")

    def pad_with_params(img, h_pad_top, h_pad_bottom, w_pad_left, w_pad_right, border_mode=None, value=None):
        if border_mode != cv2.BORDER_CONSTANT:
            raise NotImplementedError("only constant padding is stood in for")
        img = numpy.asarray(img)
        widths = ((h_pad_top, h_pad_bottom), (w_pad_left, w_pad_right))
        return numpy.stack([numpy.pad(img[..., channel], widths, mode="constant", constant_values=value[channel])
                            for channel in range(img.shape[2])], axis=-1)

    albumentations = types.ModuleType("albumentations")
    augmentations = types.ModuleType("albumentations.augmentations")
    geometric = types.ModuleType("albumentations.augmentations.geometric")
    functional = types.ModuleType("albumentations.augmentations.geometric.functional")
    functional.safe_rotate_enlarged_img_size = functional._maybe_process_in_chunks = unused
    functional.keypoint_rotate = functional.resize = unused
    geometric.functional = functional
    augmentations.geometric = geometric
    augmentations.pad_with_params = pad_with_params
    augmentations.transforms = types.SimpleNamespace(GridDistortion=Unused)
    augmentations.functional = types.SimpleNamespace(grid_distortion=unused)
    albumentations.augmentations = augmentations
    albumentations.DualTransform = DualTransform
    albumentations.SafeRotate = Unused
    return {"cv2": cv2, "albumentations": albumentations, "albumentations.augmentations": augmentations,
            "albumentations.augmentations.geometric": geometric,
            "albumentations.augmentations.geometric.functional": functional}


def load_augment(source):
    """(molscribe.augment from `source`, how it was loaded): with the installed albumentations and cv2
    when they import, otherwise against augment_stand_ins()."""
    path = os.path.join(source, "molscribe", "augment.py")
    if not os.path.isfile(path):
        raise SystemExit("no molscribe/augment.py under {}".format(source))

    def load():
        spec = importlib.util.spec_from_file_location("molscribe.augment", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    try:
        return load(), "with albumentations and cv2"
    except ImportError:
        pass
    stand_ins = augment_stand_ins()
    saved = {name: sys.modules.get(name) for name in stand_ins}
    sys.modules.update(stand_ins)
    try:
        return load(), "with stand-ins for albumentations and cv2 (CropWhite's own box code)"
    finally:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module


class Shaped:
    """What upstream's _convert_graph_to_smiles reads of an image: its shape."""

    def __init__(self, shape):
        self.shape = tuple(shape)


def molscribe_crop(augment, image):
    """((top, bottom, left, right), output shape) of MolScribe's CropWhite(pad=5) on `image`: the box
    its update_params chooses, and the shape of what its apply returns (the image the model sees,
    before the resize to a square)."""
    crop = augment.CropWhite(pad=5)
    params = crop.update_params({}, image=image)
    height, width = image.shape[:2]
    box = (params.get("crop_top", 0), height - params.get("crop_bottom", 0),
           params.get("crop_left", 0), width - params.get("crop_right", 0))
    return box, crop.apply(image, **params).shape


def as_molscribe_predicts(augment, image):
    """A stand-in for `image` with the shape of MolScribe's crop of it (None for None)."""
    return None if image is None else Shaped(molscribe_crop(augment, image)[1])


def run_crop_box_cases(augment, how, report, sidecar, source):
    """The sidecar's crop box and crop shape against MolScribe's CropWhite on small arrays, and the
    pinned source still crops with pad 5 and converts the arrays it was given."""
    import numpy

    problems = []
    with open(os.path.join(source, "molscribe", "dataset.py"), encoding="utf-8") as handle:
        if "CropWhite(pad={})".format(sidecar.CROP_WHITE_PAD) not in handle.read():
            problems.append("dataset.py does not crop with CropWhite(pad={})".format(sidecar.CROP_WHITE_PAD))
    with open(os.path.join(source, "molscribe", "interface.py"), encoding="utf-8") as handle:
        interface = handle.read()
    if "images=input_images" not in interface or "self.transform(image=image" not in interface:
        problems.append("interface.py no longer converts the images it was given")
    if tuple(augment.CropWhite().value) != sidecar.CROP_WHITE_VALUE:
        problems.append("CropWhite's value is {}".format(augment.CropWhite().value))

    random = numpy.random.RandomState(20261219)
    arrays = []
    for height, width in ((1, 1), (1, 7), (7, 1), (5, 5), (12, 30), (30, 12), (64, 48)):
        white = numpy.full((height, width, 3), 255, dtype=numpy.uint8)
        arrays.append(white)
        for value in (0, 254):
            for row, col in ((0, 0), (height - 1, width - 1), (height // 2, width // 2), (0, width - 1)):
                single = white.copy()
                single[row, col, value % 3] = value
                arrays.append(single)
        for density in (0.002, 0.02, 0.3):
            for _ in range(6):
                sparse = white.copy()
                sparse[random.rand(height, width) < density] = random.randint(0, 255, 3)
                arrays.append(sparse)
    arrays.append(numpy.zeros((9, 14, 3)))  # float, all ink (the molfile cases' stand-in image)
    arrays.append(numpy.full((9, 14, 3), 255.0))
    mismatches = 0
    for array in arrays:
        box, shape = molscribe_crop(augment, array)
        if tuple(sidecar.crop_white_box(array)) != tuple(box) or tuple(sidecar.cropped_shape(array)) != tuple(shape):
            mismatches += 1
            if mismatches <= 3:
                problems.append("{} array: sidecar {} {}, CropWhite {} {}".format(
                    array.shape, sidecar.crop_white_box(array), sidecar.cropped_shape(array), box, shape))
    for unreadable in (numpy.zeros((9, 14)),):
        for name, call in (("CropWhite", lambda a: molscribe_crop(augment, a)), ("sidecar", sidecar.crop_white_box)):
            try:
                call(unreadable)
                problems.append("{} read a {} array".format(name, unreadable.shape))
            except Exception:  # noqa: BLE001 - neither can read a 2D array
                pass
    report("{}  crop box: the sidecar's box and shape equal CropWhite's on {} arrays (augment.py loaded {}){}".format(
        "FAIL" if problems else "PASS", len(arrays), how, ": " + "; ".join(problems) if problems else ""))
    return 1 if problems else 0


# Ring bonds are even when every one is within one coordinate step at each end of the ring's mean
# bond length (ring_tolerance). MolScribe predicts positions on a grid of COORD_BINS per side of
# its crop (tokenizer.py: x = bin / (bins - 1); the checkpoint's coord_bins is 128, and every fraction
# recorded in the fixtures is a multiple of 1/127), so a reading of a regular ring is regular only to
# within that grid: rounding alone moves each end by up to half a step in x and in y. On these
# figures a step is 2-4% of a bond. RING_EVEN_REPORTED is only reported, not asserted: the readings
# the tests rebuild are each said to be within it or not. Converted with the whole image's ratio
# the same readings give rings 1.6-2.0 times longer one way than the other (RING_UNEVEN_WHOLE_IMAGE).
COORD_BINS = 128
RING_EVEN_REPORTED = 0.05
RING_UNEVEN_WHOLE_IMAGE = 1.5


def ring_tolerance(crop_shape):
    """The largest allowed |bond - mean| in upstream's molfile units (y fraction x 10, x fraction x
    width / height x 10) for a crop of `crop_shape`: one grid step in x and in y at each end."""
    import math

    height, width = crop_shape[:2]
    step = 10.0 / (COORD_BINS - 1)
    return 2 * math.hypot(step * width / height, step)


def ring_lengths(molfile, ring):
    """Lengths of the bonds `ring` [(i, j)] (indices into the molfile's atom block) in `molfile`."""
    import math

    points = molfile_points(molfile)
    return [math.dist(points[i], points[j]) for i, j in ring]


def evenness(lengths):
    """(largest deviation from the mean, as a fraction of it; longest / shortest; mean)."""
    mean = sum(lengths) / len(lengths)
    return max(abs(length / mean - 1) for length in lengths), max(lengths) / min(lengths), mean


def drawn_ring(symbols, bonds):
    """The ring bonds: bonds between two non-label atoms that are not the methyl's (atom 0 of skeletal
    toluene is its methyl carbon: bonded to one atom only)."""
    degree = [0] * len(symbols)
    for i, j, _ in bonds:
        degree[i] += 1
        degree[j] += 1
    return [(i, j) for i, j, _ in bonds
            if not symbols[i].startswith("[") and not symbols[j].startswith("[") and degree[i] > 1 and degree[j] > 1]


def molfile_ring(molfile, ring, symbols):
    """`ring` in the indices of `molfile`: upstream's keeps every atom where MolScribe put it (a label
    as an R atom); an expanded one has the drawn atoms first, in order, and the added atoms after."""
    labels = [index for index, symbol in enumerate(symbols) if symbol.startswith("[")]
    if not labels or molfile_atoms(molfile)[labels[0]][0] == "R":
        return ring
    order = [index for index in range(len(symbols)) if index not in labels]
    return [(order.index(i), order.index(j)) for i, j in ring]


def check_converted(reading, upstream_crop, upstream_whole, kinds, drawing, recorded, label, sidecar, crop_shape):
    """Problems with one reading of a toluene-like figure (see run_windows_cases)."""
    from rdkit import Chem

    smiles, molfile, ok = reading
    symbols, _, _, bonds = drawing
    problems = []
    if not ok or smiles != recorded:
        return ["read {!r} (ok={}), recorded {}".format(smiles, ok, recorded)], None
    parsed = Chem.MolFromMolBlock(molfile)
    if parsed is None or Chem.MolToSmiles(parsed) != Chem.CanonSmiles(recorded):
        problems.append("the molfile does not read as {}".format(recorded))
    labels = [index for index, symbol in enumerate(symbols) if symbol.startswith("[")]
    drawn = [entry for index, entry in enumerate(molfile_atoms(upstream_crop[1])) if index not in labels]
    if molfile_atoms(molfile)[:len(drawn)] != drawn:
        problems.append("the drawn atoms are not where upstream puts them with the crop's shape")
    if not labels and (smiles, molfile) != tuple(upstream_crop[:2]):
        problems.append("not upstream's reading with the crop's shape")
    ring = drawn_ring(symbols, bonds)
    deviation, spread, mean = evenness(ring_lengths(molfile, molfile_ring(molfile, ring, symbols)))
    _, whole, _ = evenness(ring_lengths(upstream_whole[1], ring))
    allowed = ring_tolerance(crop_shape) / mean
    if deviation > allowed:
        problems.append("ring bonds up to {:.1%} from their mean, more than one coordinate step at each end "
                        "({:.1%}; longest / shortest {:.3f})".format(deviation, allowed, spread))
    if whole < RING_UNEVEN_WHOLE_IMAGE:
        problems.append("MolScribe's whole-image conversion is not uneven here ({:.3f}): not the bug".format(whole))
    if labels:
        layout = whole_layout_problems(molfile)
        if layout and sidecar.LAYOUT_CROWDED_KIND not in kinds:
            problems.append("uneven or crowded without the warning: " + "; ".join(layout[:4]))
        warnings = sidecar.map_warnings({sidecar.EXPANDED_LABELS_KEY: list(kinds.labels),
                                         sidecar.DROPPED_STEREO_KEY: list(kinds)})
        if not warnings or warnings[0]["code"] != "abbreviation_expanded" \
                or ": {}.".format(label) not in warnings[0]["message"]:
            problems.append("no abbreviation_expanded warning naming {}: {}".format(label, warnings))
    elif list(kinds) or kinds.labels:
        problems.append("warnings recorded: {} {}".format(list(kinds), kinds.labels))
    return problems, ("ring longest / shortest {:.3f} (whole image {:.3f}), up to {:.1%} from the mean ({} {:.0%}; "
                      "grid allows {:.1%})").format(spread, whole, deviation,
                                                   "within" if deviation <= RING_EVEN_REPORTED else "NOT within",
                                                   RING_EVEN_REPORTED, allowed)


def convert_three_ways(chemistry, augment, sidecar, drawing, image):
    """(sidecar's reading, upstream with MolScribe's crop shape, upstream with the whole image, kinds)."""
    import contextlib
    import io

    symbols, coords, edges, _ = drawing
    convert = chemistry._convert_graph_to_smiles
    recorder = getattr(chemistry._expand_functional_group, "dropped_stereo", None) or sidecar.DroppedStereoMarks()
    with contextlib.redirect_stderr(io.StringIO()):
        with recorder.collect() as kinds:
            reading = convert(coords, symbols, edges, image)
        upstream_crop = convert.original(coords, symbols, edges, as_molscribe_predicts(augment, image))
        upstream_whole = convert.original(coords, symbols, edges, image)
    return reading, upstream_crop, upstream_whole, kinds


def figure_drawing(atoms, bonds):
    """(symbols, coords, edges, bonds as (i, j, code)) for a fixture's atoms and bonds."""
    codes = {"single": 1, "double": 2}
    coded = [(i, j, codes[kind]) for i, j, kind in bonds]
    symbols, coords, edges = graph([tuple(atom) for atom in atoms], coded)
    return symbols, coords, edges, coded


def page_with_ink(width, height, box):
    """A white RGB page `width` x `height` whose non-white pixels fill exactly `box`, [left, top,
    right, bottom] inclusive."""
    import numpy

    page = numpy.full((height, width, 3), 255, dtype=numpy.uint8)
    left, top, right, bottom = box
    page[top:bottom + 1, left:right + 1] = 0
    return page


def as_sidecar_resizes(page, long_side, sidecar):
    """`page` as the sidecar hands it to MolScribe after resizing it to `long_side` (resize_to_long_side)."""
    import numpy
    from PIL import Image

    return numpy.asarray(sidecar.resize_to_long_side(Image.fromarray(page), long_side))


# Real-engine readings from Windows: whole-page exports, in toluene-wholepage-windows.json.
WINDOWS_FIXTURE = os.path.join(HERE, "toluene-wholepage-windows.json")


def run_windows_cases(chemistry, augment, report, sidecar):
    """The two Windows whole-page readings, through the wrapped `_convert_graph_to_smiles` with a
    1632 x 2112 white page whose non-white pixels fill exactly the recorded ink box: as the page
    itself, and as the sidecar hands it to MolScribe after resizing it to each first-pass size (a
    2112 px page is never recognized at its own size). Each must give the recorded SMILES, a molfile
    that reads as it with the drawn atoms where upstream puts them given the crop's shape, and even
    ring bonds (ring_tolerance), where MolScribe's own whole-page conversion is uneven."""
    import json

    with open(WINDOWS_FIXTURE, encoding="utf-8") as handle:
        fixture = json.load(handle)
    width, height = fixture["imagePx"]
    failures = 0
    for key, figure in fixture["figures"].items():
        drawing = figure_drawing(figure["atoms"], figure["bonds"])
        page = page_with_ink(width, height, figure["inkBox"])
        label = next((symbol[1:-1] for symbol in drawing[0] if symbol.startswith("[")), None)
        for size in (None,) + sidecar.FIRST_PASS_LONG_SIDES_PX:
            image = page if size is None else as_sidecar_resizes(page, size, sidecar)
            name = "Windows whole page {} x {}: {}, {}".format(
                width, height, "toluene" if label is None else "toluene relabelled " + label,
                "the page as exported" if size is None else "resized to {} px as the sidecar does".format(size))
            try:
                reading, upstream_crop, upstream_whole, kinds = convert_three_ways(chemistry, augment, sidecar, drawing, image)
                crop = molscribe_crop(augment, image)[1]
                problems, summary = check_converted(reading, upstream_crop, upstream_whole, kinds, drawing,
                                                    figure["smiles"], label, sidecar, crop)
                summary = "crop {} x {}, {}".format(crop[1], crop[0], summary)
            except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
                problems, summary = ["raised {!r}".format(problem)], None
            failures += 1 if problems else 0
            report("{}  {}: {}".format("FAIL" if problems else "PASS", name, "; ".join(problems) or summary))
    return failures


# Real-engine readings from a MacBook (toluene with the methyl relabelled), in toluene-relabelled-macbook.json.
MACBOOK_FIXTURE = os.path.join(HERE, "toluene-relabelled-macbook.json")
# The figure's ink, [left, top, right, bottom] inclusive, on the 456 x 408 PNG: from the Me label's
# left edge (x 34) to the ring's right vertex (x 359), and from the ring's top (y 124) to its bottom
# (y 284). The four figures differ only in the label, so the same box stands in for each.
MACBOOK_INK_BOX = (34, 124, 359, 284)


def macbook_figures():
    """(image shape as MolScribe is given it, {key: (label, SMILES, drawing)}) from MACBOOK_FIXTURE."""
    import json

    with open(MACBOOK_FIXTURE, encoding="utf-8") as handle:
        fixture = json.load(handle)
    width, height = fixture["imagePx"]
    figures = {}
    for key, figure in fixture["figures"].items():
        figures[key] = (figure["label"], figure["smiles"], figure_drawing(figure["atoms"], fixture["bonds"]))
    return (height, width, 3), figures


def whole_layout_problems(molfile):
    """What is wrong with the whole drawing in `molfile` (empty: nothing): every bond LAYOUT_BOND_RANGE
    times the median bond, no atom within LAYOUT_MIN_SEPARATION of another atom or of a bond it is
    not part of, no two bonds without a shared atom crossing."""
    import math
    import statistics

    atoms, bonds = molfile_graph(molfile)
    point = [(x, y) for _, x, y, _ in atoms]
    lengths = {bond: math.dist(point[bond[0]], point[bond[1]]) for bond in bonds}
    median = statistics.median(lengths.values())
    near = LAYOUT_MIN_SEPARATION * median * (1 - LAYOUT_SLACK)
    problems = []
    for (u, v), length in lengths.items():
        ratio = length / median
        if not LAYOUT_BOND_RANGE[0] * (1 - LAYOUT_SLACK) <= ratio <= LAYOUT_BOND_RANGE[1] * (1 + LAYOUT_SLACK):
            problems.append("bond {}-{} is {:.2f} bond lengths".format(u + 1, v + 1, ratio))
    for a in range(len(point)):
        for b in range(a + 1, len(point)):
            if math.dist(point[a], point[b]) < near:
                problems.append("atom {} on atom {}".format(a + 1, b + 1))
        for u, v in bonds:
            if a not in (u, v):
                dx, dy = point[v][0] - point[u][0], point[v][1] - point[u][1]
                t = max(0.0, min(1.0, ((point[a][0] - point[u][0]) * dx + (point[a][1] - point[u][1]) * dy)
                                 / (dx * dx + dy * dy)))
                if math.dist(point[a], (point[u][0] + t * dx, point[u][1] + t * dy)) < near:
                    problems.append("atom {} on bond {}-{}".format(a + 1, u + 1, v + 1))

    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    for k, (u, v) in enumerate(bonds):
        for p, q in bonds[k + 1:]:
            if not {u, v} & {p, q} and side(point[u], point[v], point[p]) * side(point[u], point[v], point[q]) < 0 \
                    and side(point[p], point[q], point[u]) * side(point[p], point[q], point[v]) < 0:
                problems.append("bond {}-{} crosses bond {}-{}".format(u + 1, v + 1, p + 1, q + 1))
    return problems


def run_macbook_cases(chemistry, augment, report, sidecar):
    """The four MacBook readings, and toluene with a plain methyl on the same coordinates, through the
    wrapped `_convert_graph_to_smiles` with a 456 x 408 white image whose ink fills MACBOOK_INK_BOX:
    as the PNG itself and resized to the sizes the sidecar recognizes a 456 x 408 image at. Each must
    give the recorded SMILES, a molfile that reads as it with the drawn atoms where upstream puts them
    given the crop's shape, even ring bonds, every bond (ring and group: no stub) 0.8-1.25 times the
    median with no atom on another atom or bond and no crossing (or the crowded warning), and the
    abbreviation_expanded warning naming the label. Without an image, upstream's molfile is
    returned byte for byte (nothing to scale)."""
    import contextlib
    import io

    from rdkit import Chem

    shape, figures = macbook_figures()
    height, width = shape[:2]
    page = page_with_ink(width, height, MACBOOK_INK_BOX)
    first, rest = sidecar.consensus_long_sides(width, height)
    failures = 0
    plain_symbols = ["C" if symbol == "[Me]" else symbol for symbol in figures["me"][2][0]]
    cases = [(key, label, recorded, drawing) for key, (label, recorded, drawing) in figures.items()]
    cases.append(("methyl", None, "Cc1ccccc1", (plain_symbols,) + figures["me"][2][1:]))
    for key, label, recorded, drawing in cases:
        for size in sorted(set(first + rest)):
            image = page if size == max(width, height) else as_sidecar_resizes(page, size, sidecar)
            name = "MacBook figure: toluene {} at {} px".format(
                "with a plain methyl" if label is None else "with the methyl relabelled " + label, size)
            try:
                reading, upstream_crop, upstream_whole, kinds = convert_three_ways(chemistry, augment, sidecar, drawing, image)
                crop = molscribe_crop(augment, image)[1]
                problems, summary = check_converted(reading, upstream_crop, upstream_whole, kinds, drawing,
                                                    recorded, label, sidecar, crop)
                summary = "crop {} x {}, {}".format(crop[1], crop[0], summary)
                if label is not None and not problems:
                    summary += ", bonds {:.2f}-{:.2f} x median".format(*bond_ratio_range(reading[1]))
                elif label is None and whole_layout_problems(reading[1]):
                    problems.append("uneven: " + "; ".join(whole_layout_problems(reading[1])[:3]))
            except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
                problems, summary = ["raised {!r}".format(problem)], None
            failures += 1 if problems else 0
            report("{}  {}: {}".format("FAIL" if problems else "PASS", name, "; ".join(problems) or summary))

    name = "MacBook figure: toluene with a plain methyl, no image (upstream's molfile, nothing scaled)"
    symbols, coords, edges, _ = cases[-1][3]
    with contextlib.redirect_stderr(io.StringIO()):
        reading = chemistry._convert_graph_to_smiles(coords, symbols, edges)
        upstream = chemistry._convert_graph_to_smiles.original(coords, symbols, edges)
    ok = tuple(reading) == tuple(upstream) and Chem.CanonSmiles(reading[0]) == "Cc1ccccc1"
    failures += 0 if ok else 1
    report("{}  {}".format("PASS" if ok else "FAIL", name))
    return failures


def bond_ratio_range(molfile):
    import math
    import statistics

    atoms, bonds = molfile_graph(molfile)
    lengths = [math.dist(atoms[u][1:3], atoms[v][1:3]) for u, v in bonds]
    median = statistics.median(lengths)
    return min(lengths) / median, max(lengths) / median


def drawn_toluene(width, height, origin, bond_px=40, stroke=3):
    """(image, positions in px) of skeletal toluene drawn regular (every bond `bond_px`) on a white
    `width` x `height` RGB image, the ring's left vertex at `origin` and the methyl to its left; the
    atoms in the MacBook fixture's order (0 ipso, 1 methyl, 2-6 round the ring)."""
    import math

    import numpy
    from PIL import Image, ImageDraw

    ox, oy = origin
    centre = (ox + bond_px, oy)
    points = [None] * 7
    for ring_index, k in zip((0, 2, 3, 4, 5, 6), range(6)):
        angle = math.radians(180 - 60 * k)
        points[ring_index] = (centre[0] + bond_px * math.cos(angle), centre[1] - bond_px * math.sin(angle))
    points[1] = (ox - bond_px, oy)
    picture = Image.new("RGB", (width, height), (255, 255, 255))
    pen = ImageDraw.Draw(picture)
    for i, j in ((0, 1), (0, 2), (0, 6), (2, 3), (3, 4), (4, 5), (5, 6)):
        pen.line([points[i], points[j]], fill=(0, 0, 0), width=stroke)
    return numpy.asarray(picture), points


def run_image_shape_cases(chemistry, augment, report, sidecar):
    """Toluene drawn regular on a wide (1200 x 300) and a tall (300 x 1200) white image, off centre; the
    atom positions given as MolScribe predicts them, fractions of its CropWhite crop of the image.
    Through the wrapped `_convert_graph_to_smiles` the ring must stay regular (and the methyl bond as
    long as the ring's), where the whole image's ratio stretches or crushes it."""
    import contextlib
    import io

    from rdkit import Chem

    edges = next(iter(macbook_figures()[1].values()))[2][2]
    failures = 0
    for shape_name, width, height, origin in (("wide 1200x300", 1200, 300, (820, 110)),
                                              ("tall 300x1200", 300, 1200, (90, 840))):
        name = "image shape {}: toluene drawn regular keeps a regular ring".format(shape_name)
        problems = []
        try:
            image, points = drawn_toluene(width, height, origin)
            (top, bottom, left, right), crop = molscribe_crop(augment, image)
            coords = [[(x - left + 5) / crop[1], (y - top + 5) / crop[0]] for x, y in points]
            symbols = ["C"] * 7
            with contextlib.redirect_stderr(io.StringIO()):
                smiles, molfile, ok = chemistry._convert_graph_to_smiles(coords, symbols, edges, image)
                whole = chemistry._convert_graph_to_smiles.original(coords, symbols, edges, image)
            if not ok or Chem.CanonSmiles(smiles) != "Cc1ccccc1":
                problems.append("read {!r} (ok={})".format(smiles, ok))
            elif Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) != "Cc1ccccc1":
                problems.append("the molfile does not read as toluene")
            low, high = bond_ratio_range(molfile)
            if not 0.99 <= low <= high <= 1.01:
                problems.append("bonds {:.3f}-{:.3f} x median".format(low, high))
            whole_low, whole_high = bond_ratio_range(whole[1])
            if whole_high / whole_low < RING_UNEVEN_WHOLE_IMAGE:
                problems.append("the whole image's ratio left it even ({:.2f}): not the bug".format(whole_high / whole_low))
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            problems.append("raised {!r}".format(problem))
        failures += 1 if problems else 0
        report("{}  {}{}".format("FAIL" if problems else "PASS", name, ": " + "; ".join(problems) if problems else
                                 " (bonds {:.3f}-{:.3f} x median; whole image {:.2f}-{:.2f})".format(
                                     low, high, whole_low, whole_high)))
    return failures


def run_crop_failure_cases(chemistry, augment, report, sidecar):
    """An exception while computing the crop box must give MolScribe's own reading (upstream with the
    whole image), with one stderr line for the first failure and none after, and the wrapper must
    use the crop again once the box can be computed."""
    import contextlib
    import io

    shape, figures = macbook_figures()
    page = page_with_ink(shape[1], shape[0], MACBOOK_INK_BOX)
    symbols, coords, edges, _ = figures["me"][2]
    symbols = ["C" if symbol == "[Me]" else symbol for symbol in symbols]
    upstream = chemistry._convert_graph_to_smiles.original
    whole = upstream(coords, symbols, edges, page)
    cropped = upstream(coords, symbols, edges, as_molscribe_predicts(augment, page))
    wrapper = sidecar.make_convert_graph_to_smiles(upstream, sidecar.ExpandedMolecules())
    real_box = sidecar.crop_white_box

    def broken(image, value=sidecar.CROP_WHITE_VALUE):
        raise RuntimeError("forced failure in the crop box")

    def run():
        captured = io.StringIO()
        with contextlib.redirect_stderr(captured):
            result = wrapper(coords, symbols, edges, page)
        return result, [line for line in captured.getvalue().splitlines() if line.strip()]

    problems = []
    try:
        sidecar.crop_white_box = broken
        first, first_lines = run()
        second, second_lines = run()
    except Exception as problem:  # noqa: BLE001 - an escaping exception is the failure under test
        problems.append("raised {!r}".format(problem))
    finally:
        sidecar.crop_white_box = real_box
    if not problems:
        if tuple(first) != tuple(whole) or tuple(second) != tuple(whole):
            problems.append("MolScribe's own reading (the whole image's ratio) was not returned")
        if len(first_lines) != 1 or "crop box not computed" not in first_lines[0]:
            problems.append("expected one stderr line naming the failure, got {}".format(first_lines))
        if second_lines:
            problems.append("logged again: {}".format(second_lines))
        try:
            after, after_lines = run()
            if tuple(after) != tuple(cropped) or after_lines or tuple(cropped) == tuple(whole):
                problems.append("the wrapper did not use the crop once it could be computed")
        except Exception as problem:  # noqa: BLE001
            problems.append("next call raised {!r}".format(problem))
    report("{}  crop failure: MolScribe's own conversion, logged once{}".format(
        "FAIL" if problems else "PASS", ": " + "; ".join(problems) if problems else ""))
    return 1 if problems else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--molscribe-src", required=True, help="MolScribe source tree (holds molscribe/chemistry.py)")
    parser.add_argument("--unpatched", action="store_true", help="run upstream's own expansion (for comparison)")
    args = parser.parse_args()

    from rdkit import RDLogger, rdBase

    RDLogger.DisableLog("rdApp.*")
    sys.dont_write_bytecode = True  # never leave __pycache__ in the app resources
    sys.path.insert(0, SIDECAR_DIR)
    import molscribe_sidecar  # noqa: E402

    chemistry = load_chemistry(os.path.abspath(args.molscribe_src))
    augment, augment_how = load_augment(os.path.abspath(args.molscribe_src))
    print("rdkit {} · MolScribe source {}".format(rdBase.rdkitVersion, os.path.basename(os.path.abspath(args.molscribe_src))))
    if args.unpatched:
        print("UNPATCHED: upstream _expand_functional_group (failures expected)")
    elif not molscribe_sidecar.install_expansion_patch(chemistry):
        print("FAIL  the sidecar did not install its expansion patch")
        return 1

    failures = molscribe_sidecar.run_expansion_cases(chemistry, print)
    failures += run_wedge_cases(chemistry, print, molscribe_sidecar)
    failures += run_graph_cases(chemistry, print, molscribe_sidecar)
    if not args.unpatched:
        failures += run_crop_box_cases(augment, augment_how, print, molscribe_sidecar,
                                       os.path.abspath(args.molscribe_src))
        failures += run_molfile_cases(chemistry, augment, print, molscribe_sidecar)
        failures += run_forced_alternative_case(print, molscribe_sidecar)
        failures += run_layout_sweep(chemistry, print, molscribe_sidecar)
        failures += run_condensed_refusals(chemistry, print, molscribe_sidecar)
        failures += run_windows_cases(chemistry, augment, print, molscribe_sidecar)
        failures += run_macbook_cases(chemistry, augment, print, molscribe_sidecar)
        failures += run_image_shape_cases(chemistry, augment, print, molscribe_sidecar)
        failures += run_crop_failure_cases(chemistry, augment, print, molscribe_sidecar)
    if failures:
        print("{} case(s) failed".format(failures))
        return 1
    print("all cases passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
