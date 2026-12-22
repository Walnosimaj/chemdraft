import { describe, expect, it } from "vitest";
import { ToolsetRegistry, type ToolsetDefinition } from "@chemdraft/toolset-registry";
import type { CommandSpec } from "./commands";
import {
  computePaletteGridSize,
  createDesktopToolsetRegistry,
  desktopToolsets,
  getToolsetCommandGroups,
  getToolsetItemGroups,
  migrateLegacyMainToolbarLayoutState,
  migrateRenamedCommandIdsInLayoutState,
  migrateBracketToolbarOrder,
  type DesktopToolsetRegistry,
  commandShortcutDisplay,
  compactMacShortcutLabel,
  formatShortcutLabel,
  platformShortcutLabel,
  toolsetUsesResizableWindow
} from "./toolsets";
import { formatMenuShortcut } from "./appMenu";

describe("platform shortcut labels", () => {
  it("keeps the macOS glyph labels exactly", () => {
    for (const shortcut of ["Cmd+S", "Shift+Cmd+S", "Option+Shift+Cmd+L", "Ctrl+Cmd+E", "B", "+"]) {
      expect(formatShortcutLabel(shortcut, "macos")).toBe(compactMacShortcutLabel(shortcut));
    }
    expect(formatMenuShortcut("Shift+Cmd+S", "macos")).toBe("⇧⌘S");
  });

  it("reads Ctrl+Alt+Shift+Key off macOS, with Cmd shown as Ctrl", () => {
    expect(formatShortcutLabel("Cmd+S", "windows")).toBe("Ctrl+S");
    expect(formatShortcutLabel("Shift+Cmd+S", "windows")).toBe("Ctrl+Shift+S");
    expect(formatShortcutLabel("Option+Shift+Cmd+L", "windows")).toBe("Ctrl+Alt+Shift+L");
    expect(formatShortcutLabel("Ctrl+Cmd+E", "windows")).toBe("Ctrl+E");
    expect(formatShortcutLabel("B", "windows")).toBe("B");
    expect(formatMenuShortcut("Shift+Cmd+S", "linux")).toBe("Ctrl+Shift+S");
  });

  it("reads a + or - key and the CmdOrCtrl/Mod aliases the way the shortcut engine binds them", () => {
    expect(formatShortcutLabel("Cmd++", "windows")).toBe("Ctrl++");
    expect(formatShortcutLabel("Cmd+-", "windows")).toBe("Ctrl+-");
    expect(formatShortcutLabel("Cmd++", "macos")).toBe("⌘+");
    expect(formatShortcutLabel("CmdOrCtrl+Shift+Z", "windows")).toBe("Ctrl+Shift+Z");
    expect(formatShortcutLabel("Mod+K", "linux")).toBe("Ctrl+K");
    expect(formatShortcutLabel("CmdOrCtrl+Shift+Z", "macos")).toBe("⇧⌘Z");
    expect(formatShortcutLabel("+", "windows")).toBe("+");
  });

  it("shows a command's shortcut the same way on every palette surface", () => {
    // An authored Mac glyph label gives way to the formatted shortcut off macOS.
    expect(commandShortcutDisplay({ shortcutLabel: "⌥⇧⌘L", shortcut: "Option+Shift+Cmd+L" }, "windows")).toBe(
      "Ctrl+Alt+Shift+L"
    );
    expect(commandShortcutDisplay({ shortcutLabel: "⌥⇧⌘L", shortcut: "Option+Shift+Cmd+L" }, "macos")).toBe("⌥⇧⌘L");
    // No label: the raw shortcut is formatted off macOS and shown as-is on macOS, as before.
    expect(commandShortcutDisplay({ shortcut: "Cmd+S" }, "windows")).toBe("Ctrl+S");
    expect(commandShortcutDisplay({ shortcut: "Cmd+S" }, "macos")).toBe("Cmd+S");
    // An empty string is the "unbound" sentinel and falls through to the default binding.
    expect(commandShortcutDisplay({ shortcutLabel: "", shortcut: "", defaultShortcut: "Cmd+E" }, "windows")).toBe("Ctrl+E");
    expect(commandShortcutDisplay({}, "windows")).toBeUndefined();
  });

  it("drops hand-written Mac glyph labels off macOS only", () => {
    expect(platformShortcutLabel("⌥⇧⌘L", "macos")).toBe("⌥⇧⌘L");
    expect(platformShortcutLabel("⌥⇧⌘L", "windows")).toBeNull();
    expect(platformShortcutLabel("Ctrl+E", "windows")).toBe("Ctrl+E");
    expect(platformShortcutLabel("", "windows")).toBeNull();
  });
});

