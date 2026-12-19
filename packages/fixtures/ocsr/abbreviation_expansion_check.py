"""Check the sidecar's corrected MolScribe abbreviation expansion without a model or torch.

    python -I -B packages/fixtures/ocsr/abbreviation_expansion_check.py --molscribe-src <MolScribe source>

`<MolScribe source>` is an unpacked MolScribe source tree at the pinned commit (the folder holding
`molscribe/chemistry.py`). Only RDKit, numpy and SmilesPE are needed (what chemistry.py imports).
`molscribe/__init__.py` is never run, because it imports torch: a stub `molscribe` package is
registered and `molscribe/chemistry.py` is loaded from the source with importlib.

The check installs the sidecar's patch into that module exactly as the sidecar does, then runs
`EXPANSION_CASES` from the sidecar (SMILES in, canonical isomeric SMILES compared) and the graph
cases below, which go through upstream's own `_convert_graph_to_smiles` (the function the model's
output passes through): a drawing with an abbreviation must give the same canonical SMILES as the
same drawing with the abbreviation written out as atoms. Prints one line per case and exits
non-zero on any failure. Pass `--unpatched` to see upstream's own results instead (expected to fail).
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
# Each case is (name, abbreviated drawing, the same drawing written out). The written-out drawing
# puts the abbreviation's first atom where the abbreviation was, so both graphs are the same
# molecule; the expanded SMILES must match the written-out one exactly.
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
        cases.append((name, graph(atoms, bonds), graph(written, bonds)))
    # (Z)-1-fluoropropene: Me on the same side as F.
    atoms = [("F", 0.1, 0.4), ("C", 0.3, 0.6), ("C", 0.5, 0.6), ("[Me]", 0.7, 0.4)]
    written = [("F", 0.1, 0.4), ("C", 0.3, 0.6), ("C", 0.5, 0.6), ("C", 0.7, 0.4)]
    bonds = [(0, 1, 1), (1, 2, 2), (2, 3, 1)]
    cases.append(("graph: Z alkene, Me", graph(atoms, bonds), graph(written, bonds)))

    # (E)-cinnamaldehyde: Ph ring drawn, CHO abbreviated; written out as C(=O).
    ring = [(0.10, 0.50), (0.15, 0.41), (0.25, 0.41), (0.30, 0.50), (0.25, 0.59), (0.15, 0.59)]
    chain = [(0.40, 0.50), (0.48, 0.41), (0.58, 0.41)]
    atoms = [("C",) + p for p in ring] + [("C",) + chain[0], ("C",) + chain[1], ("[CHO]",) + chain[2]]
    bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1), (3, 6, 1), (6, 7, 2), (7, 8, 1)]
    written_atoms = atoms[:8] + [("C",) + chain[2], ("O", 0.66, 0.50)]
    written_bonds = bonds + [(8, 9, 2)]
    cases.append(("graph: (E)-cinnamaldehyde, CHO", graph(atoms, bonds), graph(written_atoms, written_bonds)))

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
            cases.append((name, graph(atoms, bonds), graph(written, bonds)))

    # Methyl (R)-mandelate with CO2Me abbreviated (condensed formula), hash to OH.
    ring = [(0.20, 0.50), (0.25, 0.41), (0.35, 0.41), (0.40, 0.50), (0.35, 0.59), (0.25, 0.59)]
    atoms = [("C",) + p for p in ring] + [("C", 0.50, 0.50), ("O", 0.50, 0.30), ("[CO2Me]", 0.62, 0.58)]
    bonds = [(0, 1, 2), (1, 2, 1), (2, 3, 2), (3, 4, 1), (4, 5, 2), (5, 0, 1), (3, 6, 1), (6, 7, 6), (6, 8, 1)]
    written_atoms = atoms[:8] + [("C", 0.62, 0.58), ("O", 0.62, 0.72), ("O", 0.72, 0.52), ("C", 0.82, 0.58)]
    written_bonds = bonds + [(8, 9, 2), (8, 10, 1), (10, 11, 1)]
    cases.append(("graph: methyl mandelate, CO2Me, hash to OH",
                  graph(atoms, bonds), graph(written_atoms, written_bonds)))
    return cases


def run_graph_cases(chemistry, report):
    from rdkit import Chem

    failures = 0
    for name, (symbols, coords, edges), (w_symbols, w_coords, w_edges) in graph_cases():
        got, _, ok_got = chemistry._convert_graph_to_smiles(coords, symbols, edges)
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
            report("PASS  {}: {}".format(name, got_key))
        else:
            failures += 1
            report("FAIL  {}: {} (expected {}{})".format(
                name, got_key, want_key, "" if stereo else "; the written-out drawing lost its stereo"))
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
    failures += run_graph_cases(chemistry, print)
    if failures:
        print("{} case(s) failed".format(failures))
        return 1
    print("all cases passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
