import { describe, expect, it } from "vitest";
import { applyPatches, createEmptyDocument, type MoleculeObject } from "@chemdraft/chem-core";

import { nativeSingleBondGraphMetadata } from "../../document-workflow-core/src/index";
import { cdxmlAtomChemistry } from "./abbreviations";
import { exportDocumentToCdxml, openChemDraftPayload } from "./index";

// A bonded "Ar" is aryl and a bonded "Ts" tosyl — never argon or tennessine. The formula and every
// other export already say so; the CDXML visible layer must too, or any CDXML reader gets element 18.

function documentWith(atoms: MoleculeObject["atoms"], bonds: MoleculeObject["bonds"]) {
  const base = createEmptyDocument({ title: "Bonded element labels" });
  const molecule: MoleculeObject = {
    id: "mol_1", type: "molecule", x: 0, y: 0, width: 100, height: 40, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", atoms, bonds, superatoms: [], rGroups: []
  };
  return applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: molecule }]);
}

/** How many atom nodes carry each Element attribute value. */
const elementCounts = (contents: string) => {
  const counts = new Map<string, number>();
  for (const match of contents.matchAll(/<n [^>]*?Element="([^"]*)"[^>]*\/>/g)) {
    counts.set(match[1]!, (counts.get(match[1]!) ?? 0) + 1);
  }
  return counts;
};

describe("CDXML export of element symbols that mean a group on a bond", () => {
  // Typed labels (`labelLiteral`): only those carry the bonded meaning.
  const document = documentWith(
    [
      { id: "ar", element: "Ar", x: 0, y: 0, formalCharge: 0, labelLiteral: true },
      { id: "o1", element: "O", x: 30, y: 0, formalCharge: 0 },
      { id: "ts", element: "Ts", x: 60, y: 0, formalCharge: 0, labelLiteral: true },
      { id: "c1", element: "C", x: 90, y: 0, formalCharge: 0 },
      { id: "lone", element: "Ar", x: 150, y: 0, formalCharge: 0 }
    ],
    [
      { id: "b1", fromAtomId: "ar", toAtomId: "o1", order: "single" },
      { id: "b2", fromAtomId: "ts", toAtomId: "c1", order: "single" }
    ]
  );

  it("writes a bonded Ar or Ts as its label with a warning, never an atomic number", () => {
    const exported = exportDocumentToCdxml(document);
    const counts = elementCounts(exported.contents);
    expect(counts.get("Ar")).toBe(1);
    expect(counts.get("Ts")).toBe(1);
    expect(counts.get("117")).toBeUndefined();
    // Only the unbonded Ar is argon.
    expect(counts.get("18")).toBe(1);
    expect(exported.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: "cdxml.bonded_element_label_exported",
        message: "Atom \"Ar\" on a bond is aryl, not the element Ar; it was exported as the label \"Ar\" rather than an atomic number."
      }),
      expect.objectContaining({ code: "cdxml.bonded_element_label_exported", message: expect.stringContaining("tosyl") })
    ]));
  });

  it("still writes an unbonded Ar as argon", () => {
    const lone = documentWith([{ id: "lone", element: "Ar", x: 0, y: 0, formalCharge: 0, labelLiteral: true }], []);
    const exported = exportDocumentToCdxml(lone);
    expect(elementCounts(exported.contents).get("18")).toBe(1);
    expect(exported.warnings.some((warning) => warning.code === "cdxml.bonded_element_label_exported")).toBe(false);
  });

  it("writes a bonded element from a structure (no typed label) by its atomic number", () => {
    const fromFile = documentWith(
      [{ id: "ac", element: "Ac", x: 0, y: 0, formalCharge: 0 }, { id: "cl", element: "Cl", x: 30, y: 0, formalCharge: 0 }],
      [{ id: "b1", fromAtomId: "ac", toAtomId: "cl", order: "single" }]
    );
    const exported = exportDocumentToCdxml(fromFile);
    expect(elementCounts(exported.contents).get("89")).toBe(1);
    expect(exported.warnings.some((warning) => warning.code === "cdxml.bonded_element_label_exported")).toBe(false);
  });

  it("reads the typed labels back from the visible layer alone, still typed", () => {
    const visibleOnly = exportDocumentToCdxml(document).contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    const reopened = openChemDraftPayload(visibleOnly);
    expect(reopened.source).toBe("external-cdxml");
    const atoms = reopened.document!.pages[0]!.objects
      .filter((object): object is MoleculeObject => object.type === "molecule")
      .flatMap((molecule) => molecule.atoms);
    expect(atoms.map((atom) => atom.element)).toEqual(expect.arrayContaining(["Ar", "O", "Ts", "C"]));
    for (const label of ["Ar", "Ts"]) {
      expect(atoms.find((atom) => atom.element === label && atom.labelLiteral === true), label).toBeDefined();
    }
  });
});

