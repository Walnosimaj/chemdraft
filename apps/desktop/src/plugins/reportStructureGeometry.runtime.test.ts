import { applyPatch, createEmptyDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import type {
  PluginCommandContext,
  PluginLinkedFigureStructure,
  PluginPanelReport,
  PluginSelectedMolecule
} from "@chemdraft/plugin-api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createPluginRuntime, type DesktopPluginRuntime } from "./createPluginRuntime";
import { pluginDepictions, type DepictionFixture } from "./reportStructureGeometry.fixture";
import { buildPluginSelectionSnapshot, computeObjectFingerprint } from "./selectionSnapshot";
import type { HostLinkedFigureStructure } from "./types";

function moleculeOf(fixture: DepictionFixture, id: string): MoleculeObject {
  return {
    id, type: "molecule", x: -60, y: -60, width: 140, height: 120, structureFormat: "smiles", structure: "",
    atoms: fixture.drawing.atoms, bonds: fixture.drawing.bonds
  } as unknown as MoleculeObject;
}

function documentWith(id: string, molecules: MoleculeObject[]): ChemDraftDocument {
  return applyPatch(createEmptyDocument({ id, pageId: "p1" }), {
    op: "batch",
    patches: [
      ...molecules.map(object => ({ op: "addObject" as const, pageId: "p1", object })),
      { op: "setSelection", objectIds: molecules.map(molecule => molecule.id) }
    ]
  });
}

type Script = (context: PluginCommandContext, plugin: TestPlugin) => Promise<void>;
interface TestPlugin {
  id: string;
  commandId: string;
  panelId: string;
  script?: Script;
  snapshot?: { molecules: readonly PluginSelectedMolecule[] };
}

function testPlugin(name: string): TestPlugin {
  return { id: `org.test.${name}`, commandId: `plugin.${name}.run`, panelId: `panel.${name}.main` };
}

function register(runtime: DesktopPluginRuntime, plugin: TestPlugin): void {
  runtime.registerPlugin({
    id: plugin.id, name: plugin.id, version: "1", apiVersion: "^0.1.29", entry: "index.js",
    permissions: ["selection.read", "ui.panel"],
    contributes: { commands: [{ id: plugin.commandId, title: "Run" }], panels: [{ id: plugin.panelId, title: "NMR" }] }
  }, { commandHandlers: { [plugin.commandId]: context => plugin.script!(context, plugin) } });
}

/** The plugin's real 13C report about `fixture`, sourced at `molecule`'s fingerprint. */
function figureReport(molecule: Pick<PluginSelectedMolecule, "objectId" | "sourceFingerprint">, fixture: DepictionFixture,
  structure: PluginLinkedFigureStructure = structuredClone(fixture.reported)): PluginPanelReport {
  return {
    title: "13C prediction",
    source: { objectId: molecule.objectId, sourceFingerprint: molecule.sourceFingerprint },
    sections: [
      { kind: "text", body: "Shifts are estimates." },
      {
        kind: "linkedFigure",
        spectrum: {
          nucleus: "13C", domain: { min: 0, max: 200 },
          peaks: fixture.peaks.map((peak, index) => ({ id: `p${index}`, ppm: peak.ppm, intensity: 1, atomIndices: peak.atomIndices }))
        },
        structure
      }
    ]
  };
}

const figureOf = (report: PluginPanelReport | undefined): HostLinkedFigureStructure => {
  const section = report?.sections.find(candidate => candidate.kind === "linkedFigure");
  if (section?.kind !== "linkedFigure" || !section.structure) throw new Error("no figure");
  return section.structure as HostLinkedFigureStructure;
};

/** Where each peak atom of the pd complex must sit: the drawn N-methyl and N-CH2 carbons. */
function expectPdOnDrawing(structure: HostLinkedFigureStructure, drawing = pluginDepictions.pd.drawing): void {
  const at = (id: string) => drawing.atoms.find(atom => atom.id === id)!;
  const byIndex = new Map(structure.atoms.map(atom => [atom.index, atom]));
  expect(byIndex.get(5)).toEqual({ index: 5, element: "C", x: at("me").x, y: at("me").y });
  expect(byIndex.get(6)).toEqual({ index: 6, element: "C", x: at("c1").x, y: at("c1").y });
  expect(byIndex.get(10)).toEqual({ index: 10, element: "H", x: at("h").x, y: at("h").y });
  expect(structure.bonds.filter(bond => bond.dative)).toHaveLength(2);
}

describe("linkedFigure reports drawn on the user's geometry, through the runtime", () => {
  let documents: Record<string, ChemDraftDocument | undefined>;
  let activeTab: string;
  let runtime: DesktopPluginRuntime;
  const nmr = testPlugin("geometry");
  const other = testPlugin("othergeometry");
  const shown = () => runtime.panels.getOpenPanel()?.report;

  beforeEach(() => {
    documents = {
      A: documentWith("docA", [moleculeOf(pluginDepictions.amine, "m1"), moleculeOf(pluginDepictions.pd, "m2")]),
      B: documentWith("docB", [moleculeOf(pluginDepictions.noH, "m3")])
    };
    activeTab = "A";
    runtime = createPluginRuntime({
      getActiveDocument: () => documents[activeTab],
      getActiveDocumentKey: () => `key-${activeTab}`,
      getActiveDocumentTab: () => ({ id: activeTab }),
      getDocumentForTab: tabId => documents[tabId],
      getSelection: warnings => {
        const document = documents[activeTab];
        return document && buildPluginSelectionSnapshot(document, warnings);
      }
    });
    register(runtime, nmr);
    register(runtime, other);
  });

  afterEach(() => {
    for (const plugin of [nmr, other]) if (runtime.host.getPlugin(plugin.id)) runtime.unregisterPlugin(plugin.id);
  });

  /** Read the selection, let `between` change the world, then report pending and two results about m2. */
  const readThenReport = (between: () => void = () => undefined, structure?: PluginLinkedFigureStructure): Script =>
    async (context, plugin) => {
      const snapshot = await context.selection!.getSelection();
      plugin.snapshot = snapshot;
      const pd = snapshot.molecules.find(molecule => molecule.objectId === "m2")!;
      await context.panels!.showReport(plugin.panelId, { title: "Predicting", source: { objectId: pd.objectId, sourceFingerprint: pd.sourceFingerprint }, sections: [] });
      between();
      await context.panels!.showReport(plugin.panelId, figureReport(pd, pluginDepictions.pd, structure));
    };

  it("draws the report about the second of two selected molecules on its drawn positions", async () => {
    nmr.script = readThenReport();
    await runtime.invokeCommand(nmr.commandId);
    expect(nmr.snapshot!.molecules.map(molecule => molecule.objectId)).toEqual(["m1", "m2"]);
    const report = shown()!;
    expectPdOnDrawing(figureOf(report));
    // Everything but the structure is the plugin's own report.
    const original = figureReport(nmr.snapshot!.molecules[1]!, pluginDepictions.pd);
    expect({ ...report, sections: report.sections.map(section => section.kind === "linkedFigure" ? { ...section, structure: undefined } : section) })
      .toEqual({ ...original, sections: original.sections.map(section => section.kind === "linkedFigure" ? { ...section, structure: undefined } : section) });
    expect(figureOf(report).atoms.map(atom => [atom.index, atom.element]))
      .toEqual(pluginDepictions.pd.reported.atoms.map(atom => [atom.index, atom.element]));

    // A second result for the same fingerprint still matches.
    const [, pd] = nmr.snapshot!.molecules;
    nmr.script = async context => { await context.panels!.showReport(nmr.panelId, figureReport(pd!, pluginDepictions.pd)); };
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()));

    // Once a report matched, only that molecule is remembered: a report about the first is left as sent.
    const [amine] = nmr.snapshot!.molecules;
    nmr.script = async context => { await context.panels!.showReport(nmr.panelId, figureReport(amine!, pluginDepictions.amine)); };
    await runtime.invokeCommand(nmr.commandId);
    expect(figureOf(shown())).toEqual(pluginDepictions.amine.reported);
  });

  it("keeps the geometry of the run when the document is edited after it, and staleness still shows", async () => {
    const before = documents.A!;
    nmr.script = readThenReport(() => {
      const molecule = before.pages[0]!.objects.find(object => object.id === "m2") as MoleculeObject;
      documents.A = applyPatch(before, { op: "updateObject", objectId: "m2", changes: {
        atoms: [...molecule.atoms.map(atom => ({ ...atom, x: atom.x + 40 })), { id: "extra", element: "O", x: 90, y: 90, formalCharge: 0 }]
      } });
    });
    await runtime.invokeCommand(nmr.commandId);
    const report = shown()!;
    expectPdOnDrawing(figureOf(report));
    expect(report.source!.sourceFingerprint).toBe(computeObjectFingerprint(before, "m2"));
    expect(computeObjectFingerprint(documents.A!, "m2")).not.toBe(report.source!.sourceFingerprint);
  });

  it("draws a report that arrives while another tab is active", async () => {
    nmr.script = readThenReport(() => { activeTab = "B"; });
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()));
  });

  it("remembers the drawing of the tab that was active when the plugin read its selection", async () => {
    // The command starts in tab A; the user is in tab B when the plugin reads, so it reads tab B.
    nmr.script = async (context, plugin) => {
      activeTab = "B";
      const snapshot = await context.selection!.getSelection();
      plugin.snapshot = snapshot;
      await context.panels!.showReport(plugin.panelId, figureReport(snapshot.molecules[0]!, pluginDepictions.noH));
    };
    await runtime.invokeCommand(nmr.commandId);
    expect(nmr.snapshot!.molecules[0]!.objectId).toBe("m3");
    expect(figureOf(shown()).atoms).toEqual([
      { index: 0, x: 0, y: 0, element: "C" }, { index: 1, x: 26, y: -15, element: "C" }, { index: 2, x: 52, y: 0, element: "O" }
    ]);
  });

  it("draws a rerun in the same panel on the atoms' new positions", async () => {
    nmr.script = readThenReport();
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()));
    // The user drags two atoms; the bonds stay, and so does the source fingerprint.
    const before = documents.A!;
    const fingerprint = computeObjectFingerprint(before, "m2");
    const molecule = before.pages[0]!.objects.find(object => object.id === "m2") as MoleculeObject;
    const movedTo: Record<string, { x: number; y: number }> = { me: { x: -70, y: 25 }, c1: { x: -50, y: -40 } };
    const atoms = molecule.atoms.map(atom => movedTo[atom.id] ? { ...atom, ...movedTo[atom.id] } : atom);
    documents.A = applyPatch(before, { op: "updateObject", objectId: "m2", changes: { atoms } });
    expect(computeObjectFingerprint(documents.A, "m2")).toBe(fingerprint);
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()), { ...pluginDepictions.pd.drawing, atoms: atoms as typeof pluginDepictions.pd.drawing.atoms });

    // A matching new read that cannot be proven shows the plugin's own picture, not the panel's older drawing.
    const tampered = structuredClone(pluginDepictions.pd.reported);
    tampered.atoms[5]!.element = "N";
    nmr.script = readThenReport(undefined, tampered);
    await runtime.invokeCommand(nmr.commandId);
    expect(shown()).toEqual(figureReport(nmr.snapshot!.molecules[1]!, pluginDepictions.pd, tampered));
  });

  it("forgets the drawing when the panel closes", async () => {
    nmr.script = readThenReport();
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()));
    runtime.panels.closePanel();
    const pd = nmr.snapshot!.molecules[1]!;
    nmr.script = async context => { await context.panels!.showReport(nmr.panelId, figureReport(pd, pluginDepictions.pd)); };
    await runtime.invokeCommand(nmr.commandId);
    expect(figureOf(shown())).toEqual(pluginDepictions.pd.reported);
  });

  it("forgets the drawing when its tab closes", async () => {
    nmr.script = readThenReport(() => runtime.closeProposalDocumentTab("A", "Document A"));
    await runtime.invokeCommand(nmr.commandId);
    expect(figureOf(shown())).toEqual(pluginDepictions.pd.reported);
  });

  it("forgets the drawing when the plugin is unregistered", async () => {
    nmr.script = async (context, plugin) => {
      const snapshot = await context.selection!.getSelection();
      plugin.snapshot = snapshot;
    };
    await runtime.invokeCommand(nmr.commandId);
    runtime.unregisterPlugin(nmr.id);
    register(runtime, nmr);
    const pd = nmr.snapshot!.molecules[1]!;
    nmr.script = async context => { await context.panels!.showReport(nmr.panelId, figureReport(pd, pluginDepictions.pd)); };
    await runtime.invokeCommand(nmr.commandId);
    expect(figureOf(shown())).toEqual(pluginDepictions.pd.reported);
  });

  it("leaves a second plugin's reports alone, and its reads do not touch the first plugin's drawing", async () => {
    nmr.script = async (context, plugin) => { plugin.snapshot = await context.selection!.getSelection(); };
    await runtime.invokeCommand(nmr.commandId);
    const pd = nmr.snapshot!.molecules[1]!;
    // The second plugin never read this selection: its report about the same fingerprint stays as sent.
    other.script = async context => { await context.panels!.showReport(other.panelId, figureReport(pd, pluginDepictions.pd)); };
    await runtime.invokeCommand(other.commandId);
    expect(figureOf(shown())).toEqual(pluginDepictions.pd.reported);
    // Its own read of another tab leaves the first plugin's drawing in place.
    activeTab = "B";
    other.script = async (context, plugin) => { plugin.snapshot = await context.selection!.getSelection(); };
    await runtime.invokeCommand(other.commandId);
    activeTab = "A";
    nmr.script = async context => { await context.panels!.showReport(nmr.panelId, figureReport(pd, pluginDepictions.pd)); };
    await runtime.invokeCommand(nmr.commandId);
    expectPdOnDrawing(figureOf(shown()));
  });

  it("shows the plugin's own report when the structure is in doubt", async () => {
    const tampered = structuredClone(pluginDepictions.pd.reported);
    tampered.atoms[5]!.element = "N";
    nmr.script = readThenReport(undefined, tampered);
    await runtime.invokeCommand(nmr.commandId);
    expect(shown()).toEqual(figureReport(nmr.snapshot!.molecules[1]!, pluginDepictions.pd, tampered));

    // A report whose source names no remembered drawing, or has no source, is shown as sent.
    const pd = nmr.snapshot!.molecules[1]!;
    for (const report of [
      figureReport({ ...pd, sourceFingerprint: "0000000000000000" }, pluginDepictions.pd),
      figureReport({ ...pd, objectId: "m1" }, pluginDepictions.pd),
      { ...figureReport(pd, pluginDepictions.pd), source: undefined }
    ]) {
      nmr.script = async context => { await context.panels!.showReport(nmr.panelId, report); };
      await runtime.invokeCommand(nmr.commandId);
      expect(shown()).toEqual(JSON.parse(JSON.stringify(report)));
    }
  });
});

