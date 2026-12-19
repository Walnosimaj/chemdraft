import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { signedVersionOf, verifyUpdaterSignature, verifyUpdaterSignatureVersion } from "./updater-signature.mjs";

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
    at("- name: Refuse or prepare the updater test feed"),
    // Before the long build, so a test-feed build that cannot be signed fails early.
    at("- name: Check updater signing availability"),
    at("pnpm --filter @chemdraft/desktop build --bundles deb,appimage"),
    at("- name: Verify stable bundle identity"),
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
  assert.match(verify, /node tools\/release\/updater-signature\.mjs --platform linux --version "\$VERSION" "\$\{packages\[@\]\}"/);
  assert.match(verify, /VERSION: \$\{\{ steps\.bundle\.outputs\.version \}\}/);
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
    // Bound to the version being built: the app has requireSignedVersion on.
    assert.ok(step.includes("VERSION: ${{ steps.bundle.outputs.version }}"));
    assert.match(step, /node apps\/desktop\/node_modules\/@tauri-apps\/cli\/tauri\.js signer sign --app-version "\$VERSION" "\$PACKAGE"/);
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
  assert.match(check, /reason='TAURI_SIGNING_PRIVATE_KEY is missing\.'/);
  assert.match(check, /echo "::warning::\$reason Skipping updater \.sig files and latest-linux\.json; neither package can be published as an update\."/);
  assert.match(stepOf(build, "Record and stage the final packages"), /if \[ "\$UPDATER" = true \]; then cp "\$DEB\.sig" "\$APPIMAGE\.sig" release-assets\/; fi/);
});

test("no signature made before the repack can be uploaded", () => {
  const build = read(".github/workflows/linux-build.yml");
  const desktop = read("scripts/desktop-tauri.mjs");
  const bundleBuild = stepOf(build, "Build stable .deb and AppImage");
  // desktop-tauri.mjs reads CHEMDRAFT_SKIP_UPDATER_SIGNING only on Windows; on Linux it would be dead.
  assert.doesNotMatch(build, /CHEMDRAFT_SKIP_UPDATER_SIGNING/);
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

// Runs the "Check updater signing availability" script; returns its exit status, output and GITHUB_OUTPUT.
function runSigningCheck(t, env) {
  const script = scriptOf(stepOf(read(".github/workflows/linux-build.yml"), "Check updater signing availability"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-signing-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, "out");
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, TAURI_SIGNING_PRIVATE_KEY: "key", WORKFLOW_REF: "refs/tags/v1.2.6", BUILD_REF: "v1.2.6", TEST_FEED_URL: "", GITHUB_OUTPUT: output, ...env }
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: readFileSync(output, "utf8") };
}

test("the signing check takes the key, both refs and the test feed, and nothing else secret", () => {
  const check = stepOf(read(".github/workflows/linux-build.yml"), "Check updater signing availability");
  assert.match(check, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/);
  assert.match(check, /WORKFLOW_REF: \$\{\{ github\.ref \}\}/);
  assert.match(check, /BUILD_REF: \$\{\{ inputs\.ref \}\}/);
  assert.match(check, /TEST_FEED_URL: \$\{\{ inputs\.updater_test_feed_url \}\}/);
  assert.doesNotMatch(check, /PRIVATE_KEY_PASSWORD/);
});

test("the production key signs only a build dispatched from a tag that builds a tag", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  // A release tag, a test tag, and the refs/tags/ form of the build ref all sign.
  for (const env of [{}, { WORKFLOW_REF: "refs/tags/linux-test-1", BUILD_REF: "linux-test-1" }, { BUILD_REF: "refs/tags/v1.2.6" }]) {
    const result = runSigningCheck(t, env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, "updater=true\n");
  }
  // A branch or pull-request dispatch never signs, whatever it builds.
  for (const ref of ["refs/heads/main", "refs/heads/feature", "refs/pull/12/merge"]) {
    const result = runSigningCheck(t, { WORKFLOW_REF: ref });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, "");
    assert.ok(result.stdout.includes(`::warning::The workflow ref ${ref} is not a tag, and the production key signs only builds dispatched from a tag. Skipping updater .sig files`));
  }
  // A commit build never signs, even from a tag.
  const sha = "0123456789abcdef0123456789abcdef01234567";
  let result = runSigningCheck(t, { BUILD_REF: sha });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, "");
  assert.ok(result.stdout.includes(`::warning::The build ref ${sha} is a commit, not a tag, and the production key signs only tagged source.`));
  // No key (or only whitespace): a warning, no signing.
  for (const key of ["", " \n\t"]) {
    result = runSigningCheck(t, { TAURI_SIGNING_PRIVATE_KEY: key });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.output, "");
    assert.match(result.stdout, /::warning::TAURI_SIGNING_PRIVATE_KEY is missing\. Skipping updater \.sig files and latest-linux\.json; neither package can be published as an update\./);
  }
});

