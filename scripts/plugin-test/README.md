# Large plugin package test tool

Hands-on tests of large plugin installs. `make-large-plugin-packages.mjs` builds oversized plugin packages
so you can try the 500 MiB package limit and the 200:1 compression-ratio limit in the real installer, on
macOS and Windows alike. It is a test tool only: the app and its bundles never import it.

It uses Node built-ins only (no bash, no zip tool), builds paths with `node:path`, and writes only into the
folder given by `--out`. Without `--out` it creates a new folder under `os.tmpdir()` and prints it.

## Make the packages

```bash
# 1. Build a small valid base package. The plugin folder is a positional argument; the zip lands in
#    dist/plugin-packages/ at the repository root (override with --out).
pnpm plugin:package -- examples/plugins/mass-fragment-demo
#    -> dist/plugin-packages/mass-fragment-demo-0.0.0.zip (+ .zip.sha256)

# 2. Build the large packages from it.
node scripts/plugin-test/make-large-plugin-packages.mjs --base dist/plugin-packages/mass-fragment-demo-0.0.0.zip [--out <dir>] [--scale <bytes per MiB>]
```

`plugin:package` refuses a plugin folder with uncommitted or untracked files (it checks only that folder, via
`git status`), so commit or clean `examples/plugins/mass-fragment-demo` first. The zip's name is the folder name
plus the version in its `package.json`.

Exit codes: 0 all packages written, 1 a run-time failure (missing or unreadable base, disk error), 2 bad
arguments.

The base package's entries are copied unchanged and one extra entry is added:

| File | Added entry | Expected install result |
|---|---|---|
| `big-480.zip` | 480 MiB random, stored | accepted |
| `big-480-deflate.zip` | 480 MiB random, deflated | accepted |
| `big-limit.zip` | stored, sized so the whole zip is exactly 500 MiB (524,288,000 bytes) | accepted |
| `big-501.zip` | 501 MiB random, stored | refused: over the package limit |
| `bomb.zip` | 64 MiB of zeros, deflated | refused: over the 200:1 compression ratio |

Where each refusal shows up: the 200:1 refusal (`bomb.zip`) comes from the TypeScript inspector
(`inspectPluginPackage`). The desktop app reads the file through its native reader first, so an oversized package
(`big-501.zip`) is refused there with that reader's message, `Plugin package exceeds the 524288000-byte limit.`,
not the TypeScript "compressed bytes, exceeding ChemDraft's 524288000-byte package limit" one. Expect the native
text in the app; the TypeScript text appears only in the tests below.

Each zip gets a `<name>.zip.sha256` sidecar, and `SHA256SUMS` lists them all. The full-size run writes about
2 GiB; make sure the output folder has room.

`--scale <bytes per MiB>` shrinks every size (default 1048576). `--scale 1024` finishes in seconds.

## Test the tool

```bash
pnpm -s vitest run --configLoader runner scripts/plugin-test
```

The test builds the packages at a small scale and checks them against `inspectPluginPackage` with the
production limits scaled the same way. To check full-size packages instead, set `LARGE_PACKAGES_FULL_DIR` to a
folder made with the default scale; those tests are skipped otherwise.
