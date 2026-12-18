import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";
import { NativeStylePresets } from "@chemdraft/chem-core";

import {
  buildAppMenuModel,
  flattenAppMenuCommands,
  formatMenuShortcut,
  nativeRoutedCommandIds,
  PLUGIN_MANAGER_COMMAND_ID,
  PLUGIN_UPDATES_COMMAND_ID,
  pluginUpdatesAvailableMenuItem,
  type AppMenuCommand,
  type AppMenuContext
} from "./appMenu";
import { pluginItemsForNativeMenu } from "./plugins/nativePluginMenu";
import { VIBE_CODE_STARTER_COMMAND_ID } from "./commands/vibeCodeStarter";
import { nativeStylePresetCommandId } from "./commands";
import { WINDOW_ACTION_EVENT, windowCommandIds } from "./windowCommands";
import { readMainWindowSources } from "./testSupport/mainWindowSources";

const EMPTY_CONTEXT: AppMenuContext = {
  rulersVisible: true,
  crosshairsVisible: true,
  canUndo: false,
  canRedo: false,
  hasSelection: false,
  hasSelectedMolecule: false,
  canConvertTextToAtomLabel: true,
  canClearIsotope: true,
  platform: "macos",
  toolbars: []
};

/**
 * Parse the authoritative routed-command list (`MENU_COMMAND_IDS`) out of the Rust source. Entries
 * are either string literals or `SCREAMING_CASE` constant references, which we resolve to their
 * `const IDENT: &str = "…"` values. This is what keeps the web menu and native menu in lock-step.
 */
function parseNativeMenuCommandIds(): string[] {
  const libPath = fileURLToPath(new URL("../src-tauri/src/lib.rs", import.meta.url));
  const source = readFileSync(libPath, "utf8");

  const block = source.match(/const MENU_COMMAND_IDS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
  if (!block) {
    throw new Error("Could not find MENU_COMMAND_IDS in lib.rs");
  }
  const body = block[1];

  const ids = new Set<string>();
  for (const match of body.matchAll(/"([^"]+)"/g)) {
    ids.add(match[1]);
  }
  for (const match of body.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)) {
    const constMatch = source.match(new RegExp(`const ${match[1]}:\\s*&str\\s*=\\s*"([^"]+)"`));
    if (!constMatch) {
      throw new Error(`Could not resolve MENU_COMMAND_IDS constant ${match[1]}`);
    }
    ids.add(constMatch[1]);
  }
  return [...ids];
}

/** The Linux Window menu's routed command ids (`LINUX_WINDOW_COMMAND_IDS` in lib.rs), resolved. */
function parseLinuxWindowCommandIds(): string[] {
  const source = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  const block = source.match(/const LINUX_WINDOW_COMMAND_IDS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
  if (!block) throw new Error("Could not find LINUX_WINDOW_COMMAND_IDS in lib.rs");
  return [...block[1].matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)].map(([, name]) => {
    const value = source.match(new RegExp(`const ${name}:\\s*&str\\s*=\\s*"([^"]+)"`));
    if (!value) throw new Error(`Could not resolve LINUX_WINDOW_COMMAND_IDS constant ${name}`);
    return value[1];
  });
}

