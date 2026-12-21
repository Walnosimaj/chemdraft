import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { checkReleaseAssets } from "./check-release-assets.mjs";
import { artifactDigest } from "./record-build.mjs";
import { expectedReleaseCommit, verifyLinuxUpdateAssets } from "./release-assets.mjs";
import { loadUpdaterPublicKey } from "./windows-updater.mjs";
import * as releaseFeedsModule from "./release-feeds.mjs";
import { verifyReleaseFeeds } from "./release-feeds.mjs";
import { processReleaseChecksums, SUMS_FILE, verifyReleaseChecksums, writeReleaseChecksums } from "./release-checksums.mjs";
import { addLinuxUpdater, allusersInstaller, appImage, arm, commit, deb, fakeReleaseRunner, installer, intel, offlineInstaller, releaseFixture, stageReleaseFeeds, syntheticAppcast, updaterPublicKey, updaterSignature, version, windowsFiles, windowsPlatformKey, windowsUpdates } from "./release-test-fixtures.mjs";

const check = (args, options = {}) => checkReleaseAssets({ tag: `v${version}`, ...args }, { run: fakeReleaseRunner(), platform: "darwin", updaterPublicKey, releaseFeeds: releaseFeedsModule, ...options });

const buildNames = [arm, intel, installer, allusersInstaller, offlineInstaller, deb, appImage];
// Every Linux file a published release carries, in the order the checker names them.
const linuxFiles = [deb, `${deb}.build.json`, `${deb}.sig`, appImage, `${appImage}.build.json`, `${appImage}.sig`, "latest-linux.json"];

test("the four required builds pass and produce combined checksums", (t) => {
  const args = releaseFixture(t);
  const checksumOutput = join(args.rootDir, "SHA256SUMS.txt");
  const expected = { complete: true, commit, builds: buildNames };
  assert.deepEqual(check({ ...args, checksumOutput }), expected);
  assert.deepEqual(check({ ...args, allowIncomplete: true }), expected);
  assert.equal(readFileSync(checksumOutput, "utf8"), readFileSync(join(args.assets, SUMS_FILE), "utf8"));
});

test("publishing requires Linux: a release without it fails, naming every missing Linux file", (t) => {
  const args = releaseFixture(t, { withLinux: false });
  assert.throws(() => check(args), ({ message }) =>
    message.includes(`The release has no Linux build: missing ${linuxFiles.join(", ")}. Every release includes Linux; run linux-release.yml with upload_to_release=v${version}.`));
  // While the draft fills up, a wholly absent Linux build is deferred, and is not a publishing pass.
  assert.deepEqual(check({ ...args, allowIncomplete: true }), {
    complete: false,
    missing: [deb, `${deb}.build.json`, appImage, `${appImage}.build.json`, `${deb}.sig`, `${appImage}.sig`, "latest-linux.json"]
  });
});

test("publishing requires the Linux updater set: packages without .sig files or latest-linux.json fail", (t) => {
  const args = releaseFixture(t, { linuxUpdater: false });
  assert.throws(() => check(args), ({ message }) =>
    message.includes(`The Linux build is incomplete: missing ${deb}.sig, ${appImage}.sig, latest-linux.json.`));
  // An unsigned dry-run upload is checked in incomplete mode, and is not a publishing pass either.
  assert.deepEqual(check({ ...args, allowIncomplete: true }), { complete: false, missing: [`${deb}.sig`, `${appImage}.sig`, "latest-linux.json"] });
  for (const name of [`${deb}.sig`, `${appImage}.sig`, "latest-linux.json"]) {
    const partial = releaseFixture(t, { linuxUpdater: { skip: [name] } });
    assert.throws(() => check(partial), ({ message }) => message.includes(`The Linux build is incomplete: missing ${name}.`));
  }
});

for (const name of [deb, appImage]) {
  test(`publishing names a missing ${name} and its record`, (t) => {
    const args = releaseFixture(t);
    unlinkSync(join(args.assets, name));
    unlinkSync(join(args.assets, `${name}.build.json`));
    assert.throws(() => check(args), ({ message }) =>
      message.includes(`The Linux build is incomplete: missing ${name}, ${name}.build.json.`) && message.includes(`${name}: missing release file`));
  });
}

test("folder gate accepts exactly the release builds, including all three Windows installers, from the tag's commit", (t) => {
  const args = releaseFixture(t);
  assert.deepEqual(check(args), { complete: true, commit, builds: buildNames });
});

for (const name of [arm, intel]) {
  test(`macOS asset gate refuses unsigned ${name} despite matching hashes and source records`, (t) => {
    const args = releaseFixture(t);
    for (const skipDmgProvenance of [false, true]) {
      const calls = [];
      assert.throws(() => check({ ...args, skipDmgProvenance }, {
        run: fakeReleaseRunner({ unsigned: (dmg) => dmg === join(args.assets, name), calls })
      }), /ChemDraftUnsignedBuild: UNSIGNED local build must NEVER be published/);
      assert.equal(calls.at(-1).args[0], "detach");
    }
  });
}

for (const name of [...buildNames, ...buildNames.map((name) => `${name}.build.json`)]) {
  test(`asset checker names missing ${name}; incomplete workflow mode is not a pass`, (t) => {
    const args = releaseFixture(t);
    unlinkSync(join(args.assets, name));
    const missing = name.endsWith(".build.json") ? "missing build record" : "missing release file";
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, allowIncomplete }), ({ message }) => message.includes(`${name}: ${missing}`));
    }
  });
}

test("a release missing only the offline installer fails, and an offline .sig is still refused", (t) => {
  const args = releaseFixture(t);
  unlinkSync(join(args.assets, offlineInstaller));
  unlinkSync(join(args.assets, `${offlineInstaller}.build.json`));
  writeReleaseChecksums(args.assets);
  assert.deepEqual(check({ ...args, allowIncomplete: true }), { complete: false, missing: [offlineInstaller, `${offlineInstaller}.build.json`] });
  assert.throws(() => check(args), ({ message }) => message.includes(`${offlineInstaller}.build.json: missing build record`));
  const signed = releaseFixture(t);
  writeFileSync(join(signed.assets, `${offlineInstaller}.sig`), "offline signature");
  assert.throws(() => check(signed), ({ message }) => message.includes(`Unexpected release build: ${offlineInstaller}.sig`));
});

for (const extra of ["ChemDraft_1.2.2_aarch64.dmg", "ChemDraft_1.2.3_x64.dmg", "unexpected.exe", `${offlineInstaller}.sig`, "ChemDraft_1.2.2_x64-allusers-setup.exe", "other.dmg.build.json", "other.sig", "old.exe.sig", "other.msi", "other.zip", "other.pkg", "other.tar.gz", "OTHER.TAR.GZ"]) {
  test(`extra build ${extra} is refused`, (t) => {
    const args = releaseFixture(t);
    writeFileSync(join(args.assets, extra), "stale build");
    assert.throws(() => check(args), (error) => error.message.includes(`Unexpected release build: ${extra}`));
  });
}

for (const extra of ["other.deb", "OTHER.APPIMAGE", "ChemDraft_1.2.2_amd64.deb", "ChemDraft_1.2.2_amd64.AppImage.build.json"]) {
  test(`unexpected Linux file ${extra} is refused with or without the Linux packages`, (t) => {
    for (const withLinux of [false, true]) {
      const args = releaseFixture(t, { withLinux });
      writeFileSync(join(args.assets, extra), "stale build");
      for (const allowIncomplete of [false, true]) {
        assert.throws(() => check({ ...args, allowIncomplete }), (error) => error.message.includes(`Unexpected release build: ${extra}`));
      }
    }
  });
}

for (const extra of ["ChemDraft_1.2.3_x86_64.rpm", "ChemDraft-1.2.3-1.x86_64.rpm", "chemdraft.RPM", "ChemDraft_1.2.3_x86_64.rpm.sig", "ChemDraft_1.2.3_x86_64.rpm.build.json"]) {
  test(`an RPM file ${extra} is refused in both modes, saying no RPM is released`, (t) => {
    for (const withLinux of [false, true]) {
      const args = releaseFixture(t, { withLinux });
      writeFileSync(join(args.assets, extra), "stale build");
      for (const allowIncomplete of [false, true]) {
        assert.throws(() => check({ ...args, allowIncomplete }), (error) => error.message.includes(
          `Unexpected release build: ${extra}: RPM packages are never released; Linux ships only ${deb} and ${appImage}`));
      }
    }
  });
}

for (const extra of ["ChemDraft_1.2.2-beta_amd64.deb", "ChemDraft_1.2.3-beta_amd64.deb", "ChemDraft_1.2.3-beta_amd64.AppImage", "ChemDraft_1.2.3-beta_amd64.deb.build.json",
  "ChemDraft_1.2.3-beta_amd64.deb.sig", "ChemDraft_1.2.3-beta_amd64.AppImage.sig", "ChemDraft_1.2.3-BETA_amd64.deb", "latest-linux-beta.json", "release-notes-beta.md"]) {
  test(`a "-beta" file ${extra} is refused in both modes, saying Linux is no longer a beta`, (t) => {
    for (const withLinux of [false, true]) {
      const args = releaseFixture(t, { withLinux });
      writeFileSync(join(args.assets, extra), "stale build");
      for (const allowIncomplete of [false, true]) {
        assert.throws(() => check({ ...args, allowIncomplete }), (error) => error.message.includes(
          `Unexpected release file: ${extra}: Linux is no longer a beta, so no release file has "-beta" in its name (the Linux packages are ${deb} and ${appImage})`));
      }
    }
  });
}

for (const name of [deb, appImage]) {
  test(`asset checker requires ${name} and its record when the other Linux package is present`, (t) => {
    const args = releaseFixture(t);
    unlinkSync(join(args.assets, name));
    unlinkSync(join(args.assets, `${name}.build.json`));
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, allowIncomplete }), ({ message }) =>
        message.includes(`${name}.build.json: missing build record`) && message.includes(`${name}: missing release file`));
    }
  });

  test(`asset checker rejects changed ${name} bytes`, (t) => {
    const args = releaseFixture(t);
    writeFileSync(join(args.assets, name), "changed");
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, allowIncomplete }), (error) =>
        error.message.includes(`SHA-256 mismatch for ${name}`));
    }
  });
}

