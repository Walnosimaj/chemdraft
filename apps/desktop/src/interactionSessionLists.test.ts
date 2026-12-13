// @vitest-environment node
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  EXPECTED_DISARM_IDENTITY_CASES,
  EXPECTED_DISARM_MACHINES,
  EXPECTED_ESCAPE_ROLLBACK_SESSIONS,
  EXPECTED_FLUSH_BASE_SLOTS,
  EXPECTED_HANDLER_NAMES_SLOT,
  EXPECTED_HISTORY_HELD_GESTURES,
  EXPECTED_HISTORY_NON_REGISTRY_TERMS,
  EXPECTED_HISTORY_REGION_TERMS,
  EXPECTED_OBJECT_HOVER_KEEPERS,
  EXPECTED_TAB_NON_POINTER_RESETS,
  EXPECTED_HOVER_REHIT_BLOCKERS,
  EXPECTED_LOST_CAPTURE_CONDITIONS,
  EXPECTED_LOST_CAPTURE_HELD_GESTURES,
  EXPECTED_MECHANISM_HANDLE_WIRING,
  EXPECTED_MODIFIER_HINT_CHAIN,
  EXPECTED_PATH_DRAW_COMMIT_BASES,
  EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS,
  EXPECTED_SNAPSHOT_DRAGS,
  EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED,
  EXPECTED_TAB_CLEANUP_MACHINES,
  EXPECTED_TAB_DIRECT_CLEARS,
  EXPECTED_TAB_POINTER_SESSIONS,
  EXPECTED_TAB_ROLLBACK_CHAIN,
  EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED,
  EXPECTED_WRITE_BLOCKING_OTHER_TERMS,
  EXPECTED_WRITE_BLOCKING_SLOTS
} from "./interactionSessionLists.expected";
import { SESSION_FAMILY_MACHINE_REFS, SESSION_FAMILY_ORDER, SESSION_FAMILY_REFS, SESSION_FAMILY_TRAITS } from "./interaction/sessions/families";
import { createInteractionSessionRegistry } from "./interaction/sessions/sessionRegistry";
import { readMainWindowSources } from "./testSupport/mainWindowSources";

/**
 * The main window keeps a dozen hand-written lists of which gesture refs a rule covers. A ref left out
 * of one of them fails silently (a drag that survives an Undo, a rollback that skips a gesture, a
 * write that lands inside a held preview), so this file freezes every list as data
 * (interactionSessionLists.expected.ts) and compares each against what the source says today.
 *
 * EVERYTHING BELOW THE FIRST `describe` IS TEMPORARY SCAFFOLDING. The extractors read source text
 * because the lists exist only as handwritten source; stage 2 moves most of them into a registry and
 * compares the registry with the same frozen data. Each extractor says whether it is replaced, and by
 * which package, or kept because that code stays handwritten in the stage 2 design. The frozen data
 * file is never edited by stage 2.
 *
 * The extractors use the TypeScript parser's tree to locate each declaration once by name and read
 * its whole value as nodes. A missing, ambiguous, or malformed declaration gives
 * `<extractor>: missing closing`. Unconsumed content gives `<extractor>: trailing content`.
 * The joined source is parsed as TSX, so an angle-bracket type assertion or bare `<T>(...) =>`
 * arrow in a split-out .ts file will produce a syntax error with its diagnostic and line.
 *
 * This file freezes the declared lists, records, and conditions. For a list used in the callback
 * that declares it, the extractor checks that the callback consumes the whole list in the named form.
 * Uses outside the declaring callback fall outside this freeze and are covered by the behavior
 * suites named below today and by registry comparisons after stage 2.
 */

/** One cached, newline-normalized copy of the main window's source. */
const corpus = readMainWindowSources().replace(/\r\n?/g, "\n");

// ── Source reading helpers ─────────────────────────────────────────────────────────────────────────

const collapse = (text: string): string => text.trim().replace(/\s+/g, " ");
const trees = new Map<string, ts.SourceFile>();

function missing(label: string): never {
  throw new Error(`${label}: missing closing`);
}

function trailing(label: string): never {
  throw new Error(`${label}: trailing content`);
}

function parseDiagnostics(tree: ts.SourceFile): readonly ts.Diagnostic[] {
  const diagnostics = (tree as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (!Array.isArray(diagnostics)) throw new Error("The TypeScript parser did not expose parseDiagnostics");
  return diagnostics;
}

function sourceTree(text: string, label: string): ts.SourceFile {
  let tree = trees.get(text);
  if (!tree) {
    tree = ts.createSourceFile("interaction-sessions.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    trees.set(text, tree);
  }
  const first = parseDiagnostics(tree)[0];
  if (first) {
    if (text !== corpus) missing(label);
    const line = tree.getLineAndCharacterOfPosition(first.start ?? 0).line + 1;
    throw new Error(`Joined main-window source does not parse as TSX on line ${line}: ${ts.flattenDiagnosticMessageText(first.messageText, "\n")}`);
  }
  return tree;
}

// Report a broken joined source once when the suite loads, before any extractor runs.
sourceTree(corpus, "corpus");

function nodes<T extends ts.Node>(scope: ts.Node, kind: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  function visit(node: ts.Node) {
    if (kind(node)) found.push(node);
    ts.forEachChild(node, visit);
  }
  visit(scope);
  return found;
}

function unique<T>(matches: readonly T[], label: string): T {
  if (matches.length !== 1) missing(label);
  return matches[0]!;
}

function named(node: ts.Node | undefined, name: string): boolean {
  return !!node && ts.isIdentifier(node) && node.text === name;
}

// Only these local names already occur in more than one declaration in the joined source.
const repeatedLocals = new Set(["preview", "gesture", "current", "selectedIds"]);

const objectHandlers = new Set(["handleObjectPointerMove", "handleObjectPointerUp", "handleObjectPointerCancel",
  "handleObjectPointerLeave"]);
// Command bindings split out under commands/bindings/ destructure these from their context.
const commandContextNames = new Set(["isSnapshotSessionActive"]);
const bindingsByTree = new WeakMap<ts.SourceFile, Map<string, ts.Node[]>>();

function bindingIndex(tree: ts.SourceFile): Map<string, ts.Node[]> {
  const cached = bindingsByTree.get(tree);
  if (cached) return cached;
  const index = new Map<string, ts.Node[]>();
  function record(name: ts.BindingName, declaration: ts.Node) {
    if (ts.isIdentifier(name)) {
      const matches = index.get(name.text);
      if (matches) matches.push(declaration);
      else index.set(name.text, [declaration]);
    } else {
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) record(element.name, declaration);
      }
    }
  }
  // Most nodes in the joined source are expressions. Only named nodes can introduce these bindings.
  function visit(node: ts.Node) {
    if ("name" in node && node.name) {
      if (ts.isVariableDeclaration(node) || ts.isParameter(node)) record(node.name, node);
      else if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassLike(node) ||
          ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node) || ts.isImportEqualsDeclaration(node)) &&
          node.name && ts.isIdentifier(node.name)) record(node.name, node);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  bindingsByTree.set(tree, index);
  return index;
}

function within(node: ts.Node, scope: ts.Node): boolean {
  return node.pos >= scope.pos && node.end <= scope.end;
}

function variable(scope: ts.Node, name: string, label: string): ts.VariableDeclaration {
  const tree = scope.getSourceFile();
  const bindings = bindingIndex(tree).get(name) ?? [];
  let matches = bindings.filter(ts.isVariableDeclaration);
  // The canvas object view declares its own move, up, and cancel handlers, and split-out command
  // bindings their own context names: only the declaration in MainWindow() counts for these.
  const mainWindowOwned = objectHandlers.has(name) || commandContextNames.has(name);
  if (mainWindowOwned) {
    const owner = unique(nodes(tree, ts.isFunctionDeclaration).filter(fn => named(fn.name, "MainWindow")), label);
    scope = owner.body ?? missing(label);
  }
  if (repeatedLocals.has(name) || mainWindowOwned) matches = matches.filter(node => within(node, scope));
  const declaration = unique(matches, label);
  const owner = ts.findAncestor(declaration.parent, ts.isFunctionLike) ?? tree;
  if (bindings.some(binding => binding !== declaration && within(binding, owner))) missing(label);
  const declarationKind = name === "interaction" ? ts.NodeFlags.Let : ts.NodeFlags.Const;
  if (!within(declaration, scope) || !named(declaration.name, name) || !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & declarationKind)) missing(label);
  return declaration;
}

function value(declaration: ts.VariableDeclaration, label: string): ts.Expression {
  return declaration.initializer ?? missing(label);
}

// Shadowing has already been rejected by variable(). A property name or label can have the same
// spelling without referring to the binding. A shorthand property does read the binding.
function references(body: ts.Block, declaration: ts.VariableDeclaration): ts.Identifier[] {
  return nodes(body.parent, ts.isIdentifier).filter(id => {
    if (id === declaration.name || !named(declaration.name, id.text)) return false;
    const parent = id.parent;
    if (ts.isBindingElement(parent) && parent.propertyName === id) return false;
    if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
    if (ts.isQualifiedName(parent) && parent.right === id) return false;
    return !("name" in parent && parent.name === id) || ts.isShorthandPropertyAssignment(parent);
  });
}

function onlyUse(uses: ts.Identifier[], label: string): ts.Identifier {
  if (uses.length !== 1) trailing(label);
  return uses[0]!;
}

function iteratedList(body: ts.Block, name: string, label: string): ts.Expression {
  const declaration = variable(body, name, label);
  const use = onlyUse(references(body, declaration), label);
  if (!ts.isForOfStatement(use.parent) || use.parent.expression !== use) trailing(label);
  return value(declaration, label);
}

function modifierAssignment(tree: ts.SourceFile, label: string) {
  return unique(nodes(tree, ts.isBinaryExpression).filter(node =>
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && currentName(node.left) === "refreshModifierHintRef"), label);
}

function arrowBlock(node: ts.Node, label: string): ts.Block {
  if (!ts.isArrowFunction(node) || !ts.isBlock(node.body)) missing(label);
  return node.body;
}

function hook(tree: ts.SourceFile, name: string, callee: string, label: string): ts.CallExpression {
  const call = value(variable(tree, name, label), label);
  if (!ts.isCallExpression(call) || !named(call.expression, callee) || call.questionDotToken) missing(label);
  return call;
}

function hookArrow(tree: ts.SourceFile, name: string, callee: string, label: string, emptyDeps = false) {
  const call = hook(tree, name, callee, label);
  const [arrow, deps] = call.arguments;
  if (!arrow || !ts.isArrowFunction(arrow) || !deps || !ts.isArrayLiteralExpression(deps)) missing(label);
  if (call.arguments.length > 2 || (emptyDeps && deps.elements.length)) trailing(label);
  return arrow;
}