describe("with the app's captured selection", () => {
  it("remembers the molecules the captured selection names, not the live selection", async () => {
    let document = documentWith("docA", [moleculeOf(pluginDepictions.amine, "m1"), moleculeOf(pluginDepictions.pd, "m2")]);
    document = applyPatch(document, { op: "setSelection", objectIds: ["m2"] });
    const runtime = createPluginRuntime({
      getActiveDocument: () => document,
      getActiveDocumentKey: () => "key-A",
      getActiveDocumentTab: () => ({ id: "A" }),
      getSelection: warnings => buildPluginSelectionSnapshot(document, warnings),
      // As MainWindow captures it: the ids at the start, read from the live document.
      captureSelection: start => {
        const selection = start.selection;
        return { objectIds: selection.objectIds, read: (live, pages, warnings) =>
          buildPluginSelectionSnapshot({ ...live, selection }, warnings, undefined, [], pages) };
      }
    });
    const plugin = testPlugin("captured");
    plugin.script = async (context, self) => {
      // The user selects the other molecule after the command started.
      document = applyPatch(document, { op: "setSelection", objectIds: ["m1"] });
      self.snapshot = await context.selection!.getSelection();
      await context.panels!.showReport(self.panelId, figureReport(self.snapshot.molecules[0]!, pluginDepictions.pd));
    };
    register(runtime, plugin);
    try {
      await runtime.invokeCommand(plugin.commandId);
      expect(plugin.snapshot!.molecules.map(molecule => molecule.objectId)).toEqual(["m2"]);
      expectPdOnDrawing(figureOf(runtime.panels.getOpenPanel()?.report));
    } finally {
      runtime.unregisterPlugin(plugin.id);
    }
  });
});