test("a lone Linux package or build record is rejected even in incomplete mode", (t) => {
  const linuxFiles = [deb, `${deb}.build.json`, appImage, `${appImage}.build.json`];
  for (const attached of linuxFiles) {
    const args = releaseFixture(t);
    for (const file of linuxFiles.filter((name) => name !== attached)) unlinkSync(join(args.assets, file));
    const missing = attached.endsWith(".build.json")
      ? `${attached.slice(0, -".build.json".length)}: missing release file`
      : `${attached}.build.json: missing build record`;
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, allowIncomplete }), ({ message }) => message.includes(missing));
    }
  }
});

test("combined checksums refresh from the attached assets after a Linux rebuild", (t) => {
  const { assets, rootDir } = releaseFixture(t);
  const checksumOutput = join(rootDir, "SHA256SUMS.txt");
  writeFileSync(join(assets, "SHA256SUMS.txt"), "stale combined checksums");
  writeFileSync(join(assets, "SHA256SUMS-linux.txt"), "separate Linux manifest");
  const refresh = () => {
    check({ assets: undefined, checksumOutput }, { run: fakeReleaseRunner({ downloadFrom: assets }) });
    return readFileSync(checksumOutput, "utf8");
  };
  const before = refresh();
  const artifact = join(assets, appImage);
  writeFileSync(artifact, "rebuilt AppImage");
  const record = JSON.parse(readFileSync(`${artifact}.build.json`, "utf8"));
  writeFileSync(`${artifact}.build.json`, JSON.stringify({ ...record, ...artifactDigest(artifact) }));
  // A rebuild is signed again, with a new feed.
  addLinuxUpdater(assets);
  const after = refresh();
  assert.notEqual(before, after);
  copyFileSync(checksumOutput, join(assets, SUMS_FILE));
  assert.equal(verifyReleaseChecksums(assets), true);
  assert.match(after, /  SHA256SUMS-linux\.txt$/m);
});

test("the expected Windows signatures, latest.json and latest-allusers.json verify against their installers", (t) => {
  const args = releaseFixture(t);
  assert.equal(check(args).complete, true);
});

test("Windows and Linux updater gates default to the checked-in config key and refuse the throwaway test key", (t) => {
  const config = JSON.parse(readFileSync(new URL("../../apps/desktop/src-tauri/tauri.windows.conf.json", import.meta.url), "utf8"));
  assert.equal(loadUpdaterPublicKey(), config.plugins.updater.pubkey);
  assert.throws(() => check(releaseFixture(t), { updaterPublicKey: undefined }), /amd64\.deb\.sig: Updater signature key ID mismatch/);
  assert.throws(() => check({ ...releaseFixture(t, { withLinux: false }), allowIncomplete: true }, { updaterPublicKey: undefined }),
    /x64-setup\.exe\.sig: Updater signature key ID mismatch/);
});

test("incomplete mode defers a wholly absent Windows build, but refuses orphaned updater metadata", (t) => {
  const args = releaseFixture(t);
  const signatures = windowsUpdates.map(({ installer: name }) => readFileSync(join(args.assets, `${name}.sig`), "utf8"));
  for (const name of windowsFiles) unlinkSync(join(args.assets, name));
  writeReleaseChecksums(args.assets);
  const missing = [installer, allusersInstaller, offlineInstaller].flatMap((name) => [name, `${name}.build.json`]);
  assert.deepEqual(check({ ...args, allowIncomplete: true }), { complete: false, missing });
  windowsUpdates.forEach(({ installer: name, feed }, index) => {
    writeFileSync(join(args.assets, `${name}.sig`), signatures[index]);
    assert.throws(() => check({ ...args, allowIncomplete: true }), new RegExp(`${feed.replace(".", "\\.")}: missing release file`));
    unlinkSync(join(args.assets, `${name}.sig`));
  });
});

for (const { installer: name, feed: feedName } of windowsUpdates) {
  const feedPattern = feedName.replace(".", "\\.");
  const otherInstaller = windowsUpdates.find((update) => update.installer !== name).installer;
  for (const [label, mutate, expected] of [
    ["stale version", (feed) => { feed.version = "1.2.2"; }, new RegExp(`${feedPattern}: version: expected 1\\.2\\.3, found 1\\.2\\.2`)],
    ["wrong URL", (feed) => { feed.platforms[windowsPlatformKey].url = feed.platforms[windowsPlatformKey].url.replace("v1.2.3", "v1.2.2"); }, new RegExp(`${feedPattern}: platforms\\.windows-x86_64-nsis\\.url: expected .*v1\\.2\\.3.*found .*v1\\.2\\.2`)],
    ["the other installer's URL", (feed) => { feed.platforms[windowsPlatformKey].url = feed.platforms[windowsPlatformKey].url.replace(name, otherInstaller); }, new RegExp(`${feedPattern}: platforms\\.windows-x86_64-nsis\\.url: expected`)],
    ["wrong platform key", (feed) => { feed.platforms = { "windows-x86_64": feed.platforms[windowsPlatformKey] }; }, new RegExp(`${feedPattern}: platforms: expected windows-x86_64-nsis, found windows-x86_64`)],
    ["unexpected extra platform", (feed) => { feed.platforms["windows-aarch64-nsis"] = feed.platforms[windowsPlatformKey]; }, new RegExp(`${feedPattern}: platforms: expected windows-x86_64-nsis, found .*windows-aarch64-nsis`)],
    ["signature differs from .sig", (feed) => { feed.platforms[windowsPlatformKey].signature = updaterSignature(Buffer.from("other installer"), name); }, new RegExp(`${feedPattern}: platforms\\.windows-x86_64-nsis\\.signature: expected .*\\.sig.*found`)]
  ]) {
    test(`Windows updater gate rejects ${label} in ${feedName}`, (t) => {
      const args = releaseFixture(t);
      const file = join(args.assets, feedName);
      const feed = JSON.parse(readFileSync(file, "utf8"));
      mutate(feed);
      writeFileSync(file, JSON.stringify(feed));
      assert.throws(() => check(args), expected);
    });
  }

  test(`Windows updater gate rejects a real signature over different ${name} bytes, even when ${feedName} matches it`, (t) => {
    const args = releaseFixture(t);
    const signature = updaterSignature(Buffer.from("different signed installer"), name);
    writeFileSync(join(args.assets, `${name}.sig`), signature);
    const file = join(args.assets, feedName);
    const feed = JSON.parse(readFileSync(file, "utf8"));
    feed.platforms[windowsPlatformKey].signature = signature;
    writeFileSync(file, JSON.stringify(feed));
    assert.throws(() => check(args), (error) => error.message.includes(`${name}.sig: Updater signature verification failed`));
  });

  // The app has requireSignedVersion on: a .sig must carry the feed's version, even when the feed
  // repeats that very .sig.
  for (const [label, signedVersion, expected] of [
    ["no signed version", null, "Updater signature has no signed version"],
    ["a different signed version", "1.2.2", "Updater signature is for version 1.2.2, not 1.2.3."],
    ["a newer signed version", "1.2.4", "Updater signature is for version 1.2.4, not 1.2.3."]
  ]) {
    test(`Windows updater gate rejects ${label} in ${name}.sig, even when ${feedName} matches it`, (t) => {
      const args = releaseFixture(t);
      const signature = updaterSignature(readFileSync(join(args.assets, name)), name, signedVersion);
      writeFileSync(join(args.assets, `${name}.sig`), signature);
      const file = join(args.assets, feedName);
      const feed = JSON.parse(readFileSync(file, "utf8"));
      feed.platforms[windowsPlatformKey].signature = signature;
      writeFileSync(file, JSON.stringify(feed));
      assert.throws(() => check(args), (error) => error.message.includes(`${name}.sig: ${expected}`));
      // Incomplete mode checks the Windows feeds too.
      assert.throws(() => check({ ...args, allowIncomplete: true }), (error) => error.message.includes(`${name}.sig: ${expected}`));
    });
  }

  for (const missing of [`${name}.sig`, feedName]) {
    test(`Windows updater gate requires ${missing}, including incomplete mode`, (t) => {
      const args = releaseFixture(t);
      unlinkSync(join(args.assets, missing));
      for (const allowIncomplete of [false, true]) assert.throws(() => check({ ...args, allowIncomplete }), (error) => error.message.includes(missing));
    });
  }
}

test("incomplete mode verifies all supplied builds, records, bytes, DMG commits and extra assets", (t) => {
  const args = releaseFixture(t);
  unlinkSync(join(args.assets, arm));
  unlinkSync(join(args.assets, `${arm}.build.json`));
  writeReleaseChecksums(args.assets);
  const incomplete = { ...args, allowIncomplete: true };
  assert.deepEqual(check(incomplete), { complete: false, missing: [arm, `${arm}.build.json`] });
  const file = join(args.assets, installer);
  const bytes = readFileSync(file);
  const recordPath = `${file}.build.json`;
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  for (const [field, value, message] of [
    ["commit", "b".repeat(40), /does not match expected commit/],
    ["target", "wrong", /expected target/], ["version", "0.0.0", /expected version/],
    ["clean", false, /source tree must be clean/], ["sha256", "0".repeat(64), /SHA-256 mismatch/],
    ["size", 0, /size mismatch/]
  ]) {
    writeFileSync(recordPath, JSON.stringify({ ...record, [field]: value }));
    assert.throws(() => check(incomplete), message);
  }
  writeFileSync(recordPath, JSON.stringify(record));
  writeFileSync(file, "changed");
  assert.throws(() => check(incomplete), /SHA-256 mismatch/);
  writeFileSync(file, bytes);
  assert.throws(() => check(incomplete, { run: fakeReleaseRunner({ embeddedCommit: "b".repeat(40) }) }), /ChemDraftSourceCommit.*expected/);
  writeFileSync(join(args.assets, "extra.zip"), "unexpected");
  assert.throws(() => check(incomplete), /Unexpected release build: extra.zip/);
});