function callback(text: string, name: string, label: string): ts.Block {
  return arrowBlock(hookArrow(sourceTree(text, label), name, "useCallback", label), label);
}

function statementOf(node: ts.Node): ts.Statement {
  while (!ts.isStatement(node)) node = node.parent;
  return node;
}

function nextStatement(body: ts.Block, declaration: ts.VariableDeclaration, label: string): ts.Statement {
  const index = body.statements.indexOf(statementOf(declaration));
  if (index < 0) missing(label);
  return body.statements[index + 1] ?? missing(label);
}

/** Keep the original token spellings. A gap between parser tokens contains only whitespace or comments. */
function nodeText(node: ts.Node): string {
  const source = node.getSourceFile();
  const parts: string[] = [];
  let end = node.getStart(source);
  function visit(child: ts.Node) {
    if (ts.isJSDoc(child)) return;
    const children = child.getChildren(source);
    if (children.length) {
      children.forEach(visit);
    } else if (child.end > child.getStart(source)) {
      const start = child.getStart(source);
      if (start > end) parts.push(" ");
      parts.push(source.text.slice(start, child.end));
      end = child.end;
    }
  }
  visit(node);
  return collapse(parts.join(""));
}

function chain(expr: ts.Expression, operator: ts.BinaryOperator): ts.Expression[] {
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === operator) {
    return [...chain(expr.left, operator), ...chain(expr.right, operator)];
  }
  return [expr];
}

function refName(node: ts.Node, label: string): string {
  if (!ts.isIdentifier(node) || !node.text.endsWith("Ref")) trailing(label);
  return node.text;
}

function currentName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
      node.name.text === "current" && ts.isIdentifier(node.expression)) return node.expression.text;
}

function currentSlot(node: ts.Node, label: string): string {
  const name = currentName(node);
  return name?.endsWith("Ref") ? name : trailing(label);
}

function array(node: ts.Node, label: string): ts.ArrayLiteralExpression {
  if (!ts.isArrayLiteralExpression(node)) missing(label);
  return node;
}

function loopOverRef(loop: ts.ForOfStatement): boolean {
  const init = loop.initializer;
  return ts.isVariableDeclarationList(init) && !!(init.flags & ts.NodeFlags.Const) &&
    init.declarations.length === 1 && named(init.declarations[0]!.name, "ref");
}

function assignment(statement: ts.Statement): ts.BinaryExpression | undefined {
  if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) &&
      statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) return statement.expression;
}

function callNamed(node: ts.Node, name: string): node is ts.CallExpression {
  return ts.isCallExpression(node) && named(node.expression, name) && !node.questionDotToken;
}

/** The one `for (const ref of ...)` in `body` whose block is the single `ref.current = initialInteractionState()`. */
function machineResetLoopStatement(body: ts.Block, label: string): ts.ForOfStatement {
  const loops = nodes(body, ts.isForOfStatement).filter(loop => {
    if (!loopOverRef(loop) || !ts.isBlock(loop.statement)) return false;
    return loop.statement.statements.some(stmt => {
      const set = assignment(stmt);
      return set && currentName(set.left) === "ref" &&
        callNamed(set.right, "initialInteractionState") && set.right.arguments.length === 0;
    });
  });
  const loop = unique(loops, label);
  if (!ts.isBlock(loop.statement) || loop.statement.statements.length !== 1) trailing(label);
  return loop;
}

/** Mutate just the statement declaring the anchor, including the callback dependencies. */
function replaceOnce(text: string, anchor: string, oldText: string, newText: string): string {
  const tree = sourceTree(text, "mutation");
  const target = anchor.split(" = ")[0]!;
  const declaration = target === "refreshModifierHintRef.current" ? modifierAssignment(tree, "mutation")
    : variable(tree, target.slice("const ".length), "mutation");
  const stmt = statementOf(declaration);
  const from = stmt.getStart(tree);
  const scope = text.slice(from, stmt.end);
  expect(scope.split(oldText).length - 1, `occurrences of ${JSON.stringify(oldText)} in scope`).toBe(1);
  const mutated = text.slice(0, from) + scope.replace(oldText, () => newText) + text.slice(stmt.end);
  expect(mutated).not.toBe(text);
  return mutated;
}

/** Reject a duplicate, then sort: a set compared independent of order. */
function asSet(names: string[], label: string): string[] {
  if (new Set(names).size !== names.length) throw new Error(`${label}: duplicate set member`);
  return [...names].sort();
}

const swapped = <T>(list: readonly T[], a: number, b: number): T[] => {
  const copy = [...list];
  [copy[a], copy[b]] = [copy[b], copy[a]];
  return copy;
};

/** The message an extraction is rejected with. Fails the row when it is not rejected. */
function rejection(run: () => unknown): string {
  let message: string | undefined;
  try {
    run();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message, "the extraction must be rejected").toBeDefined();
  return message as string;
}

// ── Extractors ─────────────────────────────────────────────────────────────────────────────────────

function writePredicateTerms(text: string, label: string): ts.Expression[] {
  const arrow = hookArrow(sourceTree(text, label), "isSnapshotSessionActive", "useCallback", label, true);
  if (arrow.parameters.length || arrow.type?.kind !== ts.SyntaxKind.BooleanKeyword || ts.isBlock(arrow.body)) missing(label);
  return chain(arrow.body, ts.SyntaxKind.BarBarToken);
}

function writeSlot(term: ts.Expression) {
  if (!ts.isBinaryExpression(term) || term.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return;
  const name = currentName(term.left);
  if (!name?.endsWith("Ref")) return;
  if (term.right.kind === ts.SyntaxKind.NullKeyword) return { name, idle: "null" };
  if (named(term.right, "undefined")) return { name, idle: "undefined" };
}

/** A call `interactionSessions.<method>()`, or with exactly the one string literal `argument`. No `?.`. */
function registryCall(node: ts.Node, method: string, argument?: string): boolean {
  if (!ts.isCallExpression(node) || node.questionDotToken) return false;
  const callee = node.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken || !named(callee.expression, "interactionSessions") ||
      callee.name.text !== method) return false;
  if (argument === undefined) return node.arguments.length === 0;
  const [only] = node.arguments;
  return node.arguments.length === 1 && !!only && ts.isStringLiteral(only) && only.text === argument;
}

/**
 * The write predicate's terms, checked against the registry design: the one registry term stands
 * last, and the only hand-written slot is the bond draw, idle at `null`, first.
 */
function registryWritePredicate(text: string, label: string): void {
  const terms = writePredicateTerms(text, label);
  const registryTerms = terms.filter(term => registryCall(term, "blocksForeignWrites"));
  if (registryTerms.length !== 1 || terms.at(-1) !== registryTerms[0]) throw new Error(`${label}: registry term`);
  const slots = terms.filter(term => writeSlot(term));
  const first = writeSlot(terms[0]!);
  if (slots.length !== 1 || slots[0] !== terms[0] || first?.name !== "nativeBondDragRef" || first.idle !== "null") {
    throw new Error(`${label}: hand-written slot`);
  }
}

/** The refs that hold a family's slot; a hover guard may name none of them by hand. */
const familyRefNames: ReadonlySet<string> = new Set(Object.values(SESSION_FAMILY_REFS));

type RegistrySlots = Parameters<typeof createInteractionSessionRegistry>[0];
type RegistryMachines = Parameters<typeof createInteractionSessionRegistry>[1];

/**
 * A registry built over stubs from the main window's binding: one `{ current: null }` per family and
 * one per distinct machine name, shared by the keys naming it. `names` maps the objects a list returns
 * back to the refs the main window binds.
 */
function boundRegistry(text: string) {
  const label = "interactionSessions";
  const { slots, machines } = extract.registryBinding(text);
  const keys = Object.keys(slots);
  if (keys.length !== SESSION_FAMILY_ORDER.length || SESSION_FAMILY_ORDER.some(id => !(id in slots))) {
    throw new Error(`${label}: missing key`);
  }
  const bound = new Map<object, string>();
  const slotStubs: Record<string, { current: null }> = {};
  for (const id of SESSION_FAMILY_ORDER) {
    const stub = { current: null };
    bound.set(stub, slots[id]!);
    slotStubs[id] = stub;
  }
  const machineStubsByName = new Map<string, { current: null }>();
  const machineStubs: Record<string, { current: null }> = {};
  for (const [id, name] of Object.entries(machines)) {
    let stub = machineStubsByName.get(name);
    if (!stub) {
      stub = { current: null };
      machineStubsByName.set(name, stub);
      bound.set(stub, name);
    }
    machineStubs[id] = stub;
  }
  const registry = createInteractionSessionRegistry(
    slotStubs as unknown as RegistrySlots, machineStubs as unknown as RegistryMachines);
  const names = (list: readonly object[]): string[] => list.map(item => bound.get(item) ?? trailing(label));
  return { registry, names };
}

function blockerTerm(term: ts.Expression, label: string): string {
  if (ts.isPrefixUnaryExpression(term) && term.operator === ts.SyntaxKind.ExclamationToken) return nodeText(term.operand);
  if (ts.isBinaryExpression(term) && term.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      ts.isPropertyAccessExpression(term.left) && term.left.name.text === "size" && nodeText(term.right) === "0") {
    return `${nodeText(term.left)} > 0`;
  }
  return trailing(label);
}

function somePredicate(node: ts.Expression, label: string) {
  if (!ts.isCallExpression(node) || node.questionDotToken || !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken || node.expression.name.text !== "some") missing(label);
  const arrow = node.arguments[0];
  if (!arrow || !ts.isArrowFunction(arrow) || arrow.modifiers?.length || arrow.parameters.length !== 1 ||
      !named(arrow.parameters[0]!.name, "ref") || ts.isBlock(arrow.body)) missing(label);
  if (node.arguments.length !== 1) trailing(label);
  return { receiver: node.expression.expression, condition: arrow.body };
}

/**
 * The Undo / Redo guard (S2-06): the first `||` term of the `if` that refuses is
 * `interactionSessions.undoRedoIsBlockedBySession()` (the held gestures and the two dragging regions);
 * the terms after it are the call-site holds. Returns those call-site terms.
 */
