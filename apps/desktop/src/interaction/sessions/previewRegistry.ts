/**
 * The preview registry: the one place that knows which uncommitted states are showing in the document,
 * in the order they began, and the document as it was before each began.
 *
 * The rule it serves (F-save-during-preview): nothing uncommitted is ever written to disk or copied. Every
 * reader that persists or copies the document (Save, Save As, autosave and the session flush, quit, a tab
 * switch, export, Copy As) reads `flushBase()`: the document from before the EARLIEST active preview, or
 * nothing when no preview is active (the caller then reads its live document). There is no precedence
 * between kinds of preview: the earliest one wins, whatever it is.
 *
 * A source registers when its preview first changes the document, never on a bare press: a press below its
 * drag threshold shows nothing and registers nothing. Sources are read through `PreviewSource.read`, which
 * returns the document from before the source's preview while it previews and `undefined` otherwise;
 * `sync()` registers the sources that began previewing (in source order, after every earlier registration)
 * and drops those that ended. A registration also ends when its source reports a different base: that is a
 * new preview, which registers again, last. `register`/`unregister` serve a source that is not read.
 *
 * Pure: no React, no engine, no module-level state.
 */
import type { ChemDraftDocument } from "@chemdraft/chem-core";

/** One source of uncommitted visible state. `key` identifies it; `read` returns its base while it previews. */
export interface PreviewSource {
  readonly key: object;
  read(): ChemDraftDocument | undefined;
}

export interface PreviewRegistration {
  readonly key: object;
  /** The document as it was just before this preview began. */
  readonly base: ChemDraftDocument;
}

export interface PreviewRegistry {
  /** Registers `key` with `base`, last. A key already registered with the same base keeps its place. */
  register(key: object, base: ChemDraftDocument): void;
  unregister(key: object): void;
  /** Reads every source: ended previews unregister, new ones register in source order. */
  sync(): void;
  /** The active registrations, earliest first, after a sync. A new array on every call. */
  active(): readonly PreviewRegistration[];
  /** The document before the earliest active preview, after a sync; `undefined` when none is active. */
  flushBase(): ChemDraftDocument | undefined;
  /** Drops every registration (a source that is read registers again on the next sync if it still previews). */
  clear(): void;
}

export function createPreviewRegistry(sources: readonly PreviewSource[] = []): PreviewRegistry {
  const sourceByKey = new Map<object, PreviewSource>(sources.map(source => [source.key, source]));
  let registrations: PreviewRegistration[] = [];

  const register = (key: object, base: ChemDraftDocument) => {
    const existing = registrations.find(registration => registration.key === key);
    if (existing?.base === base) return;
    registrations = [...registrations.filter(registration => registration.key !== key), Object.freeze({ key, base })];
  };

  const sync = () => {
    registrations = registrations.filter(registration => {
      const source = sourceByKey.get(registration.key);
      return !source || source.read() === registration.base;
    });
    for (const source of sources) {
      const base = source.read();
      if (base !== undefined && !registrations.some(registration => registration.key === source.key)) {
        registrations = [...registrations, Object.freeze({ key: source.key, base })];
      }
    }
  };

  return {
    register,
    unregister: key => { registrations = registrations.filter(registration => registration.key !== key); },
    sync,
    active: () => { sync(); return [...registrations]; },
    flushBase: () => { sync(); return registrations[0]?.base; },
    clear: () => { registrations = []; }
  };
}