test("a test-feed build that cannot be signed fails instead of passing unsigned", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const feed = { TEST_FEED_URL: "https://example.test/latest-linux.json", WORKFLOW_REF: "refs/tags/linux-test-1", BUILD_REF: "linux-test-1" };
  let result = runSigningCheck(t, feed);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, "updater=true\n");
  for (const env of [{ TAURI_SIGNING_PRIVATE_KEY: "" }, { WORKFLOW_REF: "refs/heads/feature" }, { BUILD_REF: "0123456789abcdef0123456789abcdef01234567" }]) {
    result = runSigningCheck(t, { ...feed, ...env });
    assert.notEqual(result.status, 0);
    assert.equal(result.output, "");
    assert.match(result.stdout, /::error::A test-feed build must be signed, and this one cannot be: /);
  }
  // The pre-upload check refuses an unsigned test build too.
  const verify = scriptOf(stepOf(read(".github/workflows/linux-build.yml"), "Verify updater signatures over the bytes being uploaded"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-verify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "release-assets"));
  const deb = "ChemDraft_1.2.6_amd64.deb";
  const appImage = "ChemDraft_1.2.6_amd64.AppImage";
  for (const name of [deb, appImage]) writeFileSync(join(root, "release-assets", name), name);
  result = spawnSync("bash", ["-c", verify], {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH, UPDATER: "", TEST_FEED_CONFIG: "/tmp/feed.json", VERSION: "1.2.6", DEB_NAME: deb, APPIMAGE_NAME: appImage, GITHUB_OUTPUT: join(root, "out") }
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error::A test-feed build must be signed\./);
});

test("a test-feed build uploads under its own artifact name, never linux-release-<arch>", () => {
  const build = read(".github/workflows/linux-build.yml");
  const upload = build.slice(build.indexOf("      - name: Upload release artifacts\n"));
  assert.match(upload, /\n {10}name: \$\{\{ inputs\.updater_test_feed_url != '' && 'linux-test-feed' \|\| 'linux-release' \}\}-\$\{\{ matrix\.arch \}\}\n/);
  assert.equal(build.match(/upload-artifact@/g).length, 1);
});

test("no workflow but linux-build.yml passes or mentions updater_test_feed_url", () => {
  const dir = new URL("../../.github/workflows/", import.meta.url);
  const files = [];
  const walk = (url) => {
    for (const entry of readdirSync(url, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(new URL(`${entry.name}/`, url));
      else if (/\.ya?ml$/.test(entry.name)) files.push(new URL(entry.name, url));
    }
  };
  walk(dir);
  assert.ok(files.some((url) => url.pathname.endsWith("/linux-release.yml")));
  assert.ok(files.some((url) => url.pathname.endsWith("/linux-container-smoke.yml")));
  for (const url of files) {
    if (url.pathname.endsWith("/.github/workflows/linux-build.yml")) continue;
    assert.doesNotMatch(readFileSync(url, "utf8"), /updater_test_feed_url|test.feed/i, `${url.pathname} must not pass a test feed`);
  }
});

const releaseStepOf = (name) => stepOf(read(".github/workflows/linux-release.yml"), name);

test("the Linux release passes the signing key by name and gates the upload on verified signatures", () => {
  const release = read(".github/workflows/linux-release.yml");
  assert.doesNotMatch(release, /secrets: inherit/);
  const build = release.split("\n  build:\n")[1].split(/\n {2}\S/)[0];
  assert.match(build, /uses: \.\/\.github\/workflows\/linux-build\.yml\n/);
  assert.match(build, /\n {4}secrets:\n {6}TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}\n {6}TAURI_SIGNING_PRIVATE_KEY_PASSWORD: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD \}\}\n/);
  // The override is a named, opt-in dispatch input, as in windows-release.yml.
  const dispatch = release.split("\n  workflow_dispatch:\n")[1].split("\npermissions:")[0];
  assert.match(dispatch, /\n {6}allow_unsigned_upload:\n {8}description: [^\n]*dry runs only[^\n]*\n {8}required: false\n {8}type: boolean\n {8}default: false\n/);
  const upload = release.split("\n  upload:\n")[1];
  const at = indexer(upload, "linux-release.yml upload job");
  const order = [
    at("- name: Require verified updater signatures before release upload"),
    at("uses: actions/download-artifact@"),
    at("- name: Verify updater signatures over the bytes being uploaded"),
    at("- name: Upload only to an existing draft release"),
    at('gh release upload "$RELEASE_TAG" "${upload[@]}" --clobber')
  ];
  // Never a glob: the upload names each file.
  assert.doesNotMatch(upload, /gh release upload "\$RELEASE_TAG" release-assets\//);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(upload, /pattern: linux-release-\*\n/);
  const gate = releaseStepOf("Require verified updater signatures before release upload");
  assert.match(gate, /UPDATER_SIGNED: \$\{\{ needs\.build\.outputs\.updater_signed \}\}/);
  assert.match(gate, /ALLOW_UNSIGNED_UPLOAD: \$\{\{ inputs\.allow_unsigned_upload \}\}/);
  const verify = releaseStepOf("Verify updater signatures over the bytes being uploaded");
  assert.match(verify, /node tools\/release\/updater-signature\.mjs --platform linux --version "\$VERSION" "release-assets\/\$DEB" "release-assets\/\$APPIMAGE"/);
  assert.match(verify, /VERSION: \$\{\{ needs\.build\.outputs\.version \}\}/);
  assert.match(verify, /verifyLinuxUpdateAssets\(\{ assets: 'release-assets', version: process\.env\.VERSION, required: true \}\)/);
});

