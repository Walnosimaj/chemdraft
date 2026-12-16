// Re-measures the RDKit engine on large structures, each case in its own child process with a time
// limit, and prints the README table ("Engine stack and limits").
//
//   node --import tsx packages/rdkit-adapter/src/measureEngineLimits.mjs [--limit-ms 60000] [--stack before|after|both]
//
// `after` is the shipped loader (8 MB stack, engine guard). `before` starts the same vendored files the
// way 1.2.4 did (Emscripten's 64 KB stack): the direct calls run on the bare module with no guard, and
// Validate, which can only reach the engine through `ensureRdkit`, runs behind the guard on that small
// stack (same timings; a fatal error is typed instead of poisoning the next call). "Validate" is the
// desktop's path: `createRdkitAdapter().analyzeStructure`, the full method suite. A child that runs past
// the limit is killed and reported as a timeout. Nothing here is a test; it is a measuring tool, and its
// numbers depend on the machine.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SHAPES = ["chain:1000", "chain:2000", "chain:3001", "chain:5000", "sheet:13x10", "sheet:14x10"];
const CALLS = ["get_mol", "get_mol_smiles", "get_smiles", "get_inchi", "tautomer", "validate"];

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

/** Parallelogram of a x b fused six-membered rings, all carbon, all single bonds: 2(a+1)(b+1)-2 atoms. */
export function sheetMolfile(a, b) {
  const index = new Map();
  const atoms = [];
  const bonds = [];
  const columns = 2 * a + 2;
  for (let j = 0; j <= b; j += 1) for (let i = 0; i < columns; i += 1) {
    if ((j === 0 && i === 0) || (j === b && i === columns - 1)) continue;
    index.set(`${j}:${i}`, atoms.length + 1);
    atoms.push({ x: (i + j) * 0.866, y: -(j * 1.5 + (i % 2 ? 0.5 : 0)) });
  }
  for (let j = 0; j <= b; j += 1) for (let i = 0; i < columns; i += 1) {
    const me = index.get(`${j}:${i}`);
    if (!me) continue;
    const next = index.get(`${j}:${i + 1}`);
    if (next) bonds.push([me, next]);
    if (i % 2 === 1) { const down = index.get(`${j + 1}:${i - 1}`); if (down) bonds.push([me, down]); }
  }
  return v3000(atoms, bonds);
}

/** Linear all-carbon chain of n atoms. */
export function chainMolfile(n) {
  const atoms = Array.from({ length: n }, (_, i) => ({ x: i * 0.866, y: i % 2 ? 0.5 : 0 }));
  const bonds = Array.from({ length: n - 1 }, (_, i) => [i + 1, i + 2]);
  return v3000(atoms, bonds);
}

