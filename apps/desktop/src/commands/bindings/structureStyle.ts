import { applyPatches, type ChemDraftDocument, type CompatibilityWarning } from "@chemdraft/chem-core";
import {
  createBondStereoActions,
  createDoubleBondPositionActions,
  createFlippedBondStereoAction,
  nativeStylePresetActions,
  nativeStylePresetIdForCommand
} from "../../commands";
import type { CommitChemistryPolicy } from "../../commitChemistryGuard";
import type { NativeMoleculeSelectionPart } from "../../documentWindow/types/selectionTypes";
import { nativeBondStereoFlipDisabledReason } from "../../documentWorkflow";
import type { createMoleculeInspectorModel } from "../../moleculeInspectorModel";
import { nativeStylePresetPatchForSelection } from "../../nativeStylePresetCommand";
import type { RegisterCoreCommand } from "./types";

export interface StylePresetCommandContext {
  commitDocumentChange: (
    nextDocumentOrUpdate: ChemDraftDocument | ((current: ChemDraftDocument) => ChemDraftDocument),
    undoLabel?: string | ((before: ChemDraftDocument, after: ChemDraftDocument) => string),
    textCheckpointed?: boolean,
    assertFinalDocument?: (document: ChemDraftDocument) => ChemDraftDocument | void,
    chemistry?: CommitChemistryPolicy,
    write?: boolean
  ) => boolean;
  selectedNativeMoleculePartsRef: { current: NativeMoleculeSelectionPart[] };
  setSelectedNativeMoleculeParts: (
    next: NativeMoleculeSelectionPart[] |
      ((current: NativeMoleculeSelectionPart[]) => NativeMoleculeSelectionPart[])
  ) => void;
  setActiveEditorObjectId: (
    next: string | undefined | ((current: string | undefined) => string | undefined)
  ) => void;
  setStatus: (message: string) => void;
}

export function registerStylePresetCommands(
  register: RegisterCoreCommand,
  context: StylePresetCommandContext
): void {
  const {
    commitDocumentChange, selectedNativeMoleculePartsRef, setSelectedNativeMoleculeParts, setActiveEditorObjectId, setStatus
  } = context;
  nativeStylePresetActions.forEach(action => register(action, () => {
    const presetId = nativeStylePresetIdForCommand(action.id)!;
    const warnings: CompatibilityWarning[] = [];
    let appliedStructures = 0;
    const changed = commitDocumentChange(current => {
      const patch = nativeStylePresetPatchForSelection(current, presetId,
        selectedNativeMoleculePartsRef.current.map(part => part.objectId), warnings);
      const moleculeIds = new Set(current.pages.flatMap(page => page.objects.filter(object => object.type === "molecule").map(object => object.id)));
      appliedStructures = patch.patches.filter(leaf => leaf.op === "updateObject" && moleculeIds.has(leaf.objectId)).length;
      // Apply the flat leaves together: the external batch envelope has a 256-operation limit,
      // while a native document-wide edit may contain more objects. Both paths are atomic.
      return applyPatches(current, patch.patches);
    }, action.title);
    if (changed) setSelectedNativeMoleculeParts([]);
    setActiveEditorObjectId(undefined);
    const kinds = [...new Set(warnings.map(warning => warning.message.includes("radical") ? "radical" : "charge"))];
    const reason = kinds.join(" or ");
    setStatus(warnings.length ? `${changed ? `Applied ${action.title}${appliedStructures ? ` to ${appliedStructures} structure${appliedStructures === 1 ? "" : "s"}` : ""}; skipped` : "Skipped"} ${warnings.length} structure${warnings.length === 1 ? "" : "s"} because ${warnings.length === 1 ? "it" : "they"} would change a ${reason}.`
      : changed ? `Applied ${action.title}` : `${action.title} already matches`);
  }));
}

export interface InspectorBondCommandContext {
  currentMoleculeInspector: ReturnType<typeof createMoleculeInspectorModel>;
  applyMoleculeInspectorCommand: (commandId: string) => boolean;
  document: ChemDraftDocument;
  bondStereoReader: Parameters<typeof nativeBondStereoFlipDisabledReason>[2];
}

export function registerInspectorBondCommands(
  register: RegisterCoreCommand,
  context: InspectorBondCommandContext
): void {
  const { currentMoleculeInspector, applyMoleculeInspectorCommand, document, bondStereoReader } = context;
  createDoubleBondPositionActions(currentMoleculeInspector.structure.doubleBondTargetCount).forEach((action) => {
    register(action, () => { applyMoleculeInspectorCommand(action.id); });
  });
  [ ...createBondStereoActions(currentMoleculeInspector.structure.bondStereo!),
    createFlippedBondStereoAction(currentMoleculeInspector.structure.bondStereo!,
      nativeBondStereoFlipDisabledReason(document, currentMoleculeInspector.targets.bondTargets, bondStereoReader))
  ].forEach((action) => {
    register(action, () => { applyMoleculeInspectorCommand(action.id); });
  });
}