test("the release upload gate refuses unsigned packages unless the override is set", { skip: process.platform === "win32" && "needs bash" }, () => {
  const gate = scriptOf(releaseStepOf("Require verified updater signatures before release upload"));
  const run = (env) => spawnSync("bash", ["-c", gate], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  let result = run({ UPDATER_SIGNED: "true", ALLOW_UNSIGNED_UPLOAD: "false" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  for (const signed of ["false", ""]) {
    result = run({ UPDATER_SIGNED: signed, ALLOW_UNSIGNED_UPLOAD: "false" });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /::error::Refusing release upload: the Linux updater signatures were not verified\./);
    result = run({ UPDATER_SIGNED: signed, ALLOW_UNSIGNED_UPLOAD: "true" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /::warning::UNSIGNED RELEASE UPLOAD OVERRIDE/);
  }
});

test("the release re-verification refuses missing or stray signatures before any key check", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const verify = scriptOf(releaseStepOf("Verify updater signatures over the bytes being uploaded"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-release-verify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = join(root, "release-assets");
  mkdirSync(assets);
  // The step runs from the checkout root: give it the real tools/release scripts.
  symlinkSync(fileURLToPath(new URL("../../tools", import.meta.url)), join(root, "tools"), "dir");
  const deb = "ChemDraft_1.2.6_amd64.deb";
  const appImage = "ChemDraft_1.2.6_amd64.AppImage";
  for (const name of [deb, appImage]) writeFileSync(join(assets, name), name);
  const run = (signed) => spawnSync("bash", ["-c", verify], {
    cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, UPDATER_SIGNED: signed, VERSION: "1.2.6", DEB: deb, APPIMAGE: appImage }
  });
  // Unsigned override: nothing to verify, and nothing may claim to be signed.
  assert.equal(run("false").status, 0);
  writeFileSync(join(assets, `${deb}.sig`), "stray");
  let result = run("false");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error::An unsigned build carries updater signatures or a feed\./);
  // Signed: both .sig files must be there before the key check runs.
  result = run("true");
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error::release-assets must hold exactly/);
  // Both present but not real signatures: updater-signature.mjs refuses them.
  writeFileSync(join(assets, `${appImage}.sig`), "stray");
  result = run("true");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /updater-signature: [^\n]*amd64\.deb: Invalid Minisign base64 encoding\./);
  // The feed check resolves release-assets.mjs from the checkout root and fails closed without a feed.
  const feedCheck = verify.split("\n").find((line) => line.startsWith("node --input-type=module -e "));
  rmSync(join(assets, `${deb}.sig`));
  rmSync(join(assets, `${appImage}.sig`));
  result = spawnSync("bash", ["-c", feedCheck], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, VERSION: "1.2.6" } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Linux updater files are missing: [^\n]*amd64\.deb\.sig, [^\n]*amd64\.AppImage\.sig, latest-linux\.json\./);
});