for (const platform of ["linux", "win32"]) {
  test(`${platform} requires an explicit DMG provenance skip, including incomplete mode`, (t) => {
    const args = releaseFixture(t);
    const messages = [];
    const calls = [];
    const options = { platform, log: (message) => messages.push(message), run: fakeReleaseRunner({ calls }) };
    assert.throws(() => check(args, options), /--skip-dmg-provenance/);
    assert.throws(() => check({ ...args, allowIncomplete: true }, options), /--skip-dmg-provenance/);
    assert.equal(check({ ...args, skipDmgProvenance: true }, options).complete, true);
    assert.match(messages.join("\n"), new RegExp(`DMG embedded commit check skipped on ${platform}`));
    assert.equal(calls.some(({ command }) => command === "/usr/bin/hdiutil"), false);
    writeFileSync(join(args.assets, installer), "bad bytes");
    assert.throws(() => check({ ...args, skipDmgProvenance: true }, options), /SHA-256 mismatch/);
  });
}

test("macOS checks each mounted DMG against the expected and recorded commits, including fresh records for swapped bytes", (t) => {
  const args = releaseFixture(t);
  const calls = [];
  assert.equal(check({ ...args, skipDmgProvenance: true }, { run: fakeReleaseRunner({ calls }) }).complete, true);
  assert.deepEqual(calls.filter(({ args }) => args[0] === "attach").map(({ args }) => args.at(-1)), [join(args.assets, arm), join(args.assets, intel)]);
  for (const name of [arm, intel]) {
    const file = join(args.assets, name);
    const recordPath = `${file}.build.json`;
    const record = JSON.parse(readFileSync(recordPath, "utf8"));
    writeFileSync(file, "swapped DMG with a fresh digest");
    writeFileSync(recordPath, JSON.stringify({ ...record, ...artifactDigest(file) }));
    for (const embeddedCommit of [null, "short", "b".repeat(40)]) {
      const rejected = [];
      assert.throws(() => check(args, { run: fakeReleaseRunner({
        calls: rejected, embeddedCommit: (dmg) => dmg === file ? embeddedCommit : commit
      }) }), /ChemDraftSourceCommit: (missing|expected)/);
      assert.equal(rejected.filter(({ args }) => args[0] === "detach").length, 2);
    }
    // Even a payload matching the tag must also match its adjacent record.
    writeFileSync(recordPath, JSON.stringify({ ...record, ...artifactDigest(file), commit: "c".repeat(40) }));
    assert.throws(() => check(args), /ChemDraftSourceCommit: expected c{40}, found a{40}/);
    writeFileSync(recordPath, JSON.stringify({ ...record, ...artifactDigest(file) }));
  }
});

test("hashes, sizes, source commits and tag identity fail closed", (t) => {
  const args = releaseFixture(t);
  const file = join(args.assets, installer);
  const recordFile = `${file}.build.json`;
  const record = JSON.parse(readFileSync(recordFile, "utf8"));
  writeFileSync(file, "mutated after signing");
  assert.throws(() => check(args), /SHA-256 mismatch/);
  writeFileSync(recordFile, JSON.stringify({ ...record, sha256: undefined, size: "123", commit: "b".repeat(40) }));
  assert.throws(() => check(args), /differs from/);
  assert.throws(() => check(args), /size mismatch/);
  assert.throws(() => check(args), /does not match expected commit/);
  assert.throws(() => check({ ...args, commit: "b".repeat(40) }), /--commit.*disagrees with tag/);
});

test("expected commit is mandatory, including folder and incomplete modes", (t) => {
  const args = releaseFixture(t);
  assert.throws(() => check({ ...args, tag: undefined }), /expected commit is mandatory/);
  assert.throws(() => check({ ...args, allowIncomplete: true }, { run: () => ({ status: 1, stderr: "tag missing" }) }), /cannot fetch/);
  assert.equal(check({ ...args, tag: undefined, commit }).commit, commit);
});

test("GitHub download checks all assets, cleans temp output, and never installs dependencies", (t) => {
  const args = releaseFixture(t);
  const folder = join(args.rootDir, "downloaded");
  const calls = [];
  const options = {
    makeTemp: () => { mkdirSync(folder); return folder; },
    run: fakeReleaseRunner({ downloadFrom: args.assets, calls })
  };
  assert.equal(check({ version, rootDir: args.rootDir }, options).complete, true);
  assert.equal(existsSync(folder), false);
  assert.deepEqual(calls.find(({ command }) => command === "gh").args, ["release", "download", `v${version}`, "--dir", folder]);
  writeFileSync(join(args.assets, "extra.exe"), "extra");
  assert.throws(() => check({ version, rootDir: args.rootDir }, options), /Unexpected release build/);
  assert.equal(existsSync(folder), false);
  assert.throws(() => check({ version, rootDir: args.rootDir }, {
    ...options, run: (command, ...rest) => command === "gh" ? { status: 1, stderr: "download failed" } : options.run(command, ...rest)
  }), /download failed/);
  assert.equal(existsSync(folder), false);
});

for (const existingSums of ["absent", "Windows-only", "combined"]) {
  test(`Windows upload with ${existingSums} sums passes with Mac assets attached and retains their entries`, (t) => {
    const args = releaseFixture(t);
    for (const name of ["appcast.xml", "appcast-intel.xml"]) writeFileSync(join(args.assets, name), "synthetic feed");
    const combined = writeReleaseChecksums(args.assets);
    const staged = join(args.rootDir, "windows-staged");
    mkdirSync(staged);
    for (const name of windowsFiles) copyFileSync(join(args.assets, name), join(staged, name));
    // A rerun may replace Windows bytes, so existing Windows entries must also be refreshed.
    writeFileSync(join(staged, "latest.json"), `${readFileSync(join(staged, "latest.json"), "utf8")}\n`);
    const windowsSums = writeReleaseChecksums(staged);
    if (existingSums === "absent") unlinkSync(join(args.assets, SUMS_FILE));
    if (existingSums === "Windows-only") writeFileSync(join(args.assets, SUMS_FILE), windowsSums);

    // Match the workflow: verify only staging, upload its files excluding local sums, refresh by tag.
    assert.equal(processReleaseChecksums({ assets: staged, verify: true }), true);
    const beforeUpload = existsSync(join(args.assets, SUMS_FILE)) ? readFileSync(join(args.assets, SUMS_FILE), "utf8") : undefined;
    for (const name of readdirSync(staged).filter((name) => name !== SUMS_FILE)) copyFileSync(join(staged, name), join(args.assets, name));
    assert.equal(existsSync(join(args.assets, SUMS_FILE)) ? readFileSync(join(args.assets, SUMS_FILE), "utf8") : undefined, beforeUpload);
    const download = join(args.rootDir, "checksum-download");
    const calls = [];
    const downloadRunner = fakeReleaseRunner({ downloadFrom: args.assets, calls });
    processReleaseChecksums({ tag: `v${version}` }, {
      makeTemp: () => { mkdirSync(download); return download; },
      run: (command, commandArgs, options) => {
        if (commandArgs[1] !== "upload") return downloadRunner(command, commandArgs, options);
        assert.equal(command, "gh");
        assert.deepEqual(commandArgs, ["release", "upload", `v${version}`, join(download, SUMS_FILE), "--clobber"]);
        copyFileSync(commandArgs[3], join(args.assets, SUMS_FILE));
        return { status: 0 };
      }
    });
    assert.equal(existsSync(download), false);
    assert.equal(verifyReleaseChecksums(args.assets), true);
    const refreshed = readFileSync(join(args.assets, SUMS_FILE), "utf8");
    for (const line of combined.split("\n").filter((line) => line && !windowsFiles.includes(line.slice(66)))) assert.ok(refreshed.includes(`${line}\n`));
    for (const line of windowsSums.split("\n").filter(Boolean)) assert.ok(refreshed.includes(`${line}\n`));
    assert.equal(check({ tag: `v${version}`, rootDir: args.rootDir, allowIncomplete: true, skipDmgProvenance: true }, {
      platform: "win32", log: () => {}, run: fakeReleaseRunner({ downloadFrom: args.assets })
    }).complete, true);
  });
}

test("tag resolution always fetches origin, peels FETCH_HEAD, and never trusts an existing local tag", () => {
  const calls = [];
  const resolve = (commitOverride) => expectedReleaseCommit({ tag: `v${version}`, commit: commitOverride, rootDir: "fixture" }, {
    run: (command, args) => {
      assert.equal(command, "git");
      calls.push(args);
      if (args[0] === "fetch") return { status: 0 };
      if (args.at(-1) !== "FETCH_HEAD^{commit}") return { status: 0, stdout: `${"b".repeat(40)}\n` };
      return { status: 0, stdout: `${commit}\n` };
    }
  });
  assert.equal(resolve(), commit);
  assert.deepEqual(calls, [
    ["fetch", "origin", "tag", `v${version}`, "--no-tags"],
    ["rev-parse", "--verify", "--quiet", "FETCH_HEAD^{commit}"]
  ]);
  assert.throws(() => resolve("b".repeat(40)), /disagrees/);
  assert.throws(() => expectedReleaseCommit({ tag: `v${version}` }, { run: () => ({ status: 1, stderr: "no remote tag" }) }), /cannot fetch/);
  assert.throws(() => expectedReleaseCommit({ tag: `v${version}` }, { run: () => ({ status: 0, stdout: "not-a-commit" }) }), /Cannot resolve/);
  assert.throws(() => expectedReleaseCommit({}), /expected commit is mandatory/);
});

