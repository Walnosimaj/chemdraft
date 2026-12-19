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
R-group label) must return upstream's molfile unchanged unless the sidecar's anisotropy correction
applies (these drawings are well proportioned, so it must not).

The MacBook cases rebuild four real-engine readings (toluene with the methyl relabelled Me, Ph, OMe,
Boc; `toluene-relabelled-macbook.json`), whose MolScribe coordinates are stretched about 1.8 times
in y, through the wrapped `_convert_graph_to_smiles` with MolScribe's own image ratio: each must give
the recorded SMILES, a molfile that reads as it, the correction applied (drawn atoms keep x, y scaled
by one factor), every bond (ring and group) 0.8-1.25 times the median with no atom on another atom
or bond and no crossing (or the crowded warning), and the abbreviation_expanded warning naming the
label. Toluene with a plain methyl drawn well proportioned must keep MolScribe's molfile byte for
byte; drawn with the MacBook's stretched coordinates it must get the correction (coordinates only).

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
# upstream's: no abbreviation, or only an R-group label, which is not expanded; every drawing here is
# well proportioned, so the sidecar's anisotropy correction must not apply). Every case checks that RDKit reads the molfile as exactly the
# returned SMILES (canonical isomeric, stereo included), and `stereo` names what that SMILES must
# hold: "E/Z", "@" or both, or None.
def molfile_cases():
    cases = []
    by_name = {name: drawing for name, drawing, _, _, _ in graph_cases()}
    # The cinnamaldehyde figure is 1000 x 640; MolScribe scales coordinates by the image's shape.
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


def run_molfile_cases(chemistry, report, sidecar):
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
                upstream_smiles, upstream_molfile, upstream_ok = upstream_convert(*args)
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
    bond length is the median of the bonds between drawn atoms in `molfile` (after any anisotropy
    correction)."""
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


# Real-engine readings from a MacBook (toluene with the methyl relabelled), in toluene-relabelled-macbook.json.
MACBOOK_FIXTURE = os.path.join(HERE, "toluene-relabelled-macbook.json")
MACBOOK_BOND_CODES = {"single": 1, "double": 2}


def macbook_figures():
    """(image shape as MolScribe sees it, {key: (label, SMILES, drawing)}) from MACBOOK_FIXTURE."""
    import json

    with open(MACBOOK_FIXTURE, encoding="utf-8") as handle:
        fixture = json.load(handle)
    width, height = fixture["imagePx"]
    bonds = [(i, j, MACBOOK_BOND_CODES[kind]) for i, j, kind in fixture["bonds"]]
    figures = {}
    for key, figure in fixture["figures"].items():
        figures[key] = (figure["label"], figure["smiles"], graph([tuple(atom) for atom in figure["atoms"]], bonds))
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


def bond_ratio_range(molfile):
    import math
    import statistics

    atoms, bonds = molfile_graph(molfile)
    lengths = [math.dist(atoms[u][1:3], atoms[v][1:3]) for u, v in bonds]
    median = statistics.median(lengths)
    return min(lengths) / median, max(lengths) / median


def y_factor(molfile, upstream_molfile, drawn):
    """The one factor the drawn atoms' y (relative to the first) was scaled by from upstream's molfile
    to `molfile`, with x unchanged; None when x moved or no single factor fits. `drawn` lists the
    drawn atoms' upstream indices; in `molfile` they come first, in that order."""
    points = molfile_points(molfile)
    upstream = molfile_points(upstream_molfile)
    (x0, y0), (u0, v0) = points[0], upstream[drawn[0]]
    factors = []
    for here, index in enumerate(drawn):
        (x, y), (u, v) = points[here], upstream[index]
        if abs((x - x0) - (u - u0)) > 2e-4:
            return None
        if abs(v - v0) > 0.5:
            factors.append((y - y0) / (v - v0))
    if not factors or max(factors) - min(factors) > 1e-3:
        return None
    return sum(factors) / len(factors)