test("every updater signing command in every workflow binds the app version, never through ${{ }} in its script", () => {
  const workflows = readdirSync(new URL("../../.github/workflows/", import.meta.url)).filter((name) => /\.ya?ml$/.test(name));
  let signers = 0;
  for (const name of workflows) {
    const text = read(`.github/workflows/${name}`);
    for (const line of text.split("\n").filter((candidate) => /\bsigner sign\b/.test(candidate))) {
      signers += 1;
      assert.match(line, /--app-version (?:"\$VERSION"|\$env:VERSION)(?:\s|$)/, `${name}: ${line.trim()}`);
      assert.doesNotMatch(line, /\$\{\{/, `${name}: ${line.trim()}`);
    }
  }
  // linux-build.yml signs the .deb and the AppImage, windows-release.yml the two updater installers.
  assert.equal(signers, 3);
});

function tauriCli(t) {
  try {
    return createRequire(new URL("../../apps/desktop/package.json", import.meta.url)).resolve("@tauri-apps/cli/tauri.js");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    t.skip("Tauri CLI is not installed/resolvable from the desktop package.");
    return undefined;
  }
}

test("the workflow's own signing script writes a signature bound to the build's version", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const cli = tauriCli(t);
  if (!cli) return;
  const build = read(".github/workflows/linux-build.yml");
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-sign-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const key = join(root, "test.key");
  // An ephemeral, empty-password key, as the production key has. Its output stays captured.
  assert.equal(spawnSync(process.execPath, [cli, "signer", "generate", "--ci", "--password", "", "--write-keys", key]).status, 0);
  const pubkey = readFileSync(`${key}.pub`, "utf8");
  // The step runs from the checkout root and names the CLI by its path there; link the resolved CLI.
  const checkout = join(root, "checkout");
  mkdirSync(join(checkout, "apps/desktop/node_modules/@tauri-apps"), { recursive: true });
  symlinkSync(dirname(cli), join(checkout, "apps/desktop/node_modules/@tauri-apps/cli"), "dir");
  for (const name of ["Sign the .deb for the Tauri updater", "Sign the repacked AppImage for the Tauri updater"]) {
    const script = scriptOf(stepOf(build, name));
    const pkg = join(root, name.includes(".deb") ? "ChemDraft_1.2.6_amd64.deb" : "ChemDraft_1.2.6_amd64.AppImage");
    writeFileSync(pkg, `${name} bytes`);
    const run = (version) => spawnSync("bash", ["-c", script], {
      cwd: checkout,
      encoding: "utf8",
      env: { PATH: process.env.PATH, PACKAGE: pkg, VERSION: version, TAURI_SIGNING_PRIVATE_KEY: `\n${readFileSync(key, "utf8").trim()}\n`, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" }
    });
    // No version, or not a plain x.y.z: refused before anything is signed.
    for (const version of ["", "v1.2.6", "1.2"]) {
      const result = run(version);
      assert.notEqual(result.status, 0);
      assert.match(result.stdout, /::error::No release version to sign/);
      assert.equal(existsSync(`${pkg}.sig`), false);
    }
    const result = run("1.2.6");
    assert.equal(result.status, 0, result.stderr);
    const signature = readFileSync(`${pkg}.sig`, "utf8");
    assert.equal(signedVersionOf(verifyUpdaterSignature(readFileSync(pkg), signature, pubkey)), "1.2.6");
    assert.equal(verifyUpdaterSignatureVersion(readFileSync(pkg), signature, pubkey, "1.2.6"), "1.2.6");
    assert.throws(() => verifyUpdaterSignatureVersion(readFileSync(pkg), signature, pubkey, "1.2.7"), /for version 1\.2\.6, not 1\.2\.7/);
    // A second run refuses to overwrite the signature.
    assert.notEqual(run("1.2.6").status, 0);
  }
});

// ---- A release upload: from its own tag only, and exactly the files the build made ----------------

// The jobs of a workflow: name -> body.
const jobsOf = (workflow) => new Map([...workflow.split(/^jobs:\n/m)[1].matchAll(/^  ([\w-]+):\n([\s\S]*?)(?=^  [\w-]+:\n|$(?![\s\S]))/gm)]
  .map(([, name, body]) => [name, body]));
const needsOf = (body) => {
  const match = body.match(/^ {4}needs: (?:\[([^\]]*)\]|(\S+))$/m);
  return match ? (match[1] ?? match[2]).split(",").map((need) => need.trim()) : [];
};

test("a release upload is refused before anything is built unless it comes from its own release tag", () => {
  const jobs = jobsOf(read(".github/workflows/linux-release.yml"));
  const refJob = jobs.get("release-ref");
  assert.ok(refJob, "linux-release.yml lacks the release-ref job");
  assert.deepEqual(needsOf(refJob), []);
  assert.deepEqual(needsOf(jobs.get("build")), ["release-ref"]);
  // Every other job runs after the build, so after the ref check.
  for (const [name, body] of jobs) {
    if (name === "release-ref" || name === "build") continue;
    assert.ok(needsOf(body).includes("build"), `${name} must need build`);
  }
  // The version comes from the tag's own tauri.conf.json, read with nothing else checked out.
  assert.match(refJob, /if: inputs\.upload_to_release != ''\n\s+with:\n\s+ref: \$\{\{ github\.sha \}\}\n\s+persist-credentials: false\n\s+sparse-checkout: apps\/desktop\/src-tauri\/tauri\.conf\.json\n/);
  const step = stepOf(refJob, "Require the release tag for a release upload");
  assert.match(step, /RELEASE_TAG: \$\{\{ inputs\.upload_to_release \}\}/);
  assert.match(step, /WORKFLOW_REF: \$\{\{ github\.ref \}\}/);
  assert.match(step, /BUILD_REF: \$\{\{ inputs\.ref \}\}/);
});

test("the release-tag check accepts only v<version> dispatched from and building that tag", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const script = scriptOf(stepOf(jobsOf(read(".github/workflows/linux-release.yml")).get("release-ref"), "Require the release tag for a release upload"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-release-ref-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "apps/desktop/src-tauri"), { recursive: true });
  const conf = (version) => writeFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), JSON.stringify({ version }));
  conf("1.2.6");
  const run = (env) => spawnSync("bash", ["-c", script], {
    cwd: root, encoding: "utf8",
    env: { PATH: process.env.PATH, RELEASE_TAG: "v1.2.6", WORKFLOW_REF: "refs/tags/v1.2.6", BUILD_REF: "v1.2.6", ...env }
  });
  let result = run({ RELEASE_TAG: "" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No release upload requested\./);
  for (const env of [{}, { BUILD_REF: "refs/tags/v1.2.6" }]) {
    result = run(env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /Release upload to v1\.2\.6, built from that tag\./);
  }
  for (const [env, message] of [
    [{ WORKFLOW_REF: "refs/heads/main" }, "::error::A release upload must be dispatched from its release tag (--ref v1.2.6), not refs/heads/main."],
    [{ WORKFLOW_REF: "refs/heads/release/1.2.6" }, "not refs/heads/release/1.2.6."],
    [{ WORKFLOW_REF: "refs/tags/v1.2.5" }, "not refs/tags/v1.2.5."],
    [{ BUILD_REF: "main" }, "::error::A release upload must build its release tag (-f ref=v1.2.6), not main."],
    [{ BUILD_REF: "0123456789abcdef0123456789abcdef01234567" }, "not 0123456789abcdef0123456789abcdef01234567."],
    [{ BUILD_REF: "v1.2.5" }, "not v1.2.5."],
    [{ RELEASE_TAG: "main", WORKFLOW_REF: "refs/tags/main", BUILD_REF: "main" }, "::error::upload_to_release must be a release tag v<version>, not 'main'."],
    [{ RELEASE_TAG: "1.2.6", WORKFLOW_REF: "refs/tags/1.2.6", BUILD_REF: "1.2.6" }, "not '1.2.6'."],
    [{ RELEASE_TAG: "v1.2.6-test", WORKFLOW_REF: "refs/tags/v1.2.6-test", BUILD_REF: "v1.2.6-test" }, "not 'v1.2.6-test'."]
  ]) {
    result = run(env);
    assert.notEqual(result.status, 0, JSON.stringify(env));
    assert.ok(result.stdout.includes(message), `${JSON.stringify(env)}: ${result.stdout}`);
  }
  // A tag whose app version is another one.
  conf("1.2.5");
  result = run({});
  assert.notEqual(result.status, 0);
  assert.ok(result.stdout.includes("::error::upload_to_release must be v1.2.5 (the app version at v1.2.6), not v1.2.6."), result.stdout);
});

