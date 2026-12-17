import {
  createOpenWarningsAction,
  drawnStructureSettingsToolsetId,
  KEYBOARD_PREFERENCES_COMMAND_ID,
  PREFERENCES_COMMAND_ID,
  ringInspectorToolsetId,
  toggleDrawnStructureSettingsCommandId,
  toggleRingInspectorCommandId,
  toolbarCustomizationActions,
  viewActions,
  type CommandSpec
} from "../../commands";
import { SPIN3D_DEBUGGER_COMMAND_ID, SPIN3D_DEBUGGER_WINDOW_KIND } from "../../conformerDebug";
import { openBrowserUtilityWindow } from "../../documentWindow/browserGates";
import { NO_OPEN_WARNINGS_REASON, type OpenWarningsReport } from "../../openWarnings";
import { nativeWindowOpening, perfHook, perfProbe, perfToggleResolved } from "../../perf/runtime";
import { isDesktopRuntime, PREFERENCES_WINDOW_KIND } from "../../window-manager";
import type { RegisterCoreCommand } from "./types";

export interface ViewCommandContext {
  setStatus: (message: string) => void;
  toggleToolset: (toolsetId: string) => Promise<void>;
  setRulersVisible: (next: boolean | ((current: boolean) => boolean)) => void;
  setCrosshairsVisible: (next: boolean | ((current: boolean) => boolean)) => void;
}

export function registerViewCommands(
  register: RegisterCoreCommand,
  context: ViewCommandContext
): void {
  const { setStatus, toggleToolset, setRulersVisible, setCrosshairsVisible } = context;
  const keyboardPreferences: CommandSpec = {
    id: KEYBOARD_PREFERENCES_COMMAND_ID, title: "Keyboard Preferences", icon: "inspector", source: "core"
  };
  [...viewActions, keyboardPreferences].forEach((action) => {
    register(action, () => {
      if (action.id === PREFERENCES_COMMAND_ID || action.id === KEYBOARD_PREFERENCES_COMMAND_ID) {
        const keyboard = action.id === KEYBOARD_PREFERENCES_COMMAND_ID;
        if (!isDesktopRuntime()) {
          const perfWindow = perfHook(() => perfProbe?.expectSignal("command-finished", action.id));
          setStatus(openBrowserUtilityWindow(PREFERENCES_WINDOW_KIND, keyboard ? "keyboard" : "")
            ? "Preferences opened in browser"
            : "Preferences pop-up blocked");
          if (perfWindow) perfHook(() => perfProbe?.complete(perfWindow, "command-finished"));
          return;
        }
        const input = perfHook(() => perfProbe?.expectSignal("window-painted", action.id));
        void (async () => {
          // Diagnostics have their own transport; the app command keeps its original contract.
          const open = perfHook(() => nativeWindowOpening("preferences", action.id));
          const { invoke } = await import("@tauri-apps/api/core");
          if (keyboard) {
            await invoke("toggle_preferences_window", { keyboard: true });
          } else {
            await invoke("toggle_preferences_window");
          }
          perfHook(() => perfToggleResolved("preferences", open, input));
        })().catch((error: unknown) => {
          if (input) perfHook(() => perfProbe?.complete(input, "failed"));
          setStatus(`Preferences unavailable: ${error instanceof Error ? error.message : String(error)}`);
        });
        return;
      }

      if (action.id === SPIN3D_DEBUGGER_COMMAND_ID) {
        if (!isDesktopRuntime()) {
          setStatus(openBrowserUtilityWindow(SPIN3D_DEBUGGER_WINDOW_KIND)
            ? "3D debugger opened in browser"
            : "3D debugger pop-up blocked");
          return;
        }
        const input = perfHook(() => perfProbe?.expectSignal("window-painted", action.id));
        void (async () => {
          // Diagnostics have their own transport; the app command keeps its original contract.
          const open = perfHook(() => nativeWindowOpening("spin3d-debugger", action.id));
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("toggle_spin3d_debugger_window");
          perfHook(() => perfToggleResolved("spin3d-debugger", open, input));
        })().catch(() => {
          if (input) perfHook(() => perfProbe?.complete(input, "failed"));
          setStatus("3D debugger unavailable");
        });
        return;
      }

      if (action.id === toggleRingInspectorCommandId) {
        void toggleToolset(ringInspectorToolsetId);
        return;
      }

      if (action.id === toggleDrawnStructureSettingsCommandId) {
        void toggleToolset(drawnStructureSettingsToolsetId);
        return;
      }

      if (action.id === "view.toggleRulers") {
        setRulersVisible((visible) => !visible);
        return;
      }

      if (action.id === "view.toggleCrosshairs") {
        setCrosshairsVisible((visible) => !visible);
      }
    });
  });
}

export interface ToolbarCustomizationCommandContext {
  setStatus: (message: string) => void;
}

export function registerToolbarCustomizationCommands(
  register: RegisterCoreCommand,
  context: ToolbarCustomizationCommandContext
): void {
  const { setStatus } = context;
  toolbarCustomizationActions.forEach((action) => {
    register(action, () => {
      setStatus(action.disabledReason ?? "Toolbar customization UI is not implemented yet");
    });
  });
}

export interface OpenWarningsCommandContext {
  openWarnings: OpenWarningsReport | undefined;
  openWarningsRef: { current: OpenWarningsReport | undefined };
  setStatus: (message: string) => void;
  setOpenWarningsListOpen: (next: boolean | ((current: boolean) => boolean)) => void;
}

export function registerOpenWarningsCommands(
  register: RegisterCoreCommand,
  context: OpenWarningsCommandContext
): void {
  const { openWarnings, openWarningsRef, setStatus, setOpenWarningsListOpen } = context;
  register(createOpenWarningsAction({ hasOpenWarnings: openWarnings !== undefined }), () => {
    if (!openWarningsRef.current) {
      setStatus(NO_OPEN_WARNINGS_REASON);
      return;
    }
    setOpenWarningsListOpen((open) => !open);
  });
}
