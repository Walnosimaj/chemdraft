import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
