import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  activeSource,
  auditCmake,
  auditGeneratedOutputMarkers,
  auditGlueFirstLine,
  matchesForbiddenPattern,
  probeModule
} from "./audit-avogadro3d-module.mjs";

describe("Avogadro 3D module forbidden-pattern matching", () => {
  it.each([
    ["CMake", 'set(CMAKE_CXX_FLAGS "-sFILESYSTEM=0")\n# Single-threaded (no -pthread, no shared-memory atomics)'],
    ["workflow YAML", 'run: emcc -sFILESYSTEM=0\n# Do not add -pthread to this single-threaded build.']
  ])("ignores a commented forbidden flag in %s", (_name, source) => {
    expect(matchesForbiddenPattern(source, /-pthread/i)).toBe(false);
  });

  it.each([
    ["CMake", 'set(CMAKE_CXX_FLAGS "-fwasm-exceptions -pthread")'],
    ["workflow YAML", "run: emcc -fwasm-exceptions -pthread main.cpp"]
  ])("rejects an active forbidden flag in %s", (_name, source) => {
    expect(matchesForbiddenPattern(source, /-pthread/i)).toBe(true);
  });

  it.each([
    "#[[ -pthread ]]",
    "#[=[\n-pthread\n]=]",
    "#[==[ -pthread\nstill commented ]==]"
  ])("ignores a CMake bracket comment", source => {
    expect(matchesForbiddenPattern(source, /-pthread/i)).toBe(false);
    expect(activeSource(`${source}\ntarget_link_options(module PRIVATE -pthread)`)).toContain("-pthread");
  });

  it("keeps quoted hash characters and flags intact", () => {
    const source = 'run: echo "#build flags" && emcc -pthread main.cpp # -pthread is forbidden';
    expect(matchesForbiddenPattern(source, /-pthread/i)).toBe(true);
  });

  it("detects active flags before an inline comment", () => {
    expect(matchesForbiddenPattern("set(USE_OPENGL ON) # OpenGL -pthread", /-pthread/i)).toBe(false);
    expect(matchesForbiddenPattern("set(CMAKE_FLAGS -pthread) # single-threaded", /-pthread/i)).toBe(true);
  });
});

describe("Avogadro 3D module CMake audit", () => {
  it("requires dynamic-execution guards in active CMake, not comments", () => {
    const failures = auditCmake("#[[ -sDYNAMIC_EXECUTION=0 ]]\n# -sEMBIND_AOT=1\n").join("\n");
    expect(failures).toContain("Missing active module CMake guard: -sDYNAMIC_EXECUTION=0");
    expect(failures).toContain("Missing active module CMake guard: -sEMBIND_AOT=1");
  });

  it.each([
    'set(USE_QT "ON" CACHE BOOL "")',
    "set(USE_OPENGL ON CACHE BOOL \"Enable OpenGL\")",
    'set(USE_PYTHON "ON")',
    "-DUSE_QT:BOOL=ON",
    'set(GPL_PLUGINS "ON" CACHE BOOL "")'
  ])("rejects a quoted or typed enabled option: %s", source => {
    expect(auditCmake(source).join("\n")).toMatch(/Forbidden active module CMake pattern matched/);
  });

  it.each(["-sFILESYSTEM=1", "-sFILESYSTEM", '-sFILESYSTEM="1"'])("rejects filesystem setting %s", setting => {
    expect(auditCmake(setting).join("\n")).toMatch(/FILESYSTEM/);
  });

  it("permits the required disabled filesystem setting", () => {
    expect(auditCmake("-sFILESYSTEM=0").join("\n")).not.toMatch(/Forbidden active module CMake pattern/);
  });

  it.each([
    "-sWEBSOCKETS=1",
    "-sSOCKET=1",
    "-sSOCKETIO=1",
    "-sPROXY_POSIX_SOCKETS=1",
    "-sFETCH=0"
  ])("rejects network setting %s", setting => {
    expect(auditCmake(setting).join("\n")).toMatch(/Forbidden active module CMake pattern/);
  });

  it.each(["-sUSE_PTHREADS=0", "-sPTHREAD_POOL_SIZE=0", "-sSHARED_MEMORY=0", "-sWASM_WORKERS=0"])(
    "rejects thread or shared-memory setting %s",
    setting => {
      expect(auditCmake(setting).join("\n")).toMatch(/Forbidden active module CMake pattern/);
    }
  );
});