describe("CDXML export of a stored acylium label", () => {
  const acylium = { id: "ac", element: "Ac", x: 0, y: 0, formalCharge: 1, labelLiteral: true, labelAsGroup: true };

  it("writes a lone flagged Ac at +1 as its label and charge, with a warning, and reads the marker back", () => {
    const exported = exportDocumentToCdxml(documentWith([acylium], []));
    const counts = elementCounts(exported.contents);
    expect(counts.get("Ac")).toBe(1);
    expect(counts.get("89")).toBeUndefined();
    expect(exported.contents).toContain('Charge="1"');
    expect(exported.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.typed_group_label_exported",
      message: 'Atom "Ac" with charge +1 is the acylium ion, not the element Ac; it was exported as the label "Ac" rather than an atomic number.'
    }));

    const visibleOnly = exported.contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    for (const contents of [visibleOnly, exported.contents]) {
      const reopened = openChemDraftPayload(contents);
      const atom = reopened.document!.pages[0]!.objects
        .filter((object): object is MoleculeObject => object.type === "molecule")
        .flatMap((molecule) => molecule.atoms)
        .find((candidate) => candidate.id === "ac" || candidate.element === "Ac")!;
      expect(atom).toMatchObject({ element: "Ac", formalCharge: 1, labelLiteral: true, labelAsGroup: true });
    }
  });

  it.each([
    [
      { formalCharge: 2, markCharge: 1 },
      'Atom "Ac" with charge +2 is the acylium ion, not the element Ac; a reader without the embedded payload reads the exported label "Ac" with total charge +2 as actinium.'
    ],
    [
      { formalCharge: 2, markCharge: 0 },
      'Atom "Ac" with charge +2 is acetyl, not the element Ac; a reader without the embedded payload reads the exported label "Ac" with total charge +2 as actinium.'
    ]
  ])("words the warning from a marked label's actual total charge", (charge, message) => {
    const exported = exportDocumentToCdxml(documentWith([{ ...acylium, ...charge }], []));
    expect(exported.warnings).toContainEqual(expect.objectContaining({
      code: "cdxml.typed_group_label_exported",
      message
    }));
    const visibleOnly = exported.contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    const reopened = openChemDraftPayload(visibleOnly).document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(reopened.atoms[0]).toMatchObject({ element: "Ac", formalCharge: 2, labelLiteral: true });
    expect(reopened.atoms[0]!.labelAsGroup).toBeUndefined();
    expect(nativeSingleBondGraphMetadata(reopened.atoms, reopened.bonds)).toMatchObject({ formula: "Ac", totalCharge: 2 });
  });

  it.each([
    ["without the marker", { id: "ac", element: "Ac", x: 0, y: 0, formalCharge: 1, labelLiteral: true }],
    ["without a typed label", { id: "ac", element: "Ac", x: 0, y: 0, formalCharge: 1 }]
  ])("still writes actinium by atomic number %s", (_name, atom) => {
    const exported = exportDocumentToCdxml(documentWith([atom], []));
    expect(elementCounts(exported.contents).get("89")).toBe(1);
    expect(exported.warnings.some((warning) => warning.code === "cdxml.typed_group_label_exported")).toBe(false);
  });

  it("marks a charged text Ac on import, but never an atom with a separate literal label", () => {
    expect(cdxmlAtomChemistry({ Element: "Ac", Charge: "1" })).toMatchObject({
      element: "Ac", formalCharge: 1, labelLiteral: true, labelAsGroup: true
    });
    expect(cdxmlAtomChemistry({ Element: "Ac", Charge: "1" }, "AcO").labelAsGroup).toBeUndefined();
  });

  it("imports an isotopic charged text Ac as actinium and keeps the rest of the file", () => {
    const result = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" Element="Ac" Charge="1" Isotope="227"/><n id="c" p="30 0"/>
    </fragment></page></CDXML>`);
    expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
    const molecule = result.document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.atoms).toHaveLength(2);
    const actinium = molecule.atoms.find((atom) => atom.element === "Ac")!;
    expect(actinium).toMatchObject({ isotope: 227, formalCharge: 1 });
    expect(actinium.labelLiteral).toBeUndefined();
    expect(actinium.labelAsGroup).toBeUndefined();
    expect(molecule.atoms.find((atom) => atom.element === "C")).toBeDefined();
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds)).toMatchObject({ formula: "CH4[227Ac]", totalCharge: 1 });
  });

  it("imports bonded isotopic charged text Ac as actinium, keeping the bond and the other atom", () => {
    const result = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" Element="Ac" Charge="1" Isotope="227"/><n id="b" p="30 0" Element="17"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
    const molecule = result.document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    const actinium = molecule.atoms.find((atom) => atom.element === "Ac")!;
    const chlorine = molecule.atoms.find((atom) => atom.element === "Cl")!;
    expect(molecule.atoms).toHaveLength(2);
    expect(actinium).toMatchObject({ isotope: 227, formalCharge: 1 });
    expect(actinium.labelLiteral).toBeUndefined();
    expect(actinium.labelAsGroup).toBeUndefined();
    expect(molecule.bonds).toEqual([expect.objectContaining({ fromAtomId: actinium.id, toAtomId: chlorine.id, order: "single" })]);
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds)).toMatchObject({ formula: "Cl[227Ac]", totalCharge: 1 });
  });

  it("does not warn that an unbonded Pr stored as a group reads as actinium", () => {
    const exported = exportDocumentToCdxml(documentWith([
      { id: "pr", element: "Pr", x: 0, y: 0, formalCharge: 0, labelLiteral: true, labelAsGroup: true }
    ], []));
    expect(exported.warnings).toContainEqual({
      code: "cdxml.typed_group_label_exported",
      message: 'Atom "Pr" with charge 0 is n-propyl, not the element Pr; it was exported as the label "Pr" rather than an atomic number.',
      sourceObjectId: "mol_1", atomIds: ["pr"]
    });
    expect(exported.warnings.filter((warning) => warning.code === "cdxml.typed_group_label_exported"))
      .toHaveLength(1);
    expect(exported.warnings[0]!.message).not.toContain("actinium");
  });
});

describe("CDXML import reads a node stating an Element and an Isotope as that element", () => {
  // One rule for every node kind: an isotope belongs to an atom, so "227Ac" is actinium-227 and never
  // acetyl, "141Pr" praseodymium-141 and never n-propyl, whether the node is plain or a nickname.
  const node = (form: "text" | "nickname", element: string, isotope: number) => form === "text"
    ? `<n id="a" p="0 0" Element="${element}" Charge="1" Isotope="${isotope}"/>`
    : `<n id="a" p="0 0" NodeType="Nickname" Element="${element}" Charge="1" Isotope="${isotope}"><t><s>${element}</s></t></n>`;

  it.each([
    ["text", "Ac", 227, "Cl[227Ac]"],
    ["nickname", "Ac", 227, "Cl[227Ac]"],
    ["text", "Pr", 141, "Cl[141Pr]"],
    ["nickname", "Pr", 141, "Cl[141Pr]"]
  ] as const)("imports a bonded %s %s with isotope %i as the element, keeping its charge, the bond and the chlorine", (form, element, isotope, formula) => {
    const result = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      ${node(form, element, isotope)}<n id="b" p="30 0" Element="17"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
    const molecule = result.document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.atoms).toHaveLength(2);
    const atom = molecule.atoms.find((candidate) => candidate.element === element)!;
    const chlorine = molecule.atoms.find((candidate) => candidate.element === "Cl")!;
    expect(atom).toMatchObject({ element, isotope, formalCharge: 1 });
    expect(atom.labelLiteral).toBeUndefined();
    expect(atom.labelAsGroup).toBeUndefined();
    expect(chlorine).toMatchObject({ element: "Cl", formalCharge: 0 });
    expect(molecule.bonds).toEqual([expect.objectContaining({ fromAtomId: atom.id, toAtomId: chlorine.id, order: "single" })]);
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds)).toMatchObject({ formula, totalCharge: 1 });
    expect(result.warnings.some((warning) => warning.code === "cdxml.abbreviation_not_expanded")).toBe(false);
    if (form === "nickname") {
      expect(result.warnings).toContainEqual({
        code: "cdxml.isotopic_node_read_as_element", sourceObjectId: "a",
        message: `Node a ("${element}") states the element ${element} with isotope ${isotope}, so it was imported as that element, not as a label or an abbreviation.`
      });
    } else {
      expect(result.warnings.some((warning) => warning.code === "cdxml.isotopic_node_read_as_element")).toBe(false);
    }
  });

  it("does not expand a nickname that states an isotope, and says its drawn group was not expanded", () => {
    const result = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" NodeType="Nickname" Element="Pr" Isotope="141"><t><s>Pr</s></t>
        <fragment id="f"><n id="x1" p="0 0"/><n id="x2" p="10 0"/><n id="x3" p="20 0"/><n id="xp" p="30 0" NodeType="ExternalConnectionPoint"/>
          <b id="y1" B="x1" E="x2"/><b id="y2" B="x2" E="x3"/><b id="y3" B="x3" E="xp"/></fragment></n>
      <n id="b" p="30 0" Element="17"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    const molecule = result.document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.atoms.map((atom) => atom.element).sort()).toEqual(["Cl", "Pr"]);
    expect(molecule.atoms.find((atom) => atom.element === "Pr")).toMatchObject({ isotope: 141 });
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds)).toMatchObject({ formula: "Cl[141Pr]" });
    expect(result.warnings).toContainEqual({
      code: "cdxml.isotopic_node_read_as_element", sourceObjectId: "a",
      message: 'Node a ("Pr") states the element Pr with isotope 141, so it was imported as that element; the group drawn inside it was not expanded.'
    });
  });

  it("keeps a bonded nickname Pr without an isotope as the n-propyl label", () => {
    const result = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" NodeType="Nickname" Element="Pr"><t><s>Pr</s></t></n><n id="b" p="30 0" Element="17"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    const molecule = result.document!.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.atoms.find((atom) => atom.element === "Pr")).toMatchObject({ labelLiteral: true });
  });

  it.each([
    ["Pr", 59, 141],
    ["Ac", 89, 227]
  ] as const)("keeps %s an element after its isotope is cleared and the visible file is reopened", (symbol, atomicNumber, isotope) => {
    // The isotopic node sits inside a nickname group, so its source node is kept for visible export.
    // Clearing the isotope must not let that kept Nickname node come back as the literal label.
    const first = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="g" p="0 0" NodeType="Nickname"><t><s>G</s></t>
        <fragment id="f"><n id="x1" p="0 0" NodeType="Nickname" Element="${atomicNumber}" Isotope="${isotope}"><t><s>${symbol}</s></t></n>
          <n id="xp" p="10 0" NodeType="ExternalConnectionPoint"/><b id="y1" B="x1" E="xp"/></fragment></n>
      <n id="b" p="30 0" Element="17"/><b id="c" B="g" E="b"/>
    </fragment></page></CDXML>`);
    const moleculeOf = (document: NonNullable<typeof first.document>) => document.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    const atomOf = (document: NonNullable<typeof first.document>) =>
      moleculeOf(document).atoms.find((atom) => atom.element === symbol)!;
    expect(first.document, JSON.stringify(first.warnings)).toBeDefined();
    const imported = atomOf(first.document!);
    expect(imported).toMatchObject({ element: symbol, isotope });
    expect(imported.labelLiteral).toBeUndefined();
    expect(imported.labelAsGroup).toBeUndefined();

    const edited = structuredClone(first.document!);
    delete atomOf(edited).isotope;
    const plain = exportDocumentToCdxml(edited).contents.replace(/<objecttag\b[^>]*\/>/g, "");
    expect(plain).not.toContain("org.chemdraft/");
    const reopened = openChemDraftPayload(plain);
    expect(reopened.source).toBe("external-cdxml");
    const atom = atomOf(reopened.document!);
    expect(atom, JSON.stringify(moleculeOf(reopened.document!).atoms)).toBeDefined();
    expect(atom.isotope).toBeUndefined();
    expect(atom.labelLiteral).toBeUndefined();
    expect(atom.labelAsGroup).toBeUndefined();
  });

  it("keeps a plain element node's kind, label text and label position when its isotope is cleared", () => {
    // A plain numeric-element node reads as the same element with or without its isotope, so
    // nothing about its kept source node needs rewriting beyond the Isotope attribute itself.
    const label = `<t p="-3.5 3.9" LabelJustification="Left" LabelAlignment="Left"><s font="3" size="10" face="96">Pr</s></t>`;
    const first = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="g" p="0 0" NodeType="Nickname"><t><s>G</s></t>
        <fragment id="f"><n id="x1" p="0 0" NodeType="Element" Element="59" Isotope="141">${label}</n>
          <n id="xp" p="10 0" NodeType="ExternalConnectionPoint"/><b id="y1" B="x1" E="xp"/></fragment></n>
      <n id="b" p="30 0" Element="17"/><b id="c" B="g" E="b"/>
    </fragment></page></CDXML>`);
    const moleculeOf = (document: NonNullable<typeof first.document>) => document.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    const atomOf = (document: NonNullable<typeof first.document>) =>
      moleculeOf(document).atoms.find((atom) => atom.element === "Pr")!;
    expect(atomOf(first.document!)).toMatchObject({ element: "Pr", isotope: 141 });

    const edited = structuredClone(first.document!);
    delete atomOf(edited).isotope;
    const exported = exportDocumentToCdxml(edited);
    const plain = exported.contents.replace(/<objecttag\b[^>]*\/>/g, "");
    const node = plain.match(/<n\b[^>]*Element="59"[^>]*>[\s\S]*?<\/n>/)?.[0];
    expect(node, plain).toBeDefined();
    expect(node).toContain(`NodeType="Element"`);
    expect(node).not.toContain("Isotope=");
    // Export moves the whole drawing; the label keeps its place relative to its atom, and its format.
    const [atomX, atomY] = node!.match(/^<n\b[^>]*\bp="([^"]*)"/)![1]!.split(" ").map(Number);
    const [labelX, labelY] = node!.match(/<t\b[^>]*\bp="([^"]*)"/)![1]!.split(" ").map(Number);
    expect(labelX! - atomX!).toBeCloseTo(-3.5, 6);
    expect(labelY! - atomY!).toBeCloseTo(3.9, 6);
    expect(node).toContain(`LabelJustification="Left" LabelAlignment="Left"><s font="3" size="10" face="96">Pr</s></t>`);
    expect(exported.warnings.map((warning) => warning.code)).not.toContain("cdxml.abbreviation_expansion_not_written");

    const atom = atomOf(openChemDraftPayload(plain).document!);
    expect(atom).toBeDefined();
    expect(atom.isotope).toBeUndefined();
    expect(atom.labelLiteral).toBeUndefined();
    expect(atom.labelAsGroup).toBeUndefined();
  });

  it("warns that a kept nickname's nested group is not written when its isotope is cleared", () => {
    // Written without its isotope, the nested group would be expanded on the next open and replace
    // the live atom, so it is dropped from the visible file, and export must say so.
    const first = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">
      <n id="g" p="0 0" NodeType="Nickname"><t><s>G</s></t>
        <fragment id="f"><n id="x1" p="0 0" NodeType="Nickname" Element="59" Isotope="141"><t><s>Pr</s></t>
            <fragment id="h"><n id="h1" p="0 0"/><n id="h2" p="10 0"/><n id="h3" p="20 0"/>
              <n id="hp" p="-10 0" NodeType="ExternalConnectionPoint"/>
              <b id="hb1" B="h1" E="h2"/><b id="hb2" B="h2" E="h3"/><b id="hb3" B="hp" E="h1"/></fragment></n>
          <n id="xp" p="10 0" NodeType="ExternalConnectionPoint"/><b id="y1" B="x1" E="xp"/></fragment></n>
      <n id="b" p="30 0" Element="17"/><b id="c" B="g" E="b"/>
    </fragment></page></CDXML>`);
    const moleculeOf = (document: NonNullable<typeof first.document>) => document.pages[0]!.objects
      .find((object): object is MoleculeObject => object.type === "molecule")!;
    const atomOf = (document: NonNullable<typeof first.document>) =>
      moleculeOf(document).atoms.find((atom) => atom.element === "Pr")!;
    expect(atomOf(first.document!)).toMatchObject({ element: "Pr", isotope: 141 });

    const edited = structuredClone(first.document!);
    delete atomOf(edited).isotope;
    const exported = exportDocumentToCdxml(edited);
    expect(exported.warnings.filter((warning) => warning.code === "cdxml.abbreviation_expansion_not_written"))
      .toHaveLength(1);
    const reopened = openChemDraftPayload(exported.contents.replace(/<objecttag\b[^>]*\/>/g, ""));
    const atom = atomOf(reopened.document!);
    expect(atom).toBeDefined();
    expect(atom.isotope).toBeUndefined();
    expect(atom.labelLiteral).toBeUndefined();
  });
});

