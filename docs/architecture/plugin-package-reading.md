# Reading a local plugin package

**Plugins ▸ Add plugin from package…** lets the user pick a plugin `.zip`. The native file dialog
grants filesystem scope for that one file, not for the `<name>.zip.sha256` that `pnpm plugin:package`
writes beside it, so the webview cannot read the checksum itself. The main-window-only command
`read_plugin_package` (`apps/desktop/src-tauri/src/plugin_package.rs`) reads both, without widening
the webview's scope.

## What it does

1. Opens the ZIP with no-follow on the final component and requires a regular file.
2. Takes the opened handle's real final path (`fcntl(F_GETPATH)` on macOS,
   `GetFinalPathNameByHandleW` on Windows) and checks it against the dialog-granted scope. A
   folder link that existed before the pick, or a Windows 8.3 short name, therefore resolves to the
   real file before anything is authorized.
3. Derives the checksum name from that final long name plus `.sha256`, opens it the same way, and
   requires it to share the ZIP's final parent folder (Windows compares names case-insensitively).
4. Reads both byte streams from the validated handles, never by reopening a path, within the size
   caps (200 MiB ZIP, 4 KB checksum), and returns them as one binary IPC response with a length
   header. The ZIP is read once, straight into a buffer sized for the header, checksum and ZIP, so
   a package costs one copy of itself in the native process; the ZIP's reported length is checked
   against the cap before it is read, and the read itself is capped too.

The checksum is optional (ADR-0029 §4): if the sibling does not exist, the install goes ahead and
is not marked verified. A sibling that exists but is a link, not a regular file, too large,
unreadable, malformed or mismatched is refused. Every other install gate (CRC-32 per entry,
manifest, `apiVersion`, worker handshake, path-traversal guards) still runs.

## Threat model

In scope: a webview caller passing a path the user did not pick, short-name and case aliases, and
links present before the pick.

Out of scope: another process, running as the same user, that renames or relinks the package's
folders while the read is in progress. Such a process can already read every file the user can, and
can replace the ZIP and its checksum together, so winning that race gains it nothing. The checksum
guards against accidental corruption, not against an attacker on the machine; it is not a signature
(see `docs/plugin-architecture/AUTHORING.md`). Tauri's own filesystem plugin has the same
path-based boundary.

## Size limits

The native cap (`MAX_ZIP_BYTES` in `plugin_package.rs`) and the archive reader's
`maxCompressedBytes` (`pluginPackageArchive.ts`) are the same number, 200 MiB, and
`pluginPackageLimits.test.ts` fails if they differ. The reader also refuses more than 1024 entries,
200 MiB for one entry, 256 MiB unpacked in total, and a 200:1 compression ratio for any one entry,
all judged from the archive's directory before any entry is inflated. The update download applies
the same compressed cap to the release asset's published size, its `Content-Length`, and the bytes
actually received.

Inspecting a package holds the ZIP and the unpacked entries at the same time. Measured by the opt-in
`pluginPackageMemory.test.ts` (Node, a 190 MiB package, 10 MiB under the 200 MiB limit, whose large file
is incompressible, run once stored and once deflated), the JavaScript buffers peak at about 2.0 times the
package size (2.00x stored, 2.09x deflated): the ZIP plus one unpacked copy of each file. Process memory
(RSS) peaks higher, at about 3.0 times (stored) to 3.4 times (deflated); the extra is outside the
JavaScript buffers and is probably the transient copy Web Crypto makes of its input while hashing (not
isolated by the test). After the caller released the ZIP, buffers fell to about 1.0 times, and to zero once
the inspection was released. A deflated entry is inflated straight from a view onto the ZIP
in 64 KiB slices into one buffer sized from the entry's declared length, so inflation adds no
package-sized copy of the compressed data. These figures are from Node; the webview engines on macOS
and Windows were not measured. The package is hashed once, and that digest is both compared with the
sidecar and recorded.

## Releasing buffers

A package-sized buffer is emptied the moment nothing needs it, rather than left for the garbage
collector, which is paced by the JavaScript heap and not by external memory (`releasePackageBuffers.ts`).
It empties an `ArrayBuffer` with `ArrayBuffer.prototype.transfer(0)` where that exists and does nothing
where it does not (older WebKit), never throws, and never empties a buffer that only part of is
covered by the view it was given, because another view may still need the rest.

- The IPC response (checksum header plus ZIP) and the downloaded ZIP are emptied after inspection, whether
  it reviewed or refused the package: the unpacked entries are separate buffers, and the checksum and manifest
  are copied out first. A download that fails, times out, is cancelled or arrives short empties what it had
  preallocated.
- The unpacked entries are emptied when the package is refused during inspection (including entries unpacked
  before a later one failed), and when an install or update returns or throws. Cancel, picking or preparing
  another package, the catalog changing under a prepared update, closing the dialog, and a download
  that finishes after the dialog closed all empty a held review; the dialog never does so while an
  install or update is using it.
- A package whose files were emptied cannot be installed again: install refuses it by name rather than
  writing empty files. Choose the package again.

This changes when memory is returned, not what is staged: install still inspects the package, stages every
entry, then commits, and the storage layout is unchanged.

Update downloads are read into one buffer sized from `Content-Length`, but never larger than the cap or the
size the release publishes for the asset; bytes sent beyond that are still bounded by the cap and then
fail the checksum. An empty chunk is not progress. The optional `limits` parameters of the inspection
and download functions can only tighten the defaults.

ChemDraft writes the open-document session (the same strict write the app updater uses) before it reads a
picked package of 100 MiB or more, before it downloads an official install or update whose published size is
100 MiB or more, and whenever the picked file's size cannot be read, because a large install can exhaust the
webview's memory. If that write fails, the install is refused with a message that nothing was installed, and
nothing is read, downloaded or staged. `LARGE_PLUGIN_PACKAGE_BYTES` (`pickPluginPackage.ts`) holds the threshold.
Where the host passes no hook (web build, tests) there is no write.

The update download's timeout is a no-progress timeout (60 seconds without response headers or body
bytes) with a 2 hour ceiling, not a fixed total.