// Runs the upload step with stand-ins for gh and git that record every call.
function runUpload(t, { files, env = {}, setup = () => {} }) {
  const script = scriptOf(releaseStepOf("Upload only to an existing draft release"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-upload-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  mkdirSync(join(root, "release-assets"));
  for (const name of files) writeFileSync(join(root, "release-assets", name), name);
  setup(join(root, "release-assets"));
  const calls = join(root, "calls");
  writeFileSync(calls, "");
  // Each call is one line: the command, then each argument, tab-separated. The draft's tag and the
  // commit it is on can be set apart from the request (DRAFT_TAG, TAG_COMMIT).
  const recorder = (answer) => `#!/bin/bash\n{ printf '%s' "$(basename "$0")"; printf '\\t%s' "$@"; printf '\\n'; } >> "${calls}"\n${answer}\n`;
  for (const [name, answer] of [
    ["gh", 'if [ "$1 $2" = "release view" ]; then echo "${DRAFT_TAG-$RELEASE_TAG}"; fi'],
    ["git", 'if [ "$1" = rev-parse ]; then echo "${TAG_COMMIT:-$BUILD_COMMIT}"; fi']
  ]) {
    writeFileSync(join(bin, name), recorder(answer), { mode: 0o755 });
    chmodSync(join(bin, name), 0o755); // The umask must not strip the execute bits.
  }
  // The stand-ins can never be bypassed: gh and git are shell functions that run the stand-in by its
  // absolute path (a function wins over any gh or git on PATH, however the host orders or resets it),
  // and PATH holds only the stand-ins and the system folders the script's coreutils live in.
  const shell = ["/bin/bash", "/usr/bin/bash"].find((candidate) => existsSync(candidate)) ?? "bash";
  const quote = (path) => `'${path.replaceAll("'", "'\\''")}'`;
  const prelude = `gh() { ${quote(join(bin, "gh"))} "$@"; }\ngit() { ${quote(join(bin, "git"))} "$@"; }\n`;
  const result = spawnSync(shell, ["-c", prelude + script], {
    cwd: root, encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin`, RELEASE_TAG: "v1.2.6", VERSION: "1.2.6", BUILD_COMMIT: "a".repeat(40), UPDATER_SIGNED: "true",
      DEB: "ChemDraft_1.2.6_amd64.deb", APPIMAGE: "ChemDraft_1.2.6_amd64.AppImage", ...env
    }
  });
  const recorded = readFileSync(calls, "utf8").split("\n").filter(Boolean).map((line) => line.split("\t"));
  return { ...result, calls: recorded, uploads: recorded.filter(([command, a, b]) => command === "gh" && a === "release" && b === "upload") };
}

const linuxDeb = "ChemDraft_1.2.6_amd64.deb";
const linuxAppImage = "ChemDraft_1.2.6_amd64.AppImage";
const unsignedSet = [linuxDeb, `${linuxDeb}.build.json`, linuxAppImage, `${linuxAppImage}.build.json`];
const signedSet = [...unsignedSet, `${linuxDeb}.sig`, `${linuxAppImage}.sig`, "latest-linux.json"];

test("the release upload sends exactly the files the build made, by name", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  for (const [signed, set] of [["true", signedSet], ["false", unsignedSet]]) {
    const result = runUpload(t, { files: [...set, "SHA256SUMS-linux.txt"], env: { UPDATER_SIGNED: signed } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.calls.some(([command]) => command === "gh"), "the stand-in gh was never called:\n" + result.stdout + result.stderr);
    assert.equal(result.uploads.length, 1);
    assert.deepEqual(result.uploads[0].slice(1), ["release", "upload", "v1.2.6", ...[...set, "SHA256SUMS-linux.txt"].map((name) => `release-assets/${name}`), "--clobber"]);
    // The draft and the destination tag are checked first, in that order, right before the upload.
    assert.deepEqual(result.calls.map(([command, first]) => `${command} ${first}`), ["gh release", "git fetch", "git rev-parse", "gh release"]);
  }
});

test("a missing, extra or odd file stops the release upload before the draft is touched", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const all = [...signedSet, "SHA256SUMS-linux.txt"];
  for (const [label, options, message] of [
    ["no feed", { files: all.filter((name) => name !== "latest-linux.json") }, "::error::release-assets lacks files to upload: latest-linux.json"],
    ["no checksums", { files: signedSet }, "::error::release-assets lacks files to upload: SHA256SUMS-linux.txt"],
    ["no AppImage or its record", { files: all.filter((name) => !name.startsWith(`${linuxAppImage}`) || name.endsWith(".sig")) },
      `::error::release-assets lacks files to upload: ${linuxAppImage} ${linuxAppImage}.build.json`],
    ["an extra file", { files: [...all, "ChemDraft_1.2.6_x86_64.rpm"] }, "::error::release-assets holds files that are not uploaded: ChemDraft_1.2.6_x86_64.rpm"],
    ["a hidden file", { files: [...all, ".notes"] }, "::error::release-assets holds files that are not uploaded: .notes"],
    ["signatures on an unsigned build", { files: all, env: { UPDATER_SIGNED: "false" } },
      `::error::release-assets holds files that are not uploaded: ${linuxAppImage}.sig ${linuxDeb}.sig latest-linux.json`],
    ["an old -beta name", { files: [...all, "ChemDraft_1.2.6-beta_amd64.deb"] }, "::error::release-assets holds files that are not uploaded: ChemDraft_1.2.6-beta_amd64.deb"],
    ["a folder in place of a file", { files: all.filter((name) => name !== "latest-linux.json"), setup: (assets) => mkdirSync(join(assets, "latest-linux.json")) },
      "::error::release-assets/latest-linux.json is not a regular file."],
    ["a symlink in place of a file", { files: all.filter((name) => name !== "latest-linux.json"), setup: (assets) => symlinkSync(join(assets, linuxDeb), join(assets, "latest-linux.json")) },
      "::error::release-assets/latest-linux.json is not a regular file."],
    ["package names that are not the release's", { files: all, env: { DEB: "ChemDraft_1.2.6-beta_amd64.deb" } },
      "::error::The packages must be ChemDraft_1.2.6_amd64.deb and ChemDraft_1.2.6_amd64.AppImage, not 'ChemDraft_1.2.6-beta_amd64.deb' and 'ChemDraft_1.2.6_amd64.AppImage'."],
    ["a tag that is not the version's", { files: all, env: { RELEASE_TAG: "v1.2.5" } }, "::error::Release tag must match the package version."]
  ]) {
    const result = runUpload(t, options);
    assert.notEqual(result.status, 0, label);
    assert.ok(result.stdout.includes(message), `${label}: ${result.stdout}${result.stderr}`);
    assert.deepEqual(result.calls, [], `${label}: nothing may reach gh or git`);
  }
});

test("a published release, or a tag on another commit, gets nothing", { skip: process.platform === "win32" && "needs bash" }, (t) => {
  const files = [...signedSet, "SHA256SUMS-linux.txt"];
  for (const [env, message] of [
    [{ DRAFT_TAG: "" }, "::error::Refusing to upload outside the requested draft."],
    [{ TAG_COMMIT: "b".repeat(40) }, "::error::Destination release tag does not match the built commit."]
  ]) {
    const result = runUpload(t, { files, env });
    assert.notEqual(result.status, 0);
    assert.ok(result.calls.some(([command]) => command === "gh"), "the stand-in gh was never called:\n" + result.stdout + result.stderr);
    assert.ok(result.stdout.includes(message), result.stdout + result.stderr);
    assert.deepEqual(result.uploads, []);
  }
});

// ---- The stable .deb: chem-draft, control.tar.gz, ChemDraft ---------------------------------------

// A .deb-shaped ar archive with the given members, as dpkg-deb and Tauri's bundler write it.
function arArchive(members) {
  const member = ([name, data]) => {
    const header = Buffer.alloc(60, " ");
    header.write(name, 0);
    header.write("0", 16);
    header.write("0", 28);
    header.write("0", 34);
    header.write("100644", 40);
    header.write(String(data.length), 48);
    header.write("`\n", 58);
    return Buffer.concat([header, data, Buffer.alloc(data.length % 2, "\n")]);
  };
  return Buffer.concat([Buffer.from("!<arch>\n"), ...members.map(member)]);
}

// Runs the .deb identity step against a .deb whose control, members and desktop entry are given; a
// stand-in dpkg-deb answers -f, -c and --fsys-tarfile from them, and the real ar and tar read the rest.
function runDebCheck(t, { packageName = "chem-draft", members = ["debian-binary", "control.tar.gz", "data.tar.gz"], desktop = { "./usr/share/applications/ChemDraft.desktop": "[Desktop Entry]\nName=ChemDraft\nName[de]=ChemDraft\nExec=chemdraft\n" } } = {}) {
  const script = scriptOf(stepOf(read(".github/workflows/linux-build.yml"), "Check the .deb is ChemDraft's stable package"));
  const root = mkdtempSync(join(tmpdir(), "chemdraft-linux-deb-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const data = join(root, "data");
  mkdirSync(bin);
  mkdirSync(data);
  const deb = join(root, "ChemDraft_1.2.6_amd64.deb");
  writeFileSync(deb, arArchive(members.map((name) => [name, Buffer.from(name === "debian-binary" ? "2.0\n" : "member")])));
  const listing = ["drwxr-xr-x root/root         0 2026-12-18 00:00 ./usr/bin/", "-rwxr-xr-x root/root       100 2026-12-18 00:00 ./usr/bin/chemdraft"];
  const files = { "./usr/bin/chemdraft": "binary", ...desktop };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(data, path)), { recursive: true });
    writeFileSync(join(data, path), text);
    if (path in desktop) listing.push(`-rw-r--r-- root/root        ${text.length} 2026-12-18 00:00 ${path}`);
  }
  writeFileSync(join(root, "listing"), `${listing.join("\n")}\n`);
  const archive = spawnSync("tar", ["-cf", join(root, "data.tar"), "-C", data, ...Object.keys(files)], { encoding: "utf8" });
  assert.equal(archive.status, 0, archive.stderr);
  writeFileSync(join(bin, "dpkg-deb"), `#!/bin/bash
[ "$2" = "${deb}" ] || [ "$1 $2" = "-f ${deb}" ] || { echo "unexpected dpkg-deb $*" >&2; exit 2; }
case "$1" in
  -f) [ "$3" = Package ] && echo '${packageName}' ;;
  -c) cat '${join(root, "listing")}' ;;
  --fsys-tarfile) cat '${join(root, "data.tar")}' ;;
  *) echo "unexpected dpkg-deb $*" >&2; exit 2 ;;
esac
`, { mode: 0o755 });
  return spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, DEB: deb } });
}

