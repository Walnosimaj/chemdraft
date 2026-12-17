import { describe, expect, it } from "vitest";
import type { DocumentPage, MoleculeObject } from "@chemdraft/chem-core";
import { nativeRadicalPlacementPointForAtom } from "@chemdraft/layout-engine";
import {
  ELECTRON_MARK_ADDED_CODE,
  ELECTRON_MARK_UNATTACHED_CODE,
  MAX_DRAWN_RADICAL_MARKS_PER_ATOM,
  resolveElectronMarkOwners,
  resolveElectronMarkOwnersInDocument
} from "../src";
import {
  electronMarkResolutionCases,
  electronMarkResolutionUndrawnCases,
  electronMarkResolutionUndrawnChargeRadicalCases,
  quietResolutionDocument,
  resolutionDocumentOf,
  type ElectronMarkResolutionCase
} from "../test/electronMarkResolutionFixtures";

const molecules = (page: DocumentPage) =>
  page.objects.filter((object): object is MoleculeObject => object.type === "molecule");

const storedAtomFields = (page: DocumentPage) => molecules(page).map(molecule => ({
  id: molecule.id,
  atoms: molecule.atoms.map(atom => ({
    id: atom.id, formalCharge: atom.formalCharge, markCharge: atom.markCharge, markRadicals: atom.markRadicals
  }))
}));

