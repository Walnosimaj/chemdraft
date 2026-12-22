import type { ArrowObject } from "@chemdraft/chem-core";
import {
  type NativeAtomSproutRefusal, type NativeBondDisplayStyle, type NativeMoleculeDeleteTarget, type NativeMoleculeTemplateId,
  type NativeTemplateFallbackReason, nativeArtToolForCommand
} from "../../documentWorkflow";
import { capitalizeLabel } from "../canvasPrimitives";
import type { NativePlacementDragState } from "../types/gestureStateTypes";

export function nativeBondToolStatusLabel(bondStyle: NativeBondDisplayStyle | undefined): string {
  if (bondStyle === "wavy") return "wavy bond";
  if (bondStyle === "wedge") {
    return "solid wedge bond";
  }
  if (bondStyle === "hashed") {
    return "hashed wedge bond";
  }
  if (bondStyle === "dashed") {
    return "dashed bond";
  }
  if (bondStyle === "bold") {
    return "bold bond";
  }
  if (bondStyle === "dashed-second-line") return "double bond with one line dashed";

  return "single bond";
}

export function nativePlacementStatusLabel(drag: NativePlacementDragState): string {
  if (drag.kind === "lone-pair") return "lone pair";
  if (drag.kind === "bracket") return `${drag.bracketKind} bracket pair`;
  if (drag.kind === "orbital" && drag.orbitalCommandId) return nativeArtToolForCommand(drag.orbitalCommandId)?.title.toLowerCase() ?? "orbital";
  if (drag.kind === "arrow" && drag.arrowKind) {
    return `${nativeReactionArrowStatusLabel(drag.arrowKind)} arrow`;
  }
  if (drag.kind === "art-line" && drag.artLineCommandId) {
    return nativeArtToolForCommand(drag.artLineCommandId)?.title.toLowerCase() ?? "line";
  }
  if (drag.kind === "chain") {
    return drag.chainFlexible ? "flexible carbon chain" : "carbon chain";
  }
  return drag.kind === "template" && drag.templateId
    ? `${nativeTemplateStatusLabel(drag.templateId)} template`
    : `${drag.bondOrder && drag.bondOrder !== "single" && drag.bondStyle !== "dashed-second-line"
      ? `${drag.bondOrder} bond` : nativeBondToolStatusLabel(drag.bondStyle)} molecule`;
}

export function nativeReactionArrowAriaLabel(arrowKind: ArrowObject["arrowKind"]): string {
  switch (arrowKind) {
    case "forward":
      return "Forward reaction arrow";
    case "resonance":
      return "Resonance arrow";
    case "equilibrium":
      return "Equilibrium arrow";
    case "retrosynthesis":
      return "Retrosynthesis arrow";
    default:
      return "Reaction arrow";
  }
}

export function nativeReactionArrowStatusLabel(arrowKind: ArrowObject["arrowKind"]): string {
  switch (arrowKind) {
    case "forward":
      return "reaction";
    case "resonance":
      return "resonance";
    case "equilibrium":
      return "equilibrium";
    case "retrosynthesis":
      return "retrosynthesis";
    default:
      return "reaction";
  }
}

export function nativeTemplateStatusLabel(templateId: NativeMoleculeTemplateId): string {
  switch (templateId) {
    case "cyclopropane": return "cyclopropane";
    case "cyclobutane": return "cyclobutane";
    case "cycloheptane": return "cycloheptane";
    case "cyclooctane": return "cyclooctane";
    case "cyclopentane":
      return "cyclopentane";
    case "cyclohexane":
      return "cyclohexane";
    case "benzene":
      return "benzene";
    case "chairCyclohexaneA":
      return "chair cyclohexane A";
    case "chairCyclohexaneB":
      return "chair cyclohexane B";
    default:
      return "structure";
  }
}

/** Why a ring or sprout could not change the target molecule, worded for the status line. */
export function nativeTemplateFallbackReasonText(reason: NativeAtomSproutRefusal): string {
  switch (reason) {
    case "atom-no-free-valence":
      return "that atom has no free valence";
    case "branched-carbon-full":
      return "this carbon already uses all four valences; branched alkyl needs one attachment bond";
    case "sprout-no-free-direction":
      return "there is no free direction to grow into without overlapping";
    case "sprout-page-edge":
      return "the page edge blocks every direction";
    case "closure-bond-exists":
      return "those atoms are already connected";
    case "ring-geometry-unavailable":
      return "the ring's geometry could not be placed there";
    case "structure-not-editable":
      return "that structure cannot be edited";
    case "bond-cannot-accept":
      return "that bond cannot accept a ring";
    case "target-unavailable":
      return "that target is unavailable";
  }
}

export function nativeTemplateStatusForApplication(
  templateId: NativeMoleculeTemplateId,
  target: NativeMoleculeDeleteTarget | undefined,
  changed: boolean,
  fallbackReason?: NativeTemplateFallbackReason
): string {
  if (!target) {
    return `Inserted ${nativeTemplateStatusLabel(templateId)} template`;
  }

  if (!changed) {
    return `${capitalizeLabel(nativeTemplateStatusLabel(templateId))} template not applied`;
  }

  if (fallbackReason) {
    return `Placed ${nativeTemplateStatusLabel(templateId)} separately: ${nativeTemplateFallbackReasonText(fallbackReason)}`;
  }

  return target.kind === "bond"
    ? `Fused ${nativeTemplateStatusLabel(templateId)} template`
    : `Made spiro ${nativeTemplateStatusLabel(templateId)} template`;
}
