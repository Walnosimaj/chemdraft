import { afterEach, describe, expect, it, vi } from "vitest";
import { documentWindowTitle, versionLabel } from "./appVersionLabel";

afterEach(() => { vi.restoreAllMocks(); });

describe("versionLabel", () => {
  it.each(["linux", "macos", "windows"] as const)("shows the plain version on %s", platform => {
    expect(versionLabel("1.2.3", platform)).toBe("1.2.3");
  });

  it.each(["MacIntel", "Win32", "Linux x86_64"])(
    "shows the plain version with the detected platform (%s)", navigatorPlatform => {
      vi.spyOn(globalThis.navigator, "platform", "get").mockReturnValue(navigatorPlatform);
      expect(versionLabel("1.2.3")).toBe("1.2.3");
    });
});

describe("documentWindowTitle", () => {
  it.each(["macos", "windows", "web"] as const)("keeps the plain product name on %s", platform => {
    expect(documentWindowTitle("Untitled", false, "", "1.2.3", platform)).toBe("Untitled — ChemDraft");
    expect(documentWindowTitle("A.chemdraft", true, "tree [branch]", "1.2.3", platform)).toBe("A.chemdraft • — ChemDraft — tree [branch]");
  });

  it("names the plain Linux version in the title", () => {
    expect(documentWindowTitle("Untitled", false, "", "1.2.3", "linux")).toBe("Untitled — ChemDraft 1.2.3");
    expect(documentWindowTitle("A.chemdraft", true, "tree [branch]", "1.2.3", "linux")).toBe("A.chemdraft • — ChemDraft 1.2.3 — tree [branch]");
  });
});
