import test from "node:test";
import assert from "node:assert/strict";
import { findMacAsset, findWindowsInstaller, findLinuxAppImage, findLinuxDeb, newestLinuxRelease, appleGlyphFor } from "./app.js";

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

async function runLinuxPage(latest, list, tag) {
  class Element { hidden = false; textContent = ""; }
  class Anchor extends Element { href = "fallback"; option = new Element(); closest() { return this.option; } }
  globalThis.HTMLElement = Element;
  globalThis.HTMLAnchorElement = Anchor;
  const elements = Object.fromEntries(["mac-apple", "mac-intel", "windows", "linux"].flatMap((id) => [
    [`#download-${id}`, new Anchor()], [`#release-meta-${id}`, new Element()],
  ]));
  elements["#download-linux-deb"] = new Anchor();
  elements["#release-meta-linux"].hidden = true;
  const calls = [];
  globalThis.document = { querySelector: (selector) => elements[selector] };
  globalThis.fetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/latest")) return { ok: true, json: async () => latest };
    assert.equal(url, "https://api.github.com/repos/jgassens/ChemDraft/releases?per_page=100");
    if (list instanceof Error) throw list;
    if (list === null) return { ok: false };
    return { ok: true, json: async () => list };
  };
  try {
    await import(`./app.js?${tag}`);
    await new Promise((resolve) => setImmediate(resolve));
    return { elements, calls };
  } finally {
    delete globalThis.document;
    delete globalThis.fetch;
    delete globalThis.HTMLElement;
    delete globalThis.HTMLAnchorElement;
  }
}

const releasesPage = "https://github.com/jgassens/ChemDraft/releases";
const latest125 = { tag_name: "v1.2.5", published_at: "2026-11-10T00:00:00Z", assets: [
  { name: "app_arm64.dmg", browser_download_url: "mac-arm-125" },
  { name: "app_x64.dmg", browser_download_url: "mac-intel-125" },
  { name: "app-x64-setup.exe", browser_download_url: "windows-125" },
] };
const linuxVersion = (version, date) => ({ tag_name: `v${version}`, published_at: date, assets: [
  { name: `app-${version}_amd64.AppImage`, browser_download_url: `appimage-${version}`, size: 2048 },
  { name: `app-${version}_amd64.deb`, browser_download_url: `deb-${version}` },
] });

test("latest Linux release uses one fetch and both links", async () => {
  const { elements, calls } = await runLinuxPage({ tag_name: "v1.2.4", assets: linuxRelease }, [], "linux-present");
  assert.deepEqual(calls, ["https://api.github.com/repos/jgassens/ChemDraft/releases/latest"]);
  assert.equal(elements["#download-linux"].href, "https://example.test/ChemDraft_1.2.4-beta_amd64.AppImage");
  assert.equal(elements["#download-linux-deb"].href, "https://example.test/ChemDraft_1.2.4-beta_amd64.deb");
  assert.equal(elements["#download-linux"].option.hidden, false);
  assert.match(elements["#release-meta-linux"].textContent, /v1\.2\.4/);
});

test("uses newest published stable Linux release and keeps latest Mac and Windows", async () => {
  const v123 = linuxVersion("1.2.3", "2026-10-01T00:00:00Z");
  const v124 = linuxVersion("1.2.4", "2026-11-01T00:00:00Z");
  const list = [latest125, { ...linuxVersion("1.3.0", "2026-12-01"), prerelease: true },
    { ...linuxVersion("1.4.0", "2026-12-02"), draft: true }, v124, v123];
  const { elements, calls } = await runLinuxPage(latest125, list, "linux-fallback");
  assert.equal(calls.length, 2);
  assert.equal(elements["#download-linux"].href, "appimage-1.2.4");
  assert.equal(elements["#download-linux-deb"].href, "deb-1.2.4");
  assert.equal(elements["#release-meta-linux"].textContent, `v1.2.4 · ${new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(v124.published_at))} · 2.0 KB`);
  for (const [id, href] of [["mac-apple", "mac-arm-125"], ["mac-intel", "mac-intel-125"], ["windows", "windows-125"]]) {
    assert.equal(elements[`#download-${id}`].href, href);
    assert.match(elements[`#release-meta-${id}`].textContent, /v1\.2\.5/);
  }
  assert.equal(elements["#download-linux"].option.hidden, false);
  assert.equal(elements["#download-linux-deb"].hidden, false);
});

test("release list failure or absence falls back to releases page", async () => {
  for (const [tag, list] of [["rejected", new Error("offline")], ["not-ok", null], ["no-linux", [latest125]]]) {
    const { elements } = await runLinuxPage(latest125, list, `linux-${tag}`);
    assert.equal(elements["#download-linux"].href, releasesPage);
    assert.equal(elements["#download-linux-deb"].href, releasesPage);
    assert.equal(elements["#download-linux"].option.hidden, false);
    assert.equal(elements["#download-linux-deb"].hidden, false);
    assert.equal(elements["#release-meta-linux"].hidden, true);
    assert.equal(elements["#download-windows"].href, "windows-125");
  }
});

test("AppImage without deb keeps the deb fallback visible", async () => {
  const release = linuxVersion("1.2.4", "2026-11-01");
  release.assets.pop();
  const { elements } = await runLinuxPage(latest125, [release], "linux-no-deb");
  assert.equal(elements["#download-linux"].href, "appimage-1.2.4");
  assert.equal(elements["#download-linux-deb"].href, releasesPage);
  assert.equal(elements["#download-linux-deb"].hidden, false);
});

test("newestLinuxRelease tolerates malformed entries and sorts invalid dates last", () => {
  const valid = linuxVersion("1.2.4", "2026-11-01");
  const invalid = { ...linuxVersion("1.2.3", "invalid"), assets: [null, ...linuxVersion("1.2.3", "invalid").assets] };
  assert.equal(newestLinuxRelease(null), undefined);
  assert.equal(newestLinuxRelease([null, {}, { assets: [null] }, invalid, valid]), valid);
  assert.equal(newestLinuxRelease([invalid]), invalid);
  assert.equal(newestLinuxRelease([{ assets: [{ name: "app_amd64.AppImage" }] }]), undefined);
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
