// @vitest-environment jsdom

// The Customize bar's row capped at the on-screen width (`maxWidth`) must keep Done and Restore
// Defaults inside the capped box, down to a cap of 310 CSS px at Text 150%.
//
// What this test can and cannot prove: jsdom does no layout, so it cannot measure where Done ends
// up. It proves the structure (the cap is applied to the bar; the hint comes first and the actions
// group, with Done last, at the row end) and that App.css carries the rules that let the row fit:
// the hint may shrink below its text width and clips with an ellipsis, and the actions group never
// shrinks. Whether those rules are enough at 310 px and Text 150% is checked in a real browser.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CustomizeBar } from "./CustomizeBar";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(resolve("apps/desktop/src/App.css"), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function ruleFor(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `no rule for ${selector} in App.css`).toBeGreaterThanOrEqual(0);
  return css.slice(start).split("}")[0]!;
}

describe("CustomizeBar capped row", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("keeps Done and Restore Defaults at the end of a bar capped at 310 px", async () => {
    const noop = () => undefined;
    await act(async () => {
      root.render(<CustomizeBar onDone={noop} onRestoreDefaults={noop} maxWidth={310} />);
    });
    const bar = container.querySelector<HTMLElement>(".customize-main-toolbar-bar")!;
    expect(bar.style.maxWidth).toBe("310px");

    const children = Array.from(bar.children).map((child) => child.className);
    expect(children).toEqual(["customize-main-toolbar-hint", "customize-main-toolbar-actions"]);
    const buttons = Array.from(bar.querySelectorAll(".customize-main-toolbar-actions > button"))
      .map((button) => button.textContent);
    expect(buttons).toEqual(["Restore Defaults", "Done"]);
  });

  it("lets the hint shrink and clip, and never shrinks the actions group", () => {
    const hint = ruleFor(".customize-main-toolbar-hint");
    expect(hint).toMatch(/min-width:\s*0;/);
    expect(hint).toMatch(/white-space:\s*nowrap;/);
    expect(hint).toMatch(/overflow:\s*hidden;/);
    expect(hint).toMatch(/text-overflow:\s*ellipsis;/);

    expect(ruleFor(".customize-main-toolbar-actions")).toMatch(/flex:\s*none;/);
  });
});
