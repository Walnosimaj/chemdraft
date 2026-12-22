import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nativeBondOrderForToolCommand, nativeBondStereoForToolCommand, nativeBondStyleForToolCommand, reactionArrowKindForToolCommand } from "./documentWorkflow";
import { Icon } from "./icons";
import {
  activateDrawingToolCommand,
  coreDrawingToolDefinitions,
  createActiveToolState,
  drawingToolStatusLabel,
  formatDrawingToolUsageHint,
  getDrawingToolCommandSpecs,
  getDrawingToolDefinition,
  isDrawingToolCommand,
  withStandaloneDrawingToolCommands
} from "./drawingTools";
import { getToolsetCommandSpecs, getToolsetItemGroups } from "./toolsets";
import type { CommandSpec } from "./commands";
import { bondDrawingToolCommandId } from "./commands";

describe("Phase 7 drawing tool activation", () => {
  it("registers and activates the value-encoded either double-bond drawing command", () => {
    const id = bondDrawingToolCommandId("double", "either");
    expect(id).toBe("tool.doubleBond:either");
    expect(bondDrawingToolCommandId("double")).toBe("tool.doubleBond");
    expect(bondDrawingToolCommandId("triple")).toBe("tool.tripleBond");
    const command = getDrawingToolCommandSpecs(getToolsetCommandSpecs()).find(command => command.id === id)!;
    expect(command).toMatchObject({ icon: "eitherDoubleBond", enabled: true });
    expect(activateDrawingToolCommand(createActiveToolState(), command).state).toMatchObject({
      activeCommandId: id, activeKind: "bond", lastOutcome: "activated"
    });
  });
  it("registers the one-line-dashed double bond tool beside the E/Z-unspecified one", () => {
    const id = bondDrawingToolCommandId("double", "dashed");
    expect(id).toBe("tool.doubleBond:dashed");
    expect(() => bondDrawingToolCommandId("single", "dashed")).toThrow();
    const command = getDrawingToolCommandSpecs(getToolsetCommandSpecs()).find(candidate => candidate.id === id)!;
    expect(command).toMatchObject({ title: "Double Bond, One Line Dashed", icon: "dashedDoubleBond", enabled: true });
    expect(getDrawingToolDefinition(id)).toMatchObject({ kind: "bond", category: "structure" });
    expect(activateDrawingToolCommand(createActiveToolState(), command).state).toMatchObject({
      activeCommandId: id, activeKind: "bond", lastOutcome: "activated"
    });
    expect([nativeBondOrderForToolCommand(id), nativeBondStereoForToolCommand(id), nativeBondStyleForToolCommand(id)])
      .toEqual(["double", undefined, "dashed-second-line"]);
    const flyout = getToolsetItemGroups("core.main").flat().find(item => item.id === "tool.doubleBond")!.submenu!.items;
    const ids = flyout.map(item => item.id);
    expect(ids.indexOf(id)).toBe(ids.indexOf("tool.doubleBond:either") + 1);
  });

  it("draws the dashed double bond icon as the double bond's two lines with the second one dashed", () => {
    const markup = renderToStaticMarkup(createElement(Icon, { name: "dashedDoubleBond" }));
    const paths = [...markup.matchAll(/<path ([^>]*?)\/?>/g)].map(match => match[1]!);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain('d="M4 15 18 5"');
    expect(paths[0]).not.toContain("stroke-dasharray");
    expect(paths[1]).toContain('d="M6 19 20 9"');
    expect(paths[1]).toMatch(/stroke-dasharray="[\d. ]+"/);
    // The plain double bond icon has the same two lines.
    expect(renderToStaticMarkup(createElement(Icon, { name: "doubleBond" }))).toContain('d="M4 15 18 5M6 19 20 9"');
  });

  it("titles the fishhook tool as a half-headed arrow and keeps fishhook in its hint and id", () => {
    const definition = getDrawingToolDefinition("tool.mechanismFishhook")!;
    expect(definition.title).toBe("Half-Headed Arrow (Radical, One Electron)");
    expect(formatDrawingToolUsageHint(definition.usageHint!)).toContain("fishhook");
    expect(getDrawingToolDefinition("tool.mechanismArrow")!.title).toBe("Electron Pair Push Arrow");
    const labels = getToolsetItemGroups("core.main").flat().flatMap(item => item.submenu?.items ?? [])
      .filter(item => item.id === "tool.mechanismFishhook").map(item => item.title);
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels)).toEqual(new Set(["Half-Headed Arrow (Radical, One Electron)"]));
  });

  it("defines command-backed core drawing tool kinds", () => {
    const commandsForKind = (kind: (typeof coreDrawingToolDefinitions)[number]["kind"]) =>
      coreDrawingToolDefinitions.filter((definition) => definition.kind === kind).map((definition) => definition.commandId);

    expect(commandsForKind("selection")).toContain("tool.select");
    expect(commandsForKind("selection")).toContain("tool.art.directEdit");
    expect(commandsForKind("bond")).toContain("tool.bond");
    expect(commandsForKind("atom")).toContain("tool.atom");
    expect(commandsForKind("ring")).toContain("tool.cyclopentane");
    expect(commandsForKind("text")).toContain("tool.text");
    expect(commandsForKind("arrow")).toContain("tool.reactionArrow");
    expect(commandsForKind("bracket")).toContain("tool.roundBracket");
    expect(getToolsetCommandSpecs().find(command => command.id === "tool.roundBracket")).toMatchObject({ icon: "roundBracket" });
    expect(commandsForKind("art")).toContain("tool.art.circle");
    expect(commandsForKind("art")).toContain("tool.art.arc90Dashed");
  });

  it.each(["double", "triple"])("offers the %s bond tool through the default multiple-bond group and Customize", (order) => {
    const id = `tool.${order}Bond`;
    const items = getToolsetItemGroups("core.main").flat();
    expect(items.find(item => item.id === "tool.doubleBond")?.submenu?.items.map(command => command.id)).toContain(id);
    expect(items.some(item => item.id === id)).toBe(order === "double");
    expect(getToolsetCommandSpecs().some(candidate => candidate.id === id)).toBe(true);
    const command = withStandaloneDrawingToolCommands(getToolsetCommandSpecs()).find(candidate => candidate.id === id)!;
    expect(command).toBeDefined();
    expect(command.icon).toBe(`${order}Bond`);
    expect(command.enabled).not.toBe(false);
    expect(getDrawingToolCommandSpecs(getToolsetCommandSpecs()).some(candidate => candidate.id === id)).toBe(true);
  });

  it.each(["double", "triple"])("activates the %s bond tool", (order) => {
    const command = withStandaloneDrawingToolCommands(getToolsetCommandSpecs()).find(candidate => candidate.id === `tool.${order}Bond`)!;
    expect(command.enabled).not.toBe(false);
    expect(activateDrawingToolCommand(createActiveToolState(), command).state).toMatchObject({
      activeCommandId: command.id, activeKind: "bond", lastOutcome: "activated"
    });
  });

  it("starts with the selection tool active", () => {
    expect(createActiveToolState()).toEqual({
      activeCommandId: "tool.select",
      activeKind: "selection",
      lastOutcome: "activated",
      lastCommandId: "tool.select"
    });
  });

  it("activates enabled drawing tools through state transitions", () => {
    const command: CommandSpec = {
      id: "tool.bond",
      title: "Single Bond",
      icon: "bond",
      source: "core",
      category: "structure",
      enabled: true
    };
    const result = activateDrawingToolCommand(createActiveToolState(), command);

    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Single Bond: click canvas or atom; click atom to extend; Esc exits");
    expect(result.state).toMatchObject({
      activeCommandId: "tool.bond",
      activeKind: "bond",
      lastOutcome: "activated"
    });
  });

  it("activates the replacement tool when a renamed arrow id is invoked", () => {
    // The semantic arrow ids moved into the art-arrow family when arrows gained real art geometry.
    // A legacy id can still arrive from a menu, a shortcut, or persisted state older than the
    // rename, and following it reached the retired reaction-arrow builder — an object with none of
    // this branch's arrow mechanics. Activation redirects to the tool that replaced it.
    const command: CommandSpec = {
      id: "tool.reactionArrow",
      title: "Reaction Arrow",
      icon: "export",
      source: "core",
      category: "arrows",
      enabled: true
    };
    const result = activateDrawingToolCommand(createActiveToolState(), command);

    expect(result.outcome).toBe("activated");
    expect(result.state.activeCommandId).toBe("tool.art.reactionArrow");
    expect(result.state.lastCommandId).toBe("tool.art.reactionArrow");
    // And it must not resolve to the legacy arrow builder any more.
    expect(reactionArrowKindForToolCommand(result.state.activeCommandId)).toBeUndefined();
  });

  it("activates the manifest-backed single bond tool", () => {
    const command = getToolsetCommandSpecs().find((candidate) => candidate.id === "tool.bond");
    if (!command) {
      throw new Error("Expected tool.bond to be registered by the toolset manifest.");
    }

    const current = createActiveToolState();
    const result = activateDrawingToolCommand(current, command);

    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Single Bond: click canvas or atom; click atom to extend; Esc exits");
    expect(result.state.activeCommandId).toBe("tool.bond");
    expect(result.state.activeKind).toBe("bond");
    expect(command.enabled).toBe(true);
  });

  it("activates the manifest-backed text tool without requiring an editor adapter", () => {
    const command = getToolsetCommandSpecs().find((candidate) => candidate.id === "tool.text");
    if (!command) {
      throw new Error("Expected tool.text to be registered by the toolset manifest.");
    }

    const result = activateDrawingToolCommand(createActiveToolState(), command);

    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Text: click canvas to type; edit selected text; Esc exits");
    expect(result.state.activeCommandId).toBe("tool.text");
    expect(result.state.activeKind).toBe("text");
    expect(command.enabled).toBe(true);
  });

  it("activates manifest-backed art tools without requiring an editor adapter", () => {
    const command = getToolsetCommandSpecs().find((candidate) => candidate.id === "tool.art.circle");
    if (!command) {
      throw new Error("Expected tool.art.circle to be registered by the toolset manifest.");
    }

    const result = activateDrawingToolCommand(createActiveToolState(), command);

    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Circle: click canvas; select object to edit; Esc exits");
    expect(result.state.activeCommandId).toBe("tool.art.circle");
    expect(result.state.activeKind).toBe("art");
    expect(command.enabled).toBe(true);
  });

  it("keeps direct edit registered as a hidden selection-mode command", () => {
    const toolsetCommands = getToolsetCommandSpecs();
    const command = withStandaloneDrawingToolCommands(toolsetCommands).find((candidate) => candidate.id === "tool.art.directEdit");
    if (!command) {
      throw new Error("Expected tool.art.directEdit to remain registered as a standalone drawing command.");
    }

    const result = activateDrawingToolCommand(createActiveToolState("tool.art.circle"), command);

    expect(toolsetCommands.some((candidate) => candidate.id === "tool.art.directEdit")).toBe(false);
    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Direct Edit: drag art handles; double-click object for transform; Esc exits");
    expect(result.state.activeCommandId).toBe("tool.art.directEdit");
    expect(result.state.activeKind).toBe("selection");
    expect(command.enabled).toBe(true);
  });

  it("shows brief usage text for one-shot art utilities", () => {
    const command = getToolsetCommandSpecs().find((candidate) => candidate.id === "tool.art.scissors");
    if (!command) {
      throw new Error("Expected tool.art.scissors to be registered by the toolset manifest.");
    }

    const result = activateDrawingToolCommand(createActiveToolState(), command);

    expect(result.outcome).toBe("activated");
    expect(result.status).toBe("Scissors: click path to split; click path for more; Esc exits");
    expect(result.state.activeCommandId).toBe("tool.art.scissors");
  });

  it("formats every enabled drawing tool hint as action, optional action, and exit action", () => {
    for (const definition of coreDrawingToolDefinitions) {
      const disabledReason = "disabledReason" in definition ? definition.disabledReason : undefined;
      if (disabledReason) {
        continue;
      }
      const usageHint = "usageHint" in definition ? definition.usageHint : undefined;
      expect(usageHint, definition.commandId).toBeDefined();
      const usage = drawingToolStatusLabel(definition.commandId, definition.title).split(": ")[1];
      expect(usage.split("; "), definition.commandId).toHaveLength(3);
      expect(usage.split("; ").every((segment) => segment.trim().length > 0), definition.commandId).toBe(true);
    }
  });

  it("keeps preset art variants registered for compatibility without showing them in the primary art toolbar", () => {
    const toolsetCommands = getToolsetCommandSpecs();
    const withStandalone = withStandaloneDrawingToolCommands(toolsetCommands);

    expect(toolsetCommands.some((command) => command.id === "tool.art.circleGloss")).toBe(false);
    expect(toolsetCommands.some((command) => command.id === "tool.art.rectShadow")).toBe(false);
    expect(withStandalone.find((command) => command.id === "tool.art.circleGloss")).toMatchObject({
      id: "tool.art.circleGloss",
      title: "Gloss Circle",
      enabled: true
    });
  });

  it("activates the manifest-backed lasso and eraser tools", () => {
    for (const commandId of ["tool.lasso", "tool.eraser"]) {
      const command = getToolsetCommandSpecs().find((candidate) => candidate.id === commandId);
      if (!command) {
        throw new Error(`Expected ${commandId} to be registered by the toolset manifest.`);
      }

      const result = activateDrawingToolCommand(createActiveToolState(), command);

      expect(result.outcome).toBe("activated");
      expect(result.state.activeCommandId).toBe(commandId);
      expect(result.state.activeKind).toBe("selection");
      expect(command.enabled).toBe(true);
    }
  });

  it.each([
    ["macos", "Option", "⌥"],
    ["windows", "Alt", "Alt"]
  ] as const)("builds Lasso and Eyedropper hints for %s", (platform, option, optionGlyph) => {
    const lasso = getToolsetCommandSpecs().find((candidate) => candidate.id === "tool.lasso");
    if (!lasso) {
      throw new Error("Expected tool.lasso to be registered by the toolset manifest.");
    }

    expect(activateDrawingToolCommand(createActiveToolState(), lasso, platform).status)
      .toBe(`Lasso: drag around objects; ${option} subtracts; Esc exits`);
    expect(drawingToolStatusLabel("tool.art.eyedropper", "Eyedropper", platform))
      .toBe(`Eyedropper: click source art; ${optionGlyph} copies full appearance; Esc exits`);
  });

  it("leaves supplied titles and ordinary hint text unchanged on Windows", () => {
    expect(drawingToolStatusLabel("tool.lasso", "Options Tool", "windows"))
      .toBe("Options: drag around objects; Alt subtracts; Esc exits");
    expect(formatDrawingToolUsageHint({
      action: "Optional action",
      optionalActions: "Option menu",
      endActions: "Options remain"
    })).toBe("Optional action; Option menu; Options remain");
  });

  it("keeps unavailable tools from changing the active tool", () => {
    // No shipped tool is permanently disabled anymore; a synthetic transiently-disabled spec keeps
    // the unavailable activation path covered.
    const command = {
      id: "tool.chain",
      title: "Chain Tool",
      icon: "chain",
      source: "core",
      category: "structure",
      enabled: false,
      disabledReason: "Requires a molecule selection"
    } as const;

    const current = createActiveToolState();
    const result = activateDrawingToolCommand(current, command);

    expect(result.outcome).toBe("unavailable");
    expect(result.status).toContain("Requires a molecule selection");
    expect(result.state.activeCommandId).toBe("tool.select");
    expect(result.state.activeKind).toBe("selection");
    expect(result.state.lastCommandId).toBe("tool.chain");
  });

  it("ignores non-toolset plugin commands instead of making them active tools", () => {
    const result = activateDrawingToolCommand(createActiveToolState(), {
      id: "plugin.fixture.toolset.ping",
      title: "Fixture Toolset Command",
      icon: "plugin",
      source: "plugin",
      category: "plugin"
    });

    expect(result.outcome).toBe("ignored");
    expect(result.state.activeCommandId).toBe("tool.select");
    expect(result.status).toBe("Fixture Toolset Command command routed");
  });

  it("adds standalone atom metadata without mutating rendered toolbar manifests", () => {
    const toolsetCommands = getToolsetCommandSpecs();
    const withStandalone = withStandaloneDrawingToolCommands(toolsetCommands);

    expect(toolsetCommands.some((command) => command.id === "tool.atom")).toBe(false);
    const atomCommand = withStandalone.find((command) => command.id === "tool.atom");
    expect(atomCommand).toMatchObject({
      id: "tool.atom",
      title: "Atom Label Tool",
      enabled: true
    });
    expect(atomCommand?.disabledReason).toBeUndefined();
  });

  it("collects only drawing tool command specs for activation routing", () => {
    const drawingCommands = getDrawingToolCommandSpecs(getToolsetCommandSpecs());

    expect(drawingCommands.some((command) => command.id === "tool.atom")).toBe(true);
    expect(drawingCommands.some((command) => command.id === "tool.benzene")).toBe(true);
    expect(drawingCommands.some((command) => command.id === "tool.reactionArrow")).toBe(true);
    expect(drawingCommands.some((command) => command.id === "tool.art.directEdit")).toBe(true);
    expect(drawingCommands.some((command) => command.id === "tool.art.rectShadow")).toBe(true);
    expect(drawingCommands.some((command) => command.id === "plugin.fixture.toolset.ping")).toBe(false);
  });

  it("classifies drawing tool commands by command id", () => {
    expect(isDrawingToolCommand("tool.text")).toBe(true);
    expect(isDrawingToolCommand("layout.alignLeft")).toBe(false);
    expect(getDrawingToolDefinition("tool.equilibriumArrow")).toMatchObject({
      kind: "arrow",
      category: "arrows"
    });
    expect(getDrawingToolDefinition("tool.art.lineWavy")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.polyline")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.scissors")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.pen")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.pencil")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.brush")).toMatchObject({
      kind: "art",
      category: "art"
    });
    expect(getDrawingToolDefinition("tool.art.eyedropper")).toMatchObject({
      kind: "art",
      category: "art"
    });
  });
});