test("required CI jobs run the Node suites and release upload checks destination identity", () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  for (const job of [ci.split("  web:\n")[1].split("  rust:\n")[0], ci.split("  windows:\n")[1].split("  build-stamp:\n")[0]]) {
    assert.ok(job.includes("pnpm vitest run"));
    assert.ok(job.includes('node --test "scripts/*.test.mjs" "tools/release/*.test.mjs"'));
  }
  const workflow = readFileSync(new URL("../../.github/workflows/windows-release.yml", import.meta.url), "utf8");
  const upload = workflow.slice(workflow.indexOf("\n  upload:"));
  assert.ok(upload.indexOf("Destination release tag does not match the built commit") < upload.indexOf("gh release upload"));
  assert.match(upload, /git fetch --no-tags origin/);
  assert.doesNotMatch(workflow, /^  release-assets:/m);
  assert.ok(upload.indexOf("gh release upload") < upload.indexOf("node tools/release/check-release-assets.mjs"));
  assert.match(upload, /contents: write/);
  assert.equal((workflow.match(/contents: write/g) ?? []).length, 1);
  assert.match(workflow.split("\n  upload:")[0], /permissions:\n\s+contents: read/);
  assert.match(upload, /check-release-assets\.mjs --tag "\$env:RELEASE_TAG" --commit "\$env:BUILD_COMMIT" --allow-incomplete --skip-dmg-provenance/);
  assert.match(upload, /\$assets = @\(Get-ChildItem release-assets -File \| Where-Object Name -ne 'SHA256SUMS\.txt'/);
  const verifyStaging = upload.indexOf("node tools/release/release-checksums.mjs --assets release-assets --verify");
  const refreshSums = upload.indexOf('node tools/release/release-checksums.mjs --tag "$env:RELEASE_TAG"');
  assert.ok(verifyStaging > 0 && verifyStaging < upload.indexOf("gh release upload"));
  assert.ok(refreshSums > upload.indexOf("gh release upload") && refreshSums < upload.indexOf("node tools/release/check-release-assets.mjs"));
  assert.match(upload, /if \(\$LASTEXITCODE -ne 0\) \{ throw 'Combined release checksum upload failed\.'/);
  assert.match(upload, /shell: pwsh[\s\S]*if \(\$LASTEXITCODE -ne 0\) \{ throw 'Release asset validation failed\.'/);
});

test("Linux records the smoke-tested packages before staging and checks the destination before upload", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/linux-release.yml", import.meta.url), "utf8");
  const packageBuild = readFileSync(new URL("../../.github/workflows/linux-build.yml", import.meta.url), "utf8");
  const container = readFileSync(new URL("../../.github/workflows/linux-container-smoke.yml", import.meta.url), "utf8");
  const windows = readFileSync(new URL("../../.github/workflows/windows-release.yml", import.meta.url), "utf8");
  const [build, upload] = workflow.split("\n  upload:");
  assert.match(packageBuild, /commit: \$\{\{ steps\.source\.outputs\.commit \}\}/);
  assert.match(packageBuild, /\[ "\$sha" = "\$WORKFLOW_SHA" \]/);
  assert.match(packageBuild, /Repack AppImage/);
  assert.match(build, /Smoke test the repacked AppImage\n\s+uses: \.\/\.github\/workflows\/linux-package-smoke[\s\S]+package: appimage/);
  assert.match(build, /container-smoke:[\s\S]+uses: \.\/\.github\/workflows\/linux-container-smoke/);
  assert.match(upload, /needs: \[build, smoke, container-smoke\]/);
  assert.match(container, /apps\/desktop\/src-tauri\/src\/\*\*/);
  assert.match(container, /apps\/desktop\/src-tauri\/Cargo\.toml[\s\S]+apps\/desktop\/src-tauri\/Cargo\.lock/);
  assert.match(container, /distro: arch[\s\S]+host-mesa\.sh/);
  assert.match(container, /uses: \.\/\.github\/workflows\/linux-package-smoke/);
  for (const variable of ["DEB", "APPIMAGE"]) {
    const record = packageBuild.indexOf(`record-build.mjs --artifact "$${variable}" --target x86_64-unknown-linux-gnu`);
    assert.ok(record > packageBuild.indexOf("Repack AppImage"));
    assert.ok(record < packageBuild.indexOf("mkdir -p release-assets"));
    assert.ok(packageBuild.includes(`"$${variable}.build.json"`));
  }
  const jobs = [...workflow.matchAll(/^  ([\w-]+):\n([\s\S]*?)(?=^  [\w-]+:\n|$(?![\s\S]))/gm)];
  // A release build's artifact is linux-release-<arch>; a test-feed build's has its own name.
  assert.match(packageBuild, /uses: actions\/upload-artifact@[^\n]+\n\s+with:\n\s+name: \$\{\{ inputs\.updater_test_feed_url != '' && 'linux-test-feed' \|\| 'linux-release' \}\}-\$\{\{ matrix\.arch \}\}\n\s+path: release-assets\/\*/);
  assert.match(packageBuild, /arch: amd64/);
  const smokeJobs = jobs.filter(([, , body]) => body.includes("uses: ./.github/workflows/linux-package-smoke"));
  assert.ok(smokeJobs.length > 0);
  for (const [, name, body] of smokeJobs) {
    assert.match(body, /needs:\s*(?:build|\[[^\]]*\bbuild\b[^\]]*\])/);
    assert.match(body, /uses: actions\/download-artifact@[^\n]+\n\s+with:\n\s+name: linux-release-amd64\n\s+path: release-assets/);
    assert.match(body, /release-assets\/\$\{\{ needs\.build\.outputs\.appimage \}\}/);
    assert.match(body, /release-assets\/\$\{\{ needs\.build\.outputs\.deb \}\}/);
    assert.ok(upload.match(/needs:\s*\[([^\]]+)\]/)?.[1].split(",").map((need) => need.trim()).includes(name), `upload must need ${name}`);
  }
  assert.match(upload, /BUILD_COMMIT: \$\{\{ needs\.build\.outputs\.commit \}\}/);
  assert.match(upload, /git fetch --no-tags origin[^\n]+\n\s+destination_commit=\$\(git rev-parse --verify "refs\/tags\/\$\{RELEASE_TAG\}\^\{commit\}"\)/);
  assert.match(upload, /\[ "\$destination_commit" = "\$BUILD_COMMIT" \].*exit 1; \}\n\s+gh release upload/);
  assert.match(upload, /gh release upload[\s\S]+--write-checksums[\s\S]+gh release upload/);
  const group = "group: draft-release-upload-${{ inputs.upload_to_release }}";
  assert.ok(upload.includes(group));
  assert.ok(windows.split("\n  upload:")[1].includes(group));
});

