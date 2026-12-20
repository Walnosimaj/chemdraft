import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LINUX_PLATFORM_KEYS,
  buildLinuxUpdateManifest,
  main,
  updaterTestFeedConfig,
  verifyLinuxUpdateManifest,
  type LinuxPackageInput,
  type UpdateManifest
} from "./linux-update-manifest";

// Ephemeral test keys only, made with the same primitives the Windows verifier tests use.
// No project private key is read, stored, or needed.
function minisignKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const id = randomBytes(8);
  const key = Buffer.concat([Buffer.from("Ed"), id, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
  const pubkey = Buffer.from(`untrusted comment: test key\n${key.toString("base64")}\n`).toString("base64");
  /** Signs as `tauri signer sign --app-version <signedVersion>`; `null` leaves the version out. */
  const signFile = (bytes: Buffer, signedVersion: string | null = "1.2.6") => {
    const comment = `timestamp:1792540800\tfile:test${signedVersion === null ? "" : `\tversion:${signedVersion}`}`;
    const signature = sign(null, createHash("blake2b512").update(bytes).digest(), privateKey);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey).toString("base64");
    const packet = Buffer.concat([Buffer.from("ED"), id, signature]).toString("base64");
    return Buffer.from(`untrusted comment: test signature\n${packet}\ntrusted comment: ${comment}\n${global}\n`).toString("base64");
  };
  return { pubkey, signFile };
}

const version = "1.2.6";
const debName = "ChemDraft_1.2.6_amd64.deb";
const appImageName = "ChemDraft_1.2.6_amd64.AppImage";
const base = "https://github.com/jgassens/ChemDraft/releases/download/v1.2.6/";
const publishedAt = new Date("2026-12-18T18:00:00.000Z");

function fixture() {
  const key = minisignKey();
  const debBytes = Buffer.from("deb bytes");
  const appImageBytes = Buffer.from("repacked AppImage bytes");
  const packages: Record<"deb" | "appimage", LinuxPackageInput> = {
    deb: { fileName: debName, bytes: debBytes, signature: `${key.signFile(debBytes)}\n` },
    appimage: { fileName: appImageName, bytes: appImageBytes, signature: key.signFile(appImageBytes) }
  };
  return { key, packages, input: { version, packages, publicKey: key.pubkey, publishedAt } };
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-manifest-"));
  roots.push(root);
  return root;
}