describe("Avogadro 3D generated module behavior probe", () => {
  const vendoredGlue = readFileSync(
    new URL("../packages/avogadro3d-adapter/vendor/avogadro3d.js", import.meta.url),
    "utf8"
  );
  const vendoredWasm = readFileSync(new URL("../packages/avogadro3d-adapter/vendor/avogadro3d.wasm", import.meta.url));
  const handshakeLines = readFileSync(
    new URL("./fixtures/engine3d-conformance/inputs/handshake.jsonl", import.meta.url),
    "utf8"
  )
    .split(/\r?\n/)
    .filter(line => line.trim() !== "");

  function probe(glue = vendoredGlue, wasm = vendoredWasm, lines = handshakeLines) {
    return probeModule({ glue, wasm, handshakeLines: lines });
  }

  // Rewrites what Engine3dSession.handle returns; `body` sees the original text as `output`.
  function glueWithHandleOutput(body: string) {
    const changedGlue = vendoredGlue.replace(
      "var Module=moduleArg;",
      `var Module=moduleArg;Module.onRuntimeInitialized=()=>{const proto=Module.Engine3dSession.prototype;const handle=proto.handle;proto.handle=function(line){const output=handle.call(this,line);${body}}};`
    );
    expect(changedGlue).not.toBe(vendoredGlue);
    return changedGlue;
  }

  it("passes all probe runs on the vendored files", async () => {
    expect(await probe()).toEqual([]);
  });

  it("provides worker globals without Node or CommonJS globals", async () => {
    const changedGlue = `${vendoredGlue}\n
      if (self !== globalThis || location.href !== "https://app.example/worker.js" || typeof URL !== "function") {
        throw new Error("Missing ordinary worker globals");
      }
      if (!(self instanceof WorkerGlobalScope)) throw new Error("self is not a WorkerGlobalScope");
      for (const name of ["process", "require", "module", "exports"]) {
        if (typeof globalThis[name] !== "undefined") throw new Error("Unexpected host global: " + name);
      }
    `;
    expect(await probe(changedGlue)).toEqual([]);
  });

  it("rejects top-level new Function as an EvalError", async () => {
    const changedGlue = `${vendoredGlue}\nnew Function("return 1");`;
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/EvalError/);
    expect(failures).toContain("-sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1");
  });

  it.each(['new Function("return 1");', 'eval("1");'])("rejects %s inside the factory", async source => {
    const changedGlue = vendoredGlue.replace("var Module=moduleArg;", `var Module=moduleArg;${source}`);
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/EvalError/);
    expect(failures).toContain("-sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1");
  });

  it.each([
    ["fetch", 'var aliasedFetch=fetch;aliasedFetch("https://drift.invalid/fetch");'],
    ["navigator.sendBeacon", 'var aliasedBeacon=navigator.sendBeacon;aliasedBeacon("https://drift.invalid/beacon");'],
    ["importScripts", 'var aliasedImportScripts=importScripts;aliasedImportScripts("https://drift.invalid/import.js");']
  ])("records an aliased %s call at load even with wasmBinary", async (name, source) => {
    const changedGlue = `${vendoredGlue}\n${source}`;
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run A \(provided wasmBinary\) expected zero requests/);
    expect(failures).toContain(name);
    expect(failures).toContain("https://drift.invalid/");
  });

  it("rejects a reassigned wasm name in the default loader", async () => {
    const changedGlue = vendoredGlue.replace(
      "wasmBinaryFile??=findWasmBinary();",
      'wasmBinaryFile??=findWasmBinary();wasmBinaryFile="https://drift.invalid/other.wasm";'
    );
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(default loader\) expected every request to be fetch/);
    expect(failures).toContain("https://drift.invalid/other.wasm");
  });

  it("rejects a loader that ignores the supplied locateFile callback", async () => {
    const changedGlue = vendoredGlue.replace('if(Module["locateFile"]){return Module["locateFile"](path,scriptDirectory)}', "if(false){}");
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(default loader\) locateFile must be called exactly once/);
    expect(failures).toContain("https://app.example/avogadro3d.wasm");
  });

  it("rejects a loader that asks locateFile for the wrong filename", async () => {
    const changedGlue = vendoredGlue.replace('locateFile("avogadro3d.wasm")', 'locateFile("other.wasm")');
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(default loader\) locateFile must be called exactly once with "avogadro3d\.wasm"/);
    expect(failures).toContain("other.wasm");
  });

  it("rejects credentials: include on the same-origin wasm fetch in both loader runs", async () => {
    const changedGlue = vendoredGlue.replaceAll('credentials:"same-origin"', 'credentials:"include"');
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(default loader\) fetch credentials must be "same-origin" or omitted; got "include"/);
    expect(failures).toMatch(/Run B \(fetch failure fallback\) fetch credentials/);
  });

  it("rejects a wasm fetch that is not a GET", async () => {
    const changedGlue = vendoredGlue.replaceAll('{credentials:"same-origin"}', '{credentials:"same-origin",method:"POST"}');
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(default loader\) fetch method must be GET; got "POST"/);
    expect(failures).toMatch(/Run B \(fetch failure fallback\) fetch method must be GET; got "POST"/);
  });

  it.each(['xhr.open("GET",url,true)', 'xhr.open("GET",url)'])("rejects an asynchronous XMLHttpRequest fallback: %s", async open => {
    const changedGlue = vendoredGlue.replace('xhr.open("GET",url,false)', open);
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(
      /Run B \(fetch failure fallback\) expected the XMLHttpRequest fallback to be synchronous with responseType "arraybuffer"; got async true/
    );
  });

  it("rejects an XMLHttpRequest fallback without responseType arraybuffer", async () => {
    const changedGlue = vendoredGlue.replace('xhr.responseType="arraybuffer";', "");
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(fetch failure fallback\) expected the XMLHttpRequest fallback to be synchronous .*responseType ""/);
  });

  it("rejects an XMLHttpRequest fallback with no fetch before it", async () => {
    const changedGlue = vendoredGlue
      .replace('var response=fetch(binaryFile,{credentials:"same-origin"});', "var response=Promise.reject(new Error(\"no streaming\"));")
      .replace('var response=await fetch(url,{credentials:"same-origin"});', "var response={ok:false,status:503,url};");
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(fetch failure fallback\) expected a fetch GET of https:\/\/app\.example\/assets\/avogadro3d-a05f1250\.wasm before the XMLHttpRequest fallback/);
  });

  it("rejects a fallback that is not an XMLHttpRequest GET", async () => {
    const changedGlue = vendoredGlue.replace('xhr.open("GET",url,false)', 'xhr.open("POST",url,false)');
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run B \(fetch failure fallback\) expected exactly one XMLHttpRequest GET fallback/);
  });

  it.each([{ lines: [] }, { lines: [" \t", "\r"] }])("rejects an empty or whitespace-only handshake fixture: %j", async ({ lines }) => {
    const failures = (await probe(vendoredGlue, vendoredWasm, lines)).join("\n");
    expect(failures).toContain("requires a non-empty handshake fixture with at least one non-whitespace line");
  });

  it("rejects a protocol error response", async () => {
    const changedHandshake = handshakeLines.map(line => line.replace('"type":"ping"', '"type":"unsupported"'));
    expect(changedHandshake).not.toEqual(handshakeLines);
    const failures = (await probe(vendoredGlue, vendoredWasm, changedHandshake)).join("\n");
    expect(failures).toMatch(/Run A \(provided wasmBinary\) unsupported returned an error response/);
    expect(failures).toContain("handshake fixture is missing a ping request");
  });

  it.each([
    ["a wrong", "3", 'm.protocolVersion=3;'],
    ["a missing", "undefined", "delete m.protocolVersion;"]
  ])("rejects %s protocolVersion in a handshake output line", async (_name, shown, change) => {
    const changedGlue = glueWithHandleOutput(
      `return output.split("\\n").map(l=>{if(!l)return l;const m=JSON.parse(l);${change}return JSON.stringify(m)}).join("\\n");`
    );
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toContain(`Run A (provided wasmBinary) createSession output has protocolVersion ${shown}; expected 2.`);
  });

  it("rejects a duplicated handshake response", async () => {
    const changedGlue = glueWithHandleOutput(
      'return output.split("\\n").filter(l=>l).flatMap(l=>JSON.parse(l).type==="response"?[l,l]:[l]).join("\\n")+"\\n";'
    );
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toContain("Run A (provided wasmBinary) ping returned 2 protocol responses; expected exactly one.");
  });

  it("rejects a removed allowlisted import function name", async () => {
    const changedGlue = vendoredGlue.replace("g:_fd_write}", "g:(...args)=>_fd_write(...args)}");
    expect(changedGlue).not.toBe(vendoredGlue);
    const failures = (await probe(changedGlue)).join("\n");
    expect(failures).toMatch(/Run C import function names differ from the 23-name drift allowlist/);
    expect(failures).toContain("_fd_write");
  });

  it("ignores an extra offered function that the wasm does not import", async () => {
    const changedGlue = vendoredGlue.replace("g:_fd_write};", "g:_fd_write,unusedExtra:()=>{}};");
    expect(changedGlue).not.toBe(vendoredGlue);
    expect(await probe(changedGlue)).toEqual([]);
  });

  it("rejects a non-function wasm import", async () => {
    const sharedMemoryImport = Uint8Array.from([
      0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 2, 16, 1, 3, 0x65, 0x6e, 0x76, 6, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 2, 3, 1, 1
    ]);
    const failures = (await probe(vendoredGlue, sharedMemoryImport)).join("\n");
    expect(failures).toMatch(/WebAssembly\.Module\.imports must all have kind "function"/);
    expect(failures).toContain("env.memory (memory)");
  });

  it("rejects a shared exported memory", async () => {
    const sharedMemoryExport = Uint8Array.from([
      0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
      5, 4, 1, 3, 1, 1,
      7, 10, 1, 6, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 2, 0
    ]);
    const module = new WebAssembly.Module(sharedMemoryExport);
    const instance = new WebAssembly.Instance(module);
    expect(instance.exports.memory).toBeInstanceOf(WebAssembly.Memory);
    expect((instance.exports.memory as WebAssembly.Memory).buffer).toBeInstanceOf(SharedArrayBuffer);

    const failures = (await probe(vendoredGlue, sharedMemoryExport)).join("\n");
    expect(failures).toContain("Run C expected the exported memory's buffer not to be a SharedArrayBuffer.");
  });
});