test("the final publishing checklist requires Mac verification of both DMGs without bypass flags", () => {
  const guide = readFileSync(new URL("../../docs/releasing/four-builds.md", import.meta.url), "utf8");
  const final = guide.split("## Last step before un-drafting")[1];
  assert.match(final, /\*\*on a Mac\*\*/);
  const commands = final.match(/^   node .+$/gm);
  assert.equal(commands.length, 4);
  assert.ok(commands[0].includes("release-checksums.mjs --tag vX.Y.Z"));
  for (const [index, target, suffix] of [[0, "aarch64-apple-darwin", "aarch64"], [1, "x86_64-apple-darwin", "x86_64"]]) {
    assert.ok(commands[index + 1].includes(`verify-macos-app.mjs --target ${target} --release --dmg`));
    assert.ok(commands[index + 1].includes(`ChemDraft_X.Y.Z_${suffix}.dmg --commit <full-sha>`));
  }
  assert.ok(commands[3].includes("check-release-assets.mjs --tag vX.Y.Z --commit <full-sha>"));
  assert.doesNotMatch(commands.join("\n"), /--skip-dmg-provenance|--allow-incomplete/);
  assert.match(final, /needs macOS, `hdiutil` and `plutil`/);
  // Linux is one of the four required builds, with its updater set, in the guide and its checklist.
  assert.ok(guide.startsWith("# Check and publish four required builds\n"));
  // "-beta" appears only as the name the checkers refuse.
  assert.doesNotMatch(guide.replaceAll("`-beta`", ""), /optional|β|beta/i);
  assert.match(final, /both Linux packages, and their records/);
  assert.match(final, /For Linux it requires both package `\.sig` files and `latest-linux\.json`/);
  assert.match(final, /every `\.rpm`, and every file with `-beta` in its name/);
  for (const name of ["ChemDraft_X.Y.Z_amd64.deb.sig", "ChemDraft_X.Y.Z_amd64.AppImage.sig", "latest-linux.json", "release-notes/linux-X.Y.Z.md"]) {
    assert.ok(guide.includes(`\`${name}\``), `four-builds.md lacks ${name}`);
  }
  for (const doc of ["README.md", "docs/releasing/linux.md", "docs/releasing/macos-updates.md", "docs/releasing/windows-signing.md", "docs/releasing/windows-updates.md"]) {
    assert.doesNotMatch(readFileSync(new URL(`../../${doc}`, import.meta.url), "utf8"), /three-builds\.md/, `${doc} still links three-builds.md`);
  }
  const mac = readFileSync(new URL("../../docs/releasing/macos-updates.md", import.meta.url), "utf8");
  assert.match(mac, /staple and validate \*\*the DMG only\*\*/);
  assert.match(mac, /sets\n`CHEMDRAFT_RELEASE_BUILD=1` automatically/);
  assert.doesNotMatch(mac, /both staples|validate` on \*\*both\*\* app and DMG|staple and validate the app and DMG/);
});

test("CI runs on pull requests and on main and release/** pushes, and only other branches cancel in progress", () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8").replace(/\r\n?/g, "\n");
  const on = ci.split(/^on:\n/m)[1].split(/^\S/m)[0];
  // pull_request is present with no filter (no branches/paths) so release/1.2.4 pull requests run.
  assert.match(on, /^ {2}pull_request:[ \t]*\n(?= {2}\S)/m);
  assert.doesNotMatch(on, /pull_request:[^\n]*\S[^\n]*\n/);
  assert.equal(on.split(/^ {2}push:\n/m)[0].split("pull_request:")[1].trim(), "");
  // push branches are exactly main and release/**.
  const push = on.split(/^ {2}push:\n/m)[1];
  const branches = push.match(/^ {4}branches:\s*\[([^\]\n]*)\][ \t]*$/m);
  assert.ok(branches, "push.branches must be an inline list");
  assert.deepEqual(branches[1].split(",").map((b) => b.trim().replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1")), ["main", "release/**"]);
  // concurrency group and cancel expression.
  const concurrency = ci.split(/^concurrency:\n/m)[1].split(/^\S/m)[0];
  assert.match(concurrency, /^ {2}group: ci-\$\{\{ github\.ref \}\}$/m);
  const cancel = concurrency.match(/^ {2}cancel-in-progress: (.+)$/m);
  assert.ok(cancel, "cancel-in-progress must be set");
  assert.equal(cancel[1], "${{ github.ref != 'refs/heads/main' && !startsWith(github.ref, 'refs/heads/release/') }}");
  // Evaluate the expression text from the file: terms joined by &&, each `github.ref != '<ref>'` or `!startsWith(github.ref, '<prefix>')`.
  const evaluate = (expression, ref) => {
    const body = expression.match(/^\$\{\{ (.*) \}\}$/)[1];
    return body.split(" && ").every((term) => {
      let m;
      if ((m = term.match(/^github\.ref != '([^']*)'$/))) return ref !== m[1];
      if ((m = term.match(/^!startsWith\(github\.ref, '([^']*)'\)$/))) return !ref.startsWith(m[1]);
      throw new Error(`unsupported term in cancel-in-progress: ${term}`);
    });
  };
  assert.equal(evaluate(cancel[1], "refs/heads/main"), false);
  assert.equal(evaluate(cancel[1], "refs/heads/release/1.2.4"), false);
  assert.equal(evaluate(cancel[1], "refs/heads/feature/x"), true);
});

test("the signed Linux updater set (.sig files and latest-linux.json) is accepted in both modes", (t) => {
  const args = releaseFixture(t);
  assert.deepEqual(check(args), { complete: true, commit, builds: buildNames });
  assert.deepEqual(check({ ...args, allowIncomplete: true }), { complete: true, commit, builds: buildNames });
  assert.equal(verifyLinuxUpdateAssets({ assets: args.assets, version, required: true }, { updaterPublicKey }), true);
});

test("the Linux updater check fails an absent set only when it is required", (t) => {
  const args = releaseFixture(t, { linuxUpdater: false });
  assert.equal(verifyLinuxUpdateAssets({ assets: args.assets, version }, { updaterPublicKey }), false);
  assert.throws(() => verifyLinuxUpdateAssets({ assets: args.assets, version, required: true }, { updaterPublicKey }),
    new RegExp(`Linux updater files are missing: ${deb.replaceAll(".", "\\.")}\\.sig, ${appImage.replaceAll(".", "\\.")}\\.sig, latest-linux\\.json\\.`));
});

for (const name of [`${deb}.sig`, `${appImage}.sig`, "latest-linux.json"]) {
  test(`a Linux updater set without ${name} is refused in both modes`, (t) => {
    const args = releaseFixture(t, { linuxUpdater: { skip: [name] } });
    assert.throws(() => check(args), ({ message }) => message.includes(`The Linux build is incomplete: missing ${name}.`));
    assert.throws(() => check({ ...args, allowIncomplete: true }), ({ message }) =>
      message.includes("Linux updater files are incomplete") && message.includes(`missing ${name}`));
  });
}

test("Linux updater signatures without the Linux packages are refused", (t) => {
  const args = releaseFixture(t);
  for (const name of [deb, appImage]) {
    unlinkSync(join(args.assets, name));
    unlinkSync(join(args.assets, `${name}.build.json`));
  }
  writeReleaseChecksums(args.assets);
  assert.throws(() => check({ ...args, allowIncomplete: true }), /amd64\.deb: missing release file/);
});

for (const [label, signedVersion, expected] of [
  ["no signed version", null, "Updater signature has no signed version"],
  ["a different signed version", "1.2.2", "Updater signature is for version 1.2.2, not 1.2.3."],
  ["a newer signed version", "1.2.4", "Updater signature is for version 1.2.4, not 1.2.3."]
]) {
  test(`a Linux .sig with ${label} is refused in both modes, though latest-linux.json repeats it`, (t) => {
    const args = releaseFixture(t, { linuxUpdater: { signedVersion } });
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, allowIncomplete }), (error) => error.message.includes(`${appImage}.sig: ${expected}`));
    }
    assert.throws(() => verifyLinuxUpdateAssets({ assets: args.assets, version }, { updaterPublicKey }),
      (error) => error.message.includes(`${appImage}.sig: ${expected}`));
  });
}

test("a Linux .sig that does not verify over the package bytes is refused", (t) => {
  const args = releaseFixture(t);
  const other = updaterSignature(Buffer.from("other bytes"), deb);
  writeFileSync(join(args.assets, `${deb}.sig`), `${other}\n`);
  const feed = JSON.parse(readFileSync(join(args.assets, "latest-linux.json"), "utf8"));
  feed.platforms["linux-x86_64-deb"].signature = other;
  writeFileSync(join(args.assets, "latest-linux.json"), JSON.stringify(feed));
  writeReleaseChecksums(args.assets);
  assert.throws(() => check(args), new RegExp(`${deb.replaceAll(".", "\\.")}\\.sig: Updater signature verification failed`));
});

for (const [label, edit, pattern] of [
  ["a wrong version", (feed) => ({ ...feed, version: "1.2.2" }), /latest-linux\.json: version: expected 1\.2\.3, found 1\.2\.2/],
  ["an RPM platform", (feed) => ({ ...feed, platforms: { ...feed.platforms, "linux-x86_64-rpm": feed.platforms["linux-x86_64-deb"] } }), /latest-linux\.json: platforms: expected linux-x86_64-appimage, linux-x86_64-deb, found /],
  ["a missing AppImage platform", (feed) => ({ ...feed, platforms: { "linux-x86_64-deb": feed.platforms["linux-x86_64-deb"] } }), /latest-linux\.json: platforms: expected/],
  ["a beta URL", (feed) => ({ ...feed, platforms: { ...feed.platforms, "linux-x86_64-deb": { ...feed.platforms["linux-x86_64-deb"], url: `https://github.com/jgassens/ChemDraft/releases/download/v${version}/ChemDraft_${version}-beta_amd64.deb` } } }), /platforms\.linux-x86_64-deb\.url: expected/],
  ["a signature that is not the .sig file's", (feed) => ({ ...feed, platforms: { ...feed.platforms, "linux-x86_64-appimage": { ...feed.platforms["linux-x86_64-appimage"], signature: feed.platforms["linux-x86_64-deb"].signature } } }), /platforms\.linux-x86_64-appimage\.signature: expected/]
]) {
  test(`latest-linux.json with ${label} is refused`, (t) => {
    const args = releaseFixture(t, { linuxUpdater: { feed: edit } });
    for (const allowIncomplete of [false, true]) assert.throws(() => check({ ...args, allowIncomplete }), pattern);
  });
}

// --feeds: the five update feeds staged for the pull request that lands them after publishing.
const releaseFeeds = ["appcast.xml", "appcast-intel.xml", "latest.json", "latest-allusers.json", "latest-linux.json"];
const feedsMessage = (pattern) => ({ message }) => pattern.test(message);

test("--feeds passes a complete staged feed set, in both modes, and is not checked without the flag", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const expected = { complete: true, commit, builds: buildNames };
  assert.deepEqual(check({ ...args, feeds }), expected);
  assert.deepEqual(check({ ...args, feeds, allowIncomplete: true }), expected);
  // Without the flag, an empty staging directory changes nothing.
  for (const name of releaseFeeds) unlinkSync(join(feeds, name));
  assert.deepEqual(check(args), expected);
});

for (const name of releaseFeeds) {
  test(`--feeds names a missing ${name}, with or without --allow-incomplete`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    unlinkSync(join(feeds, name));
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, feeds, allowIncomplete }), ({ message }) =>
        message === `Release feeds are incomplete in ${feeds}: missing ${name}.`);
    }
  });
}

test("--feeds names every missing feed at once, and refuses a staging directory that does not exist", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  unlinkSync(join(feeds, "appcast-intel.xml"));
  unlinkSync(join(feeds, "latest-linux.json"));
  assert.throws(() => check({ ...args, feeds }), feedsMessage(/^Release feeds are incomplete in .*: missing appcast-intel\.xml, latest-linux\.json\.$/));
  assert.throws(() => check({ ...args, feeds: join(args.rootDir, "absent") }), feedsMessage(/Release feeds: .*absent is not a directory/));
  assert.throws(() => check({ ...args, feeds: "" }), feedsMessage(/--feeds needs the staging directory/));
});

for (const [name, target] of [["appcast.xml", "arm64"], ["appcast-intel.xml", "x86_64"]]) {
  test(`--feeds refuses ${name} without an item for the release version`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    const dmg = target === "arm64" ? "ChemDraft_1.2.2_aarch64.dmg" : "ChemDraft_1.2.2_x86_64.dmg";
    writeFileSync(join(feeds, name), syntheticAppcast(target, [{ version: "1.2.2", dmg }]));
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, feeds, allowIncomplete }), feedsMessage(new RegExp(`^${name.replace(".", "\\.")}: expected one item for version ${version}, found 0$`)));
    }
  });

  test(`--feeds refuses ${name} whose release item points at another version's DMG`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    const dmg = target === "arm64" ? "ChemDraft_1.2.2_aarch64.dmg" : "ChemDraft_1.2.2_x86_64.dmg";
    writeFileSync(join(feeds, name), syntheticAppcast(target, [{ version, dmg }]).replace(`download/v${version}/`, "download/v1.2.2/"));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`${name.replace(".", "\\.")}: item ${version} enclosure: expected .*/v${version}/ChemDraft_${version}_.*\\.dmg, found .*/v1\\.2\\.2/${dmg}`)));
  });
}

