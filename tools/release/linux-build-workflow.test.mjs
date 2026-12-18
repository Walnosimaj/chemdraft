import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const indexer = (text, file) => (needle) => {
  const index = text.indexOf(needle);
  assert.ok(index >= 0, `${file} lacks ${needle}`);
  return index;
};

test("the Linux package build never continues past an error and pins every action by commit", () => {
  const build = read(".github/workflows/linux-build.yml");
  assert.doesNotMatch(build, /continue-on-error/);
  for (const [, ref] of build.matchAll(/uses: [\w./-]+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/);
});

test("the Linux package build checks the source tree is clean on both sides of the bundle build", () => {
  const build = read(".github/workflows/linux-build.yml");
  const at = indexer(build, "linux-build.yml");
  const opsin = at("node scripts/build-opsin-runtime.mjs");
  const cleanBefore = at("- name: Check the source tree is clean before the bundle build");
  const bundle = at("pnpm --filter @chemdraft/desktop build --bundles deb,appimage");
  const clean = at("- name: Check the source tree is still clean after the bundle build");
  // Nothing may run between the clean-tree check and the bundle build: vite.config.ts stamps
  // "+dirty" from `git status --porcelain`.
  assert.ok(opsin < cleanBefore && cleanBefore < bundle);
  assert.equal(build.indexOf("\n      - ", cleanBefore + 1), build.indexOf("      - name: Build stable .deb and AppImage") - 1);
  const guard = build.slice(cleanBefore, bundle);
  assert.match(guard, /cargo metadata --locked [^\n]*apps\/desktop\/src-tauri\/Cargo\.toml/);
  assert.match(guard, /dirty=\$\(git status --porcelain --untracked-files=normal\)\n\s+\[ -z "\$dirty" \] \|\| \{ printf '::error::[^']*\\n%s\\n' "\$dirty"; exit 1; \}/);
  assert.ok(bundle < clean);
});

// The body of one step, from its `- name:` line to the next step.
const stepOf = (build, name) => {
  const start = build.indexOf(`      - name: ${name}\n`);
  assert.ok(start >= 0, `linux-build.yml lacks the step "${name}"`);
  const end = build.indexOf("\n      - ", start + 1);
  return build.slice(start, end < 0 ? undefined : end + 1);
};
// A step's `run: |` script, dedented, as the runner's bash receives it.
const scriptOf = (step) => {
  const lines = step.split("\n");
  const run = lines.findIndex((line) => /^ {8}run: \|$/.test(line));
  assert.ok(run >= 0, "step has no run block");
  return lines.slice(run + 1).filter((line) => line === "" || line.startsWith("          ")).map((line) => line.slice(10)).join("\n");
};

test("the Linux packages are Tauri's own files: no beta rename and no dpkg-deb rebuild", () => {
  const build = read(".github/workflows/linux-build.yml");
  assert.doesNotMatch(build, /beta/i);
  assert.doesNotMatch(build, /dpkg-deb (?:-R|-b|--build|--root-owner-group)/);
  assert.doesNotMatch(build, /DEBIAN\/control/);
  const bundle = stepOf(build, "Verify stable bundle identity");
  assert.match(bundle, /deb="\$bundle\/deb\/ChemDraft_\$\{version\}_\$\{ARCH\}\.deb"/);
  assert.match(bundle, /appimage="\$bundle\/appimage\/ChemDraft_\$\{version\}_\$\{ARCH\}\.AppImage"/);
  assert.match(bundle, /\[ "\$\(dpkg-deb -f "\$deb" Version\)" = "\$version" \]/);
  assert.doesNotMatch(bundle, /\bmv\b|\bcp\b/);
});

test("each package is signed after its last change, and every signature is verified right before upload", () => {
  const build = read(".github/workflows/linux-build.yml");
  const at = indexer(build, "linux-build.yml");
  const order = [
    at("pnpm --filter @chemdraft/desktop build --bundles deb,appimage"),
    at("- name: Verify stable bundle identity"),
    at("- name: Check updater signing availability"),
    at("- name: Sign the .deb for the Tauri updater"),
    at("- name: Repack AppImage"),
    at('mv ../repacked.AppImage "$image"'),
    at("- name: Sign the repacked AppImage for the Tauri updater"),
    at('record-build.mjs --artifact "$DEB"'),
    at("mkdir -p release-assets"),
    at('cp "$DEB.sig" "$APPIMAGE.sig" release-assets/'),
    at("- name: Write latest-linux.json from the signed packages"),
    at("sha256sum -- *.deb *.AppImage"),
    at("- name: Verify updater signatures over the bytes being uploaded"),
    at("uses: actions/upload-artifact@")
  ];
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  // Nothing runs between the verification and the upload.
  const verify = stepOf(build, "Verify updater signatures over the bytes being uploaded");
  assert.equal(build.indexOf("\n      - ", at("- name: Verify updater signatures over the bytes being uploaded") + 1),
    build.indexOf("      - name: Upload release artifacts") - 1);
  assert.match(verify, /node tools\/release\/updater-signature\.mjs --platform linux "\$\{packages\[@\]\}"/);
  assert.match(verify, /linux-update-manifest\.ts check --version "\$VERSION" \\\n\s+--feed release-assets\/latest-linux\.json --assets release-assets/);
  assert.match(verify, /echo 'signed=true' >> "\$GITHUB_OUTPUT"/);
  assert.match(build, /updater_signed: \$\{\{ steps\.verify-updater\.outputs\.signed \|\| 'false' \}\}/);
  assert.match(build, /updater_signed:\n\s+description: [^\n]+\n\s+value: \$\{\{ jobs\.build\.outputs\.updater_signed \}\}/);
  for (const [name, variable] of [["Sign the .deb for the Tauri updater", "deb"], ["Sign the repacked AppImage for the Tauri updater", "appimage"]]) {
    const step = stepOf(build, name);
    assert.match(step, /if: steps\.signing\.outputs\.updater == 'true'/);
    assert.match(step, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/);
    assert.match(step, /TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD \}\}/);
    assert.ok(step.includes(`PACKAGE: \${{ steps.bundle.outputs.${variable} }}`));
    assert.match(step, /export TAURI_SIGNING_PRIVATE_KEY=\$\{key%"\$\{key##\*\[!\[:space:\]\]\}"\}/);
    assert.match(step, /\[ ! -e "\$PACKAGE\.sig" \] \|\| \{ echo "::error::/);
    assert.match(step, /node apps\/desktop\/node_modules\/@tauri-apps\/cli\/tauri\.js signer sign "\$PACKAGE"/);
  }
  const latest = stepOf(build, "Write latest-linux.json from the signed packages");
  assert.match(latest, /if: steps\.signing\.outputs\.updater == 'true' && steps\.test-feed\.outputs\.config == ''/);
  assert.match(latest, /--deb "release-assets\/\$DEB_NAME" --appimage "release-assets\/\$APPIMAGE_NAME" --out release-assets\/latest-linux\.json/);
  // No commit or push of the feed here; that is a later, reviewed step.
  assert.doesNotMatch(build, /git (?:commit|push)|contents: write/);
});

test("the signing key reaches only the steps that check or use it, and a missing key leaves no .sig or feed", () => {
  const build = read(".github/workflows/linux-build.yml");
  const steps = build.split("\n      - ").filter((step) => step.includes("secrets."));
  assert.deepEqual(steps.map((step) => step.match(/^name: ([^\n]+)/)?.[1]),
    ["Check updater signing availability", "Sign the .deb for the Tauri updater", "Sign the repacked AppImage for the Tauri updater"]);
  assert.match(build, /secrets:\n\s+TAURI_SIGNING_PRIVATE_KEY:\n\s+required: false\n\s+TAURI_SIGNING_PRIVATE_KEY_PASSWORD:\n\s+required: false/);
  const check = stepOf(build, "Check updater signing availability");
  assert.match(check, /echo 'updater=true' >> "\$GITHUB_OUTPUT"/);
  assert.match(check, /::warning::TAURI_SIGNING_PRIVATE_KEY is missing\. Skipping updater \.sig files and latest-linux\.json; neither package can be published as an update\./);
  assert.match(stepOf(build, "Record and stage the final packages"), /if \[ "\$UPDATER" = true \]; then cp "\$DEB\.sig" "\$APPIMAGE\.sig" release-assets\/; fi/);
});

test("no signature made before the repack can be uploaded", () => {
  const build = read(".github/workflows/linux-build.yml");
  const desktop = read("scripts/desktop-tauri.mjs");
  const bundleBuild = stepOf(build, "Build stable .deb and AppImage");
  assert.match(bundleBuild, /CHEMDRAFT_SKIP_UPDATER_SIGNING: '1'/);
  assert.doesNotMatch(bundleBuild, /TAURI_SIGNING|secrets\./);
  // The wrapper turns bundle-time updater artifacts off for every Linux build (tested in desktop-tauri.test.ts).
  assert.match(desktop, /linuxUpdaterArtifactsArgs\(process\.platform, args\[0\]\)/);
  // Any .sig the bundler left fails the build before signing starts.
  assert.match(stepOf(build, "Verify stable bundle identity"),
    /stale=\$\(find "\$bundle" -name '\*\.sig' -print\)\n\s+\[ -z "\$stale" \] \|\| \{ printf '::error::/);
  assert.match(stepOf(build, "Sign the repacked AppImage for the Tauri updater"), /it would predate the repack/);
});

test("the updater test feed is an input for test tags only and never reaches a published build", () => {
  const build = read(".github/workflows/linux-build.yml");
  const on = build.split("\npermissions:")[0];
  const [call, dispatch] = on.split("\n  workflow_call:\n")[1].split("\n  workflow_dispatch:\n");
  for (const trigger of [call, dispatch]) assert.match(trigger, /updater_test_feed_url:\n\s+description: TEST TAGS ONLY/);
  // A direct dispatch has no release upload to offer.
  assert.doesNotMatch(dispatch, /upload_to_release/);
  const step = stepOf(build, "Refuse or prepare the updater test feed");
  assert.match(step, /TEST_FEED_URL: \$\{\{ inputs\.updater_test_feed_url \}\}/);
  assert.match(step, /BUILD_REF: \$\{\{ inputs\.ref \}\}/);
  assert.match(step, /WORKFLOW_REF: \$\{\{ github\.ref \}\}/);
  assert.match(step, /RELEASE_TAG: \$\{\{ inputs\.upload_to_release \}\}/);
  assert.match(step, /linux-update-manifest\.ts test-feed-config --url "\$TEST_FEED_URL" \\\n\s+--ref "\$BUILD_REF" --workflow-ref "\$WORKFLOW_REF" --release-tag "\$RELEASE_TAG" --out "\$config"/);
  assert.match(step, /config="\$RUNNER_TEMP\/updater-test-feed\.conf\.json"/);
  // The --config goes only to the bundle build, and only when the test feed was accepted.
  const bundleBuild = stepOf(build, "Build stable .deb and AppImage");
  assert.match(bundleBuild, /TEST_FEED_CONFIG: \$\{\{ steps\.test-feed\.outputs\.config \}\}/);
  assert.match(bundleBuild, /if \[ -z "\$TEST_FEED_CONFIG" \]; then\n\s+pnpm --filter @chemdraft\/desktop build --bundles deb,appimage\n\s+else\n\s+pnpm --filter @chemdraft\/desktop build --bundles deb,appimage --config "\$TEST_FEED_CONFIG"\n\s+fi/);
  assert.equal(build.match(/--config/g).length, 2);
  // A test build gets no feed and is never marked publishable.
  const verify = stepOf(build, "Verify updater signatures over the bytes being uploaded");
  assert.match(verify, /if \[ -n "\$TEST_FEED_CONFIG" \]; then\n\s+\[ ! -e release-assets\/latest-linux\.json \][^\n]+\n\s+echo '::warning::TEST BUILD[^\n]+\n\s+exit 0\n\s+fi/);
  // Without a test feed the step does nothing.
  if (process.platform !== "win32") {
    const result = spawnSync("bash", ["-c", scriptOf(step)], {
      encoding: "utf8",
      env: { ...process.env, TEST_FEED_URL: "", BUILD_REF: "v1.2.6", WORKFLOW_REF: "refs/tags/v1.2.6", RELEASE_TAG: "v1.2.6", GITHUB_OUTPUT: "/dev/null" }
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /reads latest-linux\.json on main/);
  }
});

test("an unsigned build stages no .sig or feed, and the pre-upload check refuses a stray one", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const build = read(".github/workflows/linux-build.yml");
  const script = scriptOf(stepOf(build, "Verify updater signatures over the bytes being uploaded"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-verify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = join(root, "release-assets");
  mkdirSync(assets);
  const deb = "ChemDraft_1.2.6_amd64.deb";
  const appImage = "ChemDraft_1.2.6_amd64.AppImage";
  for (const name of [deb, appImage, `${deb}.build.json`, `${appImage}.build.json`]) writeFileSync(join(assets, name), name);
  const run = () => spawnSync("bash", ["-c", script], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, UPDATER: "", TEST_FEED_CONFIG: "", VERSION: "1.2.6", DEB_NAME: deb, APPIMAGE_NAME: appImage, GITHUB_OUTPUT: join(root, "out") }
  });
  let result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning::No updater signatures/);
  writeFileSync(join(assets, `${appImage}.sig`), "stale");
  result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error::Unsigned build staged updater signatures or a feed\./);
  rmSync(join(assets, `${appImage}.sig`));
  writeFileSync(join(assets, "ChemDraft_1.2.6-beta_amd64.deb"), "old name");
  result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error::release-assets must hold exactly/);
});