function historyGuard(body: ts.Block, label: string) {
  const guards = body.statements.filter(ts.isIfStatement).filter(stmt =>
    chain(stmt.expression, ts.SyntaxKind.BarBarToken).some(term => registryCall(term, "undoRedoIsBlockedBySession")));
  const guard = unique(guards, label);
  if (!ts.isBlock(guard.thenStatement)) missing(label);
  const [held, ...callSite] = chain(guard.expression, ts.SyntaxKind.BarBarToken);
  if (!held || !registryCall(held, "undoRedoIsBlockedBySession")) missing(label);
  return { callSite };
}

function lostCaptureEffect(text: string, label: string) {
  const owner = variable(sourceTree(text, label), "endGestureOnLostCapture", label);
  const body = arrowBlock(value(owner, label), label);
  const declaration = variable(body, "heldElsewhere", label);
  const { receiver, condition } = somePredicate(value(declaration, label), label);
  if (!registryCall(receiver, "historyNavigationSlots")) missing(label);
  const use = onlyUse(references(body, declaration), label);
  const guard = body.statements.filter(ts.isIfStatement).find(stmt =>
    stmt.pos >= declaration.end && chain(stmt.expression, ts.SyntaxKind.BarBarToken)[0] === use);
  if (!guard) trailing(label);
  if (!ts.isReturnStatement(guard.thenStatement) || guard.thenStatement.expression) missing(label);
  return { guard, conjuncts: chain(condition, ts.SyntaxKind.AmpersandAmpersandToken) };
}

function identityCase(node: ts.BinaryExpression): string | undefined {
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken ||
      !ts.isIdentifier(node.left) || !ts.isIdentifier(node.right)) return;
  if (node.left.text === "ref") return node.right.text;
  if (node.right.text === "ref") return node.left.text;
}

// The source guard that selects the foreign-drag disarm loop.
const FOREIGN_DRAG_GUARD = "foreignDrags.length > 0 && drawingChanged";

function foreignDragLoop(body: ts.Block, label: string): ts.ForOfStatement {
  const declaration = variable(body, "foreignDrags", label);
  const uses = references(body, declaration);
  const iterated = onlyUse(uses.filter(id => ts.isForOfStatement(id.parent) && id.parent.expression === id), label);
  const loop = iterated.parent;
  if (!ts.isForOfStatement(loop) || !loopOverRef(loop)) missing(label);
  const guard = ts.findAncestor(loop.parent, ts.isIfStatement);
  if (!guard || !ts.isBlock(guard.thenStatement) || loop.parent !== guard.thenStatement ||
      collapse(guard.expression.getText()) !== FOREIGN_DRAG_GUARD) missing(label);
  const test = guard && chain(guard.expression, ts.SyntaxKind.AmpersandAmpersandToken)[0];
  for (const use of uses) {
    if (use === iterated) continue;
    const length = use.parent;
    if (!ts.isPropertyAccessExpression(length) || length.expression !== use || length.questionDotToken ||
        length.name.text !== "length" || !test || !ts.isBinaryExpression(test) || test.left !== length ||
        test.operatorToken.kind !== ts.SyntaxKind.GreaterThanToken || !ts.isNumericLiteral(test.right) ||
        test.right.text !== "0") trailing(label);
  }
  return loop;
}

/**
 * One extractor per frozen constant. Each takes text, so a row can hand it a mutated copy.
 */