function v3000(atoms, bonds) {
  const lines = ["", "  measureEngineLimits", "", "  0  0  0     0  0            999 V3000", "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${atoms.length} ${bonds.length} 0 0 0`, "M  V30 BEGIN ATOM"];
  atoms.forEach((atom, i) => lines.push(`M  V30 ${i + 1} C ${atom.x.toFixed(4)} ${atom.y.toFixed(4)} 0 0`));
  lines.push("M  V30 END ATOM", "M  V30 BEGIN BOND");
  bonds.forEach(([from, to], i) => lines.push(`M  V30 ${i + 1} 1 ${from} ${to}`));
  lines.push("M  V30 END BOND", "M  V30 END CTAB", "M  END");
  return `${lines.join("\n")}\n`;
}

async function child(shape, call, stack) {
  const conformer = await import("./conformer.ts");
  const { createRdkitAdapter } = await import("./adapter.ts");
  let bare;
  if (stack === "after") {
    (await import("./node.ts")).installNodeRdkitModuleLoader();
  } else {
    (await import("./node.ts")).installNodeRdkitModuleLoader(); // IsoSpec for the full suite
    const glueUrl = new URL("../vendor/RDKit_minimal.js", import.meta.url);
    const wasm = new Uint8Array(readFileSync(new URL("../vendor/RDKit_minimal.wasm", import.meta.url)));
    const factory = new Function("require", "__dirname", `${readFileSync(glueUrl, "utf8")}\n;return initRDKitModule;`)(
      createRequire(import.meta.url), dirname(fileURLToPath(glueUrl)));
    conformer.setRdkitModuleLoader(() => factory({ wasmBinary: wasm }));
    if (call !== "validate") bare = await factory({ wasmBinary: wasm });
  }
  const [kind, size] = shape.split(":");
  const molfile = kind === "chain" ? chainMolfile(Number(size)) : sheetMolfile(...size.split("x").map(Number));
  const loadStart = performance.now();
  const rdkit = bare ?? await conformer.ensureRdkit();
  const loadMs = performance.now() - loadStart;
  const describe = (error) => `${error?.name ?? typeof error}: ${String(error?.message ?? error).slice(0, 90)}`;
  let outcome;
  const start = performance.now();
  try {
    if (call === "validate") {
      const result = await createRdkitAdapter().analyzeStructure({ format: "molfile-v3000", value: molfile });
      const errors = result.validation.errors;
      outcome = `valid=${result.validation.valid}${errors.length ? ` (${errors.length} errors, first ${errors[0].code})` : ""}`;
    } else if (call === "get_mol_smiles") {
      if (kind !== "chain") outcome = "n/a";
      else { const mol = rdkit.get_mol("C".repeat(Number(size))); outcome = mol ? "ok" : "null"; mol?.delete(); }
    } else {
      const mol = rdkit.get_mol(molfile, JSON.stringify({ removeHs: false }));
      if (!mol) outcome = "null";
      else {
        try {
          if (call === "get_mol") outcome = "ok";
          else {
            const method = call === "tautomer" ? "get_canonical_tautomer_molblock" : call;
            const value = mol[method]();
            outcome = value ? `ok (${value.length} chars)` : "empty";
          }
        } finally { mol.delete(); }
      }
    }
  } catch (error) {
    outcome = describe(error);
  }
  const ms = performance.now() - start;
  let next;
  try {
    const engine = bare ?? await conformer.ensureRdkit();
    const toluene = engine.get_mol("Cc1ccccc1");
    next = toluene ? toluene.get_smiles() : "null";
    toluene?.delete();
  } catch (error) {
    next = describe(error);
  }
  process.stdout.write(`${JSON.stringify({ shape, call, stack, outcome, ms: Math.round(ms), loadMs: Math.round(loadMs), next })}\n`);
}

function runChild(shape, call, stack, limitMs) {
  return new Promise((resolve) => {
    const started = performance.now();
    const proc = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "--child", shape, call, stack],
      { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    proc.stdout.on("data", (chunk) => { out += chunk; });
    proc.stderr.on("data", () => {});
    const timer = setTimeout(() => proc.kill("SIGKILL"), limitMs);
    proc.on("exit", (code, signal) => {
      clearTimeout(timer);
      const line = out.trim().split("\n").pop();
      try { resolve(JSON.parse(line)); }
      catch { resolve({ shape, call, stack, outcome: signal === "SIGKILL" ? `timeout (killed at ${limitMs} ms)` : `exit ${code ?? signal}`, ms: Math.round(performance.now() - started), next: "-" }); }
    });
  });
}

if (process.argv[2] === "--child") {
  await child(process.argv[3], process.argv[4], process.argv[5]);
} else {
  const limitMs = Number(argument("--limit-ms", "60000"));
  const which = argument("--stack", "both");
  const stacks = which === "both" ? ["before", "after"] : [which];
  console.log("| Structure | Call | Stack | Outcome | ms | Next molecule (toluene) |");
  console.log("| --- | --- | --- | --- | ---: | --- |");
  for (const shape of SHAPES) for (const call of CALLS) for (const stack of stacks) {
    const row = await runChild(shape, call, stack, limitMs);
    console.log(`| ${row.shape} | ${row.call} | ${row.stack} | ${row.outcome} | ${row.ms} | ${row.next} |`);
  }
}