test("--feeds refuses swapped appcasts: the Intel DMG in appcast.xml and the Apple silicon DMG in appcast-intel.xml", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const armFeed = readFileSync(join(feeds, "appcast.xml"));
  writeFileSync(join(feeds, "appcast.xml"), readFileSync(join(feeds, "appcast-intel.xml")));
  writeFileSync(join(feeds, "appcast-intel.xml"), armFeed);
  assert.throws(() => check({ ...args, feeds }), ({ message }) =>
    message.includes(`appcast.xml: https://github.com/jgassens/ChemDraft/releases/download/v${version}/${intel}: feed requires arm64 DMGs`) &&
    message.includes(`appcast-intel.xml: https://github.com/jgassens/ChemDraft/releases/download/v${version}/${arm}: feed requires x86_64 DMGs`));
});

for (const name of ["latest.json", "latest-allusers.json", "latest-linux.json"]) {
  test(`--feeds refuses a staged ${name} for the wrong version, in both modes and with no asset copy`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    const feed = JSON.parse(readFileSync(join(feeds, name), "utf8"));
    writeFileSync(join(feeds, name), JSON.stringify({ ...feed, version: "1.2.2" }));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${name.replace(".", "\\.")}: version: expected ${version}, found 1\\.2\\.2$`)));
    assert.throws(() => check({ ...args, feeds, allowIncomplete: true }), feedsMessage(new RegExp(`^${name.replace(".", "\\.")}: version: expected ${version}, found 1\\.2\\.2$`)));
    // With no asset copy to compare against, the staged feed is still checked on its own.
    assert.throws(() => verifyReleaseFeeds({ feeds, version }), feedsMessage(new RegExp(`^${name.replace(".", "\\.")}: version: expected ${version}, found 1\\.2\\.2$`)));
  });

  test(`--feeds refuses a staged ${name} with other platform keys`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    const feed = JSON.parse(readFileSync(join(feeds, name), "utf8"));
    const [key] = Object.keys(feed.platforms);
    writeFileSync(join(feeds, name), JSON.stringify({ ...feed, platforms: { ...feed.platforms, "linux-x86_64-rpm": feed.platforms[key] } }));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`${name.replace(".", "\\.")}: platforms: expected .*, found .*linux-x86_64-rpm`)));
  });
}

for (const name of ["latest.json", "latest-allusers.json", "latest-linux.json"]) {
  test(`--feeds refuses a staged ${name} that differs from the release asset copy`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    // Same version, platform keys, URLs and signatures, so only the byte comparison can catch it.
    const feed = JSON.parse(readFileSync(join(feeds, name), "utf8"));
    writeFileSync(join(feeds, name), JSON.stringify({ ...feed, pub_date: "2026-12-19T00:00:00.000Z" }));
    assert.doesNotThrow(() => verifyReleaseFeeds({ feeds, version }));
    const pattern = new RegExp(`^${name.replace(".", "\\.")}: the staged feed differs from the release asset .*${name.replace(".", "\\.")}$`);
    for (const allowIncomplete of [false, true]) assert.throws(() => check({ ...args, feeds, allowIncomplete }), feedsMessage(pattern));
  });
}

// --- Round 2: startup without npm dependencies, exact feed files, Sparkle's own reading of the
// release item, checksum output, physical staging paths and standalone JSON feed checks.

const RELEASE_TOOLS = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(dirname(RELEASE_TOOLS));
// Static `import … from` and `export … from` specifiers; `import(…)` is dynamic and not matched.
const staticSpecifiers = (source) => [...source.matchAll(/(?:^|\n)\s*(?:import|export)\s[^"'`;]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']/g)]
  .map((match) => match[1] ?? match[2]);

/** Every module the given entry loads at startup, followed through relative static imports. */
function startupGraph(entry) {
  const seen = new Map();
  const visit = (file) => {
    if (seen.has(file)) return;
    const specifiers = staticSpecifiers(readFileSync(file, "utf8"));
    seen.set(file, specifiers);
    for (const specifier of specifiers) if (specifier.startsWith(".")) visit(join(dirname(file), specifier));
  };
  visit(entry);
  return seen;
}

/** Imports `file` in a fresh Node with no NODE_PATH or NODE_OPTIONS; returns the spawn result. */
const importFresh = (file) => {
  const env = { ...process.env };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  return spawnSync(process.execPath, ["--input-type=module", "--eval", "await import(process.env.CHEMDRAFT_IMPORT_URL)"], {
    encoding: "utf8", env: { ...env, CHEMDRAFT_IMPORT_URL: pathToFileURL(file).href }
  });
};

test("check-release-assets.mjs and release-assets.mjs load at startup with only node: built-ins and sibling modules", () => {
  for (const entry of ["check-release-assets.mjs", "release-assets.mjs"]) {
    const graph = startupGraph(join(RELEASE_TOOLS, entry));
    for (const [file, specifiers] of graph) {
      for (const specifier of specifiers) {
        assert.ok(specifier.startsWith("node:") || specifier.startsWith("./") || specifier.startsWith("../"),
          `${relative(REPO_ROOT, file)} imports the npm package "${specifier}" at startup; the upload jobs run ${entry} with no npm dependencies`);
      }
    }
    const names = [...graph.keys()].map((file) => relative(RELEASE_TOOLS, file));
    assert.ok(!names.includes("release-feeds.mjs") && !names.includes("macos-appcast.mjs"), `${entry} loads the feed checks at startup: ${names.join(", ")}`);
  }
  // The feed checks themselves do reach jsdom, which is why they load on demand.
  assert.ok(startupGraph(join(RELEASE_TOOLS, "release-feeds.mjs")).get(join(RELEASE_TOOLS, "macos-appcast.mjs")).includes("jsdom"));
});

test("a copy of the release tools with no node_modules anywhere above it runs the checker, and --feeds says what it needs", (t) => {
  // The real path: the CLI runs its main block only when argv[1] is its own resolved module path.
  const copy = realpathSync.native(mkdtempSync(join(tmpdir(), "chemdraft-no-deps-")));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  const tools = join(copy, "tools", "release");
  mkdirSync(tools, { recursive: true });
  for (const name of readdirSync(RELEASE_TOOLS).filter((file) => file.endsWith(".mjs"))) copyFileSync(join(RELEASE_TOOLS, name), join(tools, name));
  // Anything the startup graph reaches outside tools/release is copied at the same relative place.
  for (const file of startupGraph(join(RELEASE_TOOLS, "check-release-assets.mjs")).keys()) {
    const destination = join(copy, relative(REPO_ROOT, file));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file, destination);
  }
  // The copy really cannot see jsdom, so the two passing imports below prove the startup graph.
  const feedsImport = importFresh(join(tools, "release-feeds.mjs"));
  assert.notEqual(feedsImport.status, 0);
  assert.match(feedsImport.stderr, /ERR_MODULE_NOT_FOUND[\s\S]*jsdom|jsdom[\s\S]*ERR_MODULE_NOT_FOUND/);
  for (const entry of ["check-release-assets.mjs", "release-assets.mjs"]) {
    const result = importFresh(join(tools, entry));
    assert.equal(result.status, 0, `${entry}: ${result.stderr}`);
  }
  // The upload jobs' command line: a real diagnosis, never a module-loading crash.
  const empty = join(copy, "assets");
  mkdirSync(empty);
  const cli = (extra) => spawnSync(process.execPath, [join(tools, "check-release-assets.mjs"), "--version", version, "--commit", commit, "--assets", empty, "--allow-incomplete", "--skip-dmg-provenance", ...extra], { encoding: "utf8", cwd: copy });
  const plain = cli([]);
  assert.equal(plain.status, 1);
  assert.match(plain.stderr, /^Release assets: .*SHA256SUMS\.txt/);
  assert.doesNotMatch(plain.stderr, /ERR_MODULE_NOT_FOUND|jsdom/);
  const withFeeds = cli(["--feeds", empty]);
  assert.equal(withFeeds.status, 1);
  assert.match(withFeeds.stderr, /^Release assets: --feeds needs the repository's npm dependencies installed \(pnpm install\): .*jsdom/);
});

test("checkReleaseAssets with feeds needs the loaded release-feeds module, and loadReleaseFeeds supplies it", async (t) => {
  const { loadReleaseFeeds } = await import("./check-release-assets.mjs");
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  assert.throws(() => check({ ...args, feeds }, { releaseFeeds: undefined }), /pass \{ releaseFeeds: await loadReleaseFeeds\(\) \}/);
  assert.deepEqual(check({ ...args, feeds }, { releaseFeeds: await loadReleaseFeeds() }).complete, true);
});

// Symbolic links need a privilege on Windows that CI runners and most users lack.
function trySymlink(t, target, path, type) {
  try { symlinkSync(target, path, type); return true; }
  catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") { t.skip("creating symbolic links needs a privilege on this Windows host"); return false; }
    throw error;
  }
}

test("--feeds refuses a staged feed that is a symbolic link to a valid feed elsewhere", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const elsewhere = join(args.rootDir, "elsewhere");
  mkdirSync(elsewhere);
  renameSync(join(feeds, "appcast.xml"), join(elsewhere, "appcast.xml"));
  if (!trySymlink(t, join(elsewhere, "appcast.xml"), join(feeds, "appcast.xml"), "file")) return;
  for (const allowIncomplete of [false, true]) {
    assert.throws(() => check({ ...args, feeds, allowIncomplete }), feedsMessage(/^appcast\.xml: a symbolic link, not a regular file; stage the feed itself$/));
  }
});

test("--feeds refuses a feed whose name differs only in case, even on a case-insensitive filesystem", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  renameSync(join(feeds, "appcast.xml"), join(feeds, "APPCAST.XML"));
  assert.throws(() => check({ ...args, feeds }), ({ message }) => message === [
    `Release feeds are incomplete in ${realpathSync.native(feeds)}: missing appcast.xml.`,
    "appcast.xml: found APPCAST.XML instead; feed names are exact and case-sensitive"
  ].join("\n"));
});