const extract = {
  /**
   * The main window's one registry memo, `interactionSessions`: `useMemo` with empty dependencies over
   * `createInteractionSessionRegistry(slots, machines, binding)`, three object literals. The slot and
   * machine records as key → ref name, the binding as key → source text. A repeated key is rejected.
   */
  registryBinding(text: string): { slots: Record<string, string>; machines: Record<string, string>; binding: Record<string, string> } {
    const label = "interactionSessions";
    const arrow = hookArrow(sourceTree(text, label), "interactionSessions", "useMemo", label, true);
    const call = arrow.body;
    if (!callNamed(call, "createInteractionSessionRegistry")) missing(label);
    if (call.arguments.length !== 3 || !call.arguments.every(ts.isObjectLiteralExpression)) trailing(label);
    const [slots, machines, binding] = call.arguments.map(record => {
      const entries = new Map<string, ts.Expression>();
      for (const property of (record as ts.ObjectLiteralExpression).properties) {
        if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
          trailing(label);
        }
        const key = property.name.text;
        if (entries.has(key)) throw new Error(`${label}: duplicate key`);
        entries.set(key, property.initializer);
      }
      return entries;
    }) as [Map<string, ts.Expression>, Map<string, ts.Expression>, Map<string, ts.Expression>];
    const refs = (entries: Map<string, ts.Expression>) =>
      Object.fromEntries([...entries].map(([key, ref]) => [key, refName(ref, label)]));
    return {
      slots: refs(slots),
      machines: refs(machines),
      binding: Object.fromEntries([...binding].map(([key, expression]) => [key, nodeText(expression)]))
    };
  },

  /**
   * `snapshotDragRefs`, which must be `interactionSessions.snapshotDrags()` itself: the registry built
   * from the main window's binding, as the names of the refs it returns.
   */
  snapshotDrags(text: string): string[] {
    const label = "EXPECTED_SNAPSHOT_DRAGS";
    const init = value(variable(sourceTree(text, label), "snapshotDragRefs", label), label);
    if (!registryCall(init, "snapshotDrags")) missing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.snapshotDrags());
  },

  /**
   * The rollback order of `cancelDocumentTabSessions`: `const rollbackDocument` must be
   * `interactionSessions.firstRollbackDocument()`, guarded by the next statement
   * `if (rollbackDocument) { ... }`; the registry built from the main window's binding gives the
   * order, as the names of the refs its rollback list returns.
   */
  tabRollbackChain(text: string): string[] {
    const label = "EXPECTED_TAB_ROLLBACK_CHAIN";
    const body = callback(text, "cancelDocumentTabSessions", label);
    const rollbackDocument = variable(body, "rollbackDocument", label);
    // The flush base first (every preview back to before the earliest), then the registry's rollback order.
    const terms = chain(value(rollbackDocument, label), ts.SyntaxKind.QuestionQuestionToken);
    if (terms.length !== 2 || !registryCall(terms[0]!, "flushBaseDocument") ||
        !registryCall(terms[1]!, "firstRollbackDocument")) missing(label);
    const guard = nextStatement(body, rollbackDocument, label);
    if (!ts.isIfStatement(guard) || !named(guard.expression, "rollbackDocument") || !ts.isBlock(guard.thenStatement)) {
      missing(label);
    }
    const { registry, names } = boundRegistry(text);
    return names(registry.rollbackSlots());
  },

  /**
   * `pointerSessions` in `cancelDocumentTabSessions`, which must be `interactionSessions.pointerSlots()`
   * iterated once: the registry built from the main window's binding, as the names of the refs it returns.
   */
  tabPointerSessions(text: string): string[] {
    const label = "EXPECTED_TAB_POINTER_SESSIONS";
    const body = callback(text, "cancelDocumentTabSessions", label);
    const list = iteratedList(body, "pointerSessions", label);
    if (!registryCall(list, "pointerSlots")) missing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.pointerSlots());
  },

  /**
   * The slots `cancelDocumentTabSessions` sends back to their idle value in one loop over
   * `interactionSessions.families()` (S2-06), as the names of the refs of the families without a pointer.
   * The loop's statement must be exactly the one that resets a non-pointer family to its idle value.
   * MainWindow.tabs.dom.test.tsx covers the related tab cleanup.
   */
  tabNonPointerResets(text: string): string[] {
    const label = "EXPECTED_TAB_NON_POINTER_RESETS";
    const body = callback(text, "cancelDocumentTabSessions", label);
    const loop = unique(nodes(body, ts.isForOfStatement).filter(each => registryCall(each.expression, "families")), label);
    const [only, ...extra] = ts.isBlock(loop.statement) ? loop.statement.statements : [loop.statement];
    if (!only || extra.length || collapse(only.getText()) !== TAB_NON_POINTER_RESET) trailing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.families().filter(family => !family.traits.pointer).map(family => family.slot));
  },

  /**
   * The ten families whose active gesture keeps an object's hover in `handleObjectPointerLeave` (S2-06):
   * its `if` must be `interactionSessions.keepsObjectHover(objectId)` and a bare `return`, and the registry
   * built from the main window's binding gives the families.
   */
  objectHoverKeepers(text: string): string[] {
    const label = "EXPECTED_OBJECT_HOVER_KEEPERS";
    const body = callback(text, "handleObjectPointerLeave", label);
    const guards = body.statements.filter(ts.isIfStatement).filter(stmt =>
      ts.isCallExpression(stmt.expression) && ts.isPropertyAccessExpression(stmt.expression.expression) &&
      named(stmt.expression.expression.expression, "interactionSessions") &&
      stmt.expression.expression.name.text === "keepsObjectHover");
    const guard = unique(guards, label);
    const call = guard.expression as ts.CallExpression;
    const [only] = call.arguments;
    if (call.questionDotToken || call.arguments.length !== 1 || !only || !named(only, "objectId")) trailing(label);
    if (!ts.isReturnStatement(guard.thenStatement) || guard.thenStatement.expression) missing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.families().filter(family => family.traits.keepsObjectHover).map(family => family.slot));
  },

  /**
   * The interaction machines `cancelDocumentTabSessions` resets, as a set: its reset loop must iterate
   * `interactionSessions.machines("tab-cleanup")`, and the registry built from the main window's binding
   * gives the machines. The installer's four resets and corner-radius readout clear stay handwritten
   * (`disarmMachines`, `disarmIdentityCases`). MainWindow.tabs.dom.test.tsx covers the related tab cleanup.
   */
  tabCleanupMachines(text: string): string[] {
    const label = "EXPECTED_TAB_CLEANUP_MACHINES";
    const loop = machineResetLoopStatement(callback(text, "cancelDocumentTabSessions", label), label);
    if (!registryCall(loop.expression, "machines", "tab-cleanup")) missing(label);
    const { registry, names } = boundRegistry(text);
    return asSet(names(registry.machines("tab-cleanup")), label);
  },

  /**
   * The four machines a disarm resets in `installDocumentHistory`, as a set (S2-06): its reset loop must
   * iterate `interactionSessions.machines("disarm")`, and the registry built from the main window's binding
   * gives the machines.
   * MainWindow.hoverRehit.dom.test.tsx covers the disarm and the hover that follows it.
   */
  disarmMachines(text: string): string[] {
    const label = "EXPECTED_DISARM_MACHINES";
    const loop = machineResetLoopStatement(callback(text, "installDocumentHistory", label), label);
    if (!registryCall(loop.expression, "machines", "disarm")) missing(label);
    const { registry, names } = boundRegistry(text);
    return asSet(names(registry.machines("disarm")), label);
  },

  /**
   * The refs `installDocumentHistory` treats by identity while disarming (`ref === <name>`).
   * Besides the for-of operand, the only use of foreignDrags is the enclosing guard's
   * `foreignDrags.length > 0` test.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design, and its source assertions stay
   * for the corner-radius readout clear. MainWindow.hoverRehit.dom.test.tsx covers the disarm;
   * freehandArt.dom.test.ts covers the freehand identity case.
   */
  disarmIdentityCases(text: string): string[] {
    const label = "EXPECTED_DISARM_IDENTITY_CASES";
    const body = callback(text, "installDocumentHistory", label);
    const loop = foreignDragLoop(body, label);
    const branches = nodes(loop.statement, ts.isIfStatement).filter(stmt =>
      ts.isBinaryExpression(stmt.expression) && identityCase(stmt.expression) === "graphicCornerRadiusDragRef");
    unique(branches.flatMap(stmt => ts.isBlock(stmt.thenStatement) ? stmt.thenStatement.statements.filter(action =>
      ts.isExpressionStatement(action) && callNamed(action.expression, "setGraphicCornerRadiusReadout") &&
      action.expression.arguments.length === 1 && named(action.expression.arguments[0], "undefined")) : []), label);
    return nodes(loop.statement, ts.isBinaryExpression).flatMap(node => identityCase(node) ?? []);
  },

  /**
   * The slots the write predicate blocks on, in order: the predicate must end in the one registry term
   * `interactionSessions.blocksForeignWrites()` beside the hand-written bond draw, and the list is the
   * registry's `foreignWriteBlockingSlots()` built from the main window's binding.
   */
  writeBlockingSlots(text: string): string[] {
    const label = "EXPECTED_WRITE_BLOCKING_SLOTS";
    registryWritePredicate(text, label);
    const { registry, names } = boundRegistry(text);
    return names(registry.foreignWriteBlockingSlots());
  },

  /**
   * The write-blocking slots whose idle value is `undefined` rather than `null`: the registry's
   * `foreignWriteBlockingIdleUndefinedSlots()`, after the same predicate check as `writeBlockingSlots`.
   */
  writeBlockingIdleUndefined(text: string): string[] {
    const label = "EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED";
    registryWritePredicate(text, label);
    const { registry, names } = boundRegistry(text);
    return names(registry.foreignWriteBlockingIdleUndefinedSlots());
  },

  /**
   * The terms of the write predicate that are not a slot test. The page-fit term may stand only
   * directly after the bond-draw term, which is where the registry cannot place it. The registry term
   * `interactionSessions.blocksForeignWrites()` is not counted here.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design. S2-02 keeps this source
   * assertion beside its registry comparison. No behavior suite is named.
   */
  writeBlockingOtherTerms(text: string): string[] {
    const label = "EXPECTED_WRITE_BLOCKING_OTHER_TERMS";
    const terms = writePredicateTerms(text, label);
    const first = writeSlot(terms[0]!);
    return terms.flatMap((term, index) => {
      if (writeSlot(term) || registryCall(term, "blocksForeignWrites")) return [];
      const pageFit = ts.isBinaryExpression(term) && term.operatorToken.kind === ts.SyntaxKind.GreaterThanToken &&
        currentName(term.left) === "pageFitPendingRef" && ts.isNumericLiteral(term.right) && term.right.text === "0";
      if (pageFit && !(index === 1 && first?.name === "nativeBondDragRef" && first.idle === "null")) {
        throw new Error(`${label}: page-fit position`);
      }
      return [nodeText(term)];
    });
  },

  /**
   * The conditions that stop a hover re-hit, as a registry comparison (S2-04): `canRehit` (its `&&` of
   * negations, directly before `const rehit`) and the first guard of
   * `rederiveNativeCanvasHoverFromLastPointer` (its `||` of conditions, then a bare `return;`) must each
   * end in the one registry term `interactionSessions.holdsHover()` (negated in `canRehit`) and name no
   * family's slot by hand. The other terms are the call-site terms; `hoverFamilies` is the registry's
   * `hoverOnlySlots()`, built from the main window's binding, each as `<ref>.current`.
   * MainWindow.hoverRehit.dom.test.tsx covers hover.
   */
  hoverRehitBlockers(text: string): { canRehit: string[]; rederive: string[]; hoverFamilies: string[] } {
    const label = "EXPECTED_HOVER_REHIT_BLOCKERS";
    const owner = variable(sourceTree(text, label), "invokeCanvasKeyCommand", label);
    const body = arrowBlock(value(owner, label), label);
    const declaration = variable(body, "canRehit", label);
    const arrow = value(declaration, label);
    const rehit = variable(body, "rehit", label);
    if (!ts.isArrowFunction(arrow) || arrow.parameters.length || ts.isBlock(arrow.body) ||
        nextStatement(body, declaration, label) !== statementOf(rehit)) missing(label);
    const guard = callback(text, "rederiveNativeCanvasHoverFromLastPointer", label).statements[0];
    if (!guard || !ts.isIfStatement(guard) || !ts.isReturnStatement(guard.thenStatement) || guard.thenStatement.expression) missing(label);
    const callSiteTerms = (terms: ts.Expression[], isRegistryTerm: (term: ts.Expression) => boolean): ts.Expression[] => {
      const registryTerms = terms.filter(isRegistryTerm);
      if (registryTerms.length !== 1 || terms.at(-1) !== registryTerms[0]) throw new Error(`${label}: registry term`);
      const others = terms.slice(0, -1);
      if (others.some(term => nodes(term, ts.isPropertyAccessExpression).some(access => {
        const name = currentName(access);
        return name !== undefined && familyRefNames.has(name);
      }))) throw new Error(`${label}: hand-written slot`);
      return others;
    };
    const canRehit = callSiteTerms(chain(arrow.body, ts.SyntaxKind.AmpersandAmpersandToken), term =>
      ts.isPrefixUnaryExpression(term) && term.operator === ts.SyntaxKind.ExclamationToken && registryCall(term.operand, "holdsHover"));
    const rederive = callSiteTerms(chain(guard.expression, ts.SyntaxKind.BarBarToken), term => registryCall(term, "holdsHover"));
    const { registry, names } = boundRegistry(text);
    return {
      canRehit: canRehit.map(term => blockerTerm(term, label)),
      rederive: rederive.map(nodeText),
      hoverFamilies: names(registry.hoverOnlySlots()).map(name => `${name}.current`)
    };
  },

  /**
   * The `sessions` list of `cancelSelectionPointerGesture`, as `[ref, label]` pairs.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design. graphicPathEdit.dom.test.ts covers
   * Escape and lost capture; MainWindow.dragTransform.dom.test.ts covers Escape.
   */
  escapeRollbackSessions(text: string): [string, string][] {
    const label = "EXPECTED_ESCAPE_ROLLBACK_SESSIONS";
    const body = callback(text, "cancelSelectionPointerGesture", label);
    const list = iteratedList(body, "sessions", label);
    if (!ts.isAsExpression(list) || nodeText(list.type) !== "const") missing(label);
    return array(list.expression, label).elements.map(pair => {
      if (!ts.isArrayLiteralExpression(pair) || pair.elements.length !== 2) trailing(label);
      const [ref, name] = pair.elements;
      if (!ref || !name || !ts.isStringLiteral(name)) trailing(label);
      return [refName(ref, label), name.text];
    });
  },

  /**
   * The `if` / `else if` chain between `let interaction...` and `const selectedIds =`, as
   * `[condition, interaction]` pairs: the contents of each outer pair of parentheses, trimmed, with
   * white-space runs collapsed to one space. First match wins, so order and value are behavior.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design. modifierHints.test.ts covers
   * the hint labels, not which interaction a held gesture selects.
   */
  modifierHintChain(text: string): [string, string][] {
    const label = "EXPECTED_MODIFIER_HINT_CHAIN";
    const set = modifierAssignment(sourceTree(text, label), label);
    const body = arrowBlock(set.right, label);
    const start = variable(body, "interaction", label);
    const initial = value(start, label);
    if (!ts.isStringLiteral(initial) || initial.text !== "idle" || !start.type ||
        nodeText(start.type) !== "ModifierHintInteraction") missing(label);
    const end = variable(body, "selectedIds", label);
    const first = nextStatement(body, start, label);
    if (body.statements[body.statements.indexOf(first) + 1] !== statementOf(end)) trailing(label);
    const pairs: [string, string][] = [];
    let branch: ts.Statement | undefined = first;
    while (branch) {
      if (!ts.isIfStatement(branch)) trailing(label);
      const action = assignment(branch.thenStatement);
      if (!action || !named(action.left, "interaction") || !ts.isStringLiteral(action.right)) missing(label);
      pairs.push([nodeText(branch.expression), action.right.text]);
      branch = branch.elseStatement;
    }
    return pairs;
  },

  /**
   * `documentForFlush` must be the expression `documentWithPrivateDrafts(interactionSessions.flushBaseDocument(),
   * onDroppedDraft) ?? liveDocumentForFlush(onDroppedDraft)`, naming no slot by hand and no precedence rule; the
   * registry built from the main window's binding gives its preview sources, as the names of the refs it returns.
   * (R-HD-03a round 4: an open table or repeat-label draft is written onto the flush base, so the base term is
   * wrapped in `documentWithPrivateDrafts`.)
   */
  flushBaseSlots(text: string): string[] {
    const label = "EXPECTED_FLUSH_BASE_SLOTS";
    const arrow = hookArrow(sourceTree(text, label), "documentForFlush", "useCallback", label);
    if (ts.isBlock(arrow.body)) missing(label);
    const terms = chain(arrow.body, ts.SyntaxKind.QuestionQuestionToken);
    if (terms.length !== 2) trailing(label);
    const [base, live] = terms as [ts.Expression, ts.Expression];
    if (!callNamed(base, "documentWithPrivateDrafts") || base.arguments.length !== 2 ||
        !registryCall(base.arguments[0]!, "flushBaseDocument") || !named(base.arguments[1]!, "onDroppedDraft")) missing(label);
    if (!callNamed(live, "liveDocumentForFlush") || live.arguments.length !== 1 ||
        !named(live.arguments[0]!, "onDroppedDraft")) missing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.flushBaseSlots());
  },

  /**
   * The initializer of `const current` in `lockCommittedQuit` must be
   * `interactionSessions.quitUnsavedBaselineDocument() ?? documentRef.current`; the registry built from
   * the main window's binding gives the order, as the names of the refs its quit list returns.
   */
  quitUnsavedBaselineSlots(text: string): string[] {
    const label = "EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS";
    const body = callback(text, "lockCommittedQuit", label);
    const terms = chain(value(variable(body, "current", label), label), ts.SyntaxKind.QuestionQuestionToken);
    if (terms.length !== 2 || !registryCall(terms[0]!, "quitUnsavedBaselineDocument")) missing(label);
    if (currentName(terms[1]!) !== "documentRef") trailing(label);
    const { registry, names } = boundRegistry(text);
    return names(registry.quitUnsavedBaselineSlots());
  },

  /**
   * The refs that capture a start document (the pointerCancelCoverage scan: a `*State` type with a
   * `startDocument` field, held in a `useRef<...State | null>`) minus the snapshot drags. The one left
   * is the path draw, which has no pointerId, so a disarm could not release it.
   * This reads the whole joined source's syntax tree to reproduce pointerCancelCoverage: a type alias
   * without type parameters named `*State` whose type literal has, among its own members (not nested
   * ones), a property signature named `startDocument` (an identifier or a string literal), and a
   * `const *Ref = useRef<ThatState | null>(...)` declaration, in source order.
   * Scaffolding, kept: no registry value says which slot types carry a start document;
   * F-path-draw-after-undo replaces it with its path-after-Undo behavior test.
   */
  snapshotSlotsNotDisarmed(text: string): string[] {
    const tree = sourceTree(text, "EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED");
    const withStartDocument = new Set(nodes(tree, ts.isTypeAliasDeclaration)
      .filter(alias => !alias.typeParameters && alias.name.text.endsWith("State") && ts.isTypeLiteralNode(alias.type) &&
        alias.type.members.some(member => ts.isPropertySignature(member) &&
          (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) && member.name.text === "startDocument"))
      .map(alias => alias.name.text));
    const isNull = (type: ts.TypeNode) => type.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword);
    const refs = nodes(tree, ts.isVariableDeclaration).flatMap(declaration => {
      const list = declaration.parent;
      const init = declaration.initializer;
      if (!ts.isIdentifier(declaration.name) || !declaration.name.text.endsWith("Ref") ||
          !ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const) ||
          !init || !callNamed(init, "useRef") || init.typeArguments?.length !== 1) return [];
      const union = init.typeArguments[0]!;
      if (!ts.isUnionTypeNode(union) || union.types.length !== 2) return [];
      const [state, idle] = union.types as unknown as [ts.TypeNode, ts.TypeNode];
      return ts.isTypeReferenceNode(state) && ts.isIdentifier(state.typeName) && !state.typeArguments &&
        withStartDocument.has(state.typeName.text) && isNull(idle) ? [declaration.name.text] : [];
    });
    const drags = extract.snapshotDrags(text);
    return refs.filter(ref => !drags.includes(ref));
  },

  /**
   * The first argument of the one call to each path constructor in `finishNativePathArtDraw`.
   * Scaffolding: replaced by F-path-draw-after-undo with its path-after-Undo behavior test. The ordinary
   * commits are covered by penArt.dom.test.ts and polylineArt.dom.test.ts.
   */
  pathDrawCommitBases(text: string): string[] {
    const label = "EXPECTED_PATH_DRAW_COMMIT_BASES";
    const body = callback(text, "finishNativePathArtDraw", label);
    const calls = nodes(body, ts.isCallExpression);
    return ["nativeBezierPathDocument", "nativePolylinePathDocument"].map(name => {
      const call = unique(calls.filter(node => named(node.expression, name)), label);
      return nodeText(call.arguments[0] ?? missing(label));
    });
  },

  /**
   * The `onMechanismHandlePointer*` fields of the balanced `objectViewHandlers` object, keyed by their
   * suffix. Exactly Down, Move, Up, and Cancel: a duplicate, another suffix, or a missing one is rejected.
   * Scaffolding: replaced by F-arrow-edit-cancel with its pointer-cancel behavior test.
   * graphicPathEdit.dom.test.ts covers Escape and lost capture, not this defect.
   */
  mechanismHandleWiring(text: string): Record<string, string> {
    const label = "EXPECTED_MECHANISM_HANDLE_WIRING";
    const call = hook(sourceTree(text, label), "objectViewHandlers", "useStableCallbacks", label);
    const record = call.arguments[0];
    if (!record || !ts.isObjectLiteralExpression(record)) missing(label);
    if (call.arguments.length !== 1) trailing(label);
    const prefix = "onMechanismHandlePointer";
    const seen = new Set<string>();
    const wiring = new Map<string, ts.Expression>();
    for (const field of record.properties) {
      if (!(ts.isPropertyAssignment(field) || ts.isShorthandPropertyAssignment(field)) ||
          !(ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))) throw new Error(`${label}: unexpected key`);
      const key = field.name.text;
      if (seen.has(key)) throw new Error(`${label}: duplicate key`);
      seen.add(key);
      if (key.startsWith(prefix)) {
        const handler = ts.isShorthandPropertyAssignment(field) ? field.name : field.initializer;
        wiring.set(key.slice(prefix.length), handler);
      }
    }
    const suffixes = ["Down", "Move", "Up", "Cancel"];
    if ([...wiring.keys()].some(key => !suffixes.includes(key))) throw new Error(`${label}: unexpected key`);
    if (suffixes.some(key => !wiring.has(key))) throw new Error(`${label}: missing key`);
    return Object.fromEntries([...wiring].map(([key, handler]) => {
      if (!ts.isIdentifier(handler)) trailing(label);
      return [key, handler.text];
    }));
  },

  /**
   * Whether each of the six page and object Move, Up, and Cancel handler bodies directly names a slot.
   * That is all `named` means; it says nothing about what a dispatch does. All six bodies are found
   * before any is read.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design. freehandArt.dom.test.ts and
   * c00UndoLabels.dom.test.ts cover dispatch and cancel behavior, not direct names.
   */
  handlerNamesSlot(text: string): { handler: string; slot: string; named: boolean }[] {
    const label = "EXPECTED_HANDLER_NAMES_SLOT";
    const handlers = ["handlePagePointerMove", "handlePagePointerUp", "handlePagePointerCancel",
      "handleObjectPointerMove", "handleObjectPointerUp", "handleObjectPointerCancel"];
    const bodies = handlers.map(handler => callback(text, handler, label));
    const names = bodies.map(body => new Set(nodes(body, ts.isIdentifier).map(id => id.text)));
    return ["nativeBondDragRef", "freehandArtDragRef"].flatMap(slot =>
      handlers.map((handler, index) => ({ handler, slot, named: names[index]!.has(slot) })));
  },

  /**
   * `heldGestures` in `restoreDocumentHistory`, as a registry comparison (S2-04): it must be
   * `interactionSessions.historyNavigationSlots()`, and the registry built from the main window's
   * binding gives the list, as the names of the refs it returns.
   */
  historyHeldGestures(text: string): string[] {
    const label = "EXPECTED_HISTORY_HELD_GESTURES";
    historyGuard(callback(text, "restoreDocumentHistory", label), label);
    const { registry, names } = boundRegistry(text);
    return names(registry.historyNavigationSlots());
  },

  /**
   * The dragging-region terms of the Undo / Redo guard, which the registry derives (S2-06), then the
   * call-site holds that follow `undoRedoIsBlockedBySession()` in the `if`. graphicPathEdit.dom.test.ts
   * covers a marquee or lasso held through Undo.
   */
  historyRegionTerms(text: string): string[] {
    const label = "EXPECTED_HISTORY_REGION_TERMS";
    const body = callback(text, "restoreDocumentHistory", label);
    const { callSite } = historyGuard(body, label);
    // The registry gives the dragging-region terms: the families that hold Undo / Redo only while dragging.
    const regions = SESSION_FAMILY_ORDER.filter(id => SESSION_FAMILY_TRAITS[id].historyNavigationWhenDragging)
      .map(id => `${SESSION_FAMILY_REFS[id]}.current?.dragging`);
    return [...regions, ...callSite.map(nodeText)];
  },

  /**
   * `heldElsewhere` in the lost-capture effect, as a registry comparison (S2-04): its `.some` must read
   * `interactionSessions.historyNavigationSlots()`, and the registry built from the main window's
   * binding gives the list. The other-pointer and still-captured conditions stay call-site terms
   * (see `lostCaptureConditions`).
   */
  lostCaptureHeldGestures(text: string): string[] {
    const label = "EXPECTED_LOST_CAPTURE_HELD_GESTURES";
    lostCaptureEffect(text, label);
    const { registry, names } = boundRegistry(text);
    return names(registry.historyNavigationSlots());
  },

  /**
   * What lets a lost capture proceed: the top-level `&&` terms of the `.some(ref => ...)` body, and the
   * two `||` terms after `heldElsewhere` in its `if`, trimmed, collapsed, outer parentheses removed.
   * Scaffolding, kept: this code stays handwritten in the stage 2 design. c00UndoLabels.dom.test.ts and
   * graphicPathEdit.dom.test.ts cover the other-pointer and still-captured conditions;
   * MainWindow.spin3d.dom.test.tsx covers the two Spin conditions. Kept when the 20-slot comparison moves
   * to the registry.
   */
  lostCaptureConditions(text: string): { heldElsewhereConjuncts: string[]; spinRotation: string; queuedSpinPress: string } {
    const label = "EXPECTED_LOST_CAPTURE_CONDITIONS";
    const { guard, conjuncts } = lostCaptureEffect(text, label);
    const [, spin, press, ...extra] = chain(guard.expression, ts.SyntaxKind.BarBarToken);
    if (!spin || !press || extra.length || !ts.isParenthesizedExpression(spin) || !ts.isParenthesizedExpression(press)) trailing(label);
    return {
      heldElsewhereConjuncts: conjuncts.map(nodeText),
      spinRotation: nodeText(spin.expression),
      queuedSpinPress: nodeText(press.expression)
    };
  }
};

