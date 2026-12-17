// The audit checks properties and drift of the built module by behaviour; tampering is covered by wasm-pin and review.
// wasm-pin and the pins prove the bytes. This audit checks the built module's properties; CMake and
// workflow text checks are early drift hints, and the generated-output markers below are drift hints too.

import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export function activeSource(source) {
  let code = "";
  let quote;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      code += character;
      if (escaped) {
        escaped = false;
      } else if (character === "\\" && quote === '"') {
        escaped = true;
      } else if (character === quote) {
        if (quote === "'" && source[index + 1] === "'") {
          code += source[index + 1];
          index += 1;
        } else {
          quote = undefined;
        }
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      code += character;
    } else if (character === "#") {
      const bracket = source.slice(index + 1).match(/^\[=*\[/)?.[0];
      if (bracket) {
        const equals = bracket.slice(1, -1);
        const closing = `]${equals}]`;
        const closingAt = source.indexOf(closing, index + bracket.length + 1);
        const end = closingAt === -1 ? source.length : closingAt + closing.length;
        for (let commentIndex = index; commentIndex < end; commentIndex += 1) {
          if (source[commentIndex] === "\n" || source[commentIndex] === "\r") code += source[commentIndex];
        }
        index = end - 1;
      } else {
        while (index + 1 < source.length && source[index + 1] !== "\n" && source[index + 1] !== "\r") index += 1;
      }
    } else {
      code += character;
    }
  }

  return code;
}

export function matchesForbiddenPattern(source, pattern) {
  return pattern.test(activeSource(source));
}

function enabledCmakeOption(name) {
  return new RegExp(`(?:\\b|(?<=-D))${name}(?::[A-Z]+)?\\s*(?:=|\\s)\\s*["']?ON\\b`, "i");
}

const requiredCmakeSnippets = [
  "EIGEN_MPL2_ONLY",
  "CHEMDRAFT_AVOGADRO3D_USE_AVOGADRO_CALC=1",
  "CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT",
  "-fwasm-exceptions",
  "-sDYNAMIC_EXECUTION=0",
  "-sEMBIND_AOT=1",
  "-sFILESYSTEM=0",
  "Avogadro::Core",
  "Avogadro::Calc"
];

// These checks keep the module headless and locally loadable: no Qt/OpenGL/Python/OpenBabel or GPL
// plugins; no dynamic string execution (Embind otherwise throws EvalError under a no-eval CSP); no
// network/socket runtime; no filesystem except the explicit FILESYSTEM=0; and no pthreads, shared
// memory, atomics, or WASM workers that would require SharedArrayBuffer/cross-origin isolation.
const forbiddenCmakePatterns = [
  /-pthread\b/i,
  /-s[A-Z0-9_]*(?:PTHREAD|SHARED_MEMORY|SHAREDARRAYBUFFER|ATOMICS|WASM_WORKERS?)[A-Z0-9_]*\b/i,
  /-s(?:WEBSOCKETS|SOCKET[A-Z0-9_]*|PROXY_POSIX_SOCKETS|FETCH)\b/i,
  /-sFILESYSTEM(?!\s*=\s*0(?=\s|["')]|$))/i,
  /OpenBabel/i,
  enabledCmakeOption("USE_QT"),
  enabledCmakeOption("USE_OPENGL"),
  enabledCmakeOption("USE_PYTHON"),
  enabledCmakeOption("GPL_PLUGINS")
];

export function auditCmake(cmake) {
  const active = activeSource(cmake);
  const failures = [];
  for (const snippet of requiredCmakeSnippets) {
    if (!active.includes(snippet)) failures.push(`Missing active module CMake guard: ${snippet}`);
  }
  for (const pattern of forbiddenCmakePatterns) {
    if (pattern.test(active)) failures.push(`Forbidden active module CMake pattern matched: ${pattern}`);
  }
  return failures;
}

const expectedImportNames = [
  "__abort_js",
  "__embind_register_bigint",
  "__embind_register_bool",
  "__embind_register_class",
  "__embind_register_class_constructor",
  "__embind_register_class_function",
  "__embind_register_emval",
  "__embind_register_float",
  "__embind_register_function",
  "__embind_register_integer",
  "__embind_register_memory_view",
  "__embind_register_std_string",
  "__embind_register_std_wstring",
  "__embind_register_void",
  "__tzset_js",
  "_clock_time_get",
  "_emscripten_resize_heap",
  "_environ_get",
  "_environ_sizes_get",
  "_fd_close",
  "_fd_read",
  "_fd_seek",
  "_fd_write"
];

const workerOrigin = "https://app.example";
const workerUrl = `${workerOrigin}/worker.js`;
const defaultWasmUrl = `${workerOrigin}/assets/avogadro3d-a05f1250.wasm`;
const requiredHandshakeTypes = ["createSession", "ping", "commit", "dispose"];
const expectedProtocolVersion = 2;
// A-06's Vite wrapper appends an export after the glue and depends on this declaration.
const requiredGlueFirstLinePrefix = "var initAvogadro3dModule = ";

export function auditGlueFirstLine(glue) {
  const firstLine = glue.split(/\r?\n/, 1)[0];
  if (firstLine.startsWith(requiredGlueFirstLinePrefix)) return [];
  return [
    `avogadro3d.js must start with ${JSON.stringify(requiredGlueFirstLinePrefix)} (A-06's Vite wrapper depends on it); its first line is ${JSON.stringify(firstLine.slice(0, 80))}.`
  ];
}

function upperMethod(method) {
  return typeof method === "string" ? method.toUpperCase() : method;
}

function createWorkerContext(wasm, { failFetch = false } = {}) {
  const context = vm.createContext(
    {
      __wasm: wasm,
      __failFetch: failFetch,
      __Response: Response,
      TextDecoder,
      TextEncoder,
      URL,
      performance,
      setTimeout
    },
    { codeGeneration: { strings: false, wasm: true } }
  );

  // Define the worker objects in the VM realm so disabled string code generation covers them too.
  // Node's vm does not supply realm-native Web API constructors, timers, or Response, so those
  // implementations and the input byte array necessarily cross from the host realm.
  const requests = vm.runInContext(
    `(() => {
      const wasm = globalThis.__wasm;
      const failFetch = globalThis.__failFetch;
      const HostResponse = globalThis.__Response;
      const requests = [];
      const record = (kind, url, details = {}) => requests.push({ kind, url: String(url), ...details });
      const response = () => new HostResponse(wasm, {
        status: failFetch ? 503 : 200,
        headers: { "Content-Type": "application/wasm" }
      });

      class WorkerGlobalScope {}
      class XMLHttpRequest {
        constructor() {
          this.responseType = "";
        }

        open(method, url, ...rest) {
          this.method = method;
          this.url = url;
          // open(method, url) is asynchronous; an explicit third argument is converted to a boolean.
          this.async = rest.length === 0 ? true : Boolean(rest[0]);
        }

        send() {
          // The probe checks the recorded async flag and responseType; the bytes are supplied either way
          // so a nonconforming loader fails that check instead of an unawaited Emscripten abort.
          record("XMLHttpRequest", this.url, { method: this.method, async: this.async, responseType: this.responseType });
          this.response = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
        }
      }

      class WebSocket {
        constructor(url) {
          record("WebSocket", url);
        }
      }

      class EventSource {
        constructor(url) {
          record("EventSource", url);
        }
      }

      class Worker {
        constructor(url) {
          record("Worker", url);
        }
      }

      // As in a worker, the global object is a WorkerGlobalScope: self instanceof WorkerGlobalScope.
      Object.setPrototypeOf(WorkerGlobalScope.prototype, Object.getPrototypeOf(globalThis));
      Object.setPrototypeOf(globalThis, WorkerGlobalScope.prototype);
      globalThis.self = globalThis;
      globalThis.location = new URL(${JSON.stringify(workerUrl)});
      globalThis.WorkerGlobalScope = WorkerGlobalScope;
      globalThis.console = { log() {}, error() {}, warn() {} };
      globalThis.fetch = (input, options) => {
        const isRequestLike = input !== null && typeof input === "object" && typeof input.url === "string";
        const url = isRequestLike ? input.url : input;
        // The effective method: the init's method, else a Request-like input's, else GET.
        const method = options?.method ?? (isRequestLike && typeof input.method === "string" ? input.method : "GET");
        record("fetch", url, { options, method });
        return Promise.resolve(response());
      };
      globalThis.XMLHttpRequest = XMLHttpRequest;
      globalThis.WebSocket = WebSocket;
      globalThis.EventSource = EventSource;
      globalThis.Worker = Worker;
      globalThis.importScripts = (...urls) => {
        for (const url of urls) record("importScripts", url);
      };
      globalThis.navigator = {
        sendBeacon(url) {
          record("navigator.sendBeacon", url);
          return true;
        }
      };
      return requests;
    })()`,
    context
  );
  delete context.__wasm;
  delete context.__failFetch;
  delete context.__Response;

  return { context, requests };
}

function loadFactory(glue, context) {
  const factory = new vm.Script(`${glue}\n;initAvogadro3dModule;`, { filename: "avogadro3d.js" }).runInContext(context);
  if (typeof factory !== "function") throw new TypeError("The glue did not define initAvogadro3dModule.");
  return factory;
}

function probeError(run, error) {
  const name = typeof error?.name === "string" ? error.name : "Error";
  const message = typeof error?.message === "string" ? error.message : String(error);
  if (name === "EvalError") {
    return `${run}: EvalError while string code generation is disabled; rebuild with -sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1: ${message}`;
  }
  return `${run}: ${name}: ${message}`;
}

function requestList(requests) {
  return requests.map(request => `${request.kind} ${request.url}`).join(", ");
}

export async function probeModule({ glue, wasm, handshakeLines }) {
  const failures = [];
  const bytes = wasm instanceof Uint8Array ? wasm : new Uint8Array(wasm);

  const runC = createWorkerContext(bytes);
  const importNames = [];
  let compiledModule;
  let instance;
  let runCSucceeded = false;
  try {
    const factory = loadFactory(glue, runC.context);
    await factory({
      wasmBinary: bytes,
      instantiateWasm(imports, receiveInstance) {
        compiledModule = new WebAssembly.Module(bytes);
        for (const descriptor of WebAssembly.Module.imports(compiledModule)) {
          if (descriptor.kind !== "function") continue;
          const imported = imports[descriptor.module]?.[descriptor.name];
          if (typeof imported === "function") importNames.push(imported.name);
        }
        importNames.sort();
        instance = new WebAssembly.Instance(compiledModule, imports);
        receiveInstance(instance, compiledModule);
        return instance.exports;
      }
    });
    runCSucceeded = true;
  } catch (error) {
    failures.push(probeError("Run C (instantiateWasm)", error));
  }

  if (JSON.stringify(importNames) !== JSON.stringify(expectedImportNames)) {
    failures.push(
      `Run C import function names differ from the 23-name drift allowlist: expected ${expectedImportNames.join(", ")}; got ${importNames.join(", ") || "none"}.`
    );
  }

  if (compiledModule) {
    const nonFunctionImports = WebAssembly.Module.imports(compiledModule).filter(entry => entry.kind !== "function");
    if (nonFunctionImports.length > 0) {
      failures.push(
        `Run C WebAssembly.Module.imports must all have kind "function"; found ${nonFunctionImports
          .map(entry => `${entry.module}.${entry.name} (${entry.kind})`)
          .join(", ")}.`
      );
    }

    const exportedMemories = WebAssembly.Module.exports(compiledModule).filter(entry => entry.kind === "memory");
    if (exportedMemories.length !== 1) {
      failures.push(`Run C expected exactly one exported memory; found ${exportedMemories.length}.`);
    } else if (instance) {
      const memory = instance.exports[exportedMemories[0].name];
      if (!(memory instanceof WebAssembly.Memory) || memory.buffer instanceof SharedArrayBuffer) {
        failures.push("Run C expected the exported memory's buffer not to be a SharedArrayBuffer.");
      }
    }
  } else {
    failures.push("Run C did not compile a WebAssembly.Module through instantiateWasm.");
  }

  // A module that cannot instantiate through the hook cannot run the handshake either. Gating A/B
  // on C also avoids Emscripten's rejected internal readyPromise when its default instantiation fails.
  if (!runCSucceeded) return failures;

  const activeHandshakeLines = handshakeLines.filter(line => line.trim() !== "");
  if (activeHandshakeLines.length === 0) {
    failures.push("Run A (provided wasmBinary) requires a non-empty handshake fixture with at least one non-whitespace line.");
  }

  const runA = createWorkerContext(bytes);
  const handshakeRequestTypes = new Set();
  const successfulHandshakeTypes = new Set();
  let session;
  if (activeHandshakeLines.length > 0) {
    try {
      const factory = loadFactory(glue, runA.context);
      const Module = await factory({ wasmBinary: bytes });
      session = new Module.Engine3dSession();
      for (const line of activeHandshakeLines) {
        const request = JSON.parse(line);
        handshakeRequestTypes.add(request.type);
        let responseCount = 0;
        for (const responseLine of session.handle(line).split(/\r?\n/).filter(responseLine => responseLine.trim() !== "")) {
          const message = JSON.parse(responseLine);
          if (message.protocolVersion !== expectedProtocolVersion) {
            failures.push(
              `Run A (provided wasmBinary) ${request.type} output has protocolVersion ${JSON.stringify(message.protocolVersion)}; expected ${expectedProtocolVersion}.`
            );
          }
          if (message.type !== "response") continue;
          responseCount += 1;
          if (message.requestId !== request.requestId) {
            failures.push(
              `Run A (provided wasmBinary) ${request.type} response requestId ${JSON.stringify(message.requestId)} does not match ${JSON.stringify(request.requestId)}.`
            );
          }
          if (message.ok !== true) {
            failures.push(
              `Run A (provided wasmBinary) ${request.type} returned an error response: ${message.error || "ok was not true"}.`
            );
          } else if (message.requestId === request.requestId && requiredHandshakeTypes.includes(request.type)) {
            successfulHandshakeTypes.add(request.type);
          }
        }
        if (responseCount === 0) {
          failures.push(`Run A (provided wasmBinary) ${request.type} returned no protocol response.`);
        } else if (responseCount !== 1) {
          failures.push(`Run A (provided wasmBinary) ${request.type} returned ${responseCount} protocol responses; expected exactly one.`);
        }
      }
      session.takeDiagnostics();
      JSON.parse(Module.buildInfo());
    } catch (error) {
      failures.push(probeError("Run A (provided wasmBinary)", error));
    } finally {
      if (session) {
        try {
          session.delete();
        } catch (error) {
          failures.push(probeError("Run A session.delete()", error));
        }
      }
    }

    for (const type of requiredHandshakeTypes) {
      if (!handshakeRequestTypes.has(type)) {
        failures.push(`Run A (provided wasmBinary) handshake fixture is missing a ${type} request.`);
      } else if (!successfulHandshakeTypes.has(type)) {
        failures.push(`Run A (provided wasmBinary) did not receive a successful ${type} response.`);
      }
    }
  }
  if (runA.requests.length !== 0) {
    failures.push(`Run A (provided wasmBinary) expected zero requests; observed ${requestList(runA.requests)}.`);
  }

  for (const [run, failFetch] of [["Run B (default loader)", false], ["Run B (fetch failure fallback)", true]]) {
    const loader = createWorkerContext(bytes, { failFetch });
    const locateFileNames = [];
    try {
      const factory = loadFactory(glue, loader.context);
      await factory({
        locateFile(filename) {
          locateFileNames.push(filename);
          return defaultWasmUrl;
        }
      });
    } catch (error) {
      failures.push(probeError(run, error));
    }
    if (JSON.stringify(locateFileNames) !== JSON.stringify(["avogadro3d.wasm"])) {
      failures.push(`${run} locateFile must be called exactly once with "avogadro3d.wasm"; got ${locateFileNames.join(", ") || "none"}.`);
    }
    if (loader.requests.length === 0) failures.push(`${run} expected at least one request for its wasm.`);

    for (const request of loader.requests.filter(request => request.kind === "fetch")) {
      const credentials = request.options?.credentials;
      if (credentials !== undefined && credentials !== "same-origin") {
        failures.push(`${run} fetch credentials must be "same-origin" or omitted; got ${JSON.stringify(credentials)}.`);
      }
      if (upperMethod(request.method) !== "GET") {
        failures.push(`${run} fetch method must be GET; got ${JSON.stringify(request.method)}.`);
      }
    }

    if (!failFetch) {
      const unexpectedRequests = loader.requests.filter(request => request.kind !== "fetch" || request.url !== defaultWasmUrl);
      if (unexpectedRequests.length > 0) {
        failures.push(
          `${run} expected every request to be fetch of ${defaultWasmUrl}; unexpected ${requestList(unexpectedRequests)}.`
        );
      }
      // This fetch-only result covers the success path; the next run forces the fallback.
    } else {
      const fallbackRequests = loader.requests.filter(request => request.kind !== "fetch" || request.url !== defaultWasmUrl);
      if (
        fallbackRequests.length !== 1 ||
        fallbackRequests[0].kind !== "XMLHttpRequest" ||
        upperMethod(fallbackRequests[0].method) !== "GET" ||
        fallbackRequests[0].url !== defaultWasmUrl
      ) {
        failures.push(
          `${run} expected exactly one XMLHttpRequest GET fallback to ${defaultWasmUrl} and no other non-fetch requests; observed ${requestList(fallbackRequests) || "none"}.`
        );
      } else {
        const fallback = fallbackRequests[0];
        if (fallback.async !== false || fallback.responseType !== "arraybuffer") {
          failures.push(
            `${run} expected the XMLHttpRequest fallback to be synchronous with responseType "arraybuffer"; got async ${JSON.stringify(fallback.async)}, responseType ${JSON.stringify(fallback.responseType)}.`
          );
        }
        const fallbackIndex = loader.requests.indexOf(fallback);
        const fetchedFirst = loader.requests
          .slice(0, fallbackIndex)
          .some(request => request.kind === "fetch" && request.url === defaultWasmUrl && upperMethod(request.method) === "GET");
        if (!fetchedFirst) {
          failures.push(`${run} expected a fetch GET of ${defaultWasmUrl} before the XMLHttpRequest fallback; observed ${requestList(loader.requests)}.`);
        }
      }
    }
  }

  return failures;
}

export function auditGeneratedOutputMarkers(glue) {
  const failures = [];
  // These generated-output markers are drift hints, not proof of the effective filesystem configuration.
  for (const marker of ["MEMFS", "SYSCALLS"]) {
    if (glue.includes(marker)) {
      failures.push(`Generated-output drift marker: avogadro3d.js contains ${marker}; the filesystem runtime must remain disabled.`);
    }
  }
  return failures;
}

async function audit() {
  const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const adapterRoot = join(repoRoot, "packages", "avogadro3d-adapter");
  const failures = [];

  function readText(path) {
    try {
      return readFileSync(path, "utf8");
    } catch {
      failures.push(`Missing required Avogadro 3D module file: ${relative(repoRoot, path).replaceAll("\\", "/")}`);
      return "";
    }
  }

  const cmake = readText(join(adapterRoot, "vendor", "cmake", "CMakeLists.txt"));
  const workflow = readText(join(repoRoot, ".github", "workflows", "engine3d-module.yml"));
  const glue = readText(join(adapterRoot, "vendor", "avogadro3d.js"));
  const handshake = readText(join(repoRoot, "scripts", "fixtures", "engine3d-conformance", "inputs", "handshake.jsonl"));
  const pins = readText(join(adapterRoot, "src", "pins.ts"));
  const buildDoc = readText(join(adapterRoot, "vendor", "BUILD.md"));
  const linkMap = readText(join(adapterRoot, "vendor", "link-map.txt"));
  const notice = readText(join(repoRoot, "NOTICE"));

  failures.push(...auditCmake(cmake));
  failures.push(...auditGeneratedOutputMarkers(glue));
  if (glue) failures.push(...auditGlueFirstLine(glue));

  let wasm;
  try {
    wasm = readFileSync(join(adapterRoot, "vendor", "avogadro3d.wasm"));
  } catch {
    failures.push("Missing required Avogadro 3D module file: packages/avogadro3d-adapter/vendor/avogadro3d.wasm");
  }
  if (glue && wasm) {
    const handshakeLines = handshake.split(/\r?\n/).filter(line => line.trim() !== "");
    failures.push(...await probeModule({ glue, wasm, handshakeLines }));
  }

  const activeWorkflow = activeSource(workflow);
  for (const snippet of ["-DUSE_QT=OFF", "-DUSE_OPENGL=OFF", "-DUSE_PYTHON=OFF", "-fwasm-exceptions", "EIGEN_MPL2_ONLY"]) {
    if (!activeWorkflow.includes(snippet)) failures.push(`Missing active wasm-build guard: ${snippet}`);
  }
  if (/-pthread\b/i.test(activeWorkflow)) failures.push("The wasm-build workflow must not enable -pthread.");

  const commits = pins.match(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g) ?? [];
  if (commits.length !== 1) {
    failures.push(`src/pins.ts must name exactly one 40-hex avogadrolibs commit; found ${commits.length}.`);
  } else if (!buildDoc.includes(commits[0])) {
    failures.push(`vendor/BUILD.md does not name the avogadrolibs commit ${commits[0]}.`);
  }

  const components = [
    {
      name: "avogadrolibs Core + Calc",
      license: "avogadrolibs-LICENSE.txt",
      patterns: [/\/lib(?:Core|Calc)\.a\(/]
    },
    {
      name: "Emscripten runtime and JavaScript glue",
      license: "emscripten-LICENSE.txt",
      patterns: [/\/lib(?:embind-rtti|stubs|noexit)\.a\(/, /^glue: avogadro3d\.js\b/]
    },
    {
      name: "musl libc",
      license: "musl-COPYRIGHT.txt",
      patterns: [/\/libc\.a\(/]
    },
    {
      name: "libc++",
      license: "libcxx-LICENSE.txt",
      patterns: [/\/libc\+\+-legacyexcept\.a\(/]
    },
    {
      name: "libc++abi",
      license: "libcxxabi-LICENSE.txt",
      patterns: [/\/libc\+\+abi-legacyexcept\.a\(/]
    },
    {
      name: "compiler-rt",
      license: "compiler-rt-LICENSE.txt",
      patterns: [/\/libcompiler_rt-legacysjlj\.a\(/]
    },
    {
      name: "libunwind",
      license: "libunwind-LICENSE.txt",
      patterns: [/\/libunwind-legacyexcept\.a\(/]
    },
    {
      name: "dlmalloc",
      license: "dlmalloc-NOTICE.txt",
      patterns: [/\/libdlmalloc\.a\(/]
    },
    {
      name: "Eigen 5.0.1",
      license: "Eigen-COPYING.MPL2.txt",
      patterns: []
    },
    {
      name: "CppNumericalSolvers (cppoptlib)",
      license: "cppoptlib-LICENSE.txt",
      patterns: []
    }
  ];
  const firstParty = {
    name: "ChemDraft Interactive 3D session code",
    patterns: [/\/packages\/avogadro3d-adapter\/vendor\/src\/engine3d_session\.cpp\.o$/]
  };
  const required = new Set(["Eigen 5.0.1", "CppNumericalSolvers (cppoptlib)"]);

  for (const entry of linkMap.split("\n").map(line => line.trim()).filter(Boolean)) {
    if (/gemmi/i.test(entry)) failures.push(`link-map.txt names forbidden gemmi code: ${entry}`);
    if (firstParty.patterns.some(pattern => pattern.test(entry))) continue;
    const component = components.find(candidate => candidate.patterns.some(pattern => pattern.test(entry)));
    if (!component) {
      failures.push(`link-map.txt names ${entry}, which has no license entry in scripts/audit-avogadro3d-module.mjs`);
    } else {
      required.add(component.name);
    }
  }

  for (const component of components) {
    if (!required.has(component.name)) continue;
    const licensePath = join(adapterRoot, "vendor", "licenses", component.license);
    let text = "";
    try {
      text = readFileSync(licensePath, "utf8");
    } catch {
      failures.push(`Missing license text for ${component.name}: packages/avogadro3d-adapter/vendor/licenses/${component.license}`);
    }
    if (!text.trim()) failures.push(`Empty license text for ${component.name}: packages/avogadro3d-adapter/vendor/licenses/${component.license}`);
    const heading = `Avogadro 3D module: ${component.name}`;
    if (!notice.split("\n").includes(heading)) failures.push(`NOTICE is missing heading: ${heading}`);
  }

  for (const [name, source] of [["CMakeLists.txt", cmake], ["engine3d-module.yml", workflow]]) {
    if (matchesForbiddenPattern(source, /gemmi/i)) failures.push(`${name} must not name gemmi.`);
  }

  if (failures.length > 0) {
    console.error(failures.join("\n"));
    process.exit(1);
  }

  console.log("avogadro3d module audit passed");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await audit();
