// @vitest-environment jsdom

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Linux registers .chemdraft and .cdxml (and keeps .cdx); Windows registers only .chemdraft; macOS
// keeps the base config. Tauri merges tauri.linux.conf.json on Linux with JSON Merge Patch, so its
// fileAssociations array replaces the base one and must list every type in full.

// Paths, not URLs: under jsdom the global URL is not Node's, and node:fs refuses it.
const SRC_TAURI = resolve(dirname(fileURLToPath(import.meta.url)), "../src-tauri");
const MIME_NAMESPACE = "http://www.freedesktop.org/standards/shared-mime-info";

interface Association {
  ext: string[];
  mimeType?: string;
  role?: string;
  rank?: string;
  contentTypes?: string[];
  exportedType?: { identifier: string; conformsTo?: string[] };
}
interface TauriConfig {
  bundle?: {
    fileAssociations?: Association[];
    linux?: { deb?: { files?: Record<string, string> } };
  };
  plugins?: { updater?: { pubkey?: string; endpoints?: string[] } };
}

function config(filename: string): TauriConfig {
  return JSON.parse(readFileSync(resolve(SRC_TAURI, filename), "utf8")) as TauriConfig;
}

const linux = config("tauri.linux.conf.json");
const debFiles = linux.bundle?.linux?.deb?.files ?? {};
const MIME_PACKAGE_DESTINATION = "/usr/share/mime/packages/chemdraft.xml";

function mimePackage(): Document {
  const source = debFiles[MIME_PACKAGE_DESTINATION];
  if (!source) throw new Error(`tauri.linux.conf.json does not install ${MIME_PACKAGE_DESTINATION}`);
  return new DOMParser().parseFromString(readFileSync(resolve(SRC_TAURI, source), "utf8"), "application/xml");
}

function definedTypes(doc: Document): Map<string, { globs: string[]; subClassOf: string[] }> {
  const types = new Map<string, { globs: string[]; subClassOf: string[] }>();
  for (const element of Array.from(doc.getElementsByTagNameNS(MIME_NAMESPACE, "mime-type"))) {
    const attribute = (name: string) => (child: Element) => child.getAttribute(name) ?? "";
    types.set(element.getAttribute("type") ?? "", {
      globs: Array.from(element.getElementsByTagNameNS(MIME_NAMESPACE, "glob")).map(attribute("pattern")),
      subClassOf: Array.from(element.getElementsByTagNameNS(MIME_NAMESPACE, "sub-class-of")).map(attribute("type"))
    });
  }
  return types;
}

describe("Linux file types", () => {
  it("registers .chemdraft, .cdxml and .cdx, with .chemdraft under its own type", () => {
    const associations = linux.bundle?.fileAssociations ?? [];
    expect(associations.map(({ ext, mimeType, role }) => ({ ext, mimeType, role }))).toEqual([
      { ext: ["chemdraft"], mimeType: "application/x-chemdraft", role: "Editor" },
      { ext: ["cdxml"], mimeType: "chemical/x-cdxml", role: "Editor" },
      { ext: ["cdx"], mimeType: "chemical/x-cdx", role: "Editor" }
    ]);
  });

  it("installs the shared-mime-info package with the .deb, from a file in the repo", () => {
    expect(Object.keys(debFiles)).toEqual([MIME_PACKAGE_DESTINATION]);
    const source = resolve(SRC_TAURI, debFiles[MIME_PACKAGE_DESTINATION]!);
    expect(existsSync(source)).toBe(true);
  });

  it("defines a glob for every extension and every type the .desktop file lists", () => {
    const doc = mimePackage();
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.documentElement.localName).toBe("mime-info");
    expect(doc.documentElement.namespaceURI).toBe(MIME_NAMESPACE);

    const types = definedTypes(doc);
    expect(types.get("application/x-chemdraft")).toEqual({ globs: ["*.chemdraft"], subClassOf: ["application/xml"] });
    expect(types.get("chemical/x-cdxml")).toEqual({ globs: ["*.cdxml"], subClassOf: ["application/xml"] });
    expect(types.get("chemical/x-cdx")).toEqual({ globs: ["*.cdx"], subClassOf: [] });

    // Tauri writes the .desktop MimeType= line from these associations; each type there needs a
    // glob here, or file managers never give a file that type.
    for (const { ext, mimeType } of linux.bundle?.fileAssociations ?? []) {
      expect(types.get(mimeType ?? "")?.globs).toEqual(ext.map(extension => `*.${extension}`));
    }
    expect([...types.keys()].sort()).toEqual(
      (linux.bundle?.fileAssociations ?? []).map(({ mimeType }) => mimeType).sort()
    );
  });

  it("recognizes a CDX file by its header", () => {
    const magic = mimePackage().querySelector('mime-type[type="chemical/x-cdx"] magic match');
    expect(magic?.getAttribute("type")).toBe("string");
    expect(magic?.getAttribute("offset")).toBe("0");
    expect(magic?.getAttribute("value")).toBe("VjCD0100");
  });

  it("keeps the Linux updater settings", () => {
    expect(linux.plugins?.updater?.endpoints).toEqual([
      "https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest-linux.json"
    ]);
    expect(linux.plugins?.updater?.pubkey).toBe(config("tauri.windows.conf.json").plugins?.updater?.pubkey);
  });

  it("leaves Windows registering only .chemdraft", () => {
    const windows = config("tauri.windows.conf.json").bundle?.fileAssociations ?? [];
    expect(windows.map(({ ext, mimeType }) => ({ ext, mimeType }))).toEqual([
      { ext: ["chemdraft"], mimeType: "chemical/x-cdxml" }
    ]);
    expect(config("tauri.windows.conf.json").bundle?.linux).toBeUndefined();
  });

  it("leaves the macOS base config unchanged", () => {
    const base = config("tauri.conf.json").bundle;
    expect(base?.linux).toBeUndefined();
    expect(base?.fileAssociations?.map(({ ext, mimeType, role, rank, contentTypes, exportedType }) => ({
      ext, mimeType, role, rank, contentTypes, exportedType
    }))).toEqual([
      {
        ext: ["chemdraft"], mimeType: "chemical/x-cdxml", role: "Editor", rank: "Owner", contentTypes: undefined,
        exportedType: { identifier: "org.chemdraft.document", conformsTo: ["public.xml"] }
      },
      {
        ext: ["cdxml"], mimeType: "chemical/x-cdxml", role: "Editor", rank: "Alternate",
        contentTypes: ["com.cambridgesoft.cdxml", "public.xml"], exportedType: undefined
      },
      {
        ext: ["cdx"], mimeType: "chemical/x-cdx", role: "Editor", rank: "Alternate",
        contentTypes: ["com.cambridgesoft.chemdraw.cdx", "public.data"], exportedType: undefined
      }
    ]);
  });
});
