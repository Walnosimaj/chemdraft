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
exactly the returned SMILES (stereo included), with no '*' atom left for the expanded label and
every drawn atom on the line upstream wrote for it; a reading without one (or with only an R-group
label) must return upstream's molfile byte for byte.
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
# every drawn atom on the line upstream wrote for it, each group's first atom where its label was)
# or "upstream" (the molfile byte-identical to upstream's: no abbreviation, or only an R-group
# label, which is not expanded). Every case checks that RDKit reads the molfile as exactly the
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
    for name, (symbols, coords, edges), image_shape, expect, stereo in molfile_cases():
        try:
            args = (coords, symbols, edges) + (() if image_shape is None else (numpy.zeros(image_shape),))
            captured = io.StringIO()
            with contextlib.redirect_stderr(captured):
                smiles, molfile, ok = convert(*args)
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
                    # Each group's first atom, in the order the labels were expanded, is where its label was.
                    firsts = [atoms[len(drawn):][k][1] for k in range(len(atoms) - len(drawn))]
                    for index in expanded_labels:
                        if upstream_atoms[index][1] not in firsts:
                            problems.append("no expanded atom stands where label {} was".format(symbols[index]))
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
    if failures:
        print("{} case(s) failed".format(failures))
        return 1
    print("all cases passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