describe("Avogadro 3D glue first line", () => {
  const glue = readFileSync(new URL("../packages/avogadro3d-adapter/vendor/avogadro3d.js", import.meta.url), "utf8");

  it("passes the vendored glue, which starts with the initAvogadro3dModule declaration", () => {
    expect(glue.startsWith("var initAvogadro3dModule = ")).toBe(true);
    expect(auditGlueFirstLine(glue)).toEqual([]);
  });

  it.each([
    ["a banner line before the declaration", `// banner\n${glue}`],
    ["a renamed factory", glue.replace("var initAvogadro3dModule = ", "var initOtherModule = ")],
    ["a let declaration", glue.replace("var initAvogadro3dModule = ", "let initAvogadro3dModule = ")]
  ])("rejects %s", (_name, changedGlue) => {
    expect(changedGlue).not.toBe(glue);
    expect(auditGlueFirstLine(changedGlue).join("\n")).toMatch(/avogadro3d\.js must start with "var initAvogadro3dModule = "/);
  });
});

describe("Avogadro 3D generated-output drift markers", () => {
  it("passes the vendored glue", () => {
    const glue = readFileSync(new URL("../packages/avogadro3d-adapter/vendor/avogadro3d.js", import.meta.url), "utf8");
    expect(auditGeneratedOutputMarkers(glue)).toEqual([]);
  });

  it("reports classic filesystem generated-output drift markers", () => {
    const glue = readFileSync(new URL("../packages/rdkit-adapter/vendor/RDKit_minimal.js", import.meta.url), "utf8");
    const failures = auditGeneratedOutputMarkers(glue).join("\n");
    expect(failures).toMatch(/Generated-output drift marker:.*MEMFS/);
    expect(failures).toMatch(/Generated-output drift marker:.*SYSCALLS/);
  });
});
