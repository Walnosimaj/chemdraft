// Scaffolding for the move of the transaction core out of MainWindow.tsx (stage 3b of the main-window split, planned for 1.3). That change replaces these owner lists with a boundary test on its new module. Until then, a change that adds, moves or renames an owner below edits the list in the same pull request and says why.
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mainWindowSourceFiles } from "../testSupport/mainWindowSources";

type SourceEntry = { path: string; text: string };
type Ctx = { file: SourceEntry; sf: ts.SourceFile };

/**
 * Files outside the main window's split-out roots that still own a history write, scanned here too so a
 * bypass in them is caught: the held-drag write math (owner decisions 3 and 3b, F-undo-write-mid-drag).
 */
const EXTRA_ROOTS = ["interaction/heldDragWrite.ts"] as const;

/** MainWindow.tsx first, then the split-out files and the extra roots, sorted, as `mainWindowSourceFiles` orders them. */
function scannedSourceFiles(): SourceEntry[] {
  const [main, ...split] = mainWindowSourceFiles();
  const source = path.resolve(process.cwd(), "apps/desktop/src");
  const extra = EXTRA_ROOTS.map(file => ({ path: file, text: readFileSync(path.join(source, ...file.split("/")), "utf8") }));
  return [main!, ...[...split, ...extra].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))];
}

const FILES = scannedSourceFiles();
const SLOW = 60_000;

// ---------------------------------------------------------------------------------------------
// Parsing (cached per file object, so a mutated copy is parsed once and the rest are reused)
// ---------------------------------------------------------------------------------------------

const parsed = new WeakMap<SourceEntry, ts.SourceFile>();

function parse(file: SourceEntry): ts.SourceFile {
  let sf = parsed.get(file);
  if (!sf) {
    sf = ts.createSourceFile(
      file.path,
      file.text,
      ts.ScriptTarget.Latest,
      true,
      file.path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    parsed.set(file, sf);
  }
  return sf;
}

beforeAll(() => {
  for (const file of FILES) parse(file);
}, SLOW);

// ---------------------------------------------------------------------------------------------
// Owner chain: the names of the functions around a node, outermost first
// ---------------------------------------------------------------------------------------------

const isFunctionValue = (node: ts.Node | undefined): boolean =>
  node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

const isHookCall = (node: ts.Node | undefined): boolean =>
  node !== undefined &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  (node.expression.text === "useCallback" || node.expression.text === "useMemo");

function ownerName(ancestor: ts.Node, sf: ts.SourceFile): string | undefined {
  if (ts.isFunctionDeclaration(ancestor)) return ancestor.name?.text;
  if (ts.isMethodDeclaration(ancestor)) return ts.isIdentifier(ancestor.name) ? ancestor.name.text : undefined;
  if (ts.isVariableDeclaration(ancestor)) {
    return ts.isIdentifier(ancestor.name) && (isFunctionValue(ancestor.initializer) || isHookCall(ancestor.initializer))
      ? ancestor.name.text
      : undefined;
  }
  if (ts.isPropertyAssignment(ancestor)) {
    return ts.isIdentifier(ancestor.name) && isFunctionValue(ancestor.initializer) ? ancestor.name.text : undefined;
  }
  if (
    ts.isBinaryExpression(ancestor) &&
    ancestor.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    isFunctionValue(ancestor.right)
  ) {
    return ancestor.left.getText(sf);
  }
  return undefined;
}

function ownerChain(node: ts.Node, ctx: Ctx): string {
  const names: string[] = [];
  for (let ancestor: ts.Node | undefined = node.parent; ancestor; ancestor = ancestor.parent) {
    const name = ownerName(ancestor, ctx.sf);
    if (name !== undefined) names.unshift(name);
  }
  return `${ctx.file.path}: ${names.join(" > ")}`;
}

/** Every row the visitor returns, files in order, nodes in source order. */
function collect(files: readonly SourceEntry[], visit: (node: ts.Node, ctx: Ctx) => string | undefined): string[] {
  const rows: string[] = [];
  for (const file of files) {
    const ctx: Ctx = { file, sf: parse(file) };
    const walk = (node: ts.Node): void => {
      const row = visit(node, ctx);
      if (row !== undefined) rows.push(row);
      ts.forEachChild(node, walk);
    };
    walk(ctx.sf);
  }
  return rows;
}

const isCallOf = (node: ts.Node, name: string): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;

/** The static name of a property key: `past`, `"past"` and `["past"]` all name `past`. */
const staticPropertyName = (name: ts.PropertyName): string | undefined => {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const inner = name.expression;
    return ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner) ? inner.text : undefined;
  }
  return undefined;
};