test("--feeds refuses a feed that is a directory", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  unlinkSync(join(feeds, "latest-linux.json"));
  mkdirSync(join(feeds, "latest-linux.json"));
  assert.throws(() => check({ ...args, feeds, allowIncomplete: true }), feedsMessage(/^latest-linux\.json: not a regular file \(a directory\)$/));
});

test("--feeds reports every missing and bad feed together", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  unlinkSync(join(feeds, "appcast-intel.xml"));
  unlinkSync(join(feeds, "latest-linux.json"));
  mkdirSync(join(feeds, "latest-linux.json"));
  const allusers = JSON.parse(readFileSync(join(feeds, "latest-allusers.json"), "utf8"));
  writeFileSync(join(feeds, "latest-allusers.json"), JSON.stringify({ ...allusers, version: "1.2.2" }));
  writeFileSync(join(feeds, "latest.json"), "{ not json");
  writeFileSync(join(feeds, "appcast.xml"), readFileSync(join(feeds, "appcast.xml"), "utf8").replace(`download/v${version}/`, "download/v1.2.2/"));
  assert.throws(() => check({ ...args, feeds }), ({ message }) => {
    const lines = message.split("\n");
    assert.equal(lines.length, 5, message);
    assert.equal(lines[0], `Release feeds are incomplete in ${realpathSync.native(feeds)}: missing appcast-intel.xml.`);
    assert.equal(lines[1], "latest-linux.json: not a regular file (a directory)");
    assert.match(lines[2], /^appcast\.xml: item 1\.2\.3 enclosure: expected .*\/v1\.2\.3\/.* found .*\/v1\.2\.2\//);
    assert.match(lines[3], /^latest\.json: .*JSON/);
    assert.equal(lines[4], "latest-allusers.json: version: expected 1.2.3, found 1.2.2");
    return true;
  });
});

/** Rewrites the release item (the first item) of a staged appcast. */
function editReleaseItem(feeds, name, edit) {
  const xml = readFileSync(join(feeds, name), "utf8");
  const [item] = xml.match(/<item\b[\s\S]*?<\/item>/);
  writeFileSync(join(feeds, name), xml.replace(item, edit(item)));
}

