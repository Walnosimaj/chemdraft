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
   caps (500 MiB ZIP, 4 KB checksum), and returns them as one binary IPC response with a length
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
`maxCompressedBytes` (`pluginPackageArchive.ts`) are the same number, 500 MiB, and
`pluginPackageLimits.test.ts` fails if they differ. The reader also refuses more than 1024 entries,
500 MiB for one entry, 640 MiB unpacked in total, and a 200:1 compression ratio for any one entry,
all judged from the archive's directory before any entry is inflated. The update download applies
the same compressed cap to the release asset's published size, its `Content-Length`, and the bytes
actually received.

Inspecting a package holds the ZIP and the unpacked entries at the same time, so memory for a
package of N bytes is about 2N (the ZIP plus one unpacked copy of each stored file). Update
downloads are read into one buffer sized from `Content-Length`; bytes sent beyond the declared
length are still bounded by the cap. The update download's timeout is a no-progress timeout (60
seconds without response headers or body bytes) with a 2 hour ceiling, not a fixed total.