const hasPropertyNamed = (properties: ts.NodeArray<ts.ObjectLiteralElementLike>, name: string): boolean =>
  properties.some(
    property =>
      (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
      staticPropertyName(property.name) === name
  );

const stripWrappers = (expression: ts.Expression): ts.Expression => {
  let current = expression;
  while (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current)) current = current.expression;
  return current;
};

/** The snapshot map's receiver by shape: a property access `.current` on the identifier `documentTabSnapshotsRef`. */
const isSnapshotMapReceiver = (node: ts.Node): boolean => {
  const receiver = ts.isExpression(node) ? stripWrappers(node) : node;
  return (
    ts.isPropertyAccessExpression(receiver) &&
    receiver.name.text === "current" &&
    ts.isIdentifier(receiver.expression) &&
    receiver.expression.text === "documentTabSnapshotsRef"
  );
};

// ---------------------------------------------------------------------------------------------
// Extractors
// ---------------------------------------------------------------------------------------------

const callers = (files: readonly SourceEntry[], name: string): string[] =>
  collect(files, (node, ctx) => (isCallOf(node, name) ? ownerChain(node, ctx) : undefined));

function filesNaming(files: readonly SourceEntry[], name: string): string[] {
  return files
    .filter(file => {
      let found = false;
      const walk = (node: ts.Node): void => {
        if (found) return;
        if (ts.isIdentifier(node) && node.text === name) {
          found = true;
          return;
        }
        ts.forEachChild(node, walk);
      };
      walk(parse(file));
      return found;
    })
    .map(file => file.path);
}

const handBuiltHistories = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    if (!ts.isObjectLiteralExpression(node)) return undefined;
    const hasPast = hasPropertyNamed(node.properties, "past");
    const hasPresentOrSpread =
      hasPropertyNamed(node.properties, "present") || node.properties.some(property => ts.isSpreadAssignment(property));
    return hasPast && hasPresentOrSpread ? ownerChain(node, ctx) : undefined;
  });

const snapshotMapWrites = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.name.text !== "set" ||
      !isSnapshotMapReceiver(node.expression.expression)
    ) {
      return undefined;
    }
    const value = node.arguments[1];
    const kind =
      value !== undefined && ts.isObjectLiteralExpression(value)
        ? hasPropertyNamed(value.properties, "history")
          ? "history"
          : "fields"
        : "whole snapshot";
    return `${ownerChain(node, ctx)}: ${kind}`;
  });

const storeUses = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    if (!ts.isIdentifier(node) || node.text !== "parkedTabStore") return undefined;
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && parent.name === node) return undefined;
    if (isCallOf(parent, "writeParkedTabHistory") && parent.arguments[0] === node) return undefined;
    return ownerChain(node, ctx);
  });

const parkedWriteStores = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) =>
    isCallOf(node, "writeParkedTabHistory")
      ? `${ownerChain(node, ctx)}: ${node.arguments[0]?.getText(ctx.sf) ?? ""}`
      : undefined
  );

const references = (files: readonly SourceEntry[], name: string): string[] =>
  collect(files, (node, ctx) => {
    if (!ts.isIdentifier(node) || node.text !== name) return undefined;
    const parent = node.parent;
    const form =
      (ts.isVariableDeclaration(parent) || ts.isBindingElement(parent)) && parent.name === node
        ? "declared"
        : ts.isCallExpression(parent) && parent.expression === node
          ? "called"
          : "other";
    return `${ownerChain(node, ctx)}: ${form}`;
  });

/** Every binding whose initializer is the recorder itself (`const record = recordHistoryEntry;`) → owner chain. */
const recorderAliases = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return undefined;
    const initializer = stripWrappers(node.initializer);
    return ts.isIdentifier(initializer) && initializer.text === "recordHistoryEntry" ? ownerChain(node, ctx) : undefined;
  });

const MAP_METHODS_ALLOWED =new Set(["get", "set", "delete", "clear"]);

