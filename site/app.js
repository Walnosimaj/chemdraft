export const findMacAsset = (assets, architecture) => {
  const pattern = architecture === "apple-silicon" ? /(?:aarch64|arm64)/i : /(?:x86_64|x64|intel)/i;
  return assets.find(({ name }) => typeof name === "string" && /\.dmg$/i.test(name) && pattern.test(name));
};

export const findWindowsInstaller = (assets) => {
  const setups = assets.filter(({ name }) => typeof name === "string" && name.endsWith("-setup.exe") && !/allusers/i.test(name));
  return setups.find(({ name }) => name.includes("x64")) || setups[0];
};

export const findLinuxAppImage = (assets) => assets.find(({ name }) => typeof name === "string" && name.endsWith("_amd64.AppImage"));

export const findLinuxDeb = (assets) => assets.find(({ name }) => typeof name === "string" && name.endsWith("_amd64.deb"));

export const newestLinuxRelease = (releases) => {
  if (!Array.isArray(releases)) return undefined;
  let newest;
  let newestDate = -Infinity;
  for (const release of releases) {
    if (!release || release.draft === true || release.prerelease === true) continue;
    const assets = Array.isArray(release.assets) ? release.assets.filter(Boolean) : [];
    if (!assets.some((asset) => typeof asset.name === "string" && asset.name.endsWith("_amd64.AppImage") && asset.browser_download_url)) continue;
    const date = Date.parse(release.published_at);
    const timestamp = Number.isNaN(date) ? -Infinity : date;
    if (!newest || timestamp > newestDate) {
      newest = release;
      newestDate = timestamp;
    }
  }
  return newest;
};

export const isApplePlatform = (platform) => /mac|iphone|ipad|ipod|ios/i.test(platform || "");

export const appleGlyphFor = (platform) => (isApplePlatform(platform) ? "\uF8FF" : "\u{1F34E}");

if (typeof document !== "undefined") (() => {
  const glyph = document.querySelector("#download-mac-apple .apple-glyph");
  if (glyph) glyph.textContent = appleGlyphFor(navigator.userAgentData?.platform || navigator.platform);

  const targets = [
    {
      link: document.querySelector("#download-mac-apple"),
      meta: document.querySelector("#release-meta-mac-apple"),
      find: (assets) => findMacAsset(assets, "apple-silicon"),
      hideWhenMissing: true,
    },
    {
      link: document.querySelector("#download-mac-intel"),
      meta: document.querySelector("#release-meta-mac-intel"),
      find: (assets) => findMacAsset(assets, "intel"),
      hideWhenMissing: true,
    },
    {
      link: document.querySelector("#download-windows"),
      meta: document.querySelector("#release-meta-windows"),
      find: findWindowsInstaller,
    },
    {
      link: document.querySelector("#download-linux"),
      meta: document.querySelector("#release-meta-linux"),
      find: findLinuxAppImage,
      extras: [{ link: document.querySelector("#download-linux-deb"), find: findLinuxDeb }],
    },
  ].filter(({ link, meta }) => link instanceof HTMLAnchorElement && meta instanceof HTMLElement);

  if (targets.length === 0) {
    return;
  }

  const formatFileSize = (bytes) => {
    if (!Number.isFinite(bytes) || bytes < 0) {
      return "";
    }

    const units = ["B", "KB", "MB", "GB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
  };

  const formatPublishedDate = (publishedAt) => {
    if (!publishedAt) return "";
    const date = new Date(publishedAt);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return new Intl.DateTimeFormat(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  };

  const releasesPage = "https://github.com/jgassens/ChemDraft/releases";
  const linux = targets.find(({ find }) => find === findLinuxAppImage);
  const fill = (target, release, assets) => {
    const { link, meta, find, hideWhenMissing, extras = [] } = target;
    const asset = find(assets);
    if (!asset?.browser_download_url) {
      if (hideWhenMissing) link.closest(".download-option").hidden = true;
      return false;
    }
    link.href = asset.browser_download_url;
    for (const extra of extras) {
      if (!(extra.link instanceof HTMLAnchorElement)) continue;
      extra.link.href = extra.find(assets)?.browser_download_url || releasesPage;
    }
    const details = [release.tag_name || release.name, formatPublishedDate(release.published_at), formatFileSize(asset.size)].filter(Boolean);
    if (details.length > 0) {
      meta.textContent = details.join(" · ");
      meta.hidden = false;
    }
    return true;
  };

  fetch("https://api.github.com/repos/jgassens/ChemDraft/releases/latest")
    .then((response) => {
      if (!response.ok) {
        throw new Error("Latest release unavailable");
      }
      return response.json();
    })
    .then((release) => {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      for (const target of targets) {
        if (target !== linux) fill(target, release, assets);
      }
      if (!linux || fill(linux, release, assets)) return;
      linux.link.href = releasesPage;
      for (const extra of linux.extras) {
        if (extra.link instanceof HTMLAnchorElement) extra.link.href = releasesPage;
      }
      return fetch("https://api.github.com/repos/jgassens/ChemDraft/releases?per_page=100")
        .then((response) => {
          if (!response.ok) throw new Error("Release list unavailable");
          return response.json();
        })
        .then((releases) => {
          const chosen = newestLinuxRelease(releases);
          if (chosen) fill(linux, chosen, chosen.assets.filter((asset) => asset && (!(typeof asset.name === "string" && asset.name.endsWith("_amd64.AppImage")) || asset.browser_download_url)));
        });
    })
    .catch(() => {
      // Keep the no-JavaScript release-page fallback intact.
    });
})();