describe("resolveElectronMarkOwners", () => {
  it("names its warning codes", () => {
    expect(ELECTRON_MARK_UNATTACHED_CODE).toBe("document.electron_mark_unattached");
    expect(ELECTRON_MARK_ADDED_CODE).toBe("document.electron_mark_added");
  });

  /** Every per-case assertion but the second resolution's warnings; returns both resolutions. */
  const resolveAndCheck = (fixture: ElectronMarkResolutionCase) => {
    const { page, options, expected } = fixture;
    const atomsBefore = structuredClone(storedAtomFields(page));
    const moleculesBefore = molecules(page);
    const objectsBefore = [...page.objects];

    const result = resolveElectronMarkOwners(page, options);

    expect(result.marks).toEqual(expected.marks.map(({ installed: _installed, ...entry }) => entry));
    expect(result.warnings).toEqual(expected.warnings);
    expect(result.warnings.map(warning => warning.message)).toEqual(expected.warnings.map(warning => warning.message));

    for (const entry of expected.marks) {
      const input = objectsBefore.find(object => object.id === entry.markId);
      const output = result.page.objects.find(object => object.id === entry.markId);
      if (entry.installed === "same") {
        expect(output).toBe(input);
      } else {
        expect(output).toEqual(entry.installed);
        expect(output).not.toBe(input);
      }
      if (entry.outcome === "added") expect(input).toBeUndefined();
    }
    // Objects the result does not list are kept by reference.
    const listed = new Set(expected.marks.map(entry => entry.markId));
    for (const object of objectsBefore) {
      if (!listed.has(object.id)) expect(result.page.objects).toContain(object);
    }

    // Resolution changes records, never chemistry.
    expect(page.objects).toEqual(objectsBefore);
    const moleculesAfter = molecules(result.page);
    expect(moleculesAfter).toHaveLength(moleculesBefore.length);
    moleculesAfter.forEach((molecule, index) => expect(molecule).toBe(moleculesBefore[index]));
    expect(storedAtomFields(result.page)).toEqual(atomsBefore);

    // A resolved page is its own resolution.
    const again = resolveElectronMarkOwners(result.page, options);
    expect(again.page).toBe(result.page);
    return { result, again };
  };

  for (const fixture of electronMarkResolutionCases()) {
    it(`resolves ${fixture.id}`, () => {
      const { again } = resolveAndCheck(fixture);
      expect(again.warnings).toEqual([]);
    });
  }

  // The stored charge stays unshown, so a second resolution reports it again and draws nothing.
  for (const fixture of electronMarkResolutionUndrawnCases()) {
    it(`resolves ${fixture.id}`, () => {
      const { result, again } = resolveAndCheck(fixture);
      expect(result.page.objects.map(object => object.id)).toEqual(fixture.page.objects.map(object => object.id));
      expect(again.warnings).toEqual(fixture.expected.warnings);
    });
  }

  // The stored charge stays unshown but the stored radical is drawn: a second resolution reports
  // only the charge, and the radical dot is on the page.
  for (const fixture of electronMarkResolutionUndrawnChargeRadicalCases()) {
    it(`resolves ${fixture.id}`, () => {
      const { result, again } = resolveAndCheck(fixture);
      const radical = result.page.objects.find(object => object.id === "A_o_radical_1");
      expect(radical).toMatchObject({ type: "electron-mark", markKind: "radical-dot" });
      expect(result.warnings.map(warning => warning.message)).toContain(
        "ChemDraft document: a radical dot was drawn on O (atom \"o\" of molecule \"A\"): " +
        "the saved chemistry gives it an unpaired electron that no mark showed. The molecule keeps its saved chemistry."
      );
      expect(again.warnings).toEqual(fixture.expected.warnings.filter(warning => warning.code === ELECTRON_MARK_UNATTACHED_CODE));
    });
  }

  it("places a drawn mark on its atom when no slot is free", () => {
    const fixture = electronMarkResolutionCases().find(candidate => candidate.id === "placement-fallback")!;
    const { page } = fixture;
    const host = molecules(page)[0]!;
    // The case reaches the fallback: placement finds no slot on this page.
    expect(nativeRadicalPlacementPointForAtom(host, "r", page.objects, page.width, page.height)).toBeUndefined();
    const drawn = resolveElectronMarkOwners(page).page.objects.find(object => object.id === "R_r_radical_1");
    expect(drawn && { x: drawn.x + drawn.width / 2, y: drawn.y + drawn.height / 2 }).toEqual({ x: 20, y: 20 });
  });

  const withRadicals = (markRadicals: number): DocumentPage => {
    const { page } = electronMarkResolutionCases().find(candidate => candidate.id === "added-radical")!;
    return {
      ...page,
      objects: page.objects.map(object => object.type === "molecule"
        ? { ...object, atoms: object.atoms.map(atom => atom.id === "c" ? { ...atom, markRadicals } : atom) }
        : object)
    };
  };
  const radicalMarks = (page: DocumentPage) =>
    page.objects.filter(object => object.type === "electron-mark" && object.markKind === "radical-dot");

  it("draws at most four radical marks per atom and reports the rest once", () => {
    const page = withRadicals(1_000_000_000);
    const result = resolveElectronMarkOwners(page);
    expect(radicalMarks(result.page)).toHaveLength(MAX_DRAWN_RADICAL_MARKS_PER_ATOM);
    const skipped = result.warnings.filter(warning => warning.code === ELECTRON_MARK_UNATTACHED_CODE);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.message).toContain("atom \"c\" of molecule \"A\"");
    expect(skipped[0]!.message).toContain("has 1000000000 unpaired electrons saved but only 4 radical marks: the other 999999996 are not drawn");
    expect(skipped[0]!.message).toContain("The molecule keeps its saved chemistry.");
    expect(storedAtomFields(result.page)).toEqual(storedAtomFields(page));
  });

  it("resolving a capped page again adds no mark and changes nothing", () => {
    for (const count of [5, 1_000_000_000]) {
      const first = resolveElectronMarkOwners(withRadicals(count));
      const marksBefore = radicalMarks(first.page);
      const objectsBefore = [...first.page.objects];
      const again = resolveElectronMarkOwners(first.page);
      expect(marksBefore).toHaveLength(MAX_DRAWN_RADICAL_MARKS_PER_ATOM);
      expect(radicalMarks(again.page)).toEqual(marksBefore);
      expect(again.page.objects).toEqual(objectsBefore);
      expect(storedAtomFields(again.page)).toEqual(storedAtomFields(first.page));
      expect(again.warnings.filter(warning => warning.code === ELECTRON_MARK_UNATTACHED_CODE)).toHaveLength(1);
    }
  });

  it("counts existing radical marks toward the cap", () => {
    const two = resolveElectronMarkOwners(withRadicals(2)).page;
    const page: DocumentPage = {
      ...two,
      objects: two.objects.map(object => object.type === "molecule"
        ? { ...object, atoms: object.atoms.map(atom => atom.id === "c" ? { ...atom, markRadicals: 6 } : atom) }
        : object)
    };
    const result = resolveElectronMarkOwners(page);
    expect(radicalMarks(result.page)).toHaveLength(MAX_DRAWN_RADICAL_MARKS_PER_ATOM);
    const skipped = result.warnings.filter(warning => warning.code === ELECTRON_MARK_UNATTACHED_CODE);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.message).toContain("has 6 unpaired electrons saved but only 4 radical marks: the other 2 are not drawn");
  });

  it("holds the cap on a second pass for huge, negative and fractional saved values", () => {
    for (const count of [2 ** 54, Number.MAX_SAFE_INTEGER + 2, -3, 2.5, 0.5]) {
      const first = resolveElectronMarkOwners(withRadicals(count));
      const again = resolveElectronMarkOwners(first.page);
      expect(radicalMarks(again.page)).toEqual(radicalMarks(first.page));
      expect(radicalMarks(again.page).length).toBeLessThanOrEqual(MAX_DRAWN_RADICAL_MARKS_PER_ATOM);
      expect(again.page.objects).toEqual(first.page.objects);
      expect(storedAtomFields(again.page)).toEqual(storedAtomFields(withRadicals(count)));
      expect(again.warnings.filter(warning => warning.code === ELECTRON_MARK_ADDED_CODE)).toHaveLength(0);
    }
    expect(radicalMarks(resolveElectronMarkOwners(withRadicals(2 ** 54)).page)).toHaveLength(4);
    expect(resolveElectronMarkOwners(withRadicals(-3)).warnings).toEqual([]);
  });

  it("states the marks an atom has when 8 are saved and 6 already exist", () => {
    const four = resolveElectronMarkOwners(withRadicals(4)).page;
    const extra = radicalMarks(four).slice(0, 2).map((mark, index) => ({ ...mark, id: `extra_${index}` }));
    const page: DocumentPage = {
      ...four,
      objects: [...four.objects.map(object => object.type === "molecule"
        ? { ...object, atoms: object.atoms.map(atom => atom.id === "c" ? { ...atom, markRadicals: 8 } : atom) }
        : object), ...extra]
    };
    expect(radicalMarks(page)).toHaveLength(6);
    const result = resolveElectronMarkOwners(page);
    expect(radicalMarks(result.page)).toHaveLength(6);
    expect(result.warnings.map(warning => warning.message)).toEqual([
      expect.stringContaining("has 8 unpaired electrons saved but only 6 radical marks: the other 2 are not drawn")
    ]);
  });

  it("leaves small radical counts unchanged", () => {
    for (const count of [1, 2, 3, 4]) {
      const result = resolveElectronMarkOwners(withRadicals(count));
      expect(radicalMarks(result.page)).toHaveLength(count);
      expect(result.warnings.filter(warning => warning.code === ELECTRON_MARK_UNATTACHED_CODE)).toHaveLength(0);
    }
  });

  it("leaves an all-unsupported page by reference", () => {
    const fixture = electronMarkResolutionCases().find(candidate => candidate.id === "unsupported")!;
    expect(resolveElectronMarkOwners(fixture.page).page).toBe(fixture.page);
  });

  it("draws nothing and resolves only the listed marks when asked", () => {
    const fixture = electronMarkResolutionCases().find(candidate => candidate.id === "listed-only")!;
    const result = resolveElectronMarkOwners(fixture.page, fixture.options);
    expect(result.page.objects.map(object => object.id)).toEqual(fixture.page.objects.map(object => object.id));
    expect(result.marks.map(entry => entry.markId)).toEqual(["q"]);
  });

  it("returns a quiet page and its document by reference", () => {
    const document = quietResolutionDocument();
    const page = document.pages[0]!;
    expect(resolveElectronMarkOwners(page).page).toBe(page);
    const resolved = resolveElectronMarkOwnersInDocument(document);
    expect(resolved.document).toBe(document);
    expect(resolved.warnings).toEqual([]);
  });

  it("resolves every page of a document and prefixes its source", () => {
    const fixture = electronMarkResolutionCases().find(candidate => candidate.id === "unattached-charge")!;
    const document = resolutionDocumentOf([...fixture.page.objects]);
    const resolved = resolveElectronMarkOwnersInDocument(document, "Clipboard");
    expect(resolved.document).not.toBe(document);
    expect(resolved.document.pages[0]!.objects).toEqual(resolveElectronMarkOwners(document.pages[0]!).page.objects);
    expect(resolved.warnings.map(warning => warning.message)).toEqual([
      "Clipboard: the + charge next to O (atom \"o\" of molecule \"A\") was left unattached: " +
        "the saved charges do not count it. The molecule keeps its saved chemistry."
    ]);
    expect(resolveElectronMarkOwnersInDocument(resolved.document).document).toBe(resolved.document);
  });

  it("keeps no state between documents", () => {
    const cases = electronMarkResolutionCases();
    const first = cases.find(candidate => candidate.id === "rebound")!.page;
    const second = cases.find(candidate => candidate.id === "unattached-second-charge")!.page;
    const D1 = resolutionDocumentOf([...first.objects], "d1");
    const D2 = resolutionDocumentOf([...second.objects], "d2");
    const alone = resolveElectronMarkOwnersInDocument(D1);
    resolveElectronMarkOwnersInDocument(D2);
    const interleaved = resolveElectronMarkOwnersInDocument(D1);
    expect(interleaved).toEqual(alone);
    expect(resolveElectronMarkOwnersInDocument(D2)).toEqual(resolveElectronMarkOwnersInDocument(D2));
  });
});