def run_macbook_cases(chemistry, report, sidecar):
    """The four MacBook readings, and toluene with a plain methyl drawn stretched and well proportioned."""
    import contextlib
    import io
    import math

    import numpy
    from rdkit import Chem

    shape, figures = macbook_figures()
    image = numpy.zeros(shape)
    convert = chemistry._convert_graph_to_smiles
    recorder = getattr(chemistry._expand_functional_group, "dropped_stereo", None) or sidecar.DroppedStereoMarks()

    def converted(drawing):
        symbols, coords, edges = drawing
        captured = io.StringIO()
        with contextlib.redirect_stderr(captured):
            with recorder.collect() as kinds:
                reading = convert(coords, symbols, edges, image)
            upstream = convert.original(coords, symbols, edges, image)
        return reading, upstream, kinds

    failures = 0
    for key, (label, recorded, drawing) in figures.items():
        name = "MacBook figure: toluene with the methyl relabelled {}".format(label)
        problems = []
        try:
            (smiles, molfile, ok), upstream, kinds = converted(drawing)
            if not ok or smiles != recorded:
                problems.append("read {!r} (ok={}), recorded {}".format(smiles, ok, recorded))
            else:
                parsed = Chem.MolFromMolBlock(molfile)
                if parsed is None or Chem.MolToSmiles(parsed) != Chem.CanonSmiles(recorded):
                    problems.append("the molfile does not read as {}".format(recorded))
                symbols = drawing[0]
                labels = [index for index, symbol in enumerate(symbols) if symbol.startswith("[")]
                drawn = [index for index in range(len(symbols)) if index not in labels]
                factor = y_factor(molfile, upstream[1], drawn)
                if factor is None or not 0.45 < factor < 0.65:
                    problems.append("the stretch was not corrected (y factor {})".format(factor))
                layout = whole_layout_problems(molfile)
                if layout and sidecar.LAYOUT_CROWDED_KIND not in kinds:
                    problems.append("uneven or crowded without the warning: " + "; ".join(layout[:4]))
                warnings = sidecar.map_warnings({sidecar.EXPANDED_LABELS_KEY: list(kinds.labels),
                                                 sidecar.DROPPED_STEREO_KEY: list(kinds)})
                if not warnings or warnings[0]["code"] != "abbreviation_expanded" \
                        or ": {}.".format(label) not in warnings[0]["message"]:
                    problems.append("no abbreviation_expanded warning naming {}: {}".format(label, warnings))
                low, high = bond_ratio_range(molfile)
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            problems.append("raised {!r}".format(problem))
        failures += 1 if problems else 0
        report("{}  {}: {}".format("FAIL" if problems else "PASS", name, "; ".join(problems) if problems else
                                   "{}, y x {:.3f}, bonds {:.2f}-{:.2f} x median".format(smiles, factor, low, high)))

    # Toluene with a plain methyl ("C", no abbreviation): on the MacBook's stretched coordinates the
    # correction applies (coordinates only: every other molfile line is upstream's); drawn well
    # proportioned, MolScribe's molfile is returned byte for byte.
    symbols, coords, edges = figures["me"][2]
    plain = ["C" if symbol == "[Me]" else symbol for symbol in symbols]
    width_over_height = shape[1] / shape[0]
    centre, radius = (0.70, 0.50), 0.18
    regular = [None] * 7
    for ring_index, k in zip((0, 2, 3, 4, 5, 6), range(6)):  # atom 0 on the left, then round the ring
        angle = math.radians(180 - 60 * k)
        regular[ring_index] = [(centre[0] * width_over_height + radius * math.cos(angle)) / width_over_height,
                               centre[1] - radius * math.sin(angle)]
    regular[1] = [(centre[0] * width_over_height - 2 * radius) / width_over_height, centre[1]]
    for name, drawing, expect in (
            ("toluene with a plain methyl, the MacBook's stretched coordinates (corrected, coordinates only)",
             (plain, coords, edges), "corrected"),
            ("toluene with a plain methyl, well proportioned (MolScribe's molfile kept)",
             (plain, regular, edges), "upstream")):
        problems = []
        try:
            (smiles, molfile, ok), upstream, kinds = converted(drawing)
            if not ok or Chem.CanonSmiles(smiles) != "Cc1ccccc1":
                problems.append("read {!r} (ok={})".format(smiles, ok))
            elif Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) != "Cc1ccccc1":
                problems.append("the molfile is not toluene")
            if kinds.labels or list(kinds):
                problems.append("warnings recorded: {} {}".format(list(kinds), kinds.labels))
            if expect == "upstream" and (smiles, molfile) != tuple(upstream[:2]):
                problems.append("not MolScribe's molfile")
            if expect == "corrected":
                lines, upstream_lines = molfile.splitlines(), upstream[1].splitlines()
                if len(lines) != len(upstream_lines) or any(
                        line[30:] != other[30:] if 4 <= k < 11 else line != other
                        for k, (line, other) in enumerate(zip(lines, upstream_lines))):
                    problems.append("more than the coordinates changed")
                factor = y_factor(molfile, upstream[1], list(range(7)))
                if factor is None or not 0.45 < factor < 0.65:
                    problems.append("the stretch was not corrected (y factor {})".format(factor))
                if whole_layout_problems(molfile):
                    problems.append("uneven: " + "; ".join(whole_layout_problems(molfile)[:3]))
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            problems.append("raised {!r}".format(problem))
        failures += 1 if problems else 0
        report("{}  {}{}".format("FAIL" if problems else "PASS", name, ": " + "; ".join(problems) if problems else ""))
    return failures


