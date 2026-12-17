import test from "node:test";
import assert from "node:assert/strict";
import { findMacAsset, findWindowsInstaller, findLinuxAppImage, findLinuxDeb, appleGlyphFor } from "./app.js";

test("Mac assets match only their architecture", () => {
  const arm = { name: "ChemDraft_1.0_AARCH64.dmg" };
  const intel = { name: "ChemDraft_1.0_x86_64.dmg" };
  const other = { name: "ChemDraft_universal.dmg" };
  assert.equal(findMacAsset([intel, arm], "apple-silicon"), arm);
  assert.equal(findMacAsset([arm, intel], "intel"), intel);
  assert.equal(findMacAsset([arm], "intel"), undefined);
  assert.equal(findMacAsset([intel], "apple-silicon"), undefined);
  assert.equal(findMacAsset([other], "intel"), undefined);
  assert.equal(findMacAsset([other], "apple-silicon"), undefined);
  assert.ok(findMacAsset([{ name: "app_ARM64.DMG" }], "apple-silicon"));
  assert.ok(findMacAsset([{ name: "app_x64.dmg" }], "intel"));
  assert.ok(findMacAsset([{ name: "app_Intel.dmg" }], "intel"));
});

test("missing Mac downloads are hidden and Windows still selects x64", async () => {
  class Element { hidden = false; textContent = ""; }
  class Anchor extends Element { href = "fallback"; option = new Element(); closest() { return this.option; } }
  globalThis.HTMLElement = Element;
  globalThis.HTMLAnchorElement = Anchor;
  const elements = Object.fromEntries(["mac-apple", "mac-intel", "windows"].flatMap((name) => [
    [`#download-${name}`, new Anchor()], [`#release-meta-${name}`, new Element()],
  ]));
  globalThis.document = { querySelector: (selector) => elements[selector] };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ assets: [
    { name: "app_arm64.dmg", browser_download_url: "arm" },
    { name: "app-other-setup.exe", browser_download_url: "other" },
    { name: "app-x64-setup.exe", browser_download_url: "windows" },
  ] }) });
  try {
    await import("./app.js?integration");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(elements["#download-mac-apple"].href, "arm");
    assert.equal(elements["#download-mac-intel"].option.hidden, true);
    assert.equal(elements["#download-windows"].href, "windows");
  } finally {
    delete globalThis.document;
    delete globalThis.fetch;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLAnchorElement;
  }
});

test("selects the three 1.2 release installers and displays the version", async () => {
  class Element { hidden = false; textContent = ""; }
  class Anchor extends Element { href = "fallback"; option = new Element(); closest() { return this.option; } }
  globalThis.HTMLElement = Element;
  globalThis.HTMLAnchorElement = Anchor;
  const ids = ["mac-apple", "mac-intel", "windows"];
  const elements = Object.fromEntries(ids.flatMap((id) => [
    [`#download-${id}`, new Anchor()], [`#release-meta-${id}`, new Element()],
  ]));
  const names = ["ChemDraft_1.2.0_aarch64.dmg", "ChemDraft_1.2.0_x86_64.dmg", "ChemDraft_1.2.0_x64-setup.exe"];
  const decoys = ["ChemDraft_1.2.0_x64-setup.exe.sig", "ChemDraft_1.2.0_aarch64.app.tar.gz", "latest.json", "appcast.xml", "appcast-intel.xml", "ChemDraft_1.2.0_arm64-setup.exe"];
  const assets = [...decoys, names[1], names[2], names[0]].map((name) => ({
    name, browser_download_url: `https://example.test/${name}`, size: 1024,
  }));
  globalThis.document = { querySelector: (selector) => elements[selector] };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({
    tag_name: "v1.2.0", published_at: "2026-11-10T00:00:00Z", assets,
  }) });
  try {
    await import("./app.js?release-1.2");
    await new Promise((resolve) => setImmediate(resolve));
    for (const [index, id] of ids.entries()) {
      assert.equal(elements[`#download-${id}`].href, `https://example.test/${names[index]}`);
      assert.equal(elements[`#download-${id}`].option.hidden, false);
      assert.match(elements[`#release-meta-${id}`].textContent, /v1\.2\.0/);
      assert.equal(elements[`#release-meta-${id}`].hidden, false);
    }
  } finally {
    delete globalThis.document;
    delete globalThis.fetch;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLAnchorElement;
  }
});

const linuxRelease = [
  "ChemDraft_1.2.4-beta_amd64.AppImage", "ChemDraft_1.2.4-beta_amd64.deb", "ChemDraft_1.2.4-beta_amd64.build.json",
  "SHA256SUMS-linux.txt", "SHA256SUMS.txt", "ChemDraft_1.2.4_x64-setup.exe",
].map((name) => ({ name, browser_download_url: `https://example.test/${name}` }));

test("finds the Linux AppImage and .deb in a 1.2.4-like release", () => {
  assert.equal(findLinuxAppImage(linuxRelease)?.name, "ChemDraft_1.2.4-beta_amd64.AppImage");
  assert.equal(findLinuxDeb(linuxRelease)?.name, "ChemDraft_1.2.4-beta_amd64.deb");
});