describe("buildLinuxUpdateManifest", () => {
  it("writes exactly the .deb and AppImage keys, each with the release URL and its verified signature", () => {
    const { input, packages } = fixture();
    const manifest = buildLinuxUpdateManifest({ ...input, notes: "  Linux updates.\n" });
    expect(manifest).toEqual({
      version,
      notes: "Linux updates.",
      pub_date: "2026-12-18T18:00:00.000Z",
      platforms: {
        "linux-x86_64-deb": { signature: packages.deb.signature.trim(), url: `${base}${debName}` },
        "linux-x86_64-appimage": { signature: packages.appimage.signature, url: `${base}${appImageName}` }
      }
    });
    expect(Object.keys(manifest.platforms).sort()).toEqual(["linux-x86_64-appimage", "linux-x86_64-deb"]);
    expect(LINUX_PLATFORM_KEYS).toEqual({ deb: "linux-x86_64-deb", appimage: "linux-x86_64-appimage" });
  });

  it("leaves notes out rather than publishing an empty string", () => {
    expect("notes" in buildLinuxUpdateManifest({ ...fixture().input, notes: "  " })).toBe(false);
  });

  it("refuses a bad version", () => {
    const { input } = fixture();
    expect(() => buildLinuxUpdateManifest({ ...input, version: "v1.2.6" })).toThrow(/not a version/);
    expect(() => buildLinuxUpdateManifest({ ...input, version: "1.2.6-beta" })).toThrow(/not a version/);
  });

  it("refuses an empty or malformed signature", () => {
    const { input, packages } = fixture();
    const withDeb = (deb: Partial<LinuxPackageInput>) => ({ ...input, packages: { ...packages, deb: { ...packages.deb, ...deb } } });
    expect(() => buildLinuxUpdateManifest(withDeb({ signature: " \n" }))).toThrow(`The .sig file for "${debName}" is empty.`);
    expect(() => buildLinuxUpdateManifest(withDeb({ signature: "not base64!" }))).toThrow(/was refused[\s\S]*base64/);
    expect(() => buildLinuxUpdateManifest(withDeb({ signature: Buffer.from("untrusted comment: x\nshort\n").toString("base64") })))
      .toThrow(/was refused[\s\S]*structure/);
  });

  it("refuses a signature that does not verify over the given bytes or against the key", () => {
    const { input, packages } = fixture();
    // Signed before the repack: the published bytes differ.
    const stale = { ...packages.appimage, bytes: Buffer.from("AppImage bytes after repack") };
    expect(() => buildLinuxUpdateManifest({ ...input, packages: { ...packages, appimage: stale } }))
      .toThrow(new RegExp(`updater signature for "${appImageName.replace(/\./g, "\\.")}" was refused[\\s\\S]*verification failed`));
    expect(() => buildLinuxUpdateManifest({ ...input, publicKey: minisignKey().pubkey })).toThrow(/key ID mismatch/);
  });

  it("refuses a signature without a signed version, or signed for another version", () => {
    const { input, packages, key } = fixture();
    const signedFor = (signedVersion: string | null) => ({
      ...input,
      packages: { ...packages, appimage: { ...packages.appimage, signature: key.signFile(packages.appimage.bytes, signedVersion) } }
    });
    const refused = (detail: string) =>
      new RegExp(`updater signature for "${appImageName.replace(/\./g, "\\.")}" was refused: ${detail}`);
    expect(() => buildLinuxUpdateManifest(signedFor(null))).toThrow(refused("Updater signature has no signed version"));
    expect(() => buildLinuxUpdateManifest(signedFor("1.2.5"))).toThrow(refused("Updater signature is for version 1\\.2\\.5, not 1\\.2\\.6\\."));
    expect(() => buildLinuxUpdateManifest(signedFor("1.2.7"))).toThrow(refused("Updater signature is for version 1\\.2\\.7, not 1\\.2\\.6\\."));
    expect(() => buildLinuxUpdateManifest(signedFor("v1.2.6"))).toThrow(/for version v1\.2\.6, not 1\.2\.6/);
    expect(buildLinuxUpdateManifest(signedFor("1.2.6")).version).toBe("1.2.6");
  });

  it("refuses file names that do not match the version, beta names and RPM packages", () => {
    const { input, packages } = fixture();
    const named = (kind: "deb" | "appimage", fileName: string) =>
      buildLinuxUpdateManifest({ ...input, packages: { ...packages, [kind]: { ...packages[kind], fileName } } });
    expect(() => named("deb", "ChemDraft_1.2.5_amd64.deb")).toThrow(/not the 1\.2\.6 deb package: expected "ChemDraft_1\.2\.6_amd64\.deb"/);
    expect(() => named("appimage", "ChemDraft_1.2.6_amd64.appimage")).toThrow(/not the 1\.2\.6 appimage package/);
    expect(() => named("appimage", debName)).toThrow(/not the 1\.2\.6 appimage package/);
    expect(() => named("deb", "ChemDraft_1.2.6_arm64.deb")).toThrow(/not the 1\.2\.6 deb package/);
    expect(() => named("deb", "ChemDraft_1.2.6-beta_amd64.deb")).toThrow(/beta file name/);
    expect(() => named("appimage", "ChemDraft_1.2.6-beta_amd64.AppImage")).toThrow(/beta file name/);
    expect(() => named("deb", "ChemDraft_1.2.6~beta_amd64.deb")).toThrow(/beta file name/);
    expect(() => named("deb", "ChemDraft-1.2.6-1.x86_64.rpm")).toThrow(/RPM package/);
    expect(() => named("deb", "ChemDraft (dev)_1.2.6_amd64.deb")).toThrow(/branch build/);
  });

  it("refuses an RPM or any third platform, and a missing package", () => {
    const { input, packages } = fixture();
    const rpm = { ...packages.deb, fileName: "ChemDraft-1.2.6-1.x86_64.rpm" };
    expect(() => buildLinuxUpdateManifest({ ...input, packages: { ...packages, rpm } as never })).toThrow(/"rpm"; only the \.deb and AppImage/);
    const { appimage: _appimage, ...debOnly } = packages;
    expect(() => buildLinuxUpdateManifest({ ...input, packages: debOnly as never })).toThrow(/lacks "appimage"/);
  });

  it("refuses a URL outside the v<version> release downloads", () => {
    const { input, packages } = fixture();
    const at = (url: string) => buildLinuxUpdateManifest({ ...input, packages: { ...packages, deb: { ...packages.deb, url } } });
    expect(at(`${base}${debName}`).platforms["linux-x86_64-deb"].url).toBe(`${base}${debName}`);
    for (const url of [
      `https://github.com/jgassens/ChemDraft/releases/download/v1.2.5/${debName}`,
      `https://github.com/someone/ChemDraft/releases/download/v1.2.6/${debName}`,
      `http://github.com/jgassens/ChemDraft/releases/download/v1.2.6/${debName}`,
      `https://raw.githubusercontent.com/jgassens/ChemDraft/main/${debName}`,
      `https://github.com/jgassens/ChemDraft/releases/download/v1.2.6-test/${debName}`
    ]) {
      expect(() => at(url), url).toThrow(/is outside https:\/\/github\.com\/jgassens\/ChemDraft\/releases\/download\/v1\.2\.6\//);
    }
    expect(() => at(`${base}../v1.2.5/${debName}`)).toThrow(/does not name/);
    expect(() => at(`${base}${appImageName}`)).toThrow(/does not name/);
  });
});

describe("verifyLinuxUpdateManifest", () => {
  it("accepts the feed it built and refuses one that no longer matches the packages", () => {
    const { input, packages, key } = fixture();
    const manifest = buildLinuxUpdateManifest(input);
    const files: Record<string, { bytes: Buffer; signature: string }> = {
      [debName]: packages.deb,
      [appImageName]: packages.appimage
    };
    const options = { version, publicKey: key.pubkey, readPackage: (name: string) => files[name] };
    expect(() => verifyLinuxUpdateManifest(manifest, options)).not.toThrow();
    expect(() => verifyLinuxUpdateManifest(manifest, { ...options, version: "1.2.7" })).toThrow(/for 1\.2\.6, not 1\.2\.7/);
    const extra = { ...manifest, platforms: { ...manifest.platforms, "linux-x86_64-rpm": manifest.platforms["linux-x86_64-deb"] } };
    expect(() => verifyLinuxUpdateManifest(extra, options)).toThrow(/"linux-x86_64-rpm"/);
    const { "linux-x86_64-deb": deb, ...rest } = manifest.platforms;
    expect(() => verifyLinuxUpdateManifest({ ...manifest, platforms: { ...rest, deb } }, options)).toThrow(/"deb"/);
    const mismatched = { ...manifest, platforms: { ...manifest.platforms, "linux-x86_64-deb": { ...deb, signature: manifest.platforms["linux-x86_64-appimage"].signature } } };
    expect(() => verifyLinuxUpdateManifest(mismatched, options)).toThrow(/not the one in its \.sig file/);
    files[appImageName] = { ...packages.appimage, bytes: Buffer.from("changed after signing") };
    expect(() => verifyLinuxUpdateManifest(manifest, options)).toThrow(/was refused/);
  });

  it("refuses packages whose .sig carries no signed version or another version, even when the feed repeats it", () => {
    const { input, packages, key } = fixture();
    for (const [signedVersion, message] of [
      [null, /was refused: Updater signature has no signed version/],
      ["1.2.5", /was refused: Updater signature is for version 1\.2\.5, not 1\.2\.6/]
    ] as const) {
      const deb = { ...packages.deb, signature: key.signFile(packages.deb.bytes, signedVersion) };
      // A feed built around the generator's check, carrying that very signature.
      const manifest = buildLinuxUpdateManifest(input);
      manifest.platforms["linux-x86_64-deb"].signature = deb.signature;
      const files: Record<string, { bytes: Buffer; signature: string }> = { [debName]: deb, [appImageName]: packages.appimage };
      expect(() => verifyLinuxUpdateManifest(manifest, { version, publicKey: key.pubkey, readPackage: (name: string) => files[name] }))
        .toThrow(message);
    }
  });
});

describe("updaterTestFeedConfig", () => {
  const ok = { url: "https://example.org/test/latest-linux.json", ref: "linux-updater-test-1", workflowRef: "refs/tags/linux-updater-test-1" };

  it("points a test-tag build at the test feed only", () => {
    expect(updaterTestFeedConfig(ok)).toEqual({ plugins: { updater: { endpoints: [ok.url] } } });
    expect(updaterTestFeedConfig({ ...ok, ref: "refs/tags/linux-updater-test-1", releaseTag: "" }).plugins.updater.endpoints).toEqual([ok.url]);
  });

  it("refuses release tags, main, bare commits and release uploads", () => {
    for (const ref of ["v1.2.6", "refs/tags/v1.2.6", "v1.2.6-rc1", "main", "refs/heads/main", "refs/heads/feature", "0123456789abcdef0123456789abcdef01234567", ""]) {
      expect(() => updaterTestFeedConfig({ ...ok, ref }), ref).toThrow(/test tags only/);
    }
    for (const workflowRef of ["refs/heads/main", "main", "refs/tags/v1.2.6"]) {
      expect(() => updaterTestFeedConfig({ ...ok, workflowRef }), workflowRef).toThrow(/test tags only/);
    }
    expect(() => updaterTestFeedConfig({ ...ok, releaseTag: "v1.2.6" })).toThrow(/uploads to release v1\.2\.6/);
  });

  it("refuses a feed URL that is not plain https", () => {
    for (const url of ["http://example.org/latest-linux.json", "file:///tmp/latest-linux.json", "not a url", "https://user:pw@example.org/f.json"]) {
      expect(() => updaterTestFeedConfig({ ...ok, url }), url).toThrow(/test tags only/);
    }
  });
});

describe("the CLI", () => {
  function staged() {
    const { key, packages } = fixture();
    const root = tempRoot();
    for (const kind of ["deb", "appimage"] as const) {
      writeFileSync(join(root, packages[kind].fileName), packages[kind].bytes);
      writeFileSync(join(root, `${packages[kind].fileName}.sig`), packages[kind].signature);
    }
    return { key, root, deps: { key, publicKey: () => key.pubkey, now: () => publishedAt } };
  }

  it("writes latest-linux.json from the staged packages, then checks it against them", () => {
    const { root, deps } = staged();
    const out = join(root, "latest-linux.json");
    main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName), "--out", out], deps);
    const written = JSON.parse(readFileSync(out, "utf8")) as UpdateManifest;
    expect(Object.keys(written.platforms).sort()).toEqual(["linux-x86_64-appimage", "linux-x86_64-deb"]);
    expect(written.platforms["linux-x86_64-appimage"].url).toBe(`${base}${appImageName}`);
    main(["check", "--version", version, "--feed", out, "--assets", root], deps);
    writeFileSync(join(root, appImageName), "replaced after the feed was written");
    expect(() => main(["check", "--version", version, "--feed", out, "--assets", root], deps)).toThrow(/was refused/);
  });

  it("writes nothing when a signature is missing or wrong", () => {
    const { root, deps } = staged();
    const out = join(root, "latest-linux.json");
    rmSync(join(root, `${debName}.sig`));
    expect(() => main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName), "--out", out], deps))
      .toThrow(/No signature/);
    writeFileSync(join(root, `${debName}.sig`), minisignKey().signFile(Buffer.from("deb bytes")));
    expect(() => main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName), "--out", out], deps))
      .toThrow(/key ID mismatch/);
    // Signed with the right key but without --app-version.
    writeFileSync(join(root, `${debName}.sig`), deps.key.signFile(Buffer.from("deb bytes"), null));
    expect(() => main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName), "--out", out], deps))
      .toThrow(/no signed version/);
    expect(() => readFileSync(out)).toThrow();
    expect(() => main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName)], deps)).toThrow(/Usage/);
    expect(() => main(["--version", version, "--deb", join(root, debName), "--appimage", join(root, appImageName), "--rpm", "x", "--out", out], deps))
      .toThrow(/rpm/);
  });

  it("writes the test-feed --config file and refuses it for a release tag", () => {
    const root = tempRoot();
    const out = join(root, "updater-test-feed.conf.json");
    const url = "https://example.org/test/latest-linux.json";
    main(["test-feed-config", "--url", url, "--ref", "linux-updater-test-1", "--workflow-ref", "refs/tags/linux-updater-test-1", "--release-tag", "", "--out", out]);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ plugins: { updater: { endpoints: [url] } } });
    expect(() => main(["test-feed-config", "--url", url, "--ref", "v1.2.6", "--workflow-ref", "refs/tags/v1.2.6", "--out", join(root, "x.json")]))
      .toThrow(/release tag/);
    expect(() => readFileSync(join(root, "x.json"))).toThrow();
  });
});