const snapshotMapEscapes = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    if (!ts.isIdentifier(node) || node.text !== "documentTabSnapshotsRef") return undefined;
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && parent.name === node) return undefined;
    for (let ancestor: ts.Node | undefined = parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor.kind === ts.SyntaxKind.TypeQuery) return undefined;
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node && isSnapshotMapReceiver(parent)) {
      const use = parent.parent;
      if (
        ts.isPropertyAccessExpression(use) &&
        use.expression === parent &&
        MAP_METHODS_ALLOWED.has(use.name.text) &&
        ts.isCallExpression(use.parent) &&
        use.parent.expression === use
      ) {
        return undefined;
      }
      if (ts.isForOfStatement(use) && use.expression === parent) return undefined;
    }
    return ownerChain(node, ctx);
  });

// --- snapshot mutations: a snapshot read from the map, changed in place ---

const isMapGet = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === "get" &&
  isSnapshotMapReceiver(node.expression.expression);

type Declaration = { node: ts.Node; scope: ts.Node | undefined; initializer: ts.Expression | undefined };

const declarationIndexes = new WeakMap<ts.SourceFile, Map<string, Declaration[]>>();

const nearestFunction = (node: ts.Node): ts.Node | undefined => {
  for (let ancestor: ts.Node | undefined = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ts.isFunctionLike(ancestor)) return ancestor;
  }
  return undefined;
};

const collectBoundNames = (name: ts.BindingName, into: string[]): void => {
  if (ts.isIdentifier(name)) {
    into.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) collectBoundNames(element.name, into);
  }
};

/**
 * Every name a variable declaration binds, and every name bound by a for...of over the map, by name. A destructured
 * name is indexed with the declaration's initializer: `const { history } = snapshot` reads `snapshot.history`, so it is
 * map-rooted exactly when `snapshot` is, as `const history = snapshot.history` is.
 */
function declarationIndex(sf: ts.SourceFile): Map<string, Declaration[]> {
  let index = declarationIndexes.get(sf);
  if (index) return index;
  index = new Map();
  const add = (name: string, declaration: Declaration): void => {
    const list = index!.get(name);
    if (list) list.push(declaration);
    else index!.set(name, [declaration]);
  };
  const walk = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const names: string[] = [];
      collectBoundNames(node.name, names);
      for (const name of names) add(name, { node, scope: nearestFunction(node), initializer: node.initializer });
    }
    if (
      ts.isForOfStatement(node) &&
      ts.isVariableDeclarationList(node.initializer) &&
      isSnapshotMapReceiver(node.expression)
    ) {
      const names: string[] = [];
      for (const declaration of node.initializer.declarations) collectBoundNames(declaration.name, names);
      for (const name of names) add(name, { node, scope: nearestFunction(node), initializer: undefined });
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  declarationIndexes.set(sf, index);
  return index;
}

const declarationVerdicts = new WeakMap<ts.Node, boolean>();

/** A declaration counts for an expression when the function that declares it also encloses the expression. */
function identifierIsMapRooted(identifier: ts.Identifier, sf: ts.SourceFile, seen: Set<ts.Node>): boolean {
  const candidates = declarationIndex(sf).get(identifier.text) ?? [];
  for (const candidate of candidates) {
    if (candidate.scope === undefined) continue;
    let encloses = false;
    for (let ancestor: ts.Node | undefined = identifier.parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor === candidate.scope) {
        encloses = true;
        break;
      }
    }
    if (!encloses) continue;
    if (candidate.initializer === undefined) return true;
    const known = declarationVerdicts.get(candidate.node);
    if (known !== undefined) {
      if (known) return true;
      continue;
    }
    if (seen.has(candidate.node)) continue;
    seen.add(candidate.node);
    const verdict = isMapRooted(candidate.initializer, sf, seen);
    seen.delete(candidate.node);
    if (seen.size === 0) declarationVerdicts.set(candidate.node, verdict);
    if (verdict) return true;
  }
  return false;
}

function isMapRooted(expression: ts.Expression, sf: ts.SourceFile, seen: Set<ts.Node> = new Set()): boolean {
  const node = stripWrappers(expression);
  if (isMapGet(node)) return true;
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    return isMapRooted(node.expression, sf, seen);
  }
  if (ts.isConditionalExpression(node)) {
    return isMapRooted(node.whenTrue, sf, seen) || isMapRooted(node.whenFalse, sf, seen);
  }
  if (ts.isIdentifier(node)) return identifierIsMapRooted(node, sf, seen);
  return false;
}