test("Linux finders return nothing without Linux files and ignore metadata files", () => {
  const without = linuxRelease.filter(({ name }) => !/AppImage$|\.deb$/.test(name));
  assert.equal(findLinuxAppImage(without), undefined);
  assert.equal(findLinuxDeb(without), undefined);
  assert.equal(findLinuxAppImage([{ name: "x_amd64.build.json" }, { name: "SHA256SUMS-linux.txt" }, {}]), undefined);
  assert.equal(findLinuxDeb([{ name: "x_amd64.build.json" }, { name: "SHA256SUMS-linux.txt" }, {}]), undefined);
});

async function runLinuxPage(assets, tag) {
  class Element { hidden = false; textContent = ""; }
  class Anchor extends Element { href = "fallback"; option = new Element(); closest() { return this.option; } }
  globalThis.HTMLElement = Element;
  globalThis.HTMLAnchorElement = Anchor;
  const elements = {
    "#download-linux": new Anchor(), "#release-meta-linux": new Element(), "#download-linux-deb": new Anchor(),
  };
  globalThis.document = { querySelector: (selector) => elements[selector] };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tag_name: "v1.2.4", assets }) });
  try {
    await import(`./app.js?${tag}`);
    await new Promise((resolve) => setImmediate(resolve));
    return elements;
  } finally {
    delete globalThis.document;
    delete globalThis.fetch;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLAnchorElement;
  }
}

test("Linux option shows both links, and hides when the release has no Linux files", async () => {
  const shown = await runLinuxPage(linuxRelease, "linux-present");
  assert.equal(shown["#download-linux"].href, "https://example.test/ChemDraft_1.2.4-beta_amd64.AppImage");
  assert.equal(shown["#download-linux-deb"].href, "https://example.test/ChemDraft_1.2.4-beta_amd64.deb");
  assert.equal(shown["#download-linux"].option.hidden, false);
  assert.match(shown["#release-meta-linux"].textContent, /v1\.2\.4/);

  const hidden = await runLinuxPage([{ name: "SHA256SUMS-linux.txt", browser_download_url: "x" }], "linux-absent");
  assert.equal(hidden["#download-linux"].option.hidden, true);
});

test("Apple glyph falls back to the emoji off Apple platforms", () => {
  for (const p of ["MacIntel", "macOS", "iPhone", "iPad"]) assert.equal(appleGlyphFor(p), "\uF8FF");
  for (const p of ["Win32", "Windows", "Linux x86_64", "Android", ""]) assert.equal(appleGlyphFor(p), "\u{1F34E}");
});

const windowsNames = [
  "ChemDraft_1.2.4_x64-allusers-offline-setup.exe",
  "ChemDraft_1.2.4_x64-allusers-setup.exe",
  "ChemDraft_1.2.4_x64-setup.exe",
];
const windowsAssets = windowsNames.flatMap((name, index) => [
  { name, browser_download_url: `https://example.test/${name}`, size: [377000000, 79000000, 78643200][index] },
  { name: `${name}.sig` },
  { name: `${name}.build.json` },
]);

test("Windows installer selection excludes all-users files", () => {
  assert.equal(findWindowsInstaller(windowsAssets)?.name, windowsNames[2]);
  assert.equal(findWindowsInstaller([{ name: "app_x64-AllUsers-setup.exe" }]), undefined);
  assert.equal(findWindowsInstaller([{ name: "app-arm-setup.exe" }])?.name, "app-arm-setup.exe");
});

async function runWindowsPage(assets, tag) {
  class Element { hidden = false; textContent = ""; }
  class Anchor extends Element { href = "fallback"; option = new Element(); closest() { return this.option; } }
  globalThis.HTMLElement = Element;
  globalThis.HTMLAnchorElement = Anchor;
  const elements = { "#download-windows": new Anchor(), "#release-meta-windows": new Element() };
  globalThis.document = { querySelector: (selector) => elements[selector] };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tag_name: "v1.2.4", assets }) });
  try {
    await import(`./app.js?${tag}`);
    await new Promise((resolve) => setImmediate(resolve));
    return elements;
  } finally {
    delete globalThis.document;
    delete globalThis.fetch;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLAnchorElement;
  }
}

test("Windows download uses the per-user installer and its size", async () => {
  const elements = await runWindowsPage(windowsAssets, "windows-per-user");
  assert.equal(elements["#download-windows"].href, `https://example.test/${windowsNames[2]}`);
  assert.equal(elements["#release-meta-windows"].textContent, "v1.2.4 · 75 MB");
});

test("Windows download keeps its fallback when only all-users installers exist", async () => {
  const elements = await runWindowsPage(windowsAssets.slice(0, 6), "windows-all-users-only");
  assert.equal(elements["#download-windows"].href, "fallback");
  assert.equal(elements["#download-windows"].option.hidden, false);
  assert.equal(elements["#release-meta-windows"].textContent, "");
});