const hasAr = process.platform !== "win32" && spawnSync("ar", ["--version"]).error === undefined;

test("the stable .deb check reads the package's own control, members and desktop entry", () => {
  const build = read(".github/workflows/linux-build.yml");
  const at = indexer(build, "linux-build.yml");
  assert.ok(at("- name: Verify stable bundle identity") < at("- name: Check the .deb is ChemDraft's stable package"));
  assert.ok(at("- name: Check the .deb is ChemDraft's stable package") < at("- name: Sign the .deb for the Tauri updater"));
  const step = stepOf(build, "Check the .deb is ChemDraft's stable package");
  assert.match(step, /DEB: \$\{\{ steps\.bundle\.outputs\.deb \}\}/);
  assert.match(step, /package=\$\(dpkg-deb -f "\$DEB" Package\)/);
  assert.match(step, /members=\$\(ar t "\$DEB"\)/);
  assert.match(step, /dpkg-deb --fsys-tarfile "\$DEB" \| tar -xOf - "\$desktop"/);
  // Reads only: nothing here may change the package before it is signed.
  assert.doesNotMatch(step, /\b(?:mv|cp|rm|ar [rdqm]|dpkg-deb (?:-b|--build|-R))\b/);
});

test("the stable .deb check passes chem-draft with control.tar.gz and the ChemDraft desktop entry", { skip: !hasAr && "needs bash and ar" }, (t) => {
  const result = runDebCheck(t);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /package chem-draft, control\.tar\.gz, product ChemDraft\./);
  // A listing without the "./" prefix is read the same way.
  const plain = runDebCheck(t, { desktop: { "usr/share/applications/ChemDraft.desktop": "[Desktop Entry]\nName=ChemDraft\n" } });
  assert.equal(plain.status, 0, plain.stdout + plain.stderr);
});