const isMapRootedAccess = (target: ts.Expression, sf: ts.SourceFile): boolean => {
  const node = stripWrappers(target);
  return (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && isMapRooted(node.expression, sf);
};

const MUTATING_METHODS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);

const snapshotMutations = (files: readonly SourceEntry[]): string[] =>
  collect(files, (node, ctx) => {
    const { sf } = ctx;
    let mutated = false;
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      mutated =
        kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment && isMapRootedAccess(node.left, sf);
    } else if (ts.isDeleteExpression(node)) {
      mutated = isMapRootedAccess(node.expression, sf);
    } else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      mutated =
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) &&
        isMapRootedAccess(node.operand, sf);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        if (MUTATING_METHODS.has(callee.name.text) && isMapRooted(callee.expression, sf)) mutated = true;
        else if (callee.getText(sf) === "Object.assign") {
          const first = node.arguments[0];
          mutated = first !== undefined && isMapRooted(first, sf);
        }
      }
    }
    return mutated ? ownerChain(node, ctx) : undefined;
  });

// ---------------------------------------------------------------------------------------------
// Mutation helper: a copy of the files with one anchored text replaced
// ---------------------------------------------------------------------------------------------

function mutate(path: string, anchor: string, replacement: string): SourceEntry[] {
  return FILES.map(file => {
    if (file.path !== path) return file;
    const first = file.text.indexOf(anchor);
    if (first < 0 || file.text.indexOf(anchor, first + 1) >= 0) {
      throw new Error(`mutation anchor must occur once in ${path}`);
    }
    return { path: file.path, text: file.text.slice(0, first) + replacement + file.text.slice(first + anchor.length) };
  });
}

/**
 * The offset just after the `{` of the body of the function declared as `name` (a function declaration, or a variable
 * initialized with a function or with a hook call whose first argument is one), found through the syntax tree, so that
 * formatting of the declaration cannot move or break the anchor.
 */
function functionBodyStart(path: string, name: string): number {
  const file = FILES.find(candidate => candidate.path === path);
  if (!file) throw new Error(`no source file ${path}`);
  const sf = parse(file);
  const bodies: ts.Node[] = [];
  const walk = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name && node.body) bodies.push(node.body);
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
      const initializer = node.initializer;
      const candidate = ts.isCallExpression(initializer) ? initializer.arguments[0] : initializer;
      if (candidate !== undefined && isFunctionValue(candidate)) {
        const body = (candidate as ts.ArrowFunction | ts.FunctionExpression).body;
        if (ts.isBlock(body)) bodies.push(body);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  if (bodies.length !== 1) throw new Error(`function body must be found once in ${path}`);
  return bodies[0].getStart(sf) + 1;
}

/** A copy of the files with `insertion` placed at `offset` of one file's text. */
function insertAt(path: string, offset: number, insertion: string): SourceEntry[] {
  return FILES.map(file =>
    file.path === path ? { path: file.path, text: file.text.slice(0, offset) + insertion + file.text.slice(offset) } : file
  );
}

// ---------------------------------------------------------------------------------------------
// Expected lists (written out; never derived from the code)
// ---------------------------------------------------------------------------------------------

const A1 = ["MainWindow.tsx: MainWindow > installDocumentHistory"];

const A1B = [
  "MainWindow.tsx: MainWindow: declared",
  "MainWindow.tsx: MainWindow > installDocumentHistory: called"
];

const A3 = [
  "MainWindow.tsx: MainWindow > commitDocumentChange",
  "MainWindow.tsx: MainWindow > settlePalettePreviewRef.current",
  "MainWindow.tsx: MainWindow > assistantHistoryPort > push",
  "MainWindow.tsx: MainWindow > assistantHistoryPort > commitRequest",
  "MainWindow.tsx: MainWindow > commitDocumentHistoryFrom",
  "MainWindow.tsx: MainWindow > commitLiveInputPreview",
  "MainWindow.tsx: MainWindow > prepareTextEditCheckpointRef.current",
  "documentWindow/gestures/transformInputMath.ts: projectedPlaneTiltCommitHistory",
  "interaction/heldDragWrite.ts: recordEntriesOnto",
  "workspace/parkedTabWrite.ts: writeParkedTabHistory"
];

