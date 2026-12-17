import { describe, expect, it } from "vitest";
import {
  CdxmlNodeType, cdxmlConnectionPointElementReading, cdxmlElementReading, cdxmlElementReadingIsElement, cdxmlNodeTypeIsLabel, cdxmlNodeTypeValue,
  elementFromCdxmlAtom, isCdxmlConnectionPoint
} from "./cdxmlNodeReading";
import { cdxmlConnectionPointDeclaresAtom } from "./abbreviations";

describe("cdxmlNodeTypeValue", () => {
  it.each([
    ["ExternalConnectionPoint", 12], ["12", 12], ["Nickname", 4], ["4", 4], ["Unspecified", 0], ["0", 0],
    ["Element", 1], ["Monomer", 14], ["GenericNickname", 7], ["99", 99], ["65535", 65535]
  ])("reads %j as %i", (text, value) => {
    expect(cdxmlNodeTypeValue(text)).toBe(value);
  });

  it.each([
    "012", "00", "0012", " 12", "12 ", "+12", "-1", "12.0", "1e1", "65536", "999999",
    "nickname", "EXTERNALCONNECTIONPOINT", " Nickname", "Nickname ", "", "Foo"
  ])("reads %j as no NodeType", (text) => {
    expect(cdxmlNodeTypeValue(text)).toBeUndefined();
  });

  it("reads an absent NodeType as none", () => {
    expect(cdxmlNodeTypeValue(undefined)).toBeUndefined();
  });

  it("names the values the import treats specially", () => {
    expect(CdxmlNodeType).toMatchObject({ ExternalConnectionPoint: 12, Nickname: 4, Unspecified: 0, Monomer: 14 });
  });

  it("decides connection points and label nodes from the same reading", () => {
    expect(isCdxmlConnectionPoint({ NodeType: "12" })).toBe(true);
    expect(isCdxmlConnectionPoint({ NodeType: "ExternalConnectionPoint" })).toBe(true);
    expect(isCdxmlConnectionPoint({ NodeType: "012" })).toBe(false);
    expect(isCdxmlConnectionPoint({})).toBe(false);
    for (const nodeType of ["Nickname", "Fragment", "Formula", "GenericNickname", "Monomer", "4", "5", "6", "7", "14"]) {
      expect(cdxmlNodeTypeIsLabel({ NodeType: nodeType })).toBe(true);
    }
    for (const nodeType of ["004", " 4", "Element", "1", "12", "0"]) expect(cdxmlNodeTypeIsLabel({ NodeType: nodeType })).toBe(false);
  });
});

describe("cdxmlElementReading", () => {
  it("reads an absent, empty or numeric Element", () => {
    expect(cdxmlElementReading({})).toEqual({ kind: "absent" });
    expect(cdxmlElementReading({ Element: " " })).toEqual({ kind: "empty" });
    expect(cdxmlElementReading({ Element: "8" })).toEqual({ kind: "number", text: "8" });
    expect(cdxmlElementReading({ Element: "6.5" })).toEqual({ kind: "number", text: "6.5" });
  });

  it("reads D and T as hydrogen isotopes", () => {
    expect(cdxmlElementReading({ Element: "D" })).toEqual({ kind: "hydrogenIsotope", symbol: "D", isotope: 2 });
    expect(cdxmlElementReading({ Element: "T", NodeType: "ExternalConnectionPoint" }, true))
      .toEqual({ kind: "hydrogenIsotope", symbol: "T", isotope: 3 });
  });

  it("reads an ordinary symbol as the element", () => {
    expect(cdxmlElementReading({ Element: " C " })).toEqual({ kind: "element", symbol: "C", atomicNumber: 6 });
  });

  it("reads a symbol that is also a group label as the group on an ordinary node", () => {
    expect(cdxmlElementReading({ Element: "Ar" })).toEqual({ kind: "label", text: "Ar", groupMeaning: "aryl" });
    expect(cdxmlElementReading({ Element: "Ar", NodeType: "ExternalConnectionPoint" }))
      .toEqual({ kind: "label", text: "Ar", groupMeaning: "aryl" });
    expect(cdxmlElementReading({ Element: "Ar", NodeType: "012" }, true))
      .toEqual({ kind: "label", text: "Ar", groupMeaning: "aryl" });
  });

  it("reads that symbol as the element on an isotopic node or a nested connection point", () => {
    const argon = { kind: "element", symbol: "Ar", atomicNumber: 18 };
    expect(cdxmlElementReading({ Element: "Ar", Isotope: "40" })).toEqual(argon);
    expect(cdxmlElementReading({ Element: "Ar", NodeType: "ExternalConnectionPoint" }, true)).toEqual(argon);
    expect(cdxmlElementReading({ Element: "Ar", NodeType: "12" }, true)).toEqual(argon);
  });

  it("reads other text as a label", () => {
    expect(cdxmlElementReading({ Element: "Foo" })).toEqual({ kind: "label", text: "Foo" });
    expect(cdxmlElementReading({ Element: "1x" })).toEqual({ kind: "label", text: "1x" });
  });

  it("says whether a reading names a real element", () => {
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "8" }))).toBe(true);
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "0" }))).toBe(false);
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "+6" }))).toBe(false);
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "Ar", Isotope: "40" }))).toBe(true);
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "Ar" }))).toBe(false);
    expect(cdxmlElementReadingIsElement(cdxmlElementReading({ Element: "D" }))).toBe(false);
  });

  it("keeps the element-from-attribute default", () => {
    expect(elementFromCdxmlAtom(undefined)).toBe("C");
    expect(elementFromCdxmlAtom("8")).toBe("O");
    expect(elementFromCdxmlAtom("")).toBeUndefined();
    expect(elementFromCdxmlAtom("-1")).toBeUndefined();
  });
});

describe("cdxmlConnectionPointElementReading and cdxmlConnectionPointDeclaresAtom", () => {
  // Both take a node the caller already knows is a connection point; its NodeType is not consulted.
  it.each([["Ar", 18], ["Ac", 89], ["Pr", 59], ["Ts", 117]])("read %s as the element whatever the NodeType", (symbol, atomicNumber) => {
    const element = { kind: "element", symbol, atomicNumber };
    for (const nodeType of [undefined, "ExternalConnectionPoint", "012"]) {
      const attributes = { Element: symbol as string, ...(nodeType === undefined ? {} : { NodeType: nodeType }) };
      expect(cdxmlConnectionPointElementReading(attributes)).toEqual(element);
      expect(cdxmlConnectionPointDeclaresAtom(attributes)).toBe(true);
    }
  });

  it("declare no atom for an absent Element, a label or a number that is not an atomic number", () => {
    expect(cdxmlConnectionPointDeclaresAtom({})).toBe(false);
    expect(cdxmlConnectionPointDeclaresAtom({ Element: "Ph" })).toBe(false);
    expect(cdxmlConnectionPointDeclaresAtom({ Element: "0" })).toBe(false);
  });

  it("declare an atom for D, a numeric element, an isotope, a charge or a radical", () => {
    expect(cdxmlConnectionPointDeclaresAtom({ Element: "D" })).toBe(true);
    expect(cdxmlConnectionPointDeclaresAtom({ Element: "8" })).toBe(true);
    expect(cdxmlConnectionPointDeclaresAtom({ Isotope: "13" })).toBe(true);
    expect(cdxmlConnectionPointDeclaresAtom({ Charge: "-1" })).toBe(true);
    expect(cdxmlConnectionPointDeclaresAtom({ Radical: "Doublet" })).toBe(true);
  });
});
