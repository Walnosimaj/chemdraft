// @vitest-environment jsdom

import type { MoleculeObject } from "@chemdraft/chem-core";
import type { PluginLinkedFigureSpectrum } from "@chemdraft/plugin-api";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LinkedFigureView } from "./LinkedFigureView";
import { pluginDepictions } from "./reportStructureGeometry.fixture";
import { redrawReportedStructure } from "./reportStructureGeometry";
import { pluginFacingStructure, pluginHandedDrawing } from "./selectionSnapshot";
import type { HostLinkedFigureStructure } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../window-manager/tauriEvents", () => ({ listenCurrentWindowEvent: vi.fn(async () => () => undefined) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

/** The palladium complex's report, redrawn on its drawing: two dative bonds, the rest plain. */
function redrawnComplex(): HostLinkedFigureStructure {
  const fixture = pluginDepictions.pd;
  const molecule = {
    id: "m", type: "molecule", x: 0, y: 0, width: 100, height: 100, structureFormat: "smiles", structure: "",
    atoms: fixture.drawing.atoms, bonds: fixture.drawing.bonds
  } as unknown as MoleculeObject;
  const drawing = pluginHandedDrawing(molecule, pluginFacingStructure(molecule).structure)!;
  return redrawReportedStructure(drawing, structuredClone(fixture.reported))!;
}

const spectrum: PluginLinkedFigureSpectrum = {
  nucleus: "13C",
  domain: { min: 0, max: 200 },
  peaks: pluginDepictions.pd.peaks.map((peak, index) => ({ id: `p${index}`, ppm: peak.ppm, intensity: 1, atomIndices: peak.atomIndices }))
};

async function render(structure: HostLinkedFigureStructure): Promise<SVGSVGElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(LinkedFigureView, { spectrum, structure })));
  return container.querySelector<SVGSVGElement>("svg.lf-structure")!;
}

describe("dative bonds in the linked figure", () => {
  it("draws a dative bond as one dashed line and a normal bond solid", async () => {
    const structure = redrawnComplex();
    const svg = await render(structure);
    const bonds = [...svg.querySelectorAll("g.lf-bond")];
    expect(bonds).toHaveLength(structure.bonds.length);
    const dative = bonds.filter(bond => bond.classList.contains("is-dative"));
    expect(dative).toHaveLength(2);
    for (const bond of dative) {
      const lines = bond.querySelectorAll("line");
      expect(lines).toHaveLength(1);
      const dash = lines[0]!.getAttribute("stroke-dasharray")!.split(" ").map(Number);
      expect(dash).toHaveLength(2);
      const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map(name => Number(lines[0]!.getAttribute(name)));
      const length = Math.hypot(x2! - x1!, y2! - y1!);
      // Visible dashes, several of them along the bond.
      expect(dash[0]).toBeGreaterThan(0.2);
      expect(dash[0]! + dash[1]!).toBeLessThan(length / 3);
    }
    for (const bond of bonds.filter(candidate => !candidate.classList.contains("is-dative"))) {
      for (const line of bond.querySelectorAll("line")) expect(line.hasAttribute("stroke-dasharray")).toBe(false);
    }
  });

  it("keeps the dash visible on short bonds in a figure scaled down", async () => {
    const structure = redrawnComplex();
    // Spread the atoms far apart except one dative pair, so that bond comes out short.
    const far = { ...structure, atoms: structure.atoms.map(atom => atom.index === 0 || atom.index === 3 ? atom : { ...atom, x: atom.x * 12, y: atom.y * 12 }) };
    const svg = await render(far);
    const line = svg.querySelector("g.lf-bond.is-dative line")!;
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map(name => Number(line.getAttribute(name)));
    const length = Math.hypot(x2! - x1!, y2! - y1!);
    const [dash, gap] = line.getAttribute("stroke-dasharray")!.split(" ").map(Number);
    expect(dash).toBeGreaterThan(0);
    expect(dash! + gap!).toBeLessThan(length / 3);
  });

  it("draws a plugin structure without dative flags as before", async () => {
    const svg = await render(structuredClone(pluginDepictions.pd.reported));
    expect(svg.querySelectorAll("g.lf-bond.is-dative")).toHaveLength(0);
    expect(svg.querySelectorAll("line[stroke-dasharray]")).toHaveLength(0);
  });
});

/** Along a painted line: how much of it the label backgrounds leave visible, and how many dashes show there. */
function paintedDashes(svg: SVGSVGElement, line: Element): { visible: number; dashes: number } {
  const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map(name => Number(line.getAttribute(name))) as [number, number, number, number];
  const length = Math.hypot(x2 - x1, y2 - y1);
  const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
  // The stretches of the line under an opaque circle, as [from, to] distances along it.
  const covered = [...svg.querySelectorAll("circle.lf-atom-bg")].flatMap(circle => {
    const [cx, cy, r] = ["cx", "cy", "r"].map(name => Number(circle.getAttribute(name))) as [number, number, number];
    const along = (cx - x1) * ux + (cy - y1) * uy;
    const across = Math.abs((cx - x1) * uy - (cy - y1) * ux);
    if (across >= r) return [];
    const half = Math.sqrt(r * r - across * across);
    return [[along - half, along + half] as const];
  });
  const visibleOf = (from: number, to: number) => {
    let pieces: Array<[number, number]> = [[Math.max(0, from), Math.min(length, to)]];
    for (const [a, b] of covered) {
      pieces = pieces.flatMap(([p, q]): Array<[number, number]> => [[p, Math.min(q, a)], [Math.max(p, b), q]]);
    }
    return pieces.reduce((sum, [p, q]) => sum + Math.max(0, q - p), 0);
  };
  const [dash, gap] = line.getAttribute("stroke-dasharray")!.split(" ").map(Number) as [number, number];
  const offset = Number(line.getAttribute("stroke-dashoffset") ?? 0);
  let dashes = 0;
  for (let start = -offset; start < length; start += dash + gap) {
    if (visibleOf(start, start + dash) >= Math.min(0.5 * dash, 0.5)) dashes += 1;
  }
  return { visible: visibleOf(0, length), dashes };
}

describe("dative dashes between the atom labels", () => {
  it("shows at least two dashes on the part left visible, even on a short bond", async () => {
    let shortest = Infinity;
    for (const spread of [1, 2, 3, 4, 6, 12]) {
      const structure = redrawnComplex();
      const scaled = { ...structure, atoms: structure.atoms.map(atom => atom.index === 0 || atom.index === 3 ? atom : { ...atom, x: atom.x * spread, y: atom.y * spread }) };
      const svg = await render(scaled);
      for (const line of svg.querySelectorAll("g.lf-bond.is-dative line")) {
        const painted = paintedDashes(svg, line);
        if (painted.visible < 0.5) continue;
        shortest = Math.min(shortest, painted.visible);
        expect(painted.dashes, `spread ${spread}: ${painted.visible.toFixed(2)} visible`).toBeGreaterThanOrEqual(2);
      }
      await act(async () => root?.unmount());
      container?.remove();
      root = undefined;
      container = undefined;
    }
    // The spreads include a bond whose visible part is shorter than three full-scale dashes.
    expect(shortest).toBeLessThan(9);
  });
});