describe("one drawing per panel", () => {
  let runtime: DesktopPluginRuntime;
  const plugin = { ...testPlugin("panels"), helpPanelId: "panel.panels.help" };
  const document = documentWith("docA", [moleculeOf(pluginDepictions.amine, "m1"), moleculeOf(pluginDepictions.pd, "m2")]);
  let script: Script = async () => undefined;

  beforeEach(() => {
    runtime = createPluginRuntime({
      getActiveDocument: () => document,
      getActiveDocumentKey: () => "key-A",
      getActiveDocumentTab: () => ({ id: "A" }),
      getSelection: warnings => buildPluginSelectionSnapshot(document, warnings)
    });
    runtime.registerPlugin({
      id: plugin.id, name: plugin.id, version: "1", apiVersion: "^0.1.29", entry: "index.js",
      permissions: ["selection.read", "ui.panel"],
      contributes: {
        commands: [{ id: plugin.commandId, title: "Run" }],
        panels: [{ id: plugin.panelId, title: "NMR" }, { id: plugin.helpPanelId, title: "Help" }]
      }
    }, { commandHandlers: { [plugin.commandId]: context => script(context, plugin) } });
  });

  afterEach(() => runtime.unregisterPlugin(plugin.id));

  const run = async (next: Script) => { script = next; await runtime.invokeCommand(plugin.commandId); };
  const read: Script = async (context, self) => { self.snapshot = await context.selection!.getSelection(); };
  const pdOf = () => plugin.snapshot!.molecules.find(molecule => molecule.objectId === "m2")!;
  const reportTo = (panelId: string): Script => async context => {
    await context.panels!.showReport(panelId, figureReport(pdOf(), pluginDepictions.pd));
  };
  const detached = () => runtime.panels.getDetachedPanels().find(panel => panel.panelId === plugin.panelId)?.report;

  it("keeps a detached panel's metal complex after the same plugin's help panel closes", async () => {
    await run(async (context, self) => { await read(context, self); await reportTo(self.panelId)(context, self); });
    runtime.panels.detachPanel(plugin.id, plugin.panelId);
    expectPdOnDrawing(figureOf(detached()));
    await run(async context => { await context.panels!.showReport(plugin.helpPanelId, { title: "Help", sections: [{ kind: "text", body: "How to read the figure." }] }); });
    runtime.panels.closePanel();
    // An update of panel A without another read still uses A's drawing.
    await run(reportTo(plugin.panelId));
    expectPdOnDrawing(figureOf(detached()));
  });

  it("leaves nothing of an in-app panel replaced by another panel of the same plugin", async () => {
    await run(async (context, self) => { await read(context, self); await reportTo(self.panelId)(context, self); });
    expectPdOnDrawing(figureOf(runtime.panels.getOpenPanel()?.report));
    // B replaces A in-app: B never matched a read, so it shows the plugin's own picture.
    await run(reportTo(plugin.helpPanelId));
    expect(runtime.panels.getOpenPanel()?.panelId).toBe(plugin.helpPanelId);
    expect(figureOf(runtime.panels.getOpenPanel()?.report)).toEqual(pluginDepictions.pd.reported);
    // A reopened by a report without a new read has nothing left either.
    await run(reportTo(plugin.panelId));
    expect(figureOf(runtime.panels.getOpenPanel()?.report)).toEqual(pluginDepictions.pd.reported);
  });

  it("keeps the run's read when its pending report replaces another panel of the same plugin", async () => {
    await run(async context => { await context.panels!.showReport(plugin.helpPanelId, { title: "Help", sections: [{ kind: "text", body: "Help" }] }); });
    await run(async (context, self) => {
      await read(context, self);
      // Replacing the help panel closes it while this report is delivered; the read stays.
      await context.panels!.showReport(self.panelId, { title: "Predicting", source: { objectId: "m2", sourceFingerprint: pdOf().sourceFingerprint }, sections: [] });
      await reportTo(self.panelId)(context, self);
    });
    expect(runtime.panels.getOpenPanel()?.panelId).toBe(plugin.panelId);
    expectPdOnDrawing(figureOf(runtime.panels.getOpenPanel()?.report));
  });

  it("keeps a running command's read when the user closes another panel of the plugin before its report", async () => {
    await run(async context => { await context.panels!.showReport(plugin.helpPanelId, { title: "Help", sections: [{ kind: "text", body: "Help" }] }); });
    expect(runtime.panels.getOpenPanel()?.panelId).toBe(plugin.helpPanelId);
    await run(async (context, self) => {
      await read(context, self);
      // The user closes the help panel while the prediction is still on its way.
      runtime.panels.closePanel();
      await reportTo(self.panelId)(context, self);
    });
    expect(runtime.panels.getOpenPanel()?.panelId).toBe(plugin.panelId);
    expectPdOnDrawing(figureOf(runtime.panels.getOpenPanel()?.report));
  });

  it("leaves nothing pending when a panel closes after a command ended without a report, though another stays open", async () => {
    await run(async (context, self) => { await read(context, self); await reportTo(self.panelId)(context, self); });
    runtime.panels.detachPanel(plugin.id, plugin.panelId);
    await run(async context => { await context.panels!.showReport(plugin.helpPanelId, { title: "Help", sections: [{ kind: "text", body: "Help" }] }); });
    // A run that reads and ends without reporting, then the help panel closes; panel A stays open.
    await run(read);
    runtime.panels.closePanel();
    expectPdOnDrawing(figureOf(detached()));
    await run(reportTo(plugin.helpPanelId));
    expect(figureOf(runtime.panels.getOpenPanel()?.report)).toEqual(pluginDepictions.pd.reported);
  });
});