const A4 = [
  "MainWindow.tsx: MainWindow > convertCommittedText",
  "MainWindow.tsx: MainWindow > openTourSample",
  "MainWindow.tsx: MainWindow > openTourSample"
];

const A5 = [
  "MainWindow.tsx: MainWindow > parkedTabStore > write: whole snapshot",
  "MainWindow.tsx: MainWindow > snapshotDocumentTab: history",
  "MainWindow.tsx: MainWindow > setTabStatus: fields",
  "MainWindow.tsx: MainWindow > restore: history",
  "MainWindow.tsx: MainWindow > updateUnrestoredTabNotices: fields",
  "MainWindow.tsx: MainWindow > saveDocumentTabById > finishSave: fields"
];

const A6_CALLERS = [
  "MainWindow.tsx: MainWindow > assistantHistoryPort > install",
  "MainWindow.tsx: MainWindow > commitInsertionToTabWithPageFit",
  "MainWindow.tsx: MainWindow > applyPageSizeToTabRef.current",
  "MainWindow.tsx: MainWindow > applySpacingRef.current",
  "MainWindow.tsx: MainWindow > fixAtomProblemRef.current",
  "MainWindow.tsx: MainWindow > applyConditionsRef.current"
];

const A6_STORES = [
  "MainWindow.tsx: MainWindow > assistantHistoryPort > install: parkedTabStore",
  "MainWindow.tsx: MainWindow > commitInsertionToTabWithPageFit: parkedTabStore",
  "MainWindow.tsx: MainWindow > applyPageSizeToTabRef.current: parkedTabStore",
  "MainWindow.tsx: MainWindow > applySpacingRef.current: parkedTabStore",
  "MainWindow.tsx: MainWindow > fixAtomProblemRef.current: parkedTabStore",
  "MainWindow.tsx: MainWindow > applyConditionsRef.current: parkedTabStore"
];

const TILT_ROW = "documentWindow/gestures/transformInputMath.ts: projectedPlaneTiltCommitHistory";
const HELD_ROW = "interaction/heldDragWrite.ts: recordEntriesOnto";
const REFRESH_ROW = "MainWindow.tsx: MainWindow > refreshAtomProblemRef.current";

// Anchors (each occurs once in the main window's file); the reset function's body is found through the syntax tree
const REFRESH_ANCHOR = "refreshAtomProblemRef.current = (afterIgnore = false) => {";

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

describe("the extractors, on an inline sample", () => {
  it("names owners by the five forms and classifies histories and map writes", () => {
    const sample: SourceEntry[] = [
      {
        path: "sample.ts",
        text:
          "function outer() { const viaHook = useCallback(() => { target(); }, []); const plain = () => { target(); }; slotRef.current = () => { target(); }; const port = { member: () => { target(); } }; const mapped = list.map(() => target()); class K { method() { target(); } } const h1 = { past: [], present: d, future: [] }; const h2 = { ...h, past: [] }; const notHistory = { past: [], future: [], revision: 0 }; documentTabSnapshotsRef.current.set(\"a\", { ...s, history: h }); documentTabSnapshotsRef.current.set(\"b\", { ...s, status: \"x\" }); documentTabSnapshotsRef.current.set(\"c\", s); }"
      }
    ];
    expect(callers(sample, "target")).toEqual([
      "sample.ts: outer > viaHook",
      "sample.ts: outer > plain",
      "sample.ts: outer > slotRef.current",
      "sample.ts: outer > member",
      "sample.ts: outer",
      "sample.ts: outer > method"
    ]);
    expect(handBuiltHistories(sample)).toEqual(["sample.ts: outer", "sample.ts: outer"]);
    expect(snapshotMapWrites(sample)).toEqual([
      "sample.ts: outer: history",
      "sample.ts: outer: fields",
      "sample.ts: outer: whole snapshot"
    ]);
  });
});

