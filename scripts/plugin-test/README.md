# Large plugin package test tool

Hands-on tests of large plugin installs. `make-large-plugin-packages.mjs` builds oversized plugin packages
so you can try the 500 MiB package limit and the 200:1 compression-ratio limit in the real installer, on
macOS and Windows alike. It is a test tool only: the app and its bundles never import it.

It uses Node built-ins only (no bash, no zip tool), builds paths with `node:path`, and writes only into the
folder given by `--out`. Without `--out` it creates a new folder under `os.tmpdir()` and prints it.

## Make the packages

```bash
pnpm plugin:package            # builds a small valid package .zip; note its path
node scripts/plugin-test/make-large-plugin-packages.mjs --base <package.zip from pnpm plugin:package> [--out <dir>] [--scale <bytes per MiB>]
```

The base package's entries are copied unchanged and one extra entry is added:

| File | Added entry | Expected install result |
|---|---|---|
| `big-480.zip` | 480 MiB random, stored | accepted |
| `big-480-deflate.zip` | 480 MiB random, deflated | accepted |
| `big-limit.zip` | stored, sized so the whole zip is exactly 500 MiB (524,288,000 bytes) | accepted |
| `big-501.zip` | 501 MiB random, stored | refused: over the package limit |
| `bomb.zip` | 64 MiB of zeros, deflated | refused: over the 200:1 compression ratio |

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