describe("CDXML import keeps a numeric element an element, and a text label a label", () => {
  const moleculeOf = (contents: string) =>
    openChemDraftPayload(contents).document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;

  it("reads Element=\"89\" bonded to Cl as actinium, never acetyl chloride", () => {
    const molecule = moleculeOf(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" Element="89"/><n id="b" p="30 0" Element="17"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    const actinium = molecule.atoms.find((atom) => atom.element === "Ac")!;
    expect(actinium.labelLiteral).toBeUndefined();
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds).formula).toBe("AcCl");
  });

  it("reads Element=\"18\" bonded to O as argon, and a text Element=\"Ar\" as the aryl label", () => {
    const argon = moleculeOf(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" Element="18"/><n id="b" p="30 0" Element="8"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    expect(nativeSingleBondGraphMetadata(argon.atoms, argon.bonds).formula).toBe("ArHO");
    const aryl = moleculeOf(`<CDXML><page id="1"><fragment id="2">
      <n id="a" p="0 0" Element="Ar"/><n id="b" p="30 0" Element="8"/><b id="c" B="a" E="b"/>
    </fragment></page></CDXML>`);
    expect(aryl.atoms.find((atom) => atom.element === "Ar")?.labelLiteral).toBe(true);
    expect(nativeSingleBondGraphMetadata(aryl.atoms, aryl.bonds).formula).toBe("HO");
  });

  it("round-trips a structure's actinium through CDXML as actinium", () => {
    const fromFile = documentWith(
      [{ id: "ac", element: "Ac", x: 0, y: 0, formalCharge: 0 }, { id: "cl", element: "Cl", x: 30, y: 0, formalCharge: 0 }],
      [{ id: "b1", fromAtomId: "ac", toAtomId: "cl", order: "single" }]
    );
    const visibleOnly = exportDocumentToCdxml(fromFile).contents.replace(/<objecttag Name="org\.chemdraft\/[^>]*\/>/g, "");
    const molecule = moleculeOf(visibleOnly);
    expect(molecule.atoms.find((atom) => atom.element === "Ac")?.labelLiteral).toBeUndefined();
    expect(nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds).formula).toBe("AcCl");
  });
});