const legacyToolset: ToolsetDefinition = {
  id: "core.legacy",
  title: "Legacy",
  source: "core",
  defaultVisible: true,
  defaultMode: "floating",
  groups: [
    {
      id: "legacy.tools",
      items: [{ commandId: "tool.bond", title: "Single Bond", icon: "bond", shortcutDisplay: "M" }]
    }
  ]
};

function registry(toolsets: ToolsetDefinition[]): DesktopToolsetRegistry {
  return new ToolsetRegistry(toolsets);
}

describe("desktop toolset mapping", () => {
  it("reserves manual resizing for the two dynamic inspectors", () => {
    expect(desktopToolsets.filter(toolset => toolsetUsesResizableWindow(toolset.id)).map(toolset => toolset.id))
      .toEqual(["core.drawnStructureSettings", "core.molecularInspector"]);
  });

  it("keeps Round Bracket beside Square Bracket in defaults and older saved orders", () => {
    const defaults = getToolsetItemGroups("core.main").flat().map(item => item.id);
    expect(defaults[defaults.indexOf("tool.squareBracket") + 1]).toBe("tool.roundBracket");
    const state = { version: 1, userToolsets: [], toolsetOverrides: [{ toolsetId: "core.main",
      itemOrder: { "core.main.items": defaults.filter(id => id !== "tool.roundBracket") } }] };
    const migrated = migrateBracketToolbarOrder(state);
    const items = getToolsetItemGroups("core.main", createDesktopToolsetRegistry(state)).flat().map(item => item.id);
    // Saved Main layouts retain the previous bond defaults as well as gaining Round Bracket.
    const previousDefaults = [...defaults.filter(id => id !== "tool.doubleBond" && id !== "tool.tripleBond"), "tool.chain"];
    expect(items).toEqual(previousDefaults);
    expect(items[items.indexOf("tool.squareBracket") + 1]).toBe("tool.roundBracket");
    expect(migrateBracketToolbarOrder(migrated)).toBe(migrated);
    // An explicit custom placement is the user's choice and is retained.
    const custom = { ...state, toolsetOverrides: [{ toolsetId: "core.main",
      itemOrder: { "core.main.items": [...defaults.filter(id => id !== "tool.roundBracket"), "tool.roundBracket"] } }] };
    expect(migrateBracketToolbarOrder(custom)).toBe(custom);
  });
  it("puts the Double Bond group under benzene with Triple in its flyout instead of a standalone button", () => {
    const items = getToolsetItemGroups("core.main").flat();
    const ids = items.map(item => item.id);
    expect(ids.slice(ids.indexOf("tool.bond"), ids.indexOf("core.main.divider.2"))).toEqual([
      "tool.bond", "tool.wedgeBond", "tool.hashedBond", "tool.dashedBond", "tool.boldBond", "tool.benzene", "tool.doubleBond"
    ]);
    expect(ids).not.toContain("tool.tripleBond");
    expect(ids).not.toContain("tool.wavyBond");
    expect(items.find(item => item.id === "tool.bond")?.submenu?.items.filter(command => command.id === "tool.wavyBond")).toHaveLength(1);
    expect(ids).not.toContain("tool.chain");
    const double = items.find(item => item.id === "tool.doubleBond")!;
    expect(double).toMatchObject({
      kind: "button", label: "Double Bond", assetName: "Custom_Bond_Double", category: "structure",
      primary: { type: "command", command: { id: "tool.doubleBond" } },
      submenu: { id: "multiple-bond-tools", type: "command-grid" },
      tooltip: { title: "Double Bond" }, layout: { colSpan: 1, rowSpan: 1 }
    });
    expect(double.submenu?.items.map(command => command.id)).toEqual(["tool.doubleBond", "tool.tripleBond", "tool.doubleBond:either", "tool.doubleBond:dashed"]);
  });
  it("maps legacy command items to schema-backed palette items", () => {
    const item = getToolsetItemGroups("core.legacy", registry([legacyToolset]))[0][0];

    expect(item).toMatchObject({
      id: "tool.bond",
      kind: "button",
      label: "Single Bond",
      primary: { type: "command", command: { id: "tool.bond", title: "Single Bond" } },
      submenu: null,
      tooltip: { title: "Single Bond", shortcut: "M", shortcutLabel: "M" },
      layout: { colSpan: 1, rowSpan: 1 }
    });
    if (item.primary.type !== "command") {
      throw new Error("Expected legacy item to map to a command primary.");
    }
    expect(item.primary.command.description).toBeUndefined();
  });

  it("preserves explicit tooltip descriptions without inventing fallback descriptions", () => {
    const describedToolset: ToolsetDefinition = {
      id: "core.described",
      title: "Described",
      source: "core",
      defaultVisible: true,
      defaultMode: "floating",
      groups: [
        {
          id: "described.tools",
          items: [
            {
              commandId: "tool.bond",
              title: "Single Bond",
              icon: "bond",
              primary: { type: "command", commandId: "tool.bond" },
              tooltip: { title: "Single Bond", description: "Draw a single bond.", shortcut: "M" },
              submenu: {
                type: "command-grid",
                title: "Bond tools",
                items: [
                  {
                    commandId: "tool.wedgeBond",
                    label: "Solid Wedge Bond",
                    tooltip: { description: "Draw a wedge bond." }
                  },
                  { commandId: "tool.boldBond", label: "Bold Bond" }
                ]
              }
            }
          ]
        }
      ]
    };
    const item = getToolsetItemGroups("core.described", registry([describedToolset]))[0][0];
    if (item.primary.type !== "command") {
      throw new Error("Expected described item to map to a command primary.");
    }

    expect(item.primary.command.description).toBe("Draw a single bond.");
    expect(item.submenu?.items.find((command) => command.id === "tool.wedgeBond")?.description).toBe("Draw a wedge bond.");
    expect(item.submenu?.items.find((command) => command.id === "tool.boldBond")?.description).toBeUndefined();
    expect(getToolsetCommandGroups("core.legacy", registry([legacyToolset]))[0][0].description).toBeUndefined();
    expect(
      [item.primary.command, ...(item.submenu?.items ?? [])].some((command) =>
        command.description?.includes("toolset action")
      )
    ).toBe(false);
  });

  it("refreshes generated launcher presentation in user toolsets without replacing contextual tools", () => {
    const userRegistry = registry([
      {
        id: "user.host",
        title: "Host",
        source: "user",
        defaultVisible: false,
        defaultMode: "floating",
        groups: [
          {
            id: "user.host.items",
            items: [
              { commandId: "view.toolset.toggle.user.quick", title: "Toggle Old Quick Tools", icon: "text" },
              { commandId: "tool.select", title: "Host Selection", icon: "text" }
            ]
          }
        ]
      },
      {
        id: "user.quick",
        title: "Renamed Quick Tools",
        source: "user",
        defaultVisible: false,
        defaultMode: "floating",
        groups: []
      }
    ]);
    const overrides = new Map<string, CommandSpec>([
      [
        "view.toolset.toggle.user.quick",
        {
          id: "view.toolset.toggle.user.quick",
          title: "Toggle Renamed Quick Tools",
          icon: "palette",
          source: "core",
          description: "Show or hide Renamed Quick Tools"
        }
      ],
      [
        "tool.select",
        { id: "tool.select", title: "Global Selection", icon: "select", source: "core" }
      ]
    ]);

    const [launcher, contextualTool] = getToolsetItemGroups("user.host", userRegistry, overrides)[0];
    expect(launcher).toMatchObject({
      label: "Toggle Renamed Quick Tools",
      icon: "palette",
      tooltip: {
        title: "Toggle Renamed Quick Tools",
        description: "Show or hide Renamed Quick Tools"
      },
      primary: { type: "command", command: { title: "Toggle Renamed Quick Tools", icon: "palette" } }
    });
    expect(contextualTool).toMatchObject({
      label: "Host Selection",
      icon: "text",
      tooltip: { title: "Host Selection" },
      primary: { type: "command", command: { title: "Host Selection", icon: "text" } }
    });
  });

  it("maps schema submenus to command specs while preserving command override state", () => {
    const overrides = new Map<string, CommandSpec>([
      [
        "tool.wedgeBond",
        {
          id: "tool.wedgeBond",
          title: "Live Wedge",
          icon: "bond",
          source: "core",
          enabled: false,
          disabledReason: "Selection cannot accept wedge bonds"
        }
      ]
    ]);
    const item = getToolsetItemGroups("core.main", undefined, overrides)
      .flat()
      .find((candidate) => candidate.id === "tool.bond");

    expect(item?.submenu?.items.map((command) => command.id)).toEqual([
      "tool.bond",
      "tool.wedgeBond",
      "tool.hashedBond",
      "tool.dashedBond",
      "tool.boldBond",
      "tool.wavyBond"
    ]);
    const wedge = item?.submenu?.items.find((command) => command.id === "tool.wedgeBond");
    expect(wedge).toMatchObject({
      title: "Solid Wedge Bond",
      assetName: "Custom_Bond_Wedge",
      enabled: false,
      disabledReason: "Selection cannot accept wedge bonds"
    });
  });

  it("keeps command-group callers compatible by exposing primary command specs", () => {
    expect(getToolsetCommandGroups("core.legacy", registry([legacyToolset]))).toEqual([
      [expect.objectContaining({ id: "tool.bond", title: "Single Bond" })]
    ]);
  });

  it("keeps every core desktop manifest item explicit about primary, submenu, tooltip, and layout", () => {
    for (const toolset of desktopToolsets) {
      for (const group of toolset.groups) {
        for (const item of group.items) {
          if (item.primary?.type === "control") {
            // Phase 5: section widgets (and any inline controls) declare a controlId instead of a command.
            expect(item.kind, `${toolset.id}/${group.id}/${item.id} kind`).toBe("control");
            expect(item.label, `${toolset.id}/${group.id}/${item.id} label`).toBeTruthy();
            expect(item.primary.controlId, `${toolset.id}/${group.id}/${item.id} controlId`).toBeTruthy();
            expect("submenu" in item, `${toolset.id}/${group.id}/${item.id} submenu key`).toBe(true);
            continue;
          }
          if (item.kind === "separator" || item.kind === "spacer") {
            // Flattened toolbars carry structural items (dividers/spaces) with explicit stable ids so
            // customize mode can address them (hide/reorder); they are commandless by definition.
            expect(item.id, `${toolset.id}/${group.id} structural item id`).toBeTruthy();
            expect(item.commandId, `${toolset.id}/${group.id}/${item.id} commandId`).toBeUndefined();
            expect(item.primary?.type, `${toolset.id}/${group.id}/${item.id} primary`).toBe("none");
            continue;
          }
          expect(item.id, `${toolset.id}/${group.id}/${item.commandId} id`).toBe(item.commandId);
          expect(item.kind, `${toolset.id}/${group.id}/${item.commandId} kind`).toBe("button");
          expect(item.label, `${toolset.id}/${group.id}/${item.commandId} label`).toBeTruthy();
          expect(item.primary, `${toolset.id}/${group.id}/${item.commandId} primary`).toEqual({
            type: "command",
            commandId: item.commandId
          });
          expect("submenu" in item, `${toolset.id}/${group.id}/${item.commandId} submenu key`).toBe(true);
          expect(item.tooltip?.title, `${toolset.id}/${group.id}/${item.commandId} tooltip`).toBeTruthy();
          expect(item.layout?.colSpan, `${toolset.id}/${group.id}/${item.commandId} colSpan`).toBeGreaterThanOrEqual(1);
          expect(item.layout?.rowSpan, `${toolset.id}/${group.id}/${item.commandId} rowSpan`).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it("computes grid size from cell metrics and item spans when no preferred size is present", () => {
    const size = computePaletteGridSize(
      { columns: 4, cellWidth: 24, cellHeight: 24, gap: 2, padding: 4 },
      [[
        {
          id: "control.width",
          kind: "control",
          label: "Width",
          primary: { type: "control", controlId: "width" },
          submenu: null,
          tooltip: { title: "Width" },
          layout: { colSpan: 4, rowSpan: 1 }
        }
      ]]
    );

    expect(size).toEqual({ width: 110, height: 32 });
  });

  it("maps a spacer item to a spacer palette model (primary none, no button)", () => {
    const spacerToolset: ToolsetDefinition = {
      id: "core.spaced",
      title: "Spaced",
      source: "core",
      defaultVisible: true,
      defaultMode: "floating",
      groups: [
        {
          id: "g",
          items: [
            { commandId: "tool.bond", title: "Bond" },
            { id: "user.spacer.1", kind: "spacer", label: "Spacer", primary: { type: "none" } }
          ]
        }
      ]
    };
    const items = getToolsetItemGroups("core.spaced", registry([spacerToolset]))[0];
    expect(items.map((item) => item.kind)).toEqual(["button", "spacer"]);
    expect(items[1].id).toBe("user.spacer.1");
    expect(items[1].primary.type).toBe("none");
  });

  it("counts a spacer's cells in the auto-flow grid size (spacers are not excluded like widgets)", () => {
    const size = computePaletteGridSize(
      { rows: 2, cellWidth: 24, cellHeight: 24, gap: 2, padding: 4 },
      [[
        {
          id: "user.spacer.1",
          kind: "spacer",
          label: "Spacer",
          primary: { type: "none" },
          submenu: null,
          tooltip: { title: "Spacer" },
          layout: { colSpan: 1, rowSpan: 2 }
        }
      ]]
    );

    expect(size).toEqual({ width: 32, height: 58 });
  });
});

describe("flattened Main toolbar manifest", () => {
  it("has a single group whose section boundaries are explicit removable dividers", () => {
    const main = desktopToolsets.find((toolset) => toolset.id === "core.main");
    expect(main?.groups).toHaveLength(1);
    expect(main?.groups[0]?.id).toBe("core.main.items");
    const dividerIds = main?.groups[0]?.items
      .filter((item) => item.kind === "separator")
      .map((item) => item.id);
    expect(dividerIds).toEqual([
      "core.main.divider.1",
      "core.main.divider.2",
      "core.main.divider.3",
      "core.main.divider.4",
      "core.main.divider.5",
      "core.main.divider.6",
      // divider.7 caps the trailing end of the bar (after the style-controls widget).
      "core.main.divider.7"
    ]);
  });

  it("hides a manifest divider via a persisted override (the drag-out remove path)", () => {
    const registry = createDesktopToolsetRegistry({
      version: 1,
      toolsetOverrides: [{ toolsetId: "core.main", hiddenCommandIds: ["core.main.divider.1"] }]
    });
    const [items] = getToolsetItemGroups("core.main", registry);
    expect(items.some((item) => item.id === "core.main.divider.1")).toBe(false);
    expect(items.some((item) => item.id === "core.main.divider.2")).toBe(true);
  });
});

describe("migrateLegacyMainToolbarLayoutState", () => {
  it("preserves legacy group/order semantics and maps additions to absolute flattened positions", () => {
    const migrated = migrateLegacyMainToolbarLayoutState({
      version: 1,
      toolsetOverrides: [
        {
          toolsetId: "core.main",
          groupOrder: ["core.main.layout", "core.main.selection"],
          hiddenCommandIds: ["tool.lasso"],
          itemAdditions: [
            {
              groupId: "core.main.arrows",
              index: 3,
              item: {
                id: "art.boolean.union",
                kind: "button",
                label: "Union",
                primary: { type: "command", commandId: "art.boolean.union" },
                submenu: null
              }
            }
          ],
          itemOrder: {
            "core.main.selection": ["tool.text", "tool.select"],
            "core.main.layout": ["layout.group"]
          }
        }
      ]
    }) as { toolsetOverrides: Array<Record<string, unknown>> };
    const override = migrated.toolsetOverrides[0];
    const addition = (override.itemAdditions as Array<{ groupId: string; index: number }>)[0];
    const order = (override.itemOrder as Record<string, string[]>)["core.main.items"];
    expect(addition.groupId).toBe("core.main.items");
    expect(addition.index).toBe(order.indexOf("art.boolean.union"));
    // Saved groupOrder puts Layout first, and its partial item order is padded with every omitted item.
    expect(order.slice(0, 4)).toEqual([
      "layout.group",
      "layout.alignLeft",
      "layout.alignCenter",
      "layout.alignRight"
    ]);
    expect(order.indexOf("core.main.divider.6")).toBeLessThan(order.indexOf("tool.text"));
    expect(order.slice(order.indexOf("tool.text"), order.indexOf("tool.text") + 5)).toEqual([
      "tool.text",
      "tool.select",
      "widget.core.documentZoom",
      "tool.lasso",
      "tool.eraser"
    ]);
    expect(order.indexOf("core.main.divider.1")).toBeLessThan(order.indexOf("tool.bond"));
    expect(order.indexOf("art.boolean.union")).toBeGreaterThan(order.indexOf("tool.equilibriumArrow"));
    expect(order.indexOf("art.boolean.union")).toBeLessThan(order.indexOf("tool.art.retroArrow"));
    expect(override.groupOrder).toBeUndefined();
    expect(override.hiddenCommandIds).toEqual(["tool.lasso"]);
  });

  it("passes through non-main overrides and already-migrated state unchanged", () => {
    const state = {
      version: 1,
      toolsetOverrides: [
        { toolsetId: "core.art", itemOrder: { "core.art.tools": ["tool.art.pen"] } },
        { toolsetId: "core.main", itemOrder: { "core.main.items": ["tool.select"] } }
      ]
    };
    expect(migrateLegacyMainToolbarLayoutState(state)).toBe(state);
    expect(migrateLegacyMainToolbarLayoutState(undefined)).toBeUndefined();
    expect(migrateLegacyMainToolbarLayoutState("garbage")).toBe("garbage");
  });

  it("applies a partial legacy order inside its original section instead of hoisting it globally", () => {
    const registry = createDesktopToolsetRegistry({
      version: 1,
      toolsetOverrides: [
        { toolsetId: "core.main", itemOrder: { "core.main.structure": ["tool.chain", "tool.bond"] } }
      ]
    });
    const [items] = getToolsetItemGroups("core.main", registry);
    expect(items.slice(0, 6).map((item) => item.id)).toEqual([
      "widget.core.documentZoom",
      "tool.select",
      "tool.lasso",
      "tool.eraser",
      "tool.text",
      "core.main.divider.1"
    ]);
    expect(items.slice(6, 9).map((item) => item.id)).toEqual(["tool.chain", "tool.bond", "tool.wedgeBond"]);
  });

  it("applies a legacy addition at its section-relative position after flattening", () => {
    const registry = createDesktopToolsetRegistry({
      version: 1,
      toolsetOverrides: [
        {
          toolsetId: "core.main",
          itemAdditions: [
            {
              groupId: "core.main.arrows",
              index: 1,
              item: { id: "user.spacer.9", kind: "spacer", label: "Space", primary: { type: "none" } }
            }
          ]
        }
      ]
    });
    const [items] = getToolsetItemGroups("core.main", registry);
    const ids = items.map((item) => item.id);
    expect(ids.indexOf("user.spacer.9")).toBe(ids.indexOf("tool.art.reactionArrow") + 1);
    expect(ids.indexOf("user.spacer.9")).toBeLessThan(ids.indexOf("tool.art.resonanceArrow"));
  });
});

describe("migrateRenamedCommandIdsInLayoutState", () => {
  // Persisted layout state is id-based, so a command rename silently voids a user's saved hides and
  // ordering — and the stale ids are then pruned as unknown, making the loss permanent on next save.
  const legacyLayout = {
    version: 1,
    toolsetOverrides: [
      {
        toolsetId: "core.main",
        hiddenCommandIds: ["tool.reactionArrow", "tool.select"],
        itemOrder: {
          "core.main.items": ["tool.retroArrow", "tool.equilibriumArrow", "tool.select"]
        },
        itemOverrides: [{ commandId: "tool.resonanceArrow", hidden: false }],
        itemAdditions: [
          { groupId: "core.main.items", index: 0, item: { commandId: "tool.reactionArrow" } }
        ]
      },
      {
        toolsetId: "core.arrows",
        hiddenCommandIds: ["tool.equilibriumArrow"],
        itemOrder: { "core.arrows.items": ["tool.retroArrow", "tool.reactionArrow"] }
      }
    ],
    userToolsets: []
  };

  it("remaps every id-bearing field for renamed arrow commands, in every toolset", () => {
    const migrated = migrateRenamedCommandIdsInLayoutState(legacyLayout) as typeof legacyLayout;
    const [main, arrows] = migrated.toolsetOverrides;

    expect(main.hiddenCommandIds).toEqual(["tool.art.reactionArrow", "tool.select"]);
    expect(main.itemOrder["core.main.items"]).toEqual([
      "tool.art.retroArrow",
      "tool.art.equilibriumArrow",
      "tool.select"
    ]);
    expect(main.itemOverrides?.[0].commandId).toBe("tool.art.resonanceArrow");
    expect(main.itemAdditions?.[0].item.commandId).toBe("tool.art.reactionArrow");
    // The rename applies to every toolset that saved those ids, not only the Main toolbar.
    expect(arrows.hiddenCommandIds).toEqual(["tool.art.equilibriumArrow"]);
    expect(arrows.itemOrder["core.arrows.items"]).toEqual(["tool.art.retroArrow", "tool.art.reactionArrow"]);
  });

  it("is idempotent and leaves already-migrated or unrelated state untouched", () => {
    const once = migrateRenamedCommandIdsInLayoutState(legacyLayout);
    const twice = migrateRenamedCommandIdsInLayoutState(once);
    expect(twice).toEqual(once);

    // No renamed id anywhere → the very same object comes back (cheap and allocation-free).
    const modern = {
      version: 1,
      toolsetOverrides: [{ toolsetId: "core.main", hiddenCommandIds: ["tool.select"] }],
      userToolsets: []
    };
    expect(migrateRenamedCommandIdsInLayoutState(modern)).toBe(modern);
    expect(migrateRenamedCommandIdsInLayoutState(undefined)).toBeUndefined();
    expect(migrateRenamedCommandIdsInLayoutState({ version: 1 })).toEqual({ version: 1 });
  });

  it("keeps a hidden legacy arrow hidden after the registry applies the migrated layout", () => {
    // End to end: the saved intent (Reaction Arrow hidden) must still apply against new ids.
    const registry = createDesktopToolsetRegistry(legacyLayout);
    const mainCommandIds = registry
      .listToolsets()
      .filter((toolset) => toolset.id === "core.main")
      .flatMap((toolset) => toolset.groups.flatMap((group) => group.items.map((item) => item.commandId)));

    expect(mainCommandIds).not.toContain("tool.art.reactionArrow");
    expect(mainCommandIds).not.toContain("tool.reactionArrow");
  });
});