describe("a request-bound selection read", () => {
  let documents: Record<string, ChemDraftDocument | undefined>;
  let activeTab: string;
  let runtime: DesktopPluginRuntime;
  const plugin = testPlugin("bound");

  beforeEach(() => {
    documents = {
      A: documentWith("docA", [moleculeOf(pluginDepictions.amine, "m1"), moleculeOf(pluginDepictions.pd, "m2")]),
      B: documentWith("docB", [moleculeOf(pluginDepictions.noH, "m3")])
    };
    activeTab = "A";
    runtime = createPluginRuntime({
      getActiveDocument: () => documents[activeTab],
      getActiveDocumentKey: () => `key-${activeTab}`,
      getActiveDocumentTab: () => ({ id: activeTab }),
      getDocumentForTab: tabId => documents[tabId],
      getSelection: warnings => {
        const document = documents[activeTab];
        return document && buildPluginSelectionSnapshot(document, warnings);
      },
      captureRequestDocument: () => {
        const tab = activeTab;
        return { key: `instance-${tab}`, tabId: tab, read: () => documents[tab] };
      }
    });
    runtime.registerPlugin({
      id: plugin.id, name: plugin.id, version: "1", apiVersion: "^0.1.29", entry: "index.js",
      permissions: ["selection.read", "document.read", "ui.panel"],
      contributes: { commands: [{ id: plugin.commandId, title: "Send" }], panels: [{ id: plugin.panelId, title: "NMR" }] }
    }, {
      commandHandlers: { [plugin.commandId]: context => plugin.script!(context, plugin) },
      onToolCall: async context => {
        plugin.snapshot = await context.selection!.getSelection();
        return { ok: true, value: null };
      }
    });
  });

  afterEach(() => { if (runtime.host.getPlugin(plugin.id)) runtime.unregisterPlugin(plugin.id); });

  /** Begin a request in tab A, switch to tab B, then let a request tool read A's selection. */
  async function readFromRequestTool(): Promise<void> {
    let owner: symbol | undefined;
    const capture = runtime.host.createCommandContext.bind(runtime.host);
    runtime.host.createCommandContext = (...args) => { owner ??= args[1]; return capture(...args); };
    let release!: () => void;
    let started!: (requestId: string) => void;
    const begun = new Promise<string>(resolve => { started = resolve; });
    plugin.script = async context => {
      const result = await context.requests!.begin({ label: "Predict" });
      if (!result.ok) throw new Error(result.error.message);
      started(result.value.requestId);
      await new Promise<void>(resolve => { release = resolve; });
    };
    const command = runtime.invokeCommand(plugin.commandId);
    const requestId = await begun;
    activeTab = "B";
    await runtime.host.invokeRequestTool(plugin.id, requestId, owner!, { requestId, sessionId: "s", name: "read", input: {} },
      new AbortController().signal, true);
    release();
    await command;
    expect(plugin.snapshot!.molecules.map(molecule => molecule.objectId)).toEqual(["m1", "m2"]);
  }

  /** The plugin's report about A's metal complex, sent from a later command (tab B active). */
  async function reportPd(): Promise<HostLinkedFigureStructure> {
    const pd = plugin.snapshot!.molecules.find(molecule => molecule.objectId === "m2")!;
    plugin.script = async context => { await context.panels!.showReport(plugin.panelId, figureReport(pd, pluginDepictions.pd)); };
    await runtime.invokeCommand(plugin.commandId);
    return figureOf(runtime.panels.getOpenPanel()?.report);
  }

  it("keeps the drawing when another tab closes", async () => {
    await readFromRequestTool();
    runtime.closeProposalDocumentTab("B", "Document B");
    expectPdOnDrawing(await reportPd());
  });

  it("forgets the drawing when the bound document's tab closes", async () => {
    await readFromRequestTool();
    runtime.closeProposalDocumentTab("A", "Document A");
    expect(await reportPd()).toEqual(pluginDepictions.pd.reported);
  });
});
