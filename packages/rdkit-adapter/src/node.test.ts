import { afterEach, describe, expect, it } from "vitest";

import {
  ensureRdkit,
  resetRdkitForTesting,
  setRdkitModuleLoader
} from "./conformer";
import { rdkitEngineInstanceKey } from "./engineGuard";
import { installNodeRdkitModuleLoader } from "./node";

afterEach(() => resetRdkitForTesting());

async function expectRealRdkitCall(): Promise<void> {
  const rdkit = await ensureRdkit();
  const molecule = rdkit.get_mol("CCO");
  expect(molecule).not.toBeNull();
  try {
    expect(molecule?.get_smiles?.()).toBe("CCO");
  } finally {
    molecule?.delete();
  }
}

describe("installNodeRdkitModuleLoader", () => {
  it("restores the real loader after the adapter is reset", async () => {
    installNodeRdkitModuleLoader();
    resetRdkitForTesting();
    installNodeRdkitModuleLoader();

    await expectRealRdkitCall();
  }, 60_000);

  it("keeps the active engine, its front and its replacement budget when installed again", async () => {
    // The CLI installs the loader on every command, and the MCP server runs commands in one process.
    installNodeRdkitModuleLoader();
    const front = await ensureRdkit();
    const instance = rdkitEngineInstanceKey(front);
    installNodeRdkitModuleLoader();
    installNodeRdkitModuleLoader();

    expect(await ensureRdkit()).toBe(front);
    expect(rdkitEngineInstanceKey(front)).toBe(instance);
    await expectRealRdkitCall();
  }, 60_000);

  it("restores the real loader after another loader replaces it", async () => {
    installNodeRdkitModuleLoader();
    setRdkitModuleLoader(() => Promise.reject(new Error("injected loader failure")));
    installNodeRdkitModuleLoader();

    await expectRealRdkitCall();
  }, 60_000);
});