describe("one commit path in the main window's source", () => {
  it("A1: one installer sets React state", () => {
    expect(callers(FILES, "setDocumentHistory")).toEqual(A1);
  });

  it("A1b: no alias of the history setter", () => {
    expect(references(FILES, "setDocumentHistory")).toEqual(A1B);
  });

  it("A2: no file bounds a past by hand", () => {
    expect(filesNaming(FILES, "boundedHistoryPast")).toEqual([]);
  });

  it("A3: the recorder's owners are listed", () => {
    expect(callers(FILES, "recordHistoryEntry")).toEqual(A3);
  });

  it("A3b: no alias of the recorder", () => {
    expect(recorderAliases(FILES)).toEqual([]);
  });

  it("A4: no new hand-built history", () => {
    expect(handBuiltHistories(FILES)).toEqual(A4);
  });

  it("A5: history is written into the snapshot map only by parking, session restore and the store", () => {
    expect(snapshotMapWrites(FILES)).toEqual(A5);
  });

  it("A5b: the snapshot map is used only through get, set, delete, clear or for...of", () => {
    expect(snapshotMapEscapes(FILES)).toEqual([]);
  });

  it("A5c: no snapshot read from the map is changed in place", () => {
    expect(snapshotMutations(FILES)).toEqual([]);
  });

  it("A6: parked writes go through the primitive", () => {
    expect(callers(FILES, "writeParkedTabHistory")).toEqual(A6_CALLERS);
  });

  it("A6: the store is used only as the primitive's first argument", () => {
    expect(storeUses(FILES)).toEqual([]);
  });

  it("A6: every parked write passes the one store", () => {
    expect(parkedWriteStores(FILES)).toEqual(A6_STORES);
  });
});

