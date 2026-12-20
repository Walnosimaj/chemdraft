import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WINDOWS_PLATFORM_KEY, buildWindowsUpdateManifest, main, type UpdateManifest } from "./windows-update-manifest";

const publishedAt = new Date("2026-09-25T18:00:00.000Z");

// Ephemeral test key only. No project private key is read, stored, or needed.
const testKey = (() => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const key = Buffer.concat([Buffer.from("Ed"), id, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
  const pubkey = Buffer.from(`untrusted comment: test key\n${key.toString("base64")}\n`).toString("base64");
  /** A Tauri-style signature; `signedVersion` undefined leaves the version out of the trusted comment. */
  const signFile = (bytes: Buffer, signedVersion: string | undefined) => {
    const comment = `timestamp:1792540800\tfile:setup.exe${signedVersion === undefined ? "" : `\tversion:${signedVersion}`}`;
    const signature = sign(null, createHash("blake2b512").update(bytes).digest(), privateKey);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey).toString("base64");
    const packet = Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64");
    return Buffer.from(`untrusted comment: test signature\n${packet}\ntrusted comment: ${comment}\n${global}\n`).toString("base64");
  };
  return { pubkey, signFile };
})();
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("buildWindowsUpdateManifest", () => {
  it("writes the static manifest shape tauri-plugin-updater reads, keyed for an NSIS build", () => {
    const manifest = buildWindowsUpdateManifest({
      version: "0.3.6",
      installerFileName: "ChemDraft_0.3.6_x64-setup.exe",
      signature: "  dW50cnVzdGVk...  \n",
      notes: "  Faster export.\n",
      publishedAt
    });
    expect(manifest).toEqual({
      version: "0.3.6",
      notes: "Faster export.",
      pub_date: "2026-09-25T18:00:00.000Z",
      platforms: {
        [WINDOWS_PLATFORM_KEY]: {
          signature: "dW50cnVzdGVk...",
          url: "https://github.com/jgassens/ChemDraft/releases/download/v0.3.6/ChemDraft_0.3.6_x64-setup.exe"
        }
      }
    });
    expect(WINDOWS_PLATFORM_KEY).toBe("windows-x86_64-nsis");
  });

  it("leaves notes out rather than publishing an empty string", () => {
    const manifest = buildWindowsUpdateManifest({
      version: "0.3.6",
      installerFileName: "ChemDraft_0.3.6_x64-setup.exe",
      signature: "sig",
      notes: "   ",
      publishedAt
    });
    expect("notes" in manifest).toBe(false);
  });

  it("refuses the mistakes that would ship a broken or wrong update", () => {
    const base = { installerFileName: "ChemDraft_0.3.6_x64-setup.exe", signature: "sig", publishedAt };
    expect(() => buildWindowsUpdateManifest({ ...base, version: "v0.3.6" })).toThrow(/not a version/);
    expect(() => buildWindowsUpdateManifest({ ...base, version: "0.3.7" })).toThrow(/not the 0.3.7 build/);
    expect(() =>
      buildWindowsUpdateManifest({ ...base, version: "0.3.6", installerFileName: "ChemDraft (dev)_0.3.6_x64-setup.exe" })
    ).toThrow(/branch build/);
    expect(() => buildWindowsUpdateManifest({ ...base, version: "0.3.6", signature: " \n" })).toThrow(/empty/);
  });
});

describe("the CLI", () => {
  function installerWithSignature(signedVersion: string | undefined, bytes = "installer bytes") {
    const root = mkdtempSync(join(tmpdir(), "chemdraft-manifest-"));
    roots.push(root);
    const installer = join(root, "ChemDraft_0.3.6_x64-setup.exe");
    writeFileSync(installer, bytes);
    writeFileSync(`${installer}.sig`, `${testKey.signFile(Buffer.from(bytes), signedVersion)}\n`);
    return { root, installer, out: join(root, "latest.json") };
  }
  const options = { publicKey: () => testKey.pubkey };

  it("verifies the installer's .sig and its signed version, then writes latest.json", () => {
    const { installer, out } = installerWithSignature("0.3.6");
    main(["--version", "0.3.6", "--installer", installer, "--out", out], options);
    const written = JSON.parse(readFileSync(out, "utf8")) as UpdateManifest;
    expect(written.version).toBe("0.3.6");
    expect(written.platforms[WINDOWS_PLATFORM_KEY].signature).toBe(readFileSync(`${installer}.sig`, "utf8").trim());
  });

  it.each([
    ["no signed version", undefined, /no signed version/],
    ["a different signed version", "0.3.5", /for version 0\.3\.5, not 0\.3\.6/],
    ["a newer signed version", "0.3.7", /for version 0\.3\.7, not 0\.3\.6/],
    ["a v-prefixed signed version", "v0.3.6", /for version v0\.3\.6, not 0\.3\.6/]
  ])("writes nothing for a signature with %s", (_label, signedVersion, message) => {
    const { installer, out } = installerWithSignature(signedVersion);
    expect(() => main(["--version", "0.3.6", "--installer", installer, "--out", out], options)).toThrow(message);
    expect(existsSync(out)).toBe(false);
  });

  it("writes nothing for a signature over other bytes or from another key", () => {
    const { installer, out } = installerWithSignature("0.3.6");
    writeFileSync(installer, "changed after signing");
    expect(() => main(["--version", "0.3.6", "--installer", installer, "--out", out], options)).toThrow(/verification failed/);
    const other = installerWithSignature("0.3.6");
    // The checked-in key never matches an ephemeral one.
    expect(() => main(["--version", "0.3.6", "--installer", other.installer, "--out", other.out])).toThrow(/key ID mismatch/);
    expect(existsSync(out) || existsSync(other.out)).toBe(false);
  });

  it("explains a missing signature instead of writing an unverifiable manifest", () => {
    const root = mkdtempSync(join(tmpdir(), "chemdraft-manifest-"));
    roots.push(root);
    const installer = join(root, "ChemDraft_0.3.6_x64-setup.exe");
    writeFileSync(installer, "installer bytes");
    expect(() => main(["--version", "0.3.6", "--installer", installer, "--out", join(root, "latest.json")], options)).toThrow(
      /No signature/
    );
  });
});