describe("CDXML export of a cyano label whose recorded reading differs from its drawn side", () => {
  // SCN on atom a3, bonded to c1 at x = 30. The record says which side its bond came from when it
  // was written; the visible CDXML carries only the drawing.
  const scn = (side: "left" | "right", labelX: number) => documentWith(
    [
      { id: "a3", element: "SCN", x: labelX, y: 0, formalCharge: 0, labelLiteral: true, labelBondSide: { side, atomId: "c1" } },
      { id: "c1", element: "C", x: 30, y: 0, formalCharge: 0 }
    ],
    [{ id: "b1", fromAtomId: "c1", toAtomId: "a3", order: "single" }]
  );
  const turnedWarnings = (document: ReturnType<typeof scn>) =>
    exportDocumentToCdxml(document).warnings.filter((warning) => warning.code === "cdxml.label_bond_side_turned");

  it("states the recorded reading and how the visible layer reads the drawn side", () => {
    // Recorded with its bond on the left (a thiocyanate), drawn with its neighbour on its right.
    const turned = turnedWarnings(scn("left", 0));
    expect(turned).toHaveLength(1);
    expect(turned[0]!.message).toBe('Label "SCN" on atom a3 is recorded as its cyano group (bond on the left), but its bond is drawn on the right, so the visible CDXML reads as the N-bonded isomer, which imports as an unrecognized group (a bare formula). ChemDraft\'s embedded document keeps the recorded reading.');
    // And the other way round: recorded on the right, drawn with its bond on the left.
    const otherWay = turnedWarnings(scn("right", 60));
    expect(otherWay).toHaveLength(1);
    expect(otherWay[0]!.message).toBe('Label "SCN" on atom a3 is recorded as the N-bonded isomer (a bare formula; bond on the right), but its bond is drawn on the left, so the visible CDXML reads as its cyano group. ChemDraft\'s embedded document keeps the recorded reading.');
  });

  it("says nothing when the drawing still shows the side it was written with", () => {
    expect(turnedWarnings(scn("left", 60))).toEqual([]);
    expect(turnedWarnings(scn("right", 0))).toEqual([]);
  });
});
