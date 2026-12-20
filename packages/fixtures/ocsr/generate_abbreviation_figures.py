"""Render the OCSR fixtures that show abbreviations (CHO, CO2Me, Me, OMe) as text labels.

    python -I -B packages/fixtures/ocsr/generate_abbreviation_figures.py [--out DIR] [--check]

The images are ChemDraft's own renderings, drawn here with RDKit's MolDraw2DCairo (RDKit and
Pillow are needed; the OCSR engine venv or any RDKit venv works). Each figure starts from an
"abbreviated" SMILES in which the abbreviation is one `*` atom, written where the group's first
atom stands in the full SMILES so the stereocentre's neighbour order is the same. Before drawing,
the script checks that writing the group back in at that spot gives exactly the expected
structure (RDKit canonical isomeric SMILES) and that the stereo descriptors (RDKit's CIP labeler)
are the ones named. The `*` atom is drawn with the abbreviation as its label, so the image shows
CHO / CO2Me / Me / OMe text, as a journal figure would.

`--check` renders into a temporary folder and only verifies the structures and image sizes, so
the committed PNGs are not rewritten (PNG bytes can differ between RDKit and Cairo versions).
"""

import argparse
import io
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_BYTES = 200 * 1024
WIDTH, HEIGHT = 1000, 640

# id, file, expected SMILES, abbreviated SMILES, [(label markup, SMILES of the group written as
# its first atom followed by branches)], {atom index in expected SMILES: CIP} / {bond: CIP}, title.
# RDKit's PrepareMolForDrawing picks which bond at a stereocentre to wedge or hash; each title says
# what the committed image shows (a hashed bond to the label, a plain bond to OH).
FIGURES = (
    {
        "id": "cinnamaldehyde-cho",
        "image": "cinnamaldehyde-cho.png",
        "name": "(E)-cinnamaldehyde ((2E)-3-phenylprop-2-enal), CHO drawn as a label",
        "expected": "O=C/C=C/c1ccccc1",
        "abbreviated": "*/C=C/c1ccccc1",
        "groups": (("CHO", "C(=O)"),),
        "cip": {"double bonds": ("E",)},
    },
    {
        "id": "methyl-r-mandelate-co2me",
        "image": "methyl-r-mandelate-co2me.png",
        "name": ("methyl (R)-mandelate (methyl (2R)-2-hydroxy-2-phenylacetate), CO2Me drawn as a label, "
                 "hashed bond to CO2Me, plain bond to OH"),
        "expected": "COC(=O)[C@H](O)c1ccccc1",
        "abbreviated": "*[C@H](O)c1ccccc1",
        "groups": (("CO<sub>2</sub>Me", "C(=O)(OC)"),),
        "cip": {"atoms": ("R",)},
    },
    {
        "id": "s-methoxyphenylethanol-me-ome",
        "image": "s-methoxyphenylethanol-me-ome.png",
        "name": ("(S)-1-(4-methoxyphenyl)ethan-1-ol, Me and OMe drawn as labels, hashed bond to Me, "
                 "plain bond to OH"),
        "expected": "C[C@H](O)c1ccc(OC)cc1",
        "abbreviated": "*[C@H](O)c1ccc(*)cc1",
        "groups": (("Me", "C"), ("OMe", "O(C)")),
        "cip": {"atoms": ("S",)},
    },
)


def written_out(abbreviated, groups):
    """The abbreviated SMILES with each '*' replaced, in order, by its group's SMILES."""
    parts = abbreviated.split("*")
    if len(parts) != len(groups) + 1:
        raise SystemExit("{!r} has {} '*' atoms for {} groups".format(abbreviated, len(parts) - 1, len(groups)))
    text = parts[0]
    for (_, group_smiles), rest in zip(groups, parts[1:]):
        text += group_smiles + rest
    return text


def cip_labels(smiles):
    from rdkit import Chem
    from rdkit.Chem import rdCIPLabeler

    molecule = Chem.MolFromSmiles(smiles)
    rdCIPLabeler.AssignCIPLabels(molecule)
    atoms = tuple(atom.GetProp("_CIPCode") for atom in molecule.GetAtoms() if atom.HasProp("_CIPCode"))
    bonds = tuple(bond.GetProp("_CIPCode") for bond in molecule.GetBonds() if bond.HasProp("_CIPCode"))
    return {"atoms": atoms, "double bonds": bonds}


def verify(figure):
    from rdkit import Chem

    expected = Chem.CanonSmiles(figure["expected"])
    rebuilt = Chem.CanonSmiles(written_out(figure["abbreviated"], figure["groups"]))
    if rebuilt != expected:
        raise SystemExit("{}: writing the groups back gives {}, not {}".format(figure["id"], rebuilt, expected))
    labels = cip_labels(expected)
    for kind, wanted in figure["cip"].items():
        if labels[kind] != wanted:
            raise SystemExit("{}: CIP {} are {}, expected {}".format(figure["id"], kind, labels[kind], wanted))
    return expected


def render(figure):
    from rdkit import Chem
    from rdkit.Chem import rdDepictor
    from rdkit.Chem.Draw import rdMolDraw2D

    molecule = Chem.MolFromSmiles(figure["abbreviated"])
    dummies = [atom for atom in molecule.GetAtoms() if atom.GetAtomicNum() == 0]
    for atom, (label, _) in zip(dummies, figure["groups"]):
        atom.SetProp("atomLabel", label)
    rdDepictor.SetPreferCoordGen(True)
    rdDepictor.Compute2DCoords(molecule)
    drawer = rdMolDraw2D.MolDraw2DCairo(WIDTH, HEIGHT)
    options = drawer.drawOptions()
    options.useBWAtomPalette()
    options.bondLineWidth = 3
    options.minFontSize = 30
    options.maxFontSize = 44
    options.padding = 0.12
    options.clearBackground = True
    prepared = rdMolDraw2D.PrepareMolForDrawing(molecule, kekulize=True, wedgeBonds=True)
    drawer.DrawMolecule(prepared)
    drawer.FinishDrawing()
    return drawer.GetDrawingText()


def as_gray_png(data):
    """Store the rendering as 8-bit gray (smaller, and no colour is used)."""
    from PIL import Image

    with Image.open(io.BytesIO(data)) as image:
        gray = image.convert("L")
    out = io.BytesIO()
    gray.save(out, "PNG", optimize=True)
    return out.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default=HERE, help="folder to write the PNGs to (default: next to this script)")
    parser.add_argument("--check", action="store_true", help="verify and render into a temporary folder only")
    args = parser.parse_args()

    from rdkit import RDLogger, rdBase

    RDLogger.DisableLog("rdApp.*")
    print("rdkit {}".format(rdBase.rdkitVersion))
    with tempfile.TemporaryDirectory() as scratch:
        out = scratch if args.check else os.path.abspath(args.out)
        for figure in FIGURES:
            expected = verify(figure)
            data = as_gray_png(render(figure))
            if len(data) >= MAX_BYTES:
                raise SystemExit("{}: {} bytes, over the {} byte limit".format(figure["id"], len(data), MAX_BYTES))
            path = os.path.join(out, figure["image"])
            with open(path, "wb") as handle:
                handle.write(data)
            print("{}  {}  {} bytes  expected {}".format(
                "checked" if args.check else "wrote", figure["image"], len(data), expected))
    return 0


if __name__ == "__main__":
    sys.exit(main())