/**
 * EXPECTED_HOVER_REHIT_BLOCKERS split as sessionRegistry.test.ts splits it: a family term names a
 * family's ref (`<ref>.current`); the other four are the call-site terms both guards keep.
 */
const isHoverFamilyTerm = (term: string): boolean =>
  term.endsWith(".current") && familyRefNames.has(term.slice(0, -".current".length));
const HOVER_FAMILY_TERMS: readonly string[] = EXPECTED_HOVER_REHIT_BLOCKERS.filter(isHoverFamilyTerm);
const HOVER_CALL_SITE_TERMS: string[] = EXPECTED_HOVER_REHIT_BLOCKERS.filter(term => !isHoverFamilyTerm(term));
/** The loop `cancelDocumentTabSessions` resets the non-pointer slots with, collapsed. */
const TAB_NON_POINTER_RESET =
  "if (!family.traits.pointer) family.slot.current = family.traits.idle === \"undefined\" ? undefined : null;";
const HISTORY_GUARD_REGION_TERMS: readonly string[] = [
  ...EXPECTED_HISTORY_REGION_TERMS,
  ...EXPECTED_HISTORY_NON_REGISTRY_TERMS
];

// ── Frozen lists ───────────────────────────────────────────────────────────────────────────────────

describe("interaction session lists", () => {
  it("snapshotDragRefs is the fifteen snapshot drags", () => {
    expect(extract.snapshotDrags(corpus)).toEqual([...EXPECTED_SNAPSHOT_DRAGS]);
  });

  it("the main window binds every family's slot and machine once", () => {
    const binding = extract.registryBinding(corpus);
    expect(binding.slots).toEqual(SESSION_FAMILY_REFS);
    expect(binding.machines).toEqual(SESSION_FAMILY_MACHINE_REFS);
    expect(binding.binding).toEqual({
      documentKey: "() => activeDocumentTabIdRef.current",
      ownerAtGestureStart: "pointerId => pointerCaptureOwnersRef.current.get(pointerId)"
    });
  });

  it("the tab rollback chain tries the four previews, then the snapshot drags", () => {
    expect(extract.tabRollbackChain(corpus)).toEqual([...EXPECTED_TAB_ROLLBACK_CHAIN]);
  });

  it("the tab cleanup releases and clears every pointer session", () => {
    expect(extract.tabPointerSessions(corpus)).toEqual([...EXPECTED_TAB_POINTER_SESSIONS]);
  });

  it("the tab cleanup resets every slot without a pointer, the path draw among them", () => {
    expect(extract.tabNonPointerResets(corpus)).toEqual([...EXPECTED_TAB_NON_POINTER_RESETS]);
    for (const name of EXPECTED_TAB_DIRECT_CLEARS) expect(EXPECTED_TAB_NON_POINTER_RESETS).toContain(name);
  });

  it("a pointer leaving an object keeps its hover for ten gesture families", () => {
    expect(extract.objectHoverKeepers(corpus)).toEqual([...EXPECTED_OBJECT_HOVER_KEEPERS]);
  });

  it("the tab cleanup resets the seven interaction machines", () => {
    expect(extract.tabCleanupMachines(corpus)).toEqual(asSet([...EXPECTED_TAB_CLEANUP_MACHINES], "EXPECTED_TAB_CLEANUP_MACHINES"));
  });

  it("a disarm resets the four transform machines", () => {
    expect(extract.disarmMachines(corpus)).toEqual(asSet([...EXPECTED_DISARM_MACHINES], "EXPECTED_DISARM_MACHINES"));
    const { registry, names } = boundRegistry(corpus);
    expect(asSet(names(registry.machines("disarm")), "EXPECTED_DISARM_MACHINES"))
      .toEqual(asSet([...EXPECTED_DISARM_MACHINES], "EXPECTED_DISARM_MACHINES"));
  });

  it("a disarm treats the freehand stroke and the corner-radius drag by identity", () => {
    expect(extract.disarmIdentityCases(corpus)).toEqual([...EXPECTED_DISARM_IDENTITY_CASES]);
  });

  it("the write predicate blocks on the 24 slots, in source order", () => {
    expect(extract.writeBlockingSlots(corpus)).toEqual([...EXPECTED_WRITE_BLOCKING_SLOTS]);
  });

  it("three write-blocking slots are idle at undefined", () => {
    expect(extract.writeBlockingIdleUndefined(corpus)).toEqual([...EXPECTED_WRITE_BLOCKING_IDLE_UNDEFINED]);
  });

  it("the write predicate's one other term is page-fit, directly after the bond draw", () => {
    expect(extract.writeBlockingOtherTerms(corpus)).toEqual([...EXPECTED_WRITE_BLOCKING_OTHER_TERMS]);
  });

  it("both hover re-hit guards block on the same eight conditions", () => {
    const blockers = extract.hoverRehitBlockers(corpus);
    expect(blockers.canRehit).toEqual(HOVER_CALL_SITE_TERMS);
    expect(blockers.rederive).toEqual(HOVER_CALL_SITE_TERMS);
    expect(asSet(blockers.hoverFamilies, "hover families")).toEqual(asSet([...HOVER_FAMILY_TERMS], "hover families"));
  });

  it("Escape rolls back eleven sessions, each with its label", () => {
    expect(extract.escapeRollbackSessions(corpus)).toEqual(EXPECTED_ESCAPE_ROLLBACK_SESSIONS);
  });

  it("the modifier hint chain picks each interaction in first-match order", () => {
    expect(extract.modifierHintChain(corpus)).toEqual(EXPECTED_MODIFIER_HINT_CHAIN);
  });

  it("Undo and Redo refuse while any of twenty gestures is held", () => {
    expect(extract.historyHeldGestures(corpus)).toEqual([...EXPECTED_HISTORY_HELD_GESTURES]);
  });

  it("Undo and Redo also refuse for drag regions, a table-column hold, and Spin 3D rotation", () => {
    // R-HD-03b fix: the two non-registry holds are part of the history guard.
    expect(extract.historyRegionTerms(corpus)).toEqual([...HISTORY_GUARD_REGION_TERMS]);
  });

  it("a lost capture defers to any of twenty gestures held on another pointer, and to the two Spin holds", () => {
    expect(extract.lostCaptureHeldGestures(corpus)).toEqual([...EXPECTED_LOST_CAPTURE_HELD_GESTURES]);
    // Lost capture states its own pointer and capture tests; it does not reuse the Undo / Redo predicate.
    expect(extract.lostCaptureConditions(corpus)).toEqual(EXPECTED_LOST_CAPTURE_CONDITIONS);
  });

  describe("polyline finish preserves an Undo made during the draw (R-HD-03b)", () => {
    // R-HD-03b fix: both path kinds commit onto the live document; pathArtDrawRef stays outside snapshotDrags.
    it("snapshot slots not disarmed", () => {
      expect(extract.snapshotSlotsNotDisarmed(corpus)).toEqual([...EXPECTED_SNAPSHOT_SLOTS_NOT_DISARMED]);
    });

    it("path draw commit bases", () => {
      expect(extract.pathDrawCommitBases(corpus)).toEqual([...EXPECTED_PATH_DRAW_COMMIT_BASES]);
    });
  });

  describe("Save, session flush, and quit write a held gesture's start document (F-save-during-preview)", () => {
    // The behavior is pinned by MainWindow.sessionSave, sessionSaveFamilies and sessionFlush; these rows
    // keep the one source of truth: the registry, with no slot named by hand.
    it("flush document selection", () => {
      expect(extract.flushBaseSlots(corpus)).toEqual([...EXPECTED_FLUSH_BASE_SLOTS]);
      // No per-family precedence: a press that previews nothing never registers (sessionRegistry.test.ts).
      expect(corpus).not.toContain("flushSlotNotPreviewing");
    });

    it("quit unsaved-comparison baseline", () => {
      expect(extract.quitUnsavedBaselineSlots(corpus)).toEqual([...EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS]);
    });
  });

  describe("mechanism-handle pointer cancel restores the preview (R-HD-03b)", () => {
    // R-HD-03b fix: Cancel uses the rollback handler rather than the release handler Up uses.
    it("wires Cancel to cancelMechanismHandleDrag", () => {
      expect(extract.mechanismHandleWiring(corpus)).toEqual(EXPECTED_MECHANISM_HANDLE_WIRING);
    });
  });

  describe("bond page move and cancel omit direct bond handling, defect, pinned", () => {
    // No 1.2.5 package flips this; a later fix brings its own failing behavior test and edits the pin.
    it("names the bond drag in page up and object move, up, and not elsewhere", () => {
      const rows = (list: readonly { handler: string; slot: string; named: boolean }[]) =>
        list.filter(row => row.slot === "nativeBondDragRef");
      expect(rows(extract.handlerNamesSlot(corpus))).toEqual(rows(EXPECTED_HANDLER_NAMES_SLOT));
    });
  });

  describe("object-started freehand moves stop before the page handler, defect, pinned", () => {
    // No 1.2.5 package flips this; a later fix brings its own failing behavior test and edits the pin.
    it("names the freehand drag in the three page handlers and none of the object handlers", () => {
      const rows = (list: readonly { handler: string; slot: string; named: boolean }[]) =>
        list.filter(row => row.slot === "freehandArtDragRef");
      expect(rows(extract.handlerNamesSlot(corpus))).toEqual(rows(EXPECTED_HANDLER_NAMES_SLOT));
    });
  });
});