describe("each assertion fails on a planted bypass", () => {
  const main = FILES[0].path;

  it("M1: a second caller of the history setter", () => {
    const files = insertAt(
      main,
      functionBodyStart(main, "resetDocumentHistory"),
      "\n    setDocumentHistory(documentHistoryRef.current);"
    );
    expect(callers(files, "setDocumentHistory")).toEqual([
      "MainWindow.tsx: MainWindow > installDocumentHistory",
      "MainWindow.tsx: MainWindow > resetDocumentHistory"
    ]);
  }, SLOW);

  it("M2: boundedHistoryPast named in the main window's file", () => {
    const anchor = 'import { recordHistoryEntry } from "./documentHistoryBudget";';
    const files = mutate(main, anchor, 'import { boundedHistoryPast, recordHistoryEntry } from "./documentHistoryBudget";');
    expect(filesNaming(files, "boundedHistoryPast")).toEqual([main]);
  }, SLOW);

  it("M3: a history bounded by hand in a split-out file", () => {
    const files = mutate(
      "documentWindow/gestures/transformInputMath.ts",
      "return recordHistoryEntry(currentHistory, startDocument, nextDocument);",
      "return { past: boundedHistoryPast([...currentHistory.past, startDocument], nextDocument), present: nextDocument, future: [] };"
    );
    expect(filesNaming(files, "boundedHistoryPast")).toEqual(["documentWindow/gestures/transformInputMath.ts"]);
    expect(callers(files, "recordHistoryEntry")).toEqual([
      "MainWindow.tsx: MainWindow > commitDocumentChange",
      "MainWindow.tsx: MainWindow > settlePalettePreviewRef.current",
      "MainWindow.tsx: MainWindow > assistantHistoryPort > push",
      "MainWindow.tsx: MainWindow > assistantHistoryPort > commitRequest",
      "MainWindow.tsx: MainWindow > commitDocumentHistoryFrom",
      "MainWindow.tsx: MainWindow > commitLiveInputPreview",
      "MainWindow.tsx: MainWindow > prepareTextEditCheckpointRef.current",
      HELD_ROW,
      "workspace/parkedTabWrite.ts: writeParkedTabHistory"
    ]);
    expect(handBuiltHistories(files)).toEqual([
      "MainWindow.tsx: MainWindow > convertCommittedText",
      "MainWindow.tsx: MainWindow > openTourSample",
      "MainWindow.tsx: MainWindow > openTourSample",
      TILT_ROW
    ]);
  }, SLOW);

  it("M4: a new recorder owner, and one hand-built history less", () => {
    const files = mutate(
      main,
      "? { ...history, past: history.past.slice(0, -1) }",
      "? recordHistoryEntry(history, history.past.at(-1)!, history.present)"
    );
    expect(callers(files, "recordHistoryEntry")).toEqual([
      "MainWindow.tsx: MainWindow > commitDocumentChange",
      "MainWindow.tsx: MainWindow > settlePalettePreviewRef.current",
      "MainWindow.tsx: MainWindow > assistantHistoryPort > push",
      "MainWindow.tsx: MainWindow > assistantHistoryPort > commitRequest",
      "MainWindow.tsx: MainWindow > commitDocumentHistoryFrom",
      "MainWindow.tsx: MainWindow > commitLiveInputPreview",
      "MainWindow.tsx: MainWindow > convertCommittedText",
      "MainWindow.tsx: MainWindow > prepareTextEditCheckpointRef.current",
      TILT_ROW,
      HELD_ROW,
      "workspace/parkedTabWrite.ts: writeParkedTabHistory"
    ]);
    expect(handBuiltHistories(files)).toEqual([
      "MainWindow.tsx: MainWindow > openTourSample",
      "MainWindow.tsx: MainWindow > openTourSample"
    ]);
  }, SLOW);

  it("M4b: a history built by hand in the held-drag write math is caught", () => {
    const files = mutate(
      "interaction/heldDragWrite.ts",
      "next = recordHistoryEntry(next, entry, entries[index + 1] ?? present);",
      "next = { past: [...next.past, entry], present: entries[index + 1] ?? present, future: [] };"
    );
    expect(callers(files, "recordHistoryEntry")).toEqual(A3.filter(row => row !== HELD_ROW));
    expect(handBuiltHistories(files)).toEqual([...A4, HELD_ROW]);
  }, SLOW);

  it("M5: a new history write into the snapshot map", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    documentTabSnapshotsRef.current.set("x", { ...documentTabSnapshotsRef.current.get("x")!, history: documentHistoryRef.current });`
    );
    expect(snapshotMapWrites(files)).toEqual([
      "MainWindow.tsx: MainWindow > parkedTabStore > write: whole snapshot",
      "MainWindow.tsx: MainWindow > snapshotDocumentTab: history",
      "MainWindow.tsx: MainWindow > refreshAtomProblemRef.current: history",
      "MainWindow.tsx: MainWindow > setTabStatus: fields",
      "MainWindow.tsx: MainWindow > restore: history",
      "MainWindow.tsx: MainWindow > updateUnrestoredTabNotices: fields",
      "MainWindow.tsx: MainWindow > saveDocumentTabById > finishSave: fields"
    ]);
  }, SLOW);

  it("M6: a use of the store other than through the primitive", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    parkedTabStore.write("x", documentTabSnapshotsRef.current.get("x")!);`
    );
    expect(storeUses(files)).toEqual([REFRESH_ROW]);
    expect(snapshotMapWrites(files)).toEqual(A5);
  }, SLOW);

  it("M7: a new caller of the primitive", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    writeParkedTabHistory(parkedTabStore, "x", { update: history => history }, {}, DIALOG_PARKED_WRITE);`
    );
    expect(callers(files, "writeParkedTabHistory")).toEqual([
      "MainWindow.tsx: MainWindow > assistantHistoryPort > install",
      "MainWindow.tsx: MainWindow > commitInsertionToTabWithPageFit",
      "MainWindow.tsx: MainWindow > applyPageSizeToTabRef.current",
      "MainWindow.tsx: MainWindow > applySpacingRef.current",
      REFRESH_ROW,
      "MainWindow.tsx: MainWindow > fixAtomProblemRef.current",
      "MainWindow.tsx: MainWindow > applyConditionsRef.current"
    ]);
    expect(storeUses(files)).toEqual([]);
  }, SLOW);

  it("M8: an alias of the history setter", () => {
    const files = insertAt(
      main,
      functionBodyStart(main, "resetDocumentHistory"),
      "\n    const installAlias = setDocumentHistory;\n    installAlias(documentHistoryRef.current);"
    );
    expect(callers(files, "setDocumentHistory")).toEqual(A1);
    expect(references(files, "setDocumentHistory")).toEqual([
      "MainWindow.tsx: MainWindow: declared",
      "MainWindow.tsx: MainWindow > installDocumentHistory: called",
      "MainWindow.tsx: MainWindow > resetDocumentHistory: other"
    ]);
  }, SLOW);

  it("M9: an alias of the snapshot map", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    const parkedMap = documentTabSnapshotsRef.current;\n    parkedMap.set("x", { ...parkedMap.get("x")!, history: documentHistoryRef.current });`
    );
    expect(snapshotMapWrites(files)).toEqual(A5);
    expect(snapshotMapEscapes(files)).toEqual([REFRESH_ROW]);
  }, SLOW);

  it("M10: a snapshot read from the map and changed in place", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    const parked = documentTabSnapshotsRef.current.get("x")!;\n    parked.file.dirty = true;\n    documentTabSnapshotsRef.current.get("x")!.history = documentHistoryRef.current;`
    );
    expect(snapshotMapWrites(files)).toEqual(A5);
    expect(snapshotMapEscapes(files)).toEqual([]);
    expect(snapshotMutations(files)).toEqual([REFRESH_ROW, REFRESH_ROW]);
  }, SLOW);

  it("M11: a parked write that passes another store", () => {
    const files = mutate(
      main,
      "writeParkedTabHistory(parkedTabStore, tabId, { update }",
      "writeParkedTabHistory(otherParkedStore, tabId, { update }"
    );
    expect(callers(files, "writeParkedTabHistory")).toEqual(A6_CALLERS);
    expect(storeUses(files)).toEqual([]);
    expect(parkedWriteStores(files)).toEqual([
      "MainWindow.tsx: MainWindow > assistantHistoryPort > install: otherParkedStore",
      "MainWindow.tsx: MainWindow > commitInsertionToTabWithPageFit: parkedTabStore",
      "MainWindow.tsx: MainWindow > applyPageSizeToTabRef.current: parkedTabStore",
      "MainWindow.tsx: MainWindow > applySpacingRef.current: parkedTabStore",
      "MainWindow.tsx: MainWindow > fixAtomProblemRef.current: parkedTabStore",
      "MainWindow.tsx: MainWindow > applyConditionsRef.current: parkedTabStore"
    ]);
  }, SLOW);

  it("M12: a history built by hand with a quoted key", () => {
    const files = mutate(
      "documentWindow/gestures/transformInputMath.ts",
      "return recordHistoryEntry(currentHistory, startDocument, nextDocument);",
      'const stripped = { ...currentHistory, "past": [] };\n  return recordHistoryEntry(stripped, startDocument, nextDocument);'
    );
    expect(callers(files, "recordHistoryEntry")).toEqual(A3);
    expect(handBuiltHistories(files)).toEqual([...A4, TILT_ROW]);
  }, SLOW);

  it("M13: a history write into the snapshot map through a receiver with whitespace", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    documentTabSnapshotsRef .current.set("x", { ...documentTabSnapshotsRef.current.get("x")!, history: documentHistoryRef.current });`
    );
    expect(snapshotMapWrites(files)).toEqual([
      "MainWindow.tsx: MainWindow > parkedTabStore > write: whole snapshot",
      "MainWindow.tsx: MainWindow > snapshotDocumentTab: history",
      "MainWindow.tsx: MainWindow > refreshAtomProblemRef.current: history",
      "MainWindow.tsx: MainWindow > setTabStatus: fields",
      "MainWindow.tsx: MainWindow > restore: history",
      "MainWindow.tsx: MainWindow > updateUnrestoredTabNotices: fields",
      "MainWindow.tsx: MainWindow > saveDocumentTabById > finishSave: fields"
    ]);
    expect(snapshotMapEscapes(files)).toEqual([]);
  }, SLOW);

  it("M14: a snapshot destructured from the map and changed in place", () => {
    const files = mutate(
      main,
      REFRESH_ANCHOR,
      `${REFRESH_ANCHOR}\n    const { history } = documentTabSnapshotsRef.current.get("x")!;\n    history.past.push(history.present);`
    );
    expect(snapshotMapWrites(files)).toEqual(A5);
    expect(snapshotMapEscapes(files)).toEqual([]);
    expect(snapshotMutations(files)).toEqual([REFRESH_ROW]);
  }, SLOW);

  it("M15: an alias of the recorder", () => {
    const files = mutate(
      "documentWindow/gestures/transformInputMath.ts",
      "return recordHistoryEntry(currentHistory, startDocument, nextDocument);",
      "const record = recordHistoryEntry;\n  const extra = record(currentHistory, startDocument, startDocument);\n  void extra;\n  return recordHistoryEntry(currentHistory, startDocument, nextDocument);"
    );
    expect(callers(files, "recordHistoryEntry")).toEqual(A3);
    expect(recorderAliases(files)).toEqual([TILT_ROW]);
  }, SLOW);
});