describe("Linux Window menu", () => {
  it("routes each native Linux Window item to a registry window command", () => {
    expect(parseLinuxWindowCommandIds()).toEqual(windowCommandIds);
    expect(windowCommandIds).toEqual(["window.minimize", "window.toggleMaximize", "window.close"]);
    const native = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
    expect(native).toContain(`const WINDOW_ACTION_EVENT: &str = "${WINDOW_ACTION_EVENT}";`);
    // Routed through the same click path as every other menu item, after the Close-id mapping.
    const click = native.split(".on_menu_event(")[1]!.split(".on_window_event(")[0]!;
    expect(click).toMatch(/let command_id = linux_menu_command_id\(command_id\);\s*if \(is_routed_menu_command\(command_id\)/);
    expect(native.split("fn is_routed_menu_command")[1]!.split("\n}\n")[0])
      .toContain('(cfg!(target_os = "linux") && LINUX_WINDOW_COMMAND_IDS.contains(&command_id))');
    const main = readMainWindowSources();
    expect(main).toContain("for (const command of windowCommands({ isDesktop: isDesktopRuntime(), platform: detectDesktopShortcutPlatform() })) {");
  });

  it.each(["macos", "windows", "linux"] as const)("keeps the window commands out of the shared menu model on %s", platform => {
    // The web bar has no Window menu, and macOS/Windows show the OS's own predefined items.
    const model = buildAppMenuModel({ ...EMPTY_CONTEXT, platform });
    const ids = flattenAppMenuCommands(model).map(item => item.commandId);
    for (const id of windowCommandIds) {
      expect(ids).not.toContain(id);
      expect(parseNativeMenuCommandIds()).not.toContain(id);
    }
  });
});

describe("Structure ▸ Clear Isotope", () => {
  const item = (context: AppMenuContext) => flattenAppMenuCommands(buildAppMenuModel(context))
    .find(command => command.commandId === "atom.clearIsotope");

  it("is a Structure menu item for the atom.clearIsotope command, enabled only when a selected atom has an isotope", () => {
    const structure = buildAppMenuModel({ ...EMPTY_CONTEXT, canClearIsotope: false }).find(section => section.id === "structure")!;
    expect(structure.items.some(entry => entry.kind === "command" && entry.commandId === "atom.clearIsotope")).toBe(true);
    expect(item({ ...EMPTY_CONTEXT, canClearIsotope: false })).toMatchObject({ label: "Clear Isotope", enabled: false });
    expect(item({ ...EMPTY_CONTEXT, canClearIsotope: true })).toMatchObject({ label: "Clear Isotope", enabled: true });
  });

  it.each(["macos", "windows", "linux"] as const)("is the same item on %s", platform => {
    expect(item({ ...EMPTY_CONTEXT, platform, canClearIsotope: true })).toMatchObject({ label: "Clear Isotope", enabled: true });
  });

  it("is routed through the shared registry by MainWindow", () => {
    expect(readMainWindowSources()).toContain("id: clearIsotopeCommandId");
  });
});

describe("Interactive 3D in the app menu", () => {
  it.each(["macos", "windows", "linux"] as const)("is left out, not disabled, when the build cannot run it on %s", platform => {
    const ids = (unavailableCommandIds?: ReadonlySet<string>) =>
      flattenAppMenuCommands(buildAppMenuModel({ ...EMPTY_CONTEXT, platform, unavailableCommandIds })).map(item => item.commandId);
    expect(ids()).toContain("structure.openInteractive3d");
    expect(ids(new Set())).toEqual(ids());
    const without = ids(new Set(["structure.openInteractive3d"]));
    expect(without).not.toContain("structure.openInteractive3d");
    expect(without).toContain("structure.cleanup2d");
    const structure = buildAppMenuModel({ ...EMPTY_CONTEXT, platform, unavailableCommandIds: new Set(["structure.openInteractive3d"]) })
      .find(section => section.id === "structure")!;
    // No dangling separator where the item was (the drawing-style block brings its own).
    expect(structure.items.filter((item, index, items) => item.kind === "separator" && items[index + 1]?.kind === "separator")).toEqual([]);
  });
});

describe("app menu model", () => {
  it.each([["macos", "app"], ["windows", "help"]] as const)("places About ChemDraft in the %s menu", (platform, sectionId) => {
    const sections = buildAppMenuModel({ ...EMPTY_CONTEXT, platform });
    const about = expect.objectContaining({ kind: "command", commandId: "help.about", label: "About ChemDraft", enabled: true });
    const section = sections.find(section => section.id === sectionId)!;
    expect(section.items).toContainEqual(about);
    if (platform === "macos") expect(section.items[0]).toEqual(about);
    expect(flattenAppMenuCommands(sections).filter(item => item.commandId === "help.about")).toHaveLength(1);
  });

  it("uses the same routed About command in the native app and Help menus", () => {
    const native = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
    const macMenu = native.split("fn create_native_app_menu<R: Runtime>")[1]!.split("fn create_page_setup_menu")[0]!;
    expect(macMenu).toMatch(/&\[\s*&about_menu_item\(app\)\?/);
    const helpMenu = native.split('"Help",\n                true,')[1]!.split("],")[0]!;
    expect(helpMenu).toMatch(/#\[cfg\(not\(target_os = "macos"\)\)\]\s*&about_menu_item\(app\)\?/);
    expect(parseNativeMenuCommandIds()).toContain("help.about");
  });

  it.each(["macos", "windows"] as const)("keeps a separate plugin alias block after the drawing styles on %s", platform => {
    const context = { ...EMPTY_CONTEXT, platform };
    const base = buildAppMenuModel(context).find(section => section.id === "structure")!;
    const aliases: AppMenuCommand[] = ["first", "second"].map(name => ({
      kind: "command", id: `menu.test.${name}`, commandId: `plugin.test.${name}`,
      label: name, enabled: true, pluginContributed: true
    }));
    const model = buildAppMenuModel({ ...context, pluginMenuItems: aliases.map(command => ({ location: "structure", command })) });
    const structure = model.find(section => section.id === "structure")!;
    expect(base.items.slice(-NativeStylePresets.length)).toEqual(NativeStylePresets.map(preset =>
      expect.objectContaining({ kind: "command", commandId: nativeStylePresetCommandId(preset.id) })));
    expect(structure.items.slice(0, base.items.length)).toEqual(base.items);
    expect(structure.items.slice(base.items.length)).toEqual([expect.objectContaining({ kind: "separator" }), ...aliases]);
    expect(nativeRoutedCommandIds(model)).toEqual(nativeRoutedCommandIds(buildAppMenuModel(context)));
  });

  it.each(["MacIntel", "Win32"])("shows the counted plugin update notice only for available offers on %s", platform => {
    vi.stubGlobal("navigator", { platform });
    try {
      const context = { ...EMPTY_CONTEXT, platform: platform === "MacIntel" ? "macos" as const : "windows" as const };
      for (const count of [undefined, 0, -1]) {
        const model = buildAppMenuModel({ ...context, availablePluginUpdateCount: count });
        expect(flattenAppMenuCommands(model).some(item => item.commandId === PLUGIN_UPDATES_COMMAND_ID)).toBe(false);
      }
      const model = buildAppMenuModel({ ...context, availablePluginUpdateCount: 2 });
      const plugins = model.find(section => section.id === "plugins")!;
      const notice = flattenAppMenuCommands([plugins]).filter(item => item.commandId === PLUGIN_UPDATES_COMMAND_ID);
      expect(PLUGIN_UPDATES_COMMAND_ID).toBe("plugins.showUpdates");
      expect(notice).toEqual([expect.objectContaining({ label: "Plugin Updates Available (2)…", enabled: true, coreRouted: true })]);
      expect(notice[0]?.pluginContributed).not.toBe(true);
      expect(nativeRoutedCommandIds(model)).not.toContain(PLUGIN_UPDATES_COMMAND_ID);
      expect(pluginItemsForNativeMenu(pluginUpdatesAvailableMenuItem(2))).toEqual([{
        id: PLUGIN_UPDATES_COMMAND_ID, coreRouted: true,
        label: "Plugin Updates Available (2)…", enabled: true, location: "plugins"
      }]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("dispatches explicitly core-routed dynamic native items to the core command on both platforms", () => {
    const source = readFileSync("apps/desktop/src-tauri/src/lib.rs", "utf8");
    expect(source).toContain("#[serde(default)]\n    core_routed: bool");
    const routing = source.split("fn is_core_routed_dynamic_menu_command")[1]?.split("fn plugin_menu_items_in")[0];
    expect(routing).toContain("item.core_routed && item.id == command_id");
    const click = source.split(".on_menu_event(")[1]?.split(".on_window_event(")[0];
    expect(click).toContain([
      "|| is_core_routed_dynamic_menu_command(command_id, &current_plugin_menu_items(app))",
      "            {",
      "                let handoff = app_handoff::arm_native_menu(app, command_id);",
      "                if let Err(error) = handoff.and_then(|invocation| emit_menu_command(app, command_id, invocation)) {"
    ].join("\n"));
    const endpoint = readFileSync("apps/desktop/src-tauri/src/app_handoff/endpoint.rs", "utf8");
    const arming = endpoint.split("fn arm_native_menu")[1]?.split("fn store")[0];
    expect(arming).toMatch(/if !command\.starts_with\("plugin\."\)[^{]*\{\s*return Ok\(None\);/);
    expect([PLUGIN_MANAGER_COMMAND_ID, PLUGIN_UPDATES_COMMAND_ID].some(id => id.startsWith("plugin."))).toBe(false);
    const emit = source.split("fn emit_menu_command")[1]?.split("fn emit_command_to_main")[0];
    expect(emit).toContain("if target_label == MAIN_WINDOW_LABEL {\n        return emit_command_to_main(app, command_id);");
    const main = readMainWindowSources();
    expect(main).toContain("for (const commandId of [PLUGIN_MANAGER_COMMAND_ID, PLUGIN_UPDATES_COMMAND_ID]) register(");
    expect(main).not.toContain("plugin.runtime.showUpdates");
  });

  it.each(["MacIntel", "Win32"])("places Insert > Templates… after Edit on %s", platform => {
    vi.stubGlobal("navigator", { platform });
    try {
      const context = { ...EMPTY_CONTEXT, platform: platform === "MacIntel" ? "macos" as const : "windows" as const };
      const model = buildAppMenuModel(context);
      const index = model.findIndex(section => section.id === "edit");
      expect(model.slice(index, index + 3).map(section => section.id)).toEqual(["edit", "insert", "view"]);
      // Insert holds Table… (tables) and Templates… (structure templates) since both landed.
      expect(model[index + 1]!.items).toEqual([
        expect.objectContaining({ commandId: "table.insertDialog", label: "Table…" }),
        expect.objectContaining({ commandId: "template.insertDialog", label: "Templates…" })
      ]);
    } finally { vi.unstubAllGlobals(); }
  });
  it("routes synced plugin items by section in the shared native builder for both platforms", () => {
    const source = readFileSync("apps/desktop/src-tauri/src/lib.rs", "utf8");
    const builder = source.split("fn create_app_menu_for_toolsets<R: Runtime>")[1]?.split("/// Close Window")[0];
    expect(builder).toContain('plugin_menu_items_in(plugin_items, "structure")');
    expect(builder).toContain("structure_menu.append");
    expect(builder).toContain("&structure_menu,");
    expect(builder).toContain('plugin_menu_items_in(plugin_items, "plugins")');
    expect(builder).toContain("plugins_menu.append");
    expect(builder).toContain("&plugins_menu,");
    const analyze = source.split("fn build_analyze_submenu<R: Runtime>")[1]?.split("fn create_app_menu")[0];
    expect(analyze).toContain('plugin_menu_items_in(plugin_items, "analyze")');
    const install = source.split("fn install_app_menu<R: Runtime>")[1]?.split("fn reinstall_app_menu")[0];
    expect(install).toContain('#[cfg(target_os = "macos")]\n    app.set_menu(menu)?;');
    expect(install).toContain('#[cfg(not(target_os = "macos"))]');
    expect(install).toContain("app.get_webview_window(MAIN_WINDOW_LABEL)");
    expect(install).toContain("window.set_menu(menu)?;");
  });

  it("exposes routed Select All with the same command and accelerator as the native menu", () => {
    const command = flattenAppMenuCommands(buildAppMenuModel(EMPTY_CONTEXT)).find(item => item.commandId === "edit.selectAll");
    expect(command).toMatchObject({ label: "Select All", accelerator: "Cmd+A", enabled: true });
    expect(command?.nativePredefined).toBeFalsy();
    expect(parseNativeMenuCommandIds()).toContain("edit.selectAll");
  });
  it.each(["MacIntel", "Win32"])("omits kept-drawing actions from the menu on %s", (platform) => {
    vi.stubGlobal("navigator", { platform });
    try {
      const context = { ...EMPTY_CONTEXT, platform: platform === "MacIntel" ? "macos" as const : "windows" as const };
      const commands = flattenAppMenuCommands(buildAppMenuModel(context));
      for (const id of ["document.saveUnrestoredTabs", "document.discardUnrestoredTabs"]) {
        expect(commands.some(command => command.commandId === id)).toBe(false);
        expect(parseNativeMenuCommandIds()).not.toContain(id);
      }
      const source = readFileSync("apps/desktop/src-tauri/src/lib.rs", "utf8");
      expect(source).not.toContain('"Save Unrestored Tabs…"');
      expect(source).not.toContain('"Discard Unrestored Tabs…"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("stays in sync with the native menu's routed command ids (lib.rs MENU_COMMAND_IDS)", () => {
    const nativeIds = parseNativeMenuCommandIds();
    const webIds = nativeRoutedCommandIds(buildAppMenuModel(EMPTY_CONTEXT));

    // Sanity: the parse actually found the native list (guards against a silent regex miss).
    expect(nativeIds.length).toBeGreaterThan(20);
    expect([...webIds].sort()).toEqual([...nativeIds].sort());
  });

  it("exposes the OS-predefined clipboard commands as web commands but excludes them from the native set", () => {
    const commands = flattenAppMenuCommands(buildAppMenuModel(EMPTY_CONTEXT));
    const predefined = commands.filter((command) => command.nativePredefined).map((command) => command.commandId);
    expect(predefined).toEqual(["clipboard.cut", "clipboard.copy", "clipboard.paste"]);

    const routed = nativeRoutedCommandIds(buildAppMenuModel(EMPTY_CONTEXT));
    expect(routed).not.toContain("clipboard.paste");
  });

  // Tester report: no working Undo. AppKit's predefined Undo only reaches the webview's text undo
  // manager, so Edit ▸ Undo/Redo must be routed commands that reach the document history.
  it("routes Edit ▸ Undo ⌘Z and Redo ⇧⌘Z to the document, first in the Edit menu", () => {
    const edit = buildAppMenuModel(EMPTY_CONTEXT).find((section) => section.id === "edit");
    const [undo, redo, divider] = edit?.items ?? [];
    expect(undo).toMatchObject({ kind: "command", commandId: "edit.undo", label: "Undo", shortcut: "⌘Z" });
    expect(redo).toMatchObject({ kind: "command", commandId: "edit.redo", label: "Redo", shortcut: "⇧⌘Z" });
    expect(divider?.kind).toBe("separator");
    expect((undo as AppMenuCommand).nativePredefined).toBeFalsy();
    expect((redo as AppMenuCommand).nativePredefined).toBeFalsy();

    const routed = nativeRoutedCommandIds(buildAppMenuModel(EMPTY_CONTEXT));
    expect(routed).toContain("edit.undo");
    expect(routed).toContain("edit.redo");
  });

  it("reflects toggle state on checkable items", () => {
    const model = buildAppMenuModel({ ...EMPTY_CONTEXT, rulersVisible: false, crosshairsVisible: true });
    const commands = flattenAppMenuCommands(model);
    expect(commands.find((command) => command.commandId === "view.toggleRulers")?.checked).toBe(false);
    expect(commands.find((command) => command.commandId === "view.toggleCrosshairs")?.checked).toBe(true);
  });

  it("disables selection-dependent items until there is a selection", () => {
    const empty = flattenAppMenuCommands(buildAppMenuModel(EMPTY_CONTEXT));
    expect(empty.find((command) => command.commandId === "clipboard.copy")?.enabled).toBe(false);
    expect(empty.find((command) => command.commandId === "chemistry.validateSelection")?.enabled).toBe(false);
    expect(empty.find((command) => command.commandId === "edit.undo")?.enabled).toBe(false);

    const active = flattenAppMenuCommands(
      buildAppMenuModel({ ...EMPTY_CONTEXT, hasSelection: true, hasSelectedMolecule: true, canUndo: true })
    );
    expect(active.find((command) => command.commandId === "clipboard.copy")?.enabled).toBe(true);
    expect(active.find((command) => command.commandId === "chemistry.validateSelection")?.enabled).toBe(true);
    expect(active.find((command) => command.commandId === "edit.undo")?.enabled).toBe(true);
  });

  it("mirrors the dynamic View ▸ Toolbars submenu from context", () => {
    const model = buildAppMenuModel({
      ...EMPTY_CONTEXT,
      toolbars: [
        { id: "tb1", commandId: "view.toolset.toggle.core.main", title: "Main Toolbar", checked: true },
        { id: "tb2", commandId: "view.toolset.toggle.core.art", title: "Art Toolbar", checked: false }
      ]
    });
    const view = model.find((section) => section.id === "view");
    const toolbars = view?.items.find((item) => item.kind === "submenu" && item.id === "view.toolbars");
    expect(toolbars?.kind).toBe("submenu");
    if (toolbars?.kind === "submenu") {
      expect(toolbars.items.map((item) => (item.kind === "command" ? item.commandId : item.kind))).toEqual([
        "view.toolset.toggle.core.main",
        "view.toolset.toggle.core.art"
      ]);
    }

    // Dynamic toggles must not leak into the native-parity set.
    expect(nativeRoutedCommandIds(model)).not.toContain("view.toolset.toggle.core.main");
  });

  it("formats accelerators as mac glyphs", () => {
    expect(formatMenuShortcut("Cmd+N")).toBe("⌘N");
    expect(formatMenuShortcut("Shift+Cmd+S")).toBe("⇧⌘S");
    expect(formatMenuShortcut("Cmd+,")).toBe("⌘,");
    expect(formatMenuShortcut(undefined)).toBeUndefined();
  });

  it("presents the expected top-level sections", () => {
    expect(buildAppMenuModel(EMPTY_CONTEXT).map((section) => section.label)).toEqual([
      "ChemDraft",
      "File",
      "Edit",
      "Insert",
      "View",
      "Structure",
      "Tools",
      "Analyze",
      "Plugins",
      "Help"
    ]);
  });

  it("exposes Insert after Edit and before View with the routed Table command", () => {
    const model = buildAppMenuModel(EMPTY_CONTEXT);
    const index = model.findIndex((section) => section.id === "insert");
    expect(model[index - 1]?.id).toBe("edit");
    expect(model[index + 1]?.id).toBe("view");
    // Templates… (structure templates) shares the Insert menu.
    expect(model[index]?.items).toEqual([
      expect.objectContaining({ kind: "command", commandId: "table.insertDialog", label: "Table…", enabled: true }),
      expect.objectContaining({ kind: "command", commandId: "template.insertDialog", label: "Templates…" })
    ]);
    expect(nativeRoutedCommandIds(model)).toContain("table.insertDialog");
  });

  it.each(["macos", "windows"] as const)("exposes the plugin manager and starter in order on %s", platform => {
    const model = buildAppMenuModel({ ...EMPTY_CONTEXT, platform });
    const plugins = model.find((section) => section.id === "plugins");

    expect(plugins?.label).toBe("Plugins");
    expect(plugins?.items).toEqual([
      expect.objectContaining({
        kind: "command",
        commandId: PLUGIN_MANAGER_COMMAND_ID,
        label: "Add or Remove Plugins…",
        enabled: true
      }),
      expect.objectContaining({ kind: "separator" }),
      expect.objectContaining({
        kind: "command",
        commandId: VIBE_CODE_STARTER_COMMAND_ID,
        label: "Vibe Code Your Own Plugin…",
        enabled: true
      })
    ]);
    expect(nativeRoutedCommandIds(model)).toContain(PLUGIN_MANAGER_COMMAND_ID);
    expect(nativeRoutedCommandIds(model)).toContain(VIBE_CODE_STARTER_COMMAND_ID);
    const source = readFileSync("apps/desktop/src-tauri/src/lib.rs", "utf8");
    const builder = source.split("let plugins_menu =")[1]!.split("let plugins_plugin_items")[0]!;
    expect(builder).toMatch(/"plugins.manage",\s*"Add or Remove Plugins…"[\s\S]*PredefinedMenuItem::separator\(app\)[\s\S]*"plugins.vibeCodeStarter",\s*"Vibe Code Your Own Plugin…"/);
  });

  it("appends plugin menu items to their target section without disturbing the native routed set", () => {
    const pluginItem: AppMenuCommand = {
      kind: "command",
      id: "menu.massFragment.analyze",
      commandId: "plugin.massFragment.analyzeSelectedStructure",
      label: "Analyze Mass / m/z",
      enabled: true,
      pluginContributed: true
    };

    const model = buildAppMenuModel({
      ...EMPTY_CONTEXT,
      pluginMenuItems: [{ location: "analyze", command: pluginItem }]
    });

    // Item lands in Analyze; no new top-level section appears for a known location.
    expect(model.map((section) => section.label)).toEqual([
      "ChemDraft",
      "File",
      "Edit",
      "Insert",
      "View",
      "Structure",
      "Tools",
      "Analyze",
      "Plugins",
      "Help"
    ]);
    const analyze = model.find((section) => section.id === "analyze");
    const analyzeCommandIds = flattenAppMenuCommands(analyze ? [analyze] : []).map((item) => item.commandId);
    expect(analyzeCommandIds).toContain("plugin.massFragment.analyzeSelectedStructure");

    // Plugin items are excluded from the native-routed set (native menu does not route them yet),
    // so the routed set is identical to the pure core menu — the drift test stays meaningful.
    expect(nativeRoutedCommandIds(model)).not.toContain("plugin.massFragment.analyzeSelectedStructure");
    expect(nativeRoutedCommandIds(model).sort()).toEqual(
      nativeRoutedCommandIds(buildAppMenuModel(EMPTY_CONTEXT)).sort()
    );
  });

  it("contains no NMR entry anywhere in the core menu model (M39 core-only build)", () => {
    // The core-only ChemDraft must not know the NMR plugin exists: no core command id or label may
    // reference it. NMR menu items can appear only as pluginMenuItems supplied by an installed plugin.
    const commands = flattenAppMenuCommands(buildAppMenuModel(EMPTY_CONTEXT));
    expect(commands.length).toBeGreaterThan(20);
    expect(commands.some((command) => /nmr/i.test(command.commandId) || /nmr/i.test(command.label))).toBe(false);
  });

  it("appends contributed items after the core Plugins commands and a separator", () => {
    const model = buildAppMenuModel({
      ...EMPTY_CONTEXT,
      pluginMenuItems: [
        {
          location: "plugins",
          command: {
            kind: "command",
            id: "menu.demo.open",
            commandId: "plugin.demo.open",
            label: "Open Demo",
            enabled: true,
            pluginContributed: true
          }
        }
      ]
    });

    const plugins = model.find((section) => section.id === "plugins");
    expect(plugins?.items.map((item) => (item.kind === "command" ? item.commandId : item.kind))).toEqual([
      PLUGIN_MANAGER_COMMAND_ID,
      "separator",
      VIBE_CODE_STARTER_COMMAND_ID,
      "separator",
      "plugin.demo.open"
    ]);
    expect(nativeRoutedCommandIds(model)).toContain(PLUGIN_MANAGER_COMMAND_ID);
    expect(nativeRoutedCommandIds(model)).not.toContain("plugin.demo.open");
  });
});

describe("native Window and full-screen menus", () => {
  const source = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");

  it("uses Tauri's reserved Window menu ID in the shared native builder", () => {
    const builder = source.split("fn create_app_menu_for_toolsets<R: Runtime>")[1]!.split("/// Close Window")[0]!;
    const windowMenu = builder.split('"Window",')[1]!.split('"Help",')[0]!;
    expect(builder).toMatch(/Submenu::with_id_and_items\(\s*app,\s*tauri::menu::WINDOW_SUBMENU_ID,\s*"Window",/);
    expect(windowMenu).toContain("PredefinedMenuItem::minimize(app, None)");
    expect(windowMenu).toContain("PredefinedMenuItem::maximize(app, None)");
    expect(windowMenu).toContain("CLOSE_WINDOW_WINDOW_MENU_ID");
    // macOS and Windows keep muda's predefined items; Windows keeps the predefined Close Window.
    expect(windowMenu).toMatch(/#\[cfg\(not\(target_os = "linux"\)\)\]\s*&PredefinedMenuItem::minimize\(app, None\)/);
    expect(windowMenu).toMatch(/#\[cfg\(not\(target_os = "linux"\)\)\]\s*&PredefinedMenuItem::maximize\(app, None\)/);
    expect(windowMenu).toMatch(/#\[cfg\(windows\)\]\s*&PredefinedMenuItem::close_window\(app, None\)/);
    expect(windowMenu.match(/PredefinedMenuItem::(?:minimize|maximize|close_window)\(/g)).toHaveLength(3);
    // muda leaves the predefined items out of GTK menus, so Linux builds ordinary items instead.
    expect(windowMenu).toMatch(/#\[cfg\(target_os = "linux"\)\]\s*&linux_window_menu_item\(app, WINDOW_MINIMIZE_COMMAND_ID\)\?/);
    expect(windowMenu).toMatch(/#\[cfg\(target_os = "linux"\)\]\s*&linux_window_menu_item\(app, WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID\)\?/);
    expect(windowMenu).toMatch(/#\[cfg\(target_os = "linux"\)\]\s*&linux_window_menu_item\(app, WINDOW_CLOSE_COMMAND_ID\)\?/);
  });

  it("builds one native full-screen item in View with the current document state on macOS", () => {
    expect(source.match(/PredefinedMenuItem::fullscreen\(/g)).toHaveLength(1);
    const builder = source.split("fn create_app_menu_for_toolsets<R: Runtime>")[1]!.split("/// Close Window")[0]!;
    expect(builder).toContain("let view_menu = create_view_menu(app, entries, view_state, scheme)?;");
    expect(builder).toMatch(/#\[cfg\(target_os = "macos"\)\]\s*let fullscreen = \{/);
    expect(builder).toMatch(/let is_fullscreen = main_ns_window\(app\)\s*\.is_some_and\(\|window\| window\.styleMask\(\)\.contains\(NSWindowStyleMask::FullScreen\)\)/);
    expect(builder).toContain("PredefinedMenuItem::fullscreen(app, Some(fullscreen_menu_title(is_fullscreen)))");
    expect(builder).toContain("view_menu.append_items(&[&PredefinedMenuItem::separator(app)?, &item])?;");
    expect(builder).toContain("state.0.lock().unwrap().replace(fullscreen)");
    const viewMenu = source.split("fn create_view_menu<R: Runtime>")[1]!.split("/// One Toolbars-menu row")[0]!;
    expect(viewMenu).toMatch(/Submenu::with_items\(\s*app,\s*"View",/);
  });

  it("retitles the latest item when the document finishes entering or leaving full screen", () => {
    const observer = source.split("fn observe_document_fullscreen<R: Runtime>")[1]!.split("/// One Toolbars-menu row")[0]!;
    expect(observer).toContain("(NSWindowDidEnterFullScreenNotification, true)");
    expect(observer).toContain("(NSWindowDidExitFullScreenNotification, false)");
    expect(observer).toMatch(/addObserverForName_object_queue_usingBlock\(\s*Some\(notification\),\s*Some\(window\),/);
    expect(observer).toContain("app.state::<FullscreenMenuItem<R>>();");
    expect(observer).toContain("let item = state.0.lock().unwrap().clone();");
    expect(observer).toContain("let title = fullscreen_menu_title(entered);");
    expect(observer).toMatch(/if current != title \{\s*item\.set_text\(title\)\?;/);
  });

  it("excludes secondary windows from AppKit's list when they are created", () => {
    const run = source.split("pub fn run() {")[1]!.split("fn start_macos_primary(")[0]!;
    const primaryArm = run.split("let builder = if let Some(guard) = primary_lock {")[1]!.split("} else {")[0]!;
    expect(run).toMatch(/#\[cfg\(target_os = "macos"\)\]\s*let builder = if let Some\(guard\) = primary_lock/);
    const collectorArm = run.split(primaryArm)[1]!.split("};")[0]!;
    expect(collectorArm).toContain("builder.enable_macos_default_menu(false)");
    expect(collectorArm).not.toContain(".menu(");
    expect(primaryArm).toMatch(/\bbuilder\b[\s\S]*?\.menu\(create_app_menu\)/);
    expect(run).toMatch(/#\[cfg\(target_os = "macos"\)\]\s*let builder = builder\.manage\(FullscreenMenuItem::<tauri::Wry>\(Mutex::new\(None\)\)\);/);
    expect(run).toMatch(/#\[cfg\(target_os = "macos"\)\]\s*let builder = builder\.plugin\(\s*tauri::plugin::Builder::<tauri::Wry>::new\("windows-menu"\)\s*\.on_window_ready\(\|window\| \{[\s\S]*?if is_document_window\(window\.label\(\)\) \{\s*observe_document_fullscreen\(window\.app_handle\(\), native\);\s*\} else \{\s*native\.setExcludedFromWindowsMenu\(true\);[\s\S]*?\.build\(\),\s*\);/);
    expect(run).toMatch(/let builder = builder\.manage\(FullscreenMenuItem::<tauri::Wry>\(Mutex::new\(None\)\)\);[\s\S]*?let builder = builder\.plugin\([\s\S]*?new\("windows-menu"\)[\s\S]*?let app = builder\b[\s\S]*?\.build\(context\)[\s\S]*?app\.run\(/);
    const takeover = source.split("fn start_macos_primary(")[1]!.split("fn setup_primary_app(")[0]!;
    expect(takeover).toContain("install_app_menu(app, create_app_menu(app)?)?;");
    expect(takeover).toMatch(/create_main_window\(app\)\?;\s*setup_primary_app\(app\)/);
    const sharedSetup = source.split("fn setup_primary_app(")[1]!.split("const DEVELOPMENT_UPDATES_MESSAGE")[0]!;
    expect(sharedSetup).toMatch(/#\[cfg\(not\(target_os = "macos"\)\)\]\s*if let Err\(error\) = create_app_menu\(app\)\.and_then\(\|menu\| install_app_menu\(app, menu\)\)/);
    expect(takeover.indexOf("install_app_menu(app, create_app_menu(app)?)?;")).toBeLessThan(takeover.indexOf("create_main_window(app)?;"));
  });
});


describe("Preferences placement", () => {
  it("keeps native Preferences in the macOS application menu and Windows File menu", () => {
    const source = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
    const builder = source.split("fn create_app_menu_for_toolsets<R: Runtime>")[1]!.split("/// Close Window")[0]!;
    const fileMenu = builder.split('"File",')[1]!.split('"Edit",')[0]!;
    expect(fileMenu).toContain('#[cfg(not(target_os = "macos"))]\n                    &preferences_menu_item(app)?');
    expect(fileMenu.indexOf('"export.open"')).toBeLessThan(fileMenu.indexOf("&preferences_menu_item(app)?"));
    expect(source).toContain('#[cfg(target_os = "macos")]\nfn create_native_app_menu<R: Runtime>');
    const appMenu = source.split("fn create_native_app_menu<R: Runtime>")[1]!.split("fn create_page_setup_menu")[0]!;
    expect(appMenu.indexOf("PredefinedMenuItem::about")).toBeLessThan(appMenu.indexOf("&preferences_menu_item(app)?"));
    expect(appMenu.indexOf("&preferences_menu_item(app)?")).toBeLessThan(appMenu.indexOf("PredefinedMenuItem::services"));
    const item = source.split("fn preferences_menu_item<R: Runtime>")[1]!.split("fn create_view_menu")[0]!;
    expect(item).toContain("PREFERENCES_TOGGLE_COMMAND_ID");
    expect(item).toContain('native_menu_shortcut(app, PREFERENCES_TOGGLE_COMMAND_ID, "CmdOrCtrl+,")');
    const viewMenu = source.split("fn create_view_menu<R: Runtime>")[1]!.split("fn create_toolbars_menu")[0]!;
    expect(viewMenu).not.toContain("preferences");
    expect(source).toContain('const PREFERENCES_TOGGLE_COMMAND_ID: &str = "view.togglePreferences";');
  });

  it.each(["macos", "windows"] as const)("places Preferences in the platform menu on %s", platform => {
    const sections = buildAppMenuModel({ ...EMPTY_CONTEXT, platform });
    const owner = sections.find(section => section.items.some(item => item.kind === "command" && item.commandId === "view.togglePreferences"))!;
    expect(owner.id).toBe(platform === "macos" ? "app" : "file");
    const preferences = flattenAppMenuCommands(sections).filter(item => item.commandId === "view.togglePreferences");
    expect(preferences).toHaveLength(1);
    expect(preferences[0]).toMatchObject({ accelerator: "Cmd+,", shortcut: platform === "macos" ? "⌘," : "Ctrl+," });
    expect(flattenAppMenuCommands(sections.filter(section => section.id === "view")).some(item => item.commandId === "view.togglePreferences")).toBe(false);
  });
});