for (const name of ["appcast.xml", "appcast-intel.xml"]) {
  const pattern = name.replace(".", "\\.");
  test(`--feeds refuses ${name} whose release enclosure sits only inside <sparkle:deltas>`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    editReleaseItem(feeds, name, (item) => item.replace(/<enclosure\b[^>]*\/>/, (enclosure) => `<sparkle:deltas>${enclosure}</sparkle:deltas>`));
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, feeds, allowIncomplete }), feedsMessage(new RegExp(`^${pattern}: item 1\\.2\\.3: expected exactly one full <enclosure> directly in the item, found 0$`)));
    }
  });

  test(`--feeds refuses ${name} whose release version is only inside <description>, beside a stale <sparkle:version>`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    editReleaseItem(feeds, name, (item) => item.replace(`<sparkle:version>${version}</sparkle:version>`,
      `<description><sparkle:version>${version}</sparkle:version></description><sparkle:version>1.2.1</sparkle:version>`));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${pattern}: item 1\\.2\\.3: expected exactly one <sparkle:version>1\\.2\\.3</sparkle:version> directly in the item, found \\["1\\.2\\.1"\\]$`)));
  });

  test(`--feeds refuses ${name} whose release item has two direct <sparkle:version> elements or a stale enclosure sparkle:version`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    editReleaseItem(feeds, name, (item) => item.replace(`<sparkle:version>${version}</sparkle:version>`, `<sparkle:version>${version}</sparkle:version><sparkle:version>1.2.1</sparkle:version>`));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${pattern}: item 1\\.2\\.3: expected exactly one <sparkle:version>`)));
    stageReleaseFeeds(args);
    editReleaseItem(feeds, name, (item) => item.replace("<enclosure ", `<enclosure sparkle:version="1.2.1" `));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${pattern}: item 1\\.2\\.3 enclosure: sparkle:version expected 1\\.2\\.3, found 1\\.2\\.1$`)));
    stageReleaseFeeds(args);
    editReleaseItem(feeds, name, (item) => item.replace("<enclosure ", `<enclosure sparkle:version="${version}" `));
    assert.equal(check({ ...args, feeds }).complete, true);
  });
}

test("--write-checksums may not point into the feed staging directory, and nothing is written when it does", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const before = Object.fromEntries(releaseFeeds.map((name) => [name, readFileSync(join(feeds, name))]));
  const refused = feedsMessage(/^Release feeds: --write-checksums .* is inside the feed staging directory .*; write it elsewhere so no staged feed is overwritten$/);
  const outputs = [join(feeds, "latest.json"), join(feeds, "appcast.xml"), join(feeds, "SHA256SUMS.txt"), feeds,
    join(args.rootDir, "elsewhere", "..", "feeds", "latest-linux.json")];
  // An output whose directory does not exist is refused before anything else, wherever it is.
  for (const allowIncomplete of [false, true]) {
    assert.throws(() => check({ ...args, feeds, allowIncomplete, checksumOutput: join(feeds, "new", "SHA256SUMS.txt") }),
      feedsMessage(/^--write-checksums .*SHA256SUMS\.txt: its directory .*new cannot be resolved \(ENOENT\)$/));
  }
  // Case-insensitively on macOS and Windows, where the filesystem usually is.
  for (const platform of ["darwin", "win32"]) {
    assert.throws(() => check({ ...args, feeds, skipDmgProvenance: true, checksumOutput: join(feeds, "LATEST.JSON") }, { platform, log: () => {} }), refused);
  }
  const link = join(args.rootDir, "feeds-link");
  if (trySymlink(t, feeds, link, process.platform === "win32" ? "junction" : "dir")) outputs.push(join(link, "latest.json"));
  for (const checksumOutput of outputs) {
    for (const allowIncomplete of [false, true]) assert.throws(() => check({ ...args, feeds, allowIncomplete, checksumOutput }), refused);
  }
  for (const name of releaseFeeds) assert.deepEqual(readFileSync(join(feeds, name)), before[name], `${name} was overwritten`);
  assert.ok(!existsSync(join(feeds, "SHA256SUMS.txt")) && !existsSync(join(feeds, "new")));
  // Outside the staging directory, checksums are written as before.
  const outside = join(args.rootDir, "SHA256SUMS.txt");
  assert.equal(check({ ...args, feeds, checksumOutput: outside }).complete, true);
  assert.equal(readFileSync(outside, "utf8"), readFileSync(join(args.assets, "SHA256SUMS.txt"), "utf8"));
});

test("--feeds follows the staging path physically: alias/../feeds is the alias target's sibling, not ./feeds", (t) => {
  // Windows resolves ".." by string before it reaches the filesystem, so there both readings agree.
  if (process.platform === "win32") { t.skip("Windows collapses .. lexically itself"); return; }
  const args = releaseFixture(t);
  stageReleaseFeeds(args);
  const decoy = join(args.rootDir, "decoy");
  mkdirSync(join(decoy, "sub"), { recursive: true });
  mkdirSync(join(decoy, "feeds"));
  symlinkSync(join(decoy, "sub"), join(args.rootDir, "alias"), "dir");
  const throughAlias = [args.rootDir, "alias", "..", "feeds"].join(sep);
  assert.throws(() => check({ ...args, feeds: throughAlias }), ({ message }) =>
    message === `Release feeds are incomplete in ${realpathSync.native(join(decoy, "feeds"))}: missing ${releaseFeeds.join(", ")}.`);
  // The real staging directory still passes, through the same symlink.
  for (const name of releaseFeeds) copyFileSync(join(args.rootDir, "feeds", name), join(decoy, "feeds", name));
  assert.equal(check({ ...args, feeds: throughAlias }).complete, true);
});

for (const [label, edit, expected] of [
  ["a download URL on another host", (feed, key) => { feed.platforms[key].url = feed.platforms[key].url.replace("https://github.com/", "https://example.com/"); }, /\.url: expected https:\/\/github\.com\/.*found "https:\/\/example\.com\//],
  ["a download URL under another tag", (feed, key) => { feed.platforms[key].url = feed.platforms[key].url.replace("/v1.2.3/", "/v1.2.2/"); }, /\.url: expected .*\/v1\.2\.3\/.*found ".*\/v1\.2\.2\//],
  ["a null platform entry", (feed, key) => { feed.platforms[key] = null; }, /: expected an object, found null$/],
  ["an empty signature", (feed, key) => { feed.platforms[key].signature = " "; }, /\.signature: expected a non-empty string, found " "$/],
  ["no signature", (feed, key) => { delete feed.platforms[key].signature; }, /\.signature: expected a non-empty string, found undefined$/]
]) {
  for (const name of ["latest.json", "latest-allusers.json", "latest-linux.json"]) {
    test(`--feeds refuses a staged ${name} with ${label}, standalone and with the updater assets absent`, (t) => {
      const args = releaseFixture(t);
      const feeds = stageReleaseFeeds(args);
      const feed = JSON.parse(readFileSync(join(feeds, name), "utf8"));
      const key = Object.keys(feed.platforms).sort().at(-1);
      edit(feed, key);
      writeFileSync(join(feeds, name), JSON.stringify(feed));
      const pattern = new RegExp(`^${name.replace(".", "\\.")}: platforms\\.${key}${expected.source}`);
      assert.throws(() => verifyReleaseFeeds({ feeds, version }), feedsMessage(pattern));
      // The Windows build deferred under --allow-incomplete: its feeds are still checked in full.
      if (name !== "latest-linux.json") {
        for (const file of windowsFiles) unlinkSync(join(args.assets, file));
        writeReleaseChecksums(args.assets);
        assert.throws(() => check({ ...args, feeds, allowIncomplete: true }), feedsMessage(pattern));
      }
    });
  }
}

test("--feeds refuses swapped Windows manifests: the per-user feed in latest-allusers.json and the reverse", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const perUser = readFileSync(join(feeds, "latest.json"));
  writeFileSync(join(feeds, "latest.json"), readFileSync(join(feeds, "latest-allusers.json")));
  writeFileSync(join(feeds, "latest-allusers.json"), perUser);
  for (const file of windowsFiles) unlinkSync(join(args.assets, file));
  writeReleaseChecksums(args.assets);
  const swapped = ({ message }) => {
    assert.match(message, new RegExp(`^latest\\.json: platforms\\.${windowsPlatformKey}\\.url: expected .*/${installer}, found ".*/${allusersInstaller}"$`, "m"));
    assert.match(message, new RegExp(`^latest-allusers\\.json: platforms\\.${windowsPlatformKey}\\.url: expected .*/${allusersInstaller}, found ".*/${installer}"$`, "m"));
    return true;
  };
  assert.throws(() => verifyReleaseFeeds({ feeds, version }), swapped);
  assert.throws(() => check({ ...args, feeds, allowIncomplete: true }), swapped);
});

// --- Round 3: checksum outputs that alias a staged feed, the legacy enclosure version, an
// unreadable feed, and a malformed Linux feed with the Linux build wholly absent.

const refusedInStaging = feedsMessage(/^Release feeds: --write-checksums .* is inside the feed staging directory .*; write it elsewhere so no staged feed is overwritten$/);
const stagedBytes = (feeds) => Object.fromEntries(releaseFeeds.map((name) => [name, readFileSync(join(feeds, name))]));
const assertFeedsUntouched = (feeds, before) => {
  for (const name of releaseFeeds) assert.deepEqual(readFileSync(join(feeds, name)), before[name], `${name} was overwritten`);
};

test("--write-checksums alias/../appcast.xml, where alias is a symlink into the staging directory, is refused", (t) => {
  // Windows resolves ".." by string before it reaches the filesystem, so the alias reading cannot arise there.
  if (process.platform === "win32") { t.skip("Windows collapses .. lexically itself"); return; }
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  mkdirSync(join(feeds, "child"));
  symlinkSync(join(feeds, "child"), join(args.rootDir, "alias"), "dir");
  const before = stagedBytes(feeds);
  // The string reading, rootDir/appcast.xml, is outside staging; the filesystem's is feeds/appcast.xml.
  for (const name of ["appcast.xml", "latest.json", "SHA256SUMS.txt"]) {
    const checksumOutput = [args.rootDir, "alias", "..", name].join(sep);
    for (const allowIncomplete of [false, true]) assert.throws(() => check({ ...args, feeds, allowIncomplete, checksumOutput }), refusedInStaging);
  }
  assertFeedsUntouched(feeds, before);
  assert.ok(!existsSync(join(feeds, "SHA256SUMS.txt")) && !existsSync(join(args.rootDir, "appcast.xml")));
  assert.deepEqual(readdirSync(join(feeds, "child")), []);
});

test("--write-checksums outside staging that is a hard link to a staged feed is refused, and the feed is unchanged", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const before = stagedBytes(feeds);
  for (const name of releaseFeeds) {
    const checksumOutput = join(args.rootDir, `hardlink-${name}`);
    linkSync(join(feeds, name), checksumOutput);
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, feeds, allowIncomplete, checksumOutput }), feedsMessage(new RegExp(
        `^Release feeds: --write-checksums .*hardlink-${name.replace(".", "\\.")} is the staged feed ${name.replace(".", "\\.")} under another name \\(a hard link\\); remove it or write the checksums elsewhere$`)));
    }
  }
  assertFeedsUntouched(feeds, before);
});

test("--write-checksums that is a symbolic link, to a staged feed or anywhere, is refused", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const before = stagedBytes(feeds);
  const decoy = join(args.rootDir, "decoy.txt");
  writeFileSync(decoy, "not a feed");
  for (const target of [join(feeds, "appcast.xml"), decoy, join(args.rootDir, "dangling")]) {
    const checksumOutput = join(args.rootDir, "SHA256SUMS-link.txt");
    rmSync(checksumOutput, { force: true });
    if (!trySymlink(t, target, checksumOutput, "file")) return;
    assert.throws(() => check({ ...args, feeds, checksumOutput }), feedsMessage(/^Release feeds: --write-checksums .*SHA256SUMS-link\.txt is a symbolic link; remove it or write the checksums elsewhere so no staged feed is overwritten$/));
  }
  assertFeedsUntouched(feeds, before);
  assert.equal(readFileSync(decoy, "utf8"), "not a feed");
});

test("--write-checksums replaces an existing file by rename, never writing through it, and leaves no temporary file", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  const out = join(args.rootDir, "out");
  mkdirSync(out);
  const checksumOutput = join(out, "SHA256SUMS.txt");
  writeFileSync(checksumOutput, "stale");
  // A hard link to the old output elsewhere keeps the old bytes: the output was replaced, not rewritten.
  const other = join(args.rootDir, "other-name.txt");
  linkSync(checksumOutput, other);
  const inode = statSync(checksumOutput).ino;
  assert.equal(check({ ...args, feeds, checksumOutput }).complete, true);
  assert.equal(readFileSync(checksumOutput, "utf8"), readFileSync(join(args.assets, SUMS_FILE), "utf8"));
  assert.equal(readFileSync(other, "utf8"), "stale");
  if (inode !== 0) assert.notEqual(statSync(checksumOutput).ino, inode);
  assert.deepEqual(readdirSync(out), ["SHA256SUMS.txt"]);
});

for (const [name, target] of [["appcast.xml", "arm64"], ["appcast-intel.xml", "x86_64"]]) {
  const pattern = name.replace(".", "\\.");
  const previous = `ChemDraft_1.2.2_${target === "arm64" ? "aarch64" : "x86_64"}.dmg`;
  const releaseDmg = target === "arm64" ? arm : intel;

  test(`--feeds refuses ${name} where an older item claims the release version by its enclosure's sparkle:version`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    // The older item says 1.2.2 only inside <description>; Sparkle reads its enclosure attribute as 1.2.3.
    const xml = readFileSync(join(feeds, name), "utf8");
    const items = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/g)].map((match) => match[0]);
    assert.equal(items.length, 2);
    const older = items[1]
      .replace("<sparkle:version>1.2.2</sparkle:version>", "<description><sparkle:version>1.2.2</sparkle:version></description>")
      .replace("<enclosure ", `<enclosure sparkle:version="${version}" `);
    writeFileSync(join(feeds, name), xml.replace(items[1], older));
    for (const allowIncomplete of [false, true]) {
      assert.throws(() => check({ ...args, feeds, allowIncomplete }), feedsMessage(new RegExp(`^${pattern}: expected one item for version 1\\.2\\.3, found 2 \\(items 1\\.2\\.3, `)));
    }
  });

  test(`--feeds refuses ${name} where an older item has both a stale <sparkle:version> and an enclosure claiming the release`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    writeFileSync(join(feeds, name), syntheticAppcast(target, [{ version, dmg: releaseDmg }, { version: "1.2.2", dmg: previous }])
      .replace(`download/v1.2.2/${previous}"`, `download/v1.2.2/${previous}" sparkle:version="${version}"`));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${pattern}: expected one item for version 1\\.2\\.3, found 2 \\(items 1\\.2\\.3, 1\\.2\\.2;`)));
  });

  test(`--feeds refuses ${name} whose only release claim is an enclosure attribute disagreeing with its element`, (t) => {
    const args = releaseFixture(t);
    const feeds = stageReleaseFeeds(args);
    // Only one item claims 1.2.3 (by attribute); its own element says otherwise.
    writeFileSync(join(feeds, name), syntheticAppcast(target, [{ version: "1.2.2", dmg: previous }])
      .replace("<enclosure ", `<enclosure sparkle:version="${version}" `));
    assert.throws(() => check({ ...args, feeds }), feedsMessage(new RegExp(`^${pattern}: item 1\\.2\\.3: expected exactly one <sparkle:version>1\\.2\\.3</sparkle:version> directly in the item, found \\["1\\.2\\.2"\\]$`)));
  });
}

test("--feeds names a missing, a malformed and an unreadable feed together in one error", (t) => {
  if (process.platform === "win32") { t.skip("chmod 000 does not make a file unreadable on Windows"); return; }
  if (process.getuid?.() === 0) { t.skip("root reads files whatever their mode"); return; }
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  unlinkSync(join(feeds, "appcast-intel.xml"));
  writeFileSync(join(feeds, "latest.json"), "{ not json");
  const unreadable = join(feeds, "latest-allusers.json");
  chmodSync(unreadable, 0o000);
  t.after(() => { try { chmodSync(unreadable, 0o644); } catch { /* already removed with the fixture */ } });
  for (const allowIncomplete of [false, true]) {
    assert.throws(() => check({ ...args, feeds, allowIncomplete }), ({ message }) => {
      const lines = message.split("\n");
      assert.equal(lines.length, 3, message);
      assert.equal(lines[0], `Release feeds are incomplete in ${realpathSync.native(feeds)}: missing appcast-intel.xml.`);
      assert.match(lines[1], /^latest\.json: .*JSON/);
      assert.match(lines[2], /^latest-allusers\.json: EACCES: permission denied/);
      return true;
    });
  }
});

test("the full checker with the Linux build wholly absent still fails on a malformed staged latest-linux.json", (t) => {
  const args = releaseFixture(t);
  const feeds = stageReleaseFeeds(args);
  for (const name of linuxFiles) unlinkSync(join(args.assets, name));
  writeReleaseChecksums(args.assets);
  // Without --feeds, the absent Linux build is only deferred.
  assert.equal(check({ ...args, allowIncomplete: true }).complete, false);
  writeFileSync(join(feeds, "latest-linux.json"), "{ not json");
  assert.throws(() => check({ ...args, feeds, allowIncomplete: true }), ({ message }) => {
    assert.match(message, /^latest-linux\.json: .*JSON/m);
    assert.doesNotMatch(message, /^(appcast|latest\.json|latest-allusers)/m);
    return true;
  });
});