def toluene_in_image(width, height, stretch=1.0):
    """(symbols, coords, edges, image) for toluene (the MacBook fixture's atom order, a plain methyl) as
    MolScribe's decoder would hand it over for a `width` x `height` image: coordinates are fractions of
    the image, drawn so that after upstream's own scaling of x by width / height the ring is regular
    (every bond one length, 120 degrees), with y then multiplied by `stretch`."""
    import math

    import numpy

    edges = next(iter(macbook_figures()[1].values()))[2][2]
    ratio = width / height
    centre_y, radius = 0.5, 0.06
    centre_x = 0.5 * ratio  # in upstream's scaled units
    points = [None] * 7
    for ring_index, k in zip((0, 2, 3, 4, 5, 6), range(6)):  # atom 0 on the left, then round the ring
        angle = math.radians(180 - 60 * k)
        points[ring_index] = [(centre_x + radius * math.cos(angle)) / ratio,
                              centre_y - stretch * radius * math.sin(angle)]
    points[1] = [(centre_x - 2 * radius) / ratio, centre_y]
    return ["C"] * 7, points, edges, numpy.zeros((height, width, 3))


def run_image_shape_cases(chemistry, report, sidecar):
    """Toluene in a wide (900 x 300) and a tall (300 x 900) image, through the wrapped upstream
    `_convert_graph_to_smiles` with the image: drawn in proportion after MolScribe's x scaling it is
    returned as MolScribe wrote it; stretched 1.8 times in y it is corrected to even bond lengths and
    still reads as toluene."""
    import contextlib
    import io

    from rdkit import Chem

    convert = chemistry._convert_graph_to_smiles
    failures = 0
    for shape_name, width, height in (("wide 900x300", 900, 300), ("tall 300x900", 300, 900)):
        for drawn, stretch in (("in proportion", 1.0), ("stretched 1.8x in y", 1.8)):
            name = "image shape {}, toluene {}".format(shape_name, drawn)
            problems = []
            try:
                symbols, coords, edges, image = toluene_in_image(width, height, stretch)
                with contextlib.redirect_stderr(io.StringIO()):
                    smiles, molfile, ok = convert(coords, symbols, edges, image)
                    upstream = convert.original(coords, symbols, edges, image)
                if not ok or Chem.CanonSmiles(smiles) != "Cc1ccccc1":
                    problems.append("read {!r} (ok={})".format(smiles, ok))
                elif Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) != "Cc1ccccc1":
                    problems.append("the molfile does not read as toluene")
                if stretch == 1.0:
                    if (smiles, molfile) != tuple(upstream[:2]):
                        problems.append("corrected, but it was in proportion (not MolScribe's molfile)")
                else:
                    if molfile == upstream[1]:
                        problems.append("not corrected")
                    else:
                        factor = y_factor(molfile, upstream[1], list(range(7)))
                        if factor is None or not abs(factor * stretch - 1) < 0.02:
                            problems.append("the stretch was not undone (y factor {})".format(factor))
                        low, high = bond_ratio_range(molfile)
                        if not 0.97 <= low <= high <= 1.03:
                            problems.append("bonds {:.2f}-{:.2f} x median".format(low, high))
                        if smiles != upstream[0]:
                            problems.append("SMILES changed from {}".format(upstream[0]))
            except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
                problems.append("raised {!r}".format(problem))
            failures += 1 if problems else 0
            report("{}  {}{}".format("FAIL" if problems else "PASS", name, ": " + "; ".join(problems) if problems else ""))
    return failures