// ── Mutations of copied source text ────────────────────────────────────────────────────────────────

describe("interaction session list extractors on mutated source", () => {
  const SNAPSHOT = "const snapshotDragRefs = ";
  const REGISTRY = "const interactionSessions = useMemo(";
  const TAB = "const cancelDocumentTabSessions = useCallback(";
  const INSTALL = "const installDocumentHistory = useCallback(";
  const WRITE = "const isSnapshotSessionActive = useCallback(";
  const HISTORY = "const restoreDocumentHistory = useCallback(";
  const HELD_ELSEWHERE = "const heldElsewhere = ";
  const CAN_REHIT = "const canRehit = () =>";
  const REDERIVE = "const rederiveNativeCanvasHoverFromLastPointer = useCallback(";

  it("notices two families bound to each other's refs", () => {
    const mutated = replaceOnce(corpus, REGISTRY,
      "    \"placement\": nativePlacementDragRef,\n    \"bond-edit\": nativeBondEditDragRef,\n",
      "    \"placement\": nativeBondEditDragRef,\n    \"bond-edit\": nativePlacementDragRef,\n");
    expect(extract.snapshotDrags(mutated)).toEqual(swapped(EXPECTED_SNAPSHOT_DRAGS, 0, 1));
    expect(extract.writeBlockingSlots(mutated)).toEqual(swapped(EXPECTED_WRITE_BLOCKING_SLOTS, 1, 2));
    expect(extract.tabRollbackChain(mutated)).toEqual(swapped(EXPECTED_TAB_ROLLBACK_CHAIN, 4, 5));
    expect(extract.tabPointerSessions(mutated)).toEqual(swapped(EXPECTED_TAB_POINTER_SESSIONS, 1, 2));
  });

  it("rejects a registry memo with dependencies", () => {
    const mutated = replaceOnce(corpus, REGISTRY, "}), []);", "}), [document]);");
    expect(rejection(() => extract.registryBinding(mutated))).toBe("interactionSessions: trailing content");
  });

  it("rejects snapshotDragRefs that is not the registry's list", () => {
    const mutated = replaceOnce(corpus, SNAPSHOT, "interactionSessions.snapshotDrags()", "interactionSessions.pointerSlots()");
    expect(rejection(() => extract.snapshotDrags(mutated))).toBe("EXPECTED_SNAPSHOT_DRAGS: missing closing");
  });

  it("rejects a tab rollback that reads another registry list", () => {
    const mutated = replaceOnce(corpus, TAB,
      "interactionSessions.firstRollbackDocument()", "interactionSessions.flushBaseDocument()");
    expect(rejection(() => extract.tabRollbackChain(mutated))).toBe("EXPECTED_TAB_ROLLBACK_CHAIN: missing closing");
  });

  it("rejects a pointer-session loop over another registry list", () => {
    const mutated = replaceOnce(corpus, TAB, "interactionSessions.pointerSlots()", "interactionSessions.snapshotDrags()");
    expect(rejection(() => extract.tabPointerSessions(mutated))).toBe("EXPECTED_TAB_POINTER_SESSIONS: missing closing");
  });

  it("rejects a tab cleanup that resets the pointer families instead of the others", () => {
    const mutated = replaceOnce(corpus, TAB, "if (!family.traits.pointer)", "if (family.traits.pointer)");
    expect(rejection(() => extract.tabNonPointerResets(mutated))).toBe("EXPECTED_TAB_NON_POINTER_RESETS: trailing content");
  });

  it("rejects a hover-leave guard that reads another object", () => {
    const mutated = replaceOnce(corpus, "const handleObjectPointerLeave = useCallback(",
      "interactionSessions.keepsObjectHover(objectId)", "interactionSessions.keepsObjectHover(event.pointerId)");
    expect(rejection(() => extract.objectHoverKeepers(mutated))).toBe("EXPECTED_OBJECT_HOVER_KEEPERS: trailing content");
  });

  it("notices a different tab cleanup machine", () => {
    const mutated = replaceOnce(corpus, REGISTRY, "\"marquee\": marqueeMachineRef,", "\"marquee\": otherMachineRef,");
    expect(extract.tabCleanupMachines(mutated)).toEqual(
      [...EXPECTED_TAB_CLEANUP_MACHINES.filter(machine => machine !== "marqueeMachineRef"), "otherMachineRef"].sort());
  });

  it("rejects a tab cleanup that resets the disarm machines", () => {
    const mutated = replaceOnce(corpus, TAB,
      "interactionSessions.machines(\"tab-cleanup\")", "interactionSessions.machines(\"disarm\")");
    expect(rejection(() => extract.tabCleanupMachines(mutated))).toBe("EXPECTED_TAB_CLEANUP_MACHINES: missing closing");
  });

  it("notices a different disarm machine", () => {
    const mutated = replaceOnce(corpus, REGISTRY, "\"rotate\": objectRotateMachineRef,", "\"rotate\": otherMachineRef,");
    expect(extract.disarmMachines(mutated)).toEqual(
      [...EXPECTED_DISARM_MACHINES.filter(machine => machine !== "objectRotateMachineRef"), "otherMachineRef"].sort());
  });

  it("rejects a disarm that resets the tab cleanup machines", () => {
    const mutated = replaceOnce(corpus, INSTALL,
      "interactionSessions.machines(\"disarm\")", "interactionSessions.machines(\"tab-cleanup\")");
    expect(rejection(() => extract.disarmMachines(mutated))).toBe("EXPECTED_DISARM_MACHINES: missing closing");
  });

  it("notices a different disarm identity case", () => {
    const mutated = replaceOnce(corpus, INSTALL, "ref === freehandArtDragRef", "ref === pathArtDrawRef");
    expect(extract.disarmIdentityCases(mutated)).toEqual(["pathArtDrawRef", "graphicCornerRadiusDragRef"]);
  });

  it("rejects a second hand-written slot in the write predicate", () => {
    const mutated = replaceOnce(corpus, WRITE, "      interactionSessions.blocksForeignWrites(),\n",
      "      textResizeRef.current !== null ||\n      interactionSessions.blocksForeignWrites(),\n");
    expect(rejection(() => extract.writeBlockingSlots(mutated))).toBe("EXPECTED_WRITE_BLOCKING_SLOTS: hand-written slot");
  });

  it("rejects a write predicate without the registry term", () => {
    const mutated = replaceOnce(corpus, WRITE, " ||\n      interactionSessions.blocksForeignWrites(),\n", ",\n");
    expect(rejection(() => extract.writeBlockingSlots(mutated))).toBe("EXPECTED_WRITE_BLOCKING_SLOTS: registry term");
  });

  it("finds no other term once the page-fit line is deleted", () => {
    const mutated = replaceOnce(corpus, WRITE, "      pageFitPendingRef.current > 0 ||\n", "");
    expect(extract.writeBlockingOtherTerms(mutated)).toEqual([]);
  });

  it("rejects a page-fit term moved one term later", () => {
    const mutated = replaceOnce(corpus, WRITE,
      "      pageFitPendingRef.current > 0 ||\n      interactionSessions.blocksForeignWrites(),\n",
      "      interactionSessions.blocksForeignWrites() ||\n      pageFitPendingRef.current > 0,\n");
    expect(rejection(() => extract.writeBlockingOtherTerms(mutated))).toBe("EXPECTED_WRITE_BLOCKING_OTHER_TERMS: page-fit position");
  });

  it("rejects a second write predicate declared inside MainWindow()", () => {
    const mutated = replaceOnce(corpus, WRITE, WRITE, `const isSnapshotSessionActive = (): boolean => false;\n  ${WRITE}`);
    expect(rejection(() => extract.writeBlockingSlots(mutated))).toBe("EXPECTED_WRITE_BLOCKING_SLOTS: missing closing");
  });

  it("ignores a same-named binding destructured in a split-out command binding", () => {
    const binding = "\nexport function registerProbeCommands(context: { isSnapshotSessionActive: () => boolean }): void {\n" +
      "  const { isSnapshotSessionActive } = context;\n  void isSnapshotSessionActive;\n}\n";
    expect(extract.writeBlockingSlots(corpus + binding)).toEqual(EXPECTED_WRITE_BLOCKING_SLOTS);
  });

  it("notices a different canRehit condition", () => {
    const mutated = replaceOnce(corpus, CAN_REHIT, "!activeTextEditObjectIdRef.current &&", "!otherEditRef.current &&");
    const blockers = extract.hoverRehitBlockers(mutated);
    expect(blockers.canRehit).toEqual(HOVER_CALL_SITE_TERMS.map(term =>
      term === "activeTextEditObjectIdRef.current" ? "otherEditRef.current" : term));
    expect(blockers.canRehit[1]).toBe("otherEditRef.current");
    expect(blockers.rederive).toEqual(HOVER_CALL_SITE_TERMS);
  });

  it("rejects a hover guard without the registry hover term", () => {
    const mutated = replaceOnce(corpus, REDERIVE, "interactionSessions.holdsHover()) return;", "spin3dTugDragRef.current) return;");
    expect(rejection(() => extract.hoverRehitBlockers(mutated))).toBe("EXPECTED_HOVER_REHIT_BLOCKERS: registry term");
  });

  it("rejects a hover guard that asks the registry another question", () => {
    const mutated = replaceOnce(corpus, CAN_REHIT, "!interactionSessions.holdsHover();", "!interactionSessions.blocksForeignWrites();");
    expect(rejection(() => extract.hoverRehitBlockers(mutated))).toBe("EXPECTED_HOVER_REHIT_BLOCKERS: registry term");
  });

  it("rejects a hand-written hover slot beside the registry term", () => {
    const mutated = replaceOnce(corpus, CAN_REHIT, "!interactionSessions.holdsHover();",
      "!tapeMeasureDragRef.current && !interactionSessions.holdsHover();");
    expect(rejection(() => extract.hoverRehitBlockers(mutated))).toBe("EXPECTED_HOVER_REHIT_BLOCKERS: hand-written slot");
  });

  it("notices the tape measure bound to another ref in the hover, Undo and Redo, and lost-capture lists", () => {
    const mutated = replaceOnce(corpus, REGISTRY, "\"tape-measure\": tapeMeasureDragRef,", "\"tape-measure\": otherTapeRef,");
    const retaped = (list: readonly string[], suffix = "") =>
      list.map(item => item === `tapeMeasureDragRef${suffix}` ? `otherTapeRef${suffix}` : item);
    const blockers = extract.hoverRehitBlockers(mutated);
    expect(blockers.canRehit).toEqual(HOVER_CALL_SITE_TERMS);
    expect(blockers.rederive).toEqual(HOVER_CALL_SITE_TERMS);
    expect(asSet(blockers.hoverFamilies, "hover families"))
      .toEqual(asSet(retaped(HOVER_FAMILY_TERMS, ".current"), "hover families"));
    expect(blockers.hoverFamilies).toContain("otherTapeRef.current");
    expect(extract.historyHeldGestures(mutated)).toEqual(retaped(EXPECTED_HISTORY_HELD_GESTURES));
    expect(extract.lostCaptureHeldGestures(mutated)).toEqual(retaped(EXPECTED_LOST_CAPTURE_HELD_GESTURES));
    expect(extract.historyHeldGestures(mutated)).toContain("otherTapeRef");
  });

  it("reorders Escape's first two sessions", () => {
    const mutated = replaceOnce(corpus, "const cancelSelectionPointerGesture = useCallback(",
      "      [objectDragRef, \"Move\"],\n      [nativePartDragRef, \"Move\"],\n",
      "      [nativePartDragRef, \"Move\"],\n      [objectDragRef, \"Move\"],\n");
    expect(extract.escapeRollbackSessions(mutated)).toEqual(swapped(EXPECTED_ESCAPE_ROLLBACK_SESSIONS, 0, 1));
  });

  it("reorders the first two modifier branches", () => {
    const mutated = replaceOnce(corpus, "refreshModifierHintRef.current = () => {",
      "    if (objectRotateDragRef.current || groupTransformDragRef.current?.mode === \"rotate\") interaction = \"rotate-drag\";\n" +
      "    else if (objectResizeDragRef.current || groupTransformDragRef.current?.mode === \"resize\") interaction = \"resize-drag\";\n",
      "    if (objectResizeDragRef.current || groupTransformDragRef.current?.mode === \"resize\") interaction = \"resize-drag\";\n" +
      "    else if (objectRotateDragRef.current || groupTransformDragRef.current?.mode === \"rotate\") interaction = \"rotate-drag\";\n");
    expect(extract.modifierHintChain(mutated)).toEqual(swapped(EXPECTED_MODIFIER_HINT_CHAIN, 0, 1));
  });

  it("swaps the bond-drag and other-drag interactions", () => {
    const lead = "refreshModifierHintRef.current = () => {";
    const afterOther = replaceOnce(corpus, lead,
      "\n    ) interaction = \"other-drag\";", "\n    ) interaction = \"bond-drag\";");
    const mutated = replaceOnce(afterOther, lead,
      "nativeBondEditDragRef.current) interaction = \"bond-drag\";", "nativeBondEditDragRef.current) interaction = \"other-drag\";");
    expect(extract.modifierHintChain(mutated)).toEqual(EXPECTED_MODIFIER_HINT_CHAIN.map(([condition, interaction]) =>
      [condition, interaction === "bond-drag" ? "other-drag" : interaction === "other-drag" ? "bond-drag" : interaction]));
  });

  it("rejects a flush that names a slot by hand instead of the registry", () => {
    const mutated = replaceOnce(corpus, "const documentForFlush = useCallback(",
      "interactionSessions.flushBaseDocument()", "objectResizeDragRef.current?.startDocument");
    expect(rejection(() => extract.flushBaseSlots(mutated))).toBe("EXPECTED_FLUSH_BASE_SLOTS: missing closing");
  });

  it("rejects a flush that reads one family's precedence instead of the earliest preview", () => {
    const mutated = replaceOnce(corpus, "const documentForFlush = useCallback(",
      "interactionSessions.flushBaseDocument()", "interactionSessions.firstRollbackDocument()");
    expect(rejection(() => extract.flushBaseSlots(mutated))).toBe("EXPECTED_FLUSH_BASE_SLOTS: missing closing");
  });

  it("rejects a quit baseline once the registry term is removed", () => {
    const mutated = replaceOnce(corpus, "const lockCommittedQuit = useCallback(",
      "interactionSessions.quitUnsavedBaselineDocument() ?? documentRef.current", "documentRef.current");
    expect(rejection(() => extract.quitUnsavedBaselineSlots(mutated))).toBe("EXPECTED_QUIT_UNSAVED_BASELINE_SLOTS: missing closing");
  });

  it("finds no uncovered snapshot slot when the path draw is bound in place of the arrow-edit handle", () => {
    const mutated = replaceOnce(corpus, REGISTRY,
      "\"mechanism-handle\": mechanismHandleDragRef,", "\"mechanism-handle\": pathArtDrawRef,");
    expect(extract.snapshotSlotsNotDisarmed(mutated)).toEqual([]);
  });

  it("finds no uncovered snapshot slot when the path draw's state holds startDocument one level down", () => {
    const mutated = replaceOnce(corpus, "const pathArtDrawRef = ",
      "useRef<PathArtDrawState | null>(null);",
      "useRef<NestedPathArtDrawState | null>(null);\n  type NestedPathArtDrawState = { preview: { startDocument: ChemDraftDocument } };");
    expect(extract.snapshotSlotsNotDisarmed(mutated)).toEqual([]);
  });

  it("finds the path draw uncovered when its state quotes the startDocument field", () => {
    const mutated = replaceOnce(corpus, "const pathArtDrawRef = ",
      "useRef<PathArtDrawState | null>(null);",
      "useRef<QuotedPathArtDrawState | null>(null);\n  type QuotedPathArtDrawState = { \"startDocument\": ChemDraftDocument };");
    expect(extract.snapshotSlotsNotDisarmed(mutated)).toEqual(["pathArtDrawRef"]);
  });

  it("notices a bezier commit that rebuilds from the gesture's start document", () => {
    // R-HD-03b regression fixture: reverting the bezier base must change the extracted expectation.
    const mutated = replaceOnce(corpus, "const finishNativePathArtDraw = useCallback(",
      "nativeBezierPathDocument(documentRef.current", "nativeBezierPathDocument(draw.startDocument");
    expect(extract.pathDrawCommitBases(mutated)).toEqual(["draw.startDocument", "documentRef.current"]);
  });

  it("notices a polyline commit that rebuilds from the gesture's start document", () => {
    // R-HD-03b regression fixture: reverting the polyline base must change the extracted expectation.
    const mutated = replaceOnce(corpus, "const finishNativePathArtDraw = useCallback(",
      "nativePolylinePathDocument(documentRef.current", "nativePolylinePathDocument(draw.startDocument");
    expect(extract.pathDrawCommitBases(mutated)).toEqual(["documentRef.current", "draw.startDocument"]);
  });

  it("notices Cancel wired back to the release handler", () => {
    // R-HD-03b regression fixture: reverting Cancel must change the extracted expectation.
    const mutated = replaceOnce(corpus, "const objectViewHandlers = useStableCallbacks(",
      "onMechanismHandlePointerCancel: cancelMechanismHandleDrag,", "onMechanismHandlePointerCancel: endMechanismHandleDrag,");
    expect(extract.mechanismHandleWiring(mutated)).toEqual({ ...EXPECTED_MECHANISM_HANDLE_WIRING, Cancel: "endMechanismHandleDrag" });
  });

  it("rejects a duplicated Down field", () => {
    const mutated = replaceOnce(corpus, "const objectViewHandlers = useStableCallbacks(",
      "    onMechanismHandlePointerDown: startMechanismHandleDrag,\n",
      "    onMechanismHandlePointerDown: startMechanismHandleDrag,\n    onMechanismHandlePointerDown: startMechanismHandleDrag,\n");
    expect(rejection(() => extract.mechanismHandleWiring(mutated))).toBe("EXPECTED_MECHANISM_HANDLE_WIRING: duplicate key");
  });

  it("rejects an extra mechanism-handle field", () => {
    const mutated = replaceOnce(corpus, "const objectViewHandlers = useStableCallbacks(",
      "    onPointerDown: handleObjectPointerDown,\n",
      "    onPointerDown: handleObjectPointerDown,\n    onMechanismHandlePointerLeave: endMechanismHandleDrag,\n");
    expect(rejection(() => extract.mechanismHandleWiring(mutated))).toBe("EXPECTED_MECHANISM_HANDLE_WIRING: unexpected key");
  });

  it("sees the bond drag unnamed once page up stops naming it", () => {
    const mutated = replaceOnce(corpus, "const handlePagePointerUp = useCallback(",
      "nativeBondDragRef.current?.pointerId === event.pointerId", "false");
    expect(extract.handlerNamesSlot(mutated)).toEqual(EXPECTED_HANDLER_NAMES_SLOT.map(row =>
      row.handler === "handlePagePointerUp" && row.slot === "nativeBondDragRef" ? { ...row, named: false } : row));
  });

  it("sees the bond drag named once page move names it", () => {
    const mutated = replaceOnce(corpus, "const handlePagePointerMove = useCallback(",
      "(event: ObjectPointerEvent) => {", "(event: ObjectPointerEvent) => {\n    void nativeBondDragRef.current;");
    expect(extract.handlerNamesSlot(mutated)).toEqual(EXPECTED_HANDLER_NAMES_SLOT.map(row =>
      row.handler === "handlePagePointerMove" && row.slot === "nativeBondDragRef" ? { ...row, named: true } : row));
  });

  it("sees the freehand drag named once object move names it", () => {
    const mutated = replaceOnce(corpus, "const handleObjectPointerMove = useCallback(",
      "(objectId: string, event: ObjectPointerEvent) => {", "(objectId: string, event: ObjectPointerEvent) => {\n    void freehandArtDragRef.current;");
    expect(extract.handlerNamesSlot(mutated)).toEqual(EXPECTED_HANDLER_NAMES_SLOT.map(row =>
      row.handler === "handleObjectPointerMove" && row.slot === "freehandArtDragRef" ? { ...row, named: true } : row));
  });

  it("rejects a page cancel handler without its callback boundary", () => {
    const mutated = replaceOnce(corpus, "const handlePagePointerCancel = useCallback(",
      "}, [clearObjectDrag, clearGraphicCornerRadiusDrag,", "}); [clearObjectDrag, clearGraphicCornerRadiusDrag,");
    expect(rejection(() => extract.handlerNamesSlot(mutated))).toBe("EXPECTED_HANDLER_NAMES_SLOT: missing closing");
  });

  it("rejects an Undo and Redo guard that reads another registry list", () => {
    const mutated = replaceOnce(corpus, HISTORY, "undoRedoIsBlockedBySession()", "holdsHover()");
    expect(rejection(() => extract.historyHeldGestures(mutated))).toBe("EXPECTED_HISTORY_HELD_GESTURES: missing closing");
  });

  it("rejects a lost-capture check that reads another registry list", () => {
    const mutated = replaceOnce(corpus, HELD_ELSEWHERE, "historyNavigationSlots()", "snapshotDrags()");
    expect(rejection(() => extract.lostCaptureHeldGestures(mutated))).toBe("EXPECTED_LOST_CAPTURE_HELD_GESTURES: missing closing");
  });

  it("rejects a hand-written ref beside the Undo and Redo registry list", () => {
    const mutated = replaceOnce(corpus, HISTORY, "interactionSessions.undoRedoIsBlockedBySession()",
      "interactionSessions.undoRedoIsBlockedBySession() || nativeBondDragRef.current");
    expect(extract.historyRegionTerms(mutated)).toEqual([...HISTORY_GUARD_REGION_TERMS.slice(0, 2), "nativeBondDragRef.current",
      ...HISTORY_GUARD_REGION_TERMS.slice(2)]);
  });

  it("notices the resize bound to another ref in the flush and quit comparisons", () => {
    const mutated = replaceOnce(corpus, REGISTRY, "\"resize\": objectResizeDragRef,", "\"resize\": otherResizeRef,");
    const rebound = EXPECTED_FLUSH_BASE_SLOTS.map(name => name === "objectResizeDragRef" ? "otherResizeRef" : name);
    expect(extract.flushBaseSlots(mutated)).toEqual(rebound);
    expect(extract.quitUnsavedBaselineSlots(mutated)).toEqual(rebound);
  });

  it("reorders the Undo and Redo region terms", () => {
    // R-HD-03b fix: the reordered expectation retains the table-column and Spin 3D terms.
    const mutated = replaceOnce(corpus, HISTORY,
      "tableColumnHoldRef.current !== undefined || spin3dRotationHeld()",
      "spin3dRotationHeld() || tableColumnHoldRef.current !== undefined");
    expect(extract.historyRegionTerms(mutated)).toEqual(swapped(HISTORY_GUARD_REGION_TERMS, 2, 3));
  });
});