test("the stable .deb check refuses another package, control member or product name", { skip: !hasAr && "needs bash and ar" }, (t) => {
  for (const [label, options, message] of [
    ["a branch build's package", { packageName: "chem-draft-dev" }, "has control Package 'chem-draft-dev', not chem-draft."],
    ["an xz control member", { members: ["debian-binary", "control.tar.xz", "data.tar.xz"] }, "stores its control member as 'control.tar.xz', not control.tar.gz, which the updater's install step requires."],
    ["a zstd control member", { members: ["debian-binary", "control.tar.zst", "data.tar.zst"] }, "stores its control member as 'control.tar.zst', not control.tar.gz"],
    ["an uncompressed control member", { members: ["debian-binary", "control.tar", "data.tar.gz"] }, "stores its control member as 'control.tar', not control.tar.gz"],
    ["two control members", { members: ["debian-binary", "control.tar.gz", "control.tar.xz", "data.tar.gz"] }, "stores its control member as 'control.tar.gz control.tar.xz', not control.tar.gz"],
    ["no control member", { members: ["debian-binary", "data.tar.gz"] }, "stores its control member as 'none', not control.tar.gz"],
    ["debian-binary not first", { members: ["control.tar.gz", "debian-binary", "data.tar.gz"] }, "starts with the member 'control.tar.gz', not debian-binary."],
    ["a development product name", { desktop: { "./usr/share/applications/ChemDraft (dev).desktop": "[Desktop Entry]\nName=ChemDraft (dev)\n" } }, "desktop entry names the app 'ChemDraft (dev)', not ChemDraft."],
    ["another name in the entry", { desktop: { "./usr/share/applications/ChemDraft.desktop": "[Desktop Entry]\nName=ChemDraft (dev)\n" } }, "desktop entry names the app 'ChemDraft (dev)', not ChemDraft."],
    ["no desktop entry", { desktop: {} }, "must carry exactly one desktop entry in usr/share/applications, found: none"],
    ["two desktop entries", { desktop: { "./usr/share/applications/ChemDraft.desktop": "Name=ChemDraft\n", "./usr/share/applications/other.desktop": "Name=Other\n" } },
      "must carry exactly one desktop entry in usr/share/applications, found: ./usr/share/applications/ChemDraft.desktop ./usr/share/applications/other.desktop"]
  ]) {
    const result = runDebCheck(t, options);
    assert.notEqual(result.status, 0, label);
    assert.ok(result.stdout.includes(message), `${label}: ${result.stdout}${result.stderr}`);
  }
});