def run_correction_failure_cases(chemistry, report, sidecar):
    """An exception in the coordinate correction's conversion or check must return the plain reading
    unchanged, with one stderr line, and leave the wrapper working for the next call."""
    import contextlib
    import io

    symbols, coords, edges, image = toluene_in_image(900, 300, 1.8)
    plain = chemistry._convert_graph_to_smiles.original(coords, symbols, edges, image)
    calls = []
    faulty = [True]

    def second_call_raises(coords, symbols, edges, image=None, debug=False):
        calls.append(coords)
        if faulty[0] and len(calls) % 2 == 0:
            raise RuntimeError("forced failure in the corrected conversion")
        return chemistry._convert_graph_to_smiles.original(coords, symbols, edges, image, debug)

    def run(wrapper):
        captured = io.StringIO()
        with contextlib.redirect_stderr(captured):
            result = wrapper(coords, symbols, edges, image)
        return result, [line for line in captured.getvalue().splitlines() if line.strip()]

    failures = 0
    original_check = sidecar.rdkit_canonical_smiles
    for name, patched in (("the corrected conversion raises", False), ("the correction's check raises", True)):
        problems = []
        wrapper = sidecar.make_convert_graph_to_smiles(
            second_call_raises if not patched else chemistry._convert_graph_to_smiles.original,
            sidecar.ExpandedMolecules())
        try:
            if patched:
                def broken(_smiles):
                    raise RuntimeError("forced failure in the correction's check")

                sidecar.rdkit_canonical_smiles = broken
            result, lines = run(wrapper)
            if tuple(result) != tuple(plain):
                problems.append("the plain reading was not returned unchanged")
            if len(lines) != 1 or "coordinate correction failed" not in lines[0]:
                problems.append("expected one stderr line naming the failure, got {}".format(lines))
        except Exception as problem:  # noqa: BLE001 - an escaping exception is the failure under test
            problems.append("raised {!r}".format(problem))
        finally:
            sidecar.rdkit_canonical_smiles = original_check
        if not problems:  # without the fault the same wrapper corrects again
            faulty[0] = False
            try:
                result, lines = run(wrapper)
                if tuple(result) == tuple(plain) or lines:
                    problems.append("the wrapper did not correct the next drawing")
            except Exception as problem:  # noqa: BLE001
                problems.append("next call raised {!r}".format(problem))
        failures += 1 if problems else 0
        report("{}  correction failure: {}{}".format("FAIL" if problems else "PASS", name,
                                                     ": " + "; ".join(problems) if problems else ""))
    return failures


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
        failures += run_molfile_cases(chemistry, print, molscribe_sidecar)
        failures += run_forced_alternative_case(print, molscribe_sidecar)
        failures += run_layout_sweep(chemistry, print, molscribe_sidecar)
        failures += run_condensed_refusals(chemistry, print, molscribe_sidecar)
        failures += run_macbook_cases(chemistry, print, molscribe_sidecar)
        failures += run_image_shape_cases(chemistry, print, molscribe_sidecar)
        failures += run_correction_failure_cases(chemistry, print, molscribe_sidecar)
    if failures:
        print("{} case(s) failed".format(failures))
        return 1
    print("all cases passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
