import { describe, expect, it } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";

import { createPreviewRegistry } from "./previewRegistry";

const doc = (label: string): ChemDraftDocument => ({ label }) as unknown as ChemDraftDocument;

function source(key: string) {
  const state = { base: undefined as ChemDraftDocument | undefined };
  return { state, source: { key: { key }, read: () => state.base } };
}

describe("preview registry", () => {
  it("has no flush base while nothing previews", () => {
    const registry = createPreviewRegistry([source("a").source]);
    expect(registry.flushBase()).toBeUndefined();
    expect(registry.active()).toEqual([]);
  });

  it("keeps the earliest registration first, whatever the source order", () => {
    const a = source("a");
    const b = source("b");
    const registry = createPreviewRegistry([a.source, b.source]);
    b.state.base = doc("b");
    registry.sync();
    a.state.base = doc("a");
    expect(registry.flushBase()).toBe(b.state.base);
    expect(registry.active().map(entry => entry.key)).toEqual([b.source.key, a.source.key]);
    b.state.base = undefined;
    expect(registry.flushBase()).toBe(a.state.base);
  });

  it("registers sources that begin in the same sync in source order", () => {
    const a = source("a");
    const b = source("b");
    const registry = createPreviewRegistry([a.source, b.source]);
    b.state.base = doc("b");
    a.state.base = doc("a");
    expect(registry.active().map(entry => entry.key)).toEqual([a.source.key, b.source.key]);
  });

  it("drops a registration whose source reports another base, and registers it again last", () => {
    const a = source("a");
    const b = source("b");
    const registry = createPreviewRegistry([a.source, b.source]);
    a.state.base = doc("a1");
    registry.sync();
    b.state.base = doc("b");
    registry.sync();
    a.state.base = doc("a2");
    expect(registry.active().map(entry => entry.base)).toEqual([b.state.base, a.state.base]);
  });

  it("keeps explicit registrations until they are unregistered", () => {
    const a = source("a");
    const registry = createPreviewRegistry([a.source]);
    const key = {};
    const base = doc("explicit");
    registry.register(key, base);
    a.state.base = doc("a");
    expect(registry.flushBase()).toBe(base);
    registry.register(key, base);
    expect(registry.active().map(entry => entry.key)).toEqual([key, a.source.key]);
    registry.unregister(key);
    expect(registry.flushBase()).toBe(a.state.base);
    registry.clear();
    // A source that still previews registers again on the next sync.
    expect(registry.flushBase()).toBe(a.state.base);
  });
});
