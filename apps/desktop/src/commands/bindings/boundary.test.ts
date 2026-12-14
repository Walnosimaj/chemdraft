import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function runtimeMainWindowImports(source: string): string[] {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];
  const check = (node: ts.Node) => {
    let specifier: ts.Expression | undefined;
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typesOnly = clause?.isTypeOnly || (!clause?.name && bindings && ts.isNamedImports(bindings) &&
        bindings.elements.length > 0 && bindings.elements.every(binding => binding.isTypeOnly));
      if (!typesOnly) specifier = node.moduleSpecifier;
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      const typesOnly = node.exportClause && ts.isNamedExports(node.exportClause) &&
        node.exportClause.elements.length > 0 && node.exportClause.elements.every(binding => binding.isTypeOnly);
      if (!typesOnly) specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      specifier = node.arguments[0];
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
      specifier = node.moduleReference.expression;
    }
    if (specifier && ts.isStringLiteralLike(specifier) && /(?:^|\/)MainWindow(?:\.tsx?|\.js)?$/.test(specifier.text)) {
      violations.push(specifier.text);
    }
    ts.forEachChild(node, check);
  };
  check(file);
  return violations;
}

describe("command binding module boundary", () => {
  it("allows MainWindow type imports but no runtime imports, dynamic imports, requires, or re-exports", () => {
    const root = new URL("./", import.meta.url);
    const files = readdirSync(root, { recursive: true })
      .filter((name): name is string => typeof name === "string" && /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      expect(runtimeMainWindowImports(readFileSync(new URL(name, root), "utf8")), name).toEqual([]);
    }
    expect(runtimeMainWindowImports('import type { MainWindow } from "../../MainWindow";')).toEqual([]);
    expect(runtimeMainWindowImports('import { MainWindow } from "../../MainWindow";')).toEqual(["../../MainWindow"]);
    expect(runtimeMainWindowImports('import { MainWindow } from "../../MainWindow.js";')).toEqual(["../../MainWindow.js"]);
    expect(runtimeMainWindowImports('export { MainWindow } from "../../MainWindow";')).toEqual(["../../MainWindow"]);
    expect(runtimeMainWindowImports('import("../../MainWindow");')).toEqual(["../../MainWindow"]);
    expect(runtimeMainWindowImports('require("../../MainWindow");')).toEqual(["../../MainWindow"]);
  });
});
