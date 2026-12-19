# Linux release

Linux is one of the four required builds of every release ([four-builds.md](four-builds.md)),
beside the Apple-silicon DMG, the Intel DMG and the Windows installers. It is built from the same
commit, under the same version and the same release tag, `v<version>`, and a release is not
published without it. The Linux build of 1.2.3 is ChemDraft 1.2.3, with no suffix. The release
requires both packages, each with its `.build.json` record and updater `.sig`, plus
`latest-linux.json`. The release checker validates their names, version, hashes, sizes, commit and
updater signatures against the same release tag as the macOS DMGs and Windows installers. The
GitHub-hosted Ubuntu 22.04 runner builds both packages in `linux-release.yml`.

| Package | For | Install |
| --- | --- | --- |
| `ChemDraft_<version>_amd64.deb` | Ubuntu 22.04+, Linux Mint 21+, Debian 12+, Pop!_OS, elementary OS, Zorin | `sudo apt install ./ChemDraft_<version>_amd64.deb` |
| `ChemDraft_<version>_amd64.AppImage` | x86-64 distributions with glibc 2.35 or later and compatible host graphics libraries | `chmod +x ChemDraft_<version>_amd64.AppImage && ./ChemDraft_<version>_amd64.AppImage` |

For 1.2.3 these are `ChemDraft_1.2.3_amd64.deb` and `ChemDraft_1.2.3_amd64.AppImage`, the files
Tauri writes, unrenamed. The `.deb`'s package version is `<version>` (`1.2.3`). No release file has
`-beta` in its name and no `.rpm` is ever released: the release checks refuse both.

`SHA256SUMS-linux.txt` lists both package checksums. The combined `SHA256SUMS.txt` covers all
other attached release assets, including the Linux packages, their records and `.sig` files, and
`latest-linux.json`.

## Why Ubuntu 22.04

A Linux binary links against the glibc and WebKitGTK of the machine it is built on and runs only on
systems with the same or newer versions. Building on the oldest supported base (22.04, glibc 2.35,
WebKitGTK 4.1) covers Linux Mint 21 and 22 and every Ubuntu LTS still in support. Move the runner
forward only when 22.04 leaves support.

## Releasing

After creating the draft release (same as for Windows):

```sh
gh workflow run linux-release.yml --ref v<version> -f ref=v<version> -f upload_to_release=v<version>
```

The workflow:

1. Checks that `ref` is a tag (or full SHA) and that `upload_to_release` is `v<app version>`.
   For uploads, the build ref must also match the workflow commit.
2. Builds the OPSIN Java runtime on the runner and smoke-tests it (benzene). Then, right before
   bundling, it fails unless `Cargo.lock` is current (`cargo metadata --locked`) and
   `git status --porcelain --untracked-files=normal` is empty, printing any dirty paths: the
   footer's build stamp says `+dirty` otherwise. It builds a stable `.deb` and AppImage
   (`CHEMDRAFT_STABLE_BUILD=1`, no worktree label) and fails if the bundle build left the tree
   dirty. Any failure fails the job.
3. Keeps Tauri's own file names, `ChemDraft_<version>_amd64.deb` and
   `ChemDraft_<version>_amd64.AppImage`, and checks that the `.deb`'s control `Version` is
   `<version>`. Then it checks the bundle identity and that the `.deb` carries `chemdraft`, the
   OPSIN runtime and the bundled licences, is the `chem-draft` package with a `control.tar.gz`
   control member, and names the app ChemDraft in its desktop entry. Interactive 3D's engine is the
   WebAssembly module inside the app's web assets, so there is no separate 3D binary to check. The
   `.deb` is final as Tauri wrote it, so the workflow signs it for the updater here.
4. Repacks the AppImage after Tauri bundles it, then re-extracts the repacked AppImage to check it.
   It uses the host's Wayland and compiler runtime libraries and the host's `libgpg-error.so.0`. It also removes the bundled copies of libraries
   that host Mesa (`libEGL_mesa`, `libgallium`, `libgbm`, the DRI drivers) depends on, so the
   Ubuntu 22.04 copies never shadow the host's newer ones: `libzstd.so*`, `libelf.so*` and
   `libelf-*.so`, `libffi.so*`, `libXau.so*`, `libXdmcp.so*`, `libxcb-randr.so*`,
   `libxcb-shm.so*`, `libbsd.so*`, and `libmd.so*`. Each is a standard base package on every
   supported host (on Debian and Ubuntu: `libzstd1`, `libelf1`, `libffi8`, `libxau6`,
   `libxdmcp6`, `libxcb-randr0`, `libxcb-shm0`, `libbsd0`, `libmd0`); `libxcb.so.1` stays
   bundled. The job verifies that the finished image contains none of these and no `libwayland-*`,
   `libstdc++.so*`, or `libgcc_s.so*` files or symlinks. The job logs the bundled shared libraries
   under `usr/lib` and rejects bundled `libEGL*`, `libGL.so*`, `libGLX*`, `libOpenGL.so*`,
   `libGLESv1_CM.so*`, `libGLESv2.so*`, `libGLU.so*`, `libGLdispatch*`, `libgbm*`, `libdrm*`,
   `libglapi*`, `*_dri.so`, `libvulkan*`, and any `dri` directory or symlink.
   The repack lets ChemDraft select the GTK backend and sets absolute paths for the WebKit injected
   bundle and bundled GIO modules in the AppRun hook. WebKitGTK starts its helpers relative to the
   working folder set by AppRun. The workflow signs the AppImage for the updater after the repack.
5. Records the source commit and final bytes of each package, writes `latest-linux.json` from the
   two `.sig` files and the release download URLs, and verifies every signature over the exact
   bytes it stages. It stages the packages, records, `.sig` files, `latest-linux.json` and
   checksums as the `linux-release-amd64` workflow artifact.
6. Runs independent smoke jobs on **Ubuntu 22.04 and 24.04**. Each downloads and verifies the same
   22.04-built packages against `SHA256SUMS-linux.txt`. The jobs run both package checks, even
   when the AppImage or the other runner fails.
7. The Debian sid, Fedora and Arch container checks, including the native-Wayland AppImage and
   .deb jobs, also have to pass before upload. After the
   smoke jobs pass, the workflow fetches the draft's tag and checks that it resolves to the build
   commit. It uploads to the existing draft, validates the attached builds, and refreshes the
   combined checksums.

Write the Linux release notes in `release-notes/linux-<version>.md`. The
[release body generator](four-builds.md#draft-the-body-on-macos) always writes the `## Linux`
section from that file, after the macOS and Windows sections, and lists both packages; a missing
notes file fails the command. It also requires the complete verified Linux set in the assets
directory (both packages, their records and `.sig` files, and `latest-linux.json`) and fails,
naming what is missing, without it. Use `--gap "linux:feature and reason"` for any Linux feature
gap. After the release is published, commit `latest-linux.json` to `main` with the other feeds
through the normal PR flow.

## Ubuntu smoke diagnostics

Both runners use the package smoke composite action shared with the container workflow. Each
runner restores the AppImage's executable bit and launches it with `--appimage-extract-and-run`
before apt installs the `.deb` and its dependencies. Each launch uses Xvfb, Openbox, a private
D-Bus session, and fresh XDG directories. Xvfb selects a free display with RANDR and GLX enabled,
and the action waits for Openbox readiness. The action checks that the app and a WebKit web process
start and a ChemDraft window appears within 60 seconds. The app must stay up for another 20 seconds,
with a visible window and live web process at the end. A WebKit web process crash or app panic fails
the check. The harness matches processes and windows to the active launch by process ancestry.
The smoke test also reports EGL display initialization failures and logs the display backend settings.
For the AppImage, it checks that the extracted GTK hook preserves the caller's backend, the
exported resource paths point inside the extraction, and ChemDraft reads relative document
arguments from two separate launch folders on startup and single-instance handoff.

The `linux-smoke-amd64-ubuntu-22.04` and `linux-smoke-amd64-ubuntu-24.04` artifacts preserve
package setup, library versions, display, app, and process logs even when smoke fails. The harness
records the traced launch's exit status and any encoded signal, and labels signals it sends during
cleanup. It also records profile contents and the single-instance D-Bus name owner. The `ldd` logs
cover the app and WebKit helpers, using installed paths for the `.deb` and AppRun's library paths
for the AppImage. Compare the reported package versions across runners since `4.1` names the
WebKitGTK ABI.

A failed launch gets a GDB retry with a fresh profile and D-Bus session and synchronous GTK X11
errors. The retry times out after 90 seconds, with a further ten seconds before SIGKILL. It records
thread stacks if GDB catches a fatal signal or reaches an exit breakpoint. For the AppImage, the
action uses a disposable extraction so the app under GDB has AppRun's environment and GDB can use
host libraries and Python. A successful retry leaves the original failure in place. GDB frame
detail depends on the binary's available symbols.

## Container smoke test

A tester can run ChemDraft with `CHEMDRAFT_PALETTE_FOCUS_LOG=1` to get one `[palette-focus] linux-acquire` line per field click on stderr; the smoke sets it.

Pull requests changing Linux packaging paths, any desktop Rust source, `Cargo.toml` or `Cargo.lock`
also build and smoke-test packages from the PR head.

Build and test both packages using the workflow from a branch or tag:

```sh
gh workflow run linux-container-smoke.yml --ref <branch-or-tag>
```

To test existing packages, add `-f artifact_run_id=<linux-release-run-id>` and optionally
`-f artifact_name=<name>` (defaults to `linux-release-amd64`). A reusable caller can also supply
`artifact_name` for packages uploaded earlier in the same run. Reusable callers need
`actions: read` for artifact downloads. The shared build runs with read access.

The workflow checks Debian sid and Fedora under Xvfb and headless Weston, and Arch under Xvfb.
AppImage jobs extract the image and use its library search path to check host Mesa, DRI, GBM and
DRM dependencies with `ldd`; missing or AppImage-shadowed dependencies fail the job. The containers install
libgpg-error as a desktop system would. Debian installs the
.deb with apt and Fedora extracts its payload and runs it with Fedora's libraries. Each job
uploads display, app, and process logs. These tests cover startup and subprocess crashes. GPU
rendering still needs a desktop check. The privileged containers allow `strace` to trace the app
and glycin's bubblewrap to create user namespaces. Weston runs the AppImage both with and without
XWayland.

On Ubuntu and in the Xvfb container jobs, readiness requires the Main Toolbar window and more
than 16 distinct colors in the document screenshot below the native menu bar. The check reads
the Main Toolbar and Drawn Structure Settings entries from the GTK **View > Toolbars** accessibility
tree. It uses `xclip` and real keyboard shortcuts to round-trip plain SMILES text and the native
ChemDraft selection format through the X11 clipboard. Inspector digit entry and preservation of the
drawing during that entry are skipped because the package harness has no document snapshot reader.

The Debian and Fedora Wayland jobs where ChemDraft uses XWayland (both packages, by default) also
run `.github/workflows/linux-package-smoke/toolbar-field.py` twice: once under headless Weston
(`--compositor weston`) and once under a virtual KWin (`--compositor kwin`, which runs
`kwin_wayland --virtual --xwayland`; the jobs install Debian's `kwin-wayland` or Fedora's
`/usr/bin/kwin_wayland`). Each run starts its own compositor with XWayland, pastes
propane and reads the document back with **Edit > Paste**, **Select All**, **Copy As > SMILES** and
**Copy**, opens Drawn Structure Settings from **View > Toolbars**, clicks into one of its number
fields with an XTEST click and types `30`. Under KWin it first clicks an empty area of the
document's canvas with an XTEST click, as a user would to bring ChemDraft to the front, waits
until the document has focus (falling back to `xdotool windowfocus`, and saying so, if KWin did
not focus it on the click), and chooses **Select All** again, since that click clears the
selection. Those fields are enabled only while a molecule is
selected, which **Select All** leaves in place. It finds the field over AT-SPI as WebKitGTK exposes
it (a spin button, or an editable entry named for a number field, that is enabled or sensitive;
the AppImage's WebKitGTK reports these fields with the role "embedded", and the log notes it),
clearing libatspi's cache before each scan, and logs every candidate it saw. When it finds none,
it also logs the palette's accessibility tree, so the log shows whether the web content, the
selection or only the field's state was missing. It chooses every menu command over AT-SPI rather than
typing its shortcut, because the compositor's X window manager decides where X keyboard focus goes and
can undo a focus change that `xdotool` makes. It first requires that no ChemDraft window other
than the document has focus, since the Edit commands follow the focused window. Under KWin it passes only
if the field's value changed and the document's Copy As SMILES text and native selection JSON
did not. KWin's X window manager honors a client's own focus request, as on KDE Plasma, so the
KWin run is the pass/fail check for click-to-focus in a toolbar field. Under Weston only the
chemistry must stay the same: an unchanged field is logged as a notice, not a failure, because
Weston cannot test click-to-focus (below). The native Wayland job does
not run it: Weston has no protocol that lets a test client type into another client's window, and
`xdotool` reaches X11 windows only. KWin and Weston still differ from Mutter and other X window
managers, so a pass does not prove focus handling under every desktop.

KWin 6 routes XWayland's XTEST input, which is what `xdotool` sends, through libei, and by default
it holds that input behind a "Remote Control" prompt (`kwin_eis_prompter`) until someone presses
Allow. Before starting KWin, the check writes `XwaylandEisNoPrompt=true` in group `[Xwayland]` to
the `kwinrc` in the session's own `XDG_CONFIG_HOME`. That is the setting System Settings' "Legacy
X11 App Support" page writes, and it makes KWin accept XWayland's input without asking (KWin 6.7.4
and 6.8.3, `src/kwin.kcfg` and `src/plugins/eis/xwaylandeiscontext.cpp`). The log says which input
path XWayland used (libei when its process has `LIBEI_SOCKET`) and whether the prompt appeared.

Weston cannot test click-to-focus, whatever the app does, so its run is not a focus gate; it
keeps its setup, accessibility and chemistry checks. Weston's X window
manager gives X focus only to the window the compositor last activated and resets any other
focus change a client makes; it ignores `_NET_ACTIVE_WINDOW`. The compositor activates a window
only on input from a Wayland seat. Headless Weston has no seat unless started with `--fake-seat`,
and XTEST clicks never leave XWayland, so X focus stays on Weston's 1x1 no-focus window. Under both
compositors ChemDraft writes one `[palette-focus] linux-acquire` line per field click to its log on
Linux, whatever the agent-bridge setting, and the script prints those lines: they show whether the
click reached the app (`gtk-click`), whether a ChemDraft window had focus when the request ran
(`app-foreground=`) and when one last lost focus relative to the press (`app-focus-lost=`, such
as `40ms-before-press` or `never`), which X window held the keyboard when the request ran
(`focus-holder=`, one of `chemdraft(0x...)`, `none`, `pointer-root`, `root`, `wm(0x...)`,
`other(0x...)`, `unknown`, or `n/a` off X11, followed by `net-active=` with the root window's
`_NET_ACTIVE_WINDOW`), what its focus gate decided (`request=`), whether it called
`XSetInputFocus`, and which X window held focus afterwards. The script then repeats
`app-foreground`, `app-focus-lost`, `request` and `outcome` for each line. If moving the pointer to the field
does not take, the script retries a few times and then moves it with relative XTEST motion before
it gives up, and prints XWayland's libei lines from `display.log`.

Linux follows Windows and macOS (owner decision, 2026-11-21): a click on a palette field while
another application is really in front does not take the keyboard. The keys stay with that
application, and the user clicks a ChemDraft window first. The only exception covers the X11
focus handoff race. A window manager may move X focus off the document as it offers the click to
the palette, which does not accept focus until the field asks, so no ChemDraft window has focus
when the request runs although ChemDraft was in front at the press.

Without a focused ChemDraft window, the gate needs positive evidence of that race. It lets a
request through only when all of these hold:

- a live GTK button press on that same palette backs it, with an X server time, less than one
  second old;
- the X window holding the keyboard when the request runs is a ChemDraft window (a toplevel or a
  child of one), or nobody's: `None`, `PointerRoot`, the root window, or a window no client
  manages, which is the window manager's own no-focus window. ChemDraft reads this with
  `XGetInputFocus`, walking up the window tree for a ChemDraft window or a window carrying
  `WM_STATE` (a managed client), and down through a window manager frame to its client. A
  `_NET_ACTIVE_WINDOW` on the root window that names another client counts as that client
  holding the keyboard;
- a ChemDraft window lost toplevel focus at most 300 ms before the press, or after it. The
  handoff happens within the dispatch of the press itself, so the loss should land within
  milliseconds of it (`app-focus-lost=` in the log shows the real figure); a person who switches
  away first needs about 400 ms just to move a hand from the keyboard to the mouse (the
  Keystroke-Level Model's homing time).

When another client holds the keyboard, the gate refuses with `denied:other-app-focused`, however
recently ChemDraft lost focus: Alt+Tab to a terminal and an immediate click on a palette field
leaves the keys with the terminal. A failed X query refuses with `denied:focus-holder-unknown`.
Otherwise a press with no recent ChemDraft focus loss is refused with
`denied:app-not-focused-at-press`, and a request with no live press with
`denied:app-not-focused` (a JavaScript-only or delayed request, a press older than one second,
one with no X server time, or one on another window). Hidden and minimized palettes are always
refused. The X server ignores `XSetInputFocus` with a click time older than the last focus
change, so a click followed by a switch to another application cannot pull focus back.

One limit remains, under XWayland only. A native Wayland application (one not running through
XWayland) in front is invisible to X: the compositor's X window manager leaves X focus on its
no-focus window, on `None`, or on the ChemDraft window that last had it, and `_NET_ACTIVE_WINDOW`
names no X window. The handoff itself can produce the same readings, so ChemDraft cannot tell the
two apart, and only the 300 ms bound applies. A palette click within 300 ms of switching from
ChemDraft to a native Wayland application can still take the keyboard. Under native Wayland
(`CHEMDRAFT_NATIVE_WAYLAND=1`), ChemDraft makes no X focus call and the compositor alone decides
whether the palette gets focus. Without any window manager, no window carries `WM_STATE`, so
another client's window reads as a window manager window and, again, only the 300 ms bound
applies.

## Updates

ChemDraft on Linux updates itself with the same Tauri updater as Windows
([`windows-updates.md`](windows-updates.md)), and behaves the same way: a released build checks at
most once a day, 15 seconds after launch; it asks before installing and never installs silently;
**File > Check for Updates…** checks on demand and reports every result. A branch build or a
`pnpm dev` session never checks.

**Feed and key.** `https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest-linux.json`, on
`main` next to `latest.json` and `latest-allusers.json`, set in
`apps/desktop/src-tauri/tauri.linux.conf.json` (Tauri merges it on Linux only). A stable build reads
its feed only from `main`; a test feed is set only through a test-workflow input, never in shipped
config. The feed has exactly two keys, `linux-x86_64-deb` and `linux-x86_64-appimage` (no RPM, ever),
and each `signature` is the minisign signature of the exact published file, made with the same key
as Windows (`TAURI_SIGNING_PRIVATE_KEY`; the public key in `tauri.linux.conf.json` equals the one in
`tauri.windows.conf.json`, which a Rust test checks).

**Signed version.** `plugins.updater.requireSignedVersion` is `true` in `tauri.linux.conf.json`, as
on Windows. Each `.sig` must carry the version it is released as, `version:<version>` in its trusted
comment, which the signature covers; the app installs a package only when that version equals the
feed's `version`. `linux-build.yml` signs each final package with
`tauri signer sign --app-version "$VERSION"` (Tauri CLI 2.11.5, pinned in `apps/desktop/package.json`;
`$VERSION` is the `tauri.conf.json` version the packages were built with). `updater-signature.mjs
--version`, `linux-update-manifest.ts` and the release asset checker refuse a signature whose signed
version is missing or differs from the feed's. Every Linux release signed this way is accepted by
every ChemDraft that updates on Linux, since the setting ships with the first Linux updater.

**Which package updates.** Tauri's bundler writes the package type into the binary, and ChemDraft
reads it natively (`linux_update_package` in `apps/desktop/src-tauri/src/app_update_install.rs`). On
Linux ChemDraft answers all four of the updater plugin's commands itself (`download_and_install`
included), and each refuses a run that is neither package before doing anything else:

| Run | Update |
| --- | --- |
| `.deb`: the running binary is exactly `/usr/bin/chemdraft` **and** `dpkg-query -S /usr/bin/chemdraft` (run unprivileged, by absolute path) names this build's own package (`chem-draft`; `chem-draft-dev` for a branch build) | reads `linux-x86_64-deb`, downloads and verifies it, then installs it through pkexec and ChemDraft's own administrator side (below); the system asks for the administrator password |
| AppImage (`$APPIMAGE` set to an absolute path) | reads `linux-x86_64-appimage`, downloads and verifies it, then replaces the file at `$APPIMAGE` in one atomic rename (below) |
| anything else: `cargo run`, `./run-app --dev`, a binary copied or renamed out of a package, a repack owned by another package, an RPM, a failed `dpkg-query` | File > Check for Updates… says to get new versions from the releases page (`https://github.com/jgassens/ChemDraft/releases`); nothing is ever checked or downloaded, and the native side refuses too |

`chem-draft` is the `.deb`'s control `Package:` name: Tauri's deb bundler writes the product name
in kebab case. A branch build is "ChemDraft (dev)" (`scripts/desktop-tauri.mjs` overlays it with
`--config` unless `CHEMDRAFT_STABLE_BUILD=1`), so its package is `chem-draft-dev`. Each build
expects its own name and no other: `build.rs` reads the effective product name the way tauri-build
does (the config files, then the CLI's `--config` overlays from `TAURI_CONFIG`) and compiles it in,
and `expected_deb_package_name` in `apps/desktop/src-tauri/src/app_update_root.rs` takes its kebab
case. A dev build never installs or detects the stable package, nor the other way round; a build
with no product name compiled in refuses every `.deb` update. The release and test-tag builds of
`linux-build.yml` set `CHEMDRAFT_STABLE_BUILD=1`, so they are stable builds (`chem-draft`).

**The `.deb` install, and why root re-verifies.** The plugin's download checks the signature, but
the package then sits in a folder the user owns. The root step reads the package once into memory,
checks its signature and version there, and installs a copy in a root-owned folder. The app stages the verified bytes in a private folder under
`$TMPDIR` and runs, once:

```text
/usr/bin/pkexec --disable-internal-agent /usr/bin/chemdraft --chemdraft-install-update <staged .deb> <base64 minisign signature from the feed>
```

`main.rs` hands that argument to `app_update_root.rs` before any Tauri, GTK or webview code runs
(on Linux only; elsewhere the flag means nothing). As root, that side:

1. refuses unless the arguments are exactly the flag, an absolute path and a base64 signature, and
   unless it is root started by pkexec (effective uid 0, `PKEXEC_UID` set);
2. opens the staged file without following a final symlink (and non-blocking, for a FIFO), requires a regular file of at most 1 GiB, and reads it into memory once;
3. verifies the minisign signature over **those in-memory bytes** against the updater public key
   compiled into the binary (`UPDATER_PUBLIC_KEY`, kept equal to `tauri.linux.conf.json` and
   `tauri.windows.conf.json` by a Rust test);
4. reads the control file from the same bytes and requires `Package:` to be this build's own name
   (`chem-draft`, or `chem-draft-dev` for a branch build), and a `Version:` strictly newer than the
   installed one (`/usr/bin/dpkg-query -W -f='${Version}' chem-draft`, compared with
   `/usr/bin/dpkg --compare-versions <new> gt <installed>`): only a version newer than the
   installed one is installed. The control member must be `control.tar.gz`
   (what Tauri's deb bundler writes) or an uncompressed `control.tar`, at most 1 MiB both packed
   and unpacked; `control.tar.xz` and `control.tar.zst` are refused, since the administrator side
   carries no decompressor but gzip;
5. writes the bytes into a fresh root-owned 0700 folder (`mkdtemp` of
   `/var/cache/chemdraft-update-XXXXXX`) and runs
   `/usr/bin/dpkg --refuse-downgrade --skip-same-version -i` on that copy, with stdin closed and only
   `PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin` and
   `DEBIAN_FRONTEND=noninteractive` in its environment; the folder is removed afterwards. dpkg
   also checks the version itself, with those flags. dpkg skips a package that is not newer and still exits 0, so the
   installed version is read again and must equal the package's (`dpkg --compare-versions
   <installed> eq <new>`); otherwise the update reads as "not newer" (exit 69).

The password prompt is the `org.chemdraft.update` polkit action
(`apps/desktop/src-tauri/linux/org.chemdraft.update.policy`, installed by the `.deb` as
`/usr/share/polkit-1/actions/org.chemdraft.update.policy`): "ChemDraft needs your password to
install the update.", `auth_admin` for every session kind, for `/usr/bin/chemdraft` with first
argument `--chemdraft-install-update`. ChemDraft never falls back to a password box of its own, to
`sudo` or to a terminal.

**The AppImage install.** `$APPIMAGE` is resolved first, so when it is a symlink the real file is
replaced and the symlink keeps pointing at it. The new bytes go to a new file with a random name in
the same folder (created exclusively, no symlink followed), which gets the old file's permission
bits (the executable bit included), is fsynced, and is renamed over the real file in one step; the
folder is then fsynced. On any failure before the rename the temporary file is removed and the
original is left byte for byte as it was, so a crash never leaves the app missing or half written.
The running copy keeps the old image open; the restart starts the new one.

After a successful install the app does not exit by itself (unlike Windows): ChemDraft saves the
document session again and restarts into the new version (`relaunch_app`). If the save fails it does
not restart, and says to save, quit and reopen. After a failed install the downloaded package stays
in memory until the webview releases the update, which frees both.

**Failure messages.** Each is one sentence; the detail goes to the log. `<version>` is the update's
version, and "the releases page" links to `…/releases/tag/v<version>`.

| Failure | Message |
| --- | --- |
| password prompt cancelled (pkexec exit 126) | "Update canceled." Nothing ran as root; ChemDraft keeps running |
| no `pkexec`, no polkit agent, not authorized (pkexec exit 127) | "ChemDraft couldn't ask for the administrator password on this desktop, so ChemDraft <version> wasn't installed. Install the .deb by hand from the releases page: …" |
| signature check failed, on download or as root (exit 67) | "ChemDraft <version> wasn't installed: the download failed its signature check, so it may be damaged or not from ChemDraft. Nothing was installed." |
| the signature carries no version, or another version than the feed's (`requireSignedVersion`) | "This update's signature doesn't match its version. Nothing was installed." |
| signed, but not this build's Debian package (`chem-draft`, or `chem-draft-dev` for a branch build), or its control member is not `control.tar.gz`/`control.tar` within 1 MiB (exit 68) | "ChemDraft <version> wasn't installed: the download isn't ChemDraft's Debian package. Nothing was installed." |
| not newer than the installed version, or dpkg skipped it because the same or a newer version was installed meanwhile (exit 69) | "ChemDraft <version> wasn't installed: it isn't newer than the ChemDraft already installed. Nothing was installed." |
| installed version unreadable (exit 72) | "ChemDraft <version> wasn't installed: dpkg couldn't say which version of ChemDraft is installed. Install the .deb by hand from the releases page: …" |
| wrong arguments (exit 64) | "ChemDraft <version> couldn't be installed: ChemDraft's installer was started with the wrong arguments. Nothing was installed." |
| not root through pkexec (exit 65) | "ChemDraft <version> couldn't be installed: ChemDraft's installer runs only as administrator, through pkexec. Nothing was installed." |
| staged package missing, not a regular file, a symlink or over 1 GiB (exit 66) | "ChemDraft <version> couldn't be installed: ChemDraft's installer couldn't read the downloaded package. Nothing was installed." |
| root-owned copy failed (exit 70) | "ChemDraft <version> couldn't be installed: ChemDraft's installer couldn't copy the package to /var/cache. Nothing was installed." |
| `dpkg -i` failed (its own exit code, 1-63, passed through) or did not finish (exit 71) | "dpkg couldn't install ChemDraft <version> (it exited with code N / it was stopped). Install the .deb by hand from the releases page: …" |
| the download is not a Debian package (checked before pkexec) | "ChemDraft <version> wasn't installed: the download isn't a Debian package." |
| AppImage folder not writable (no permission, read-only file system) | "ChemDraft couldn't replace <path>: the folder isn't writable. Download <version> from the releases page: …" (`<path>` is the real file, after any symlink) |
| no network, timeout, 404 on the feed, malformed feed, no key for this package | "Couldn't check for updates: <reason>." |
| download failed | "Couldn't download ChemDraft <version>: <reason>. Nothing was installed." |
| `download_and_install` called on a supported run | "ChemDraft installs updates in two steps; download first, then install." |

The exit codes 64-72 are the administrator side's own (`RootRefusal` in `app_update_root.rs`);
none is 0 or one of pkexec's.

**Not supported:** RPM packages, distro repacks, ARM builds (their key is not in the feed, so the
check says the feed has no download for this package), delta updates, and any AppImage update
mechanism other than replacing the file (`.zsync`, AppImageUpdate).

**Checked only on Linux.** The unit tests run every decision on macOS and Windows too (argument
parsing, the signature, control and version checks over real signed fixture packages, the exit
codes and messages, the pkexec and dpkg command lines, the AppImage replacement in temporary
folders). What needs an Ubuntu machine with the `.deb` installed: that the polkit prompt shows the
ChemDraft message; cancel gives "Update canceled."; a real update installs and restarts; a
`pkexec /usr/bin/chemdraft --chemdraft-install-update` with an altered, unsigned, older or
same-version package is refused with the matching message and exit code; `dpkg-query -S
/usr/bin/chemdraft` names `chem-draft` (`chem-draft-dev` for a branch build); two updates approved
at once install only once; and an AppImage updates in place, through a symlink and
not in a read-only folder.

**What the release job must provide.** The published `.deb` must keep the control member Tauri's
deb bundler writes, `control.tar.gz`: the administrator side refuses `control.tar.xz` and
`control.tar.zst`, which `dpkg-deb --build` can write (its default compressor is xz, and zstd on
Ubuntu), so a `.deb` rebuilt without `-Zgzip` could make every update to it fail. The release
publishes the `.deb` as Tauri wrote it, and `linux-build.yml` checks its control member on the final
`.deb` before signing. The AppImage is repacked after Tauri bundles it, so a `.sig` from the bundler would
not match the published bytes. Sign the final `.deb` and AppImage after the last step that changes
them, as the Windows job does after Authenticode: `node apps/desktop/node_modules/@tauri-apps/cli/tauri.js signer sign --app-version
"$VERSION" <file>` with `TAURI_SIGNING_PRIVATE_KEY` set, then write `latest-linux.json` from those
`.sig` files and the final download URLs.

## Platform notes

- On Wayland with a non-empty `DISPLAY`, ChemDraft defaults to XWayland so it can position
  floating toolbars and dialogs. With no X11 display, GTK chooses native Wayland.
  `CHEMDRAFT_NATIVE_WAYLAND=1` skips this default and an explicit `GDK_BACKEND` takes precedence.
- Webview: WebKitGTK, origin `tauri://localhost` (as on macOS). Before startup on Linux,
  ChemDraft defaults `WEBKIT_DISABLE_DMABUF_RENDERER` to `1` to avoid Wayland graphics
  problems. An explicit value, including `0`, takes precedence.
  For AppImage launches, an explicit `EGL_PLATFORM` takes precedence. Otherwise, a `GDK_BACKEND`
  starting with `x11` or `wayland` selects that EGL platform. For other or unset backends, ChemDraft
  selects `wayland` when `WAYLAND_DISPLAY` is non-empty and `x11` otherwise.
- AppRun's working folder stays inside the image for WebKitGTK. ChemDraft resolves relative
  document arguments against the caller's `OWD` or home folder before opening or forwarding them.
  File dialogs use an explicit start path when supplied, otherwise they start in `OWD` or home
  (home also when `OWD` cannot be listed or entered).
- A document whose file name is not valid UTF-8 cannot be saved back in place, because the
  renderer keeps the path as text. ChemDraft refuses to open it and shows a message naming the
  file. A second AppImage launch forwards its other documents, shows the same message, and exits
  with status 1.
  ChemDraft starts its child processes in the home folder or a directory required by the tool.
- Linux session end uses the same recovery write as File ▸ Exit. The app requests it on SIGTERM,
  SIGINT, SIGHUP, a GNOME session-end notification, or a logind shutdown notification. When
  available, a logind delay inhibitor gives the renderer up to two seconds to confirm the
  write. A separate three-second deadline covers a stalled event loop or teardown. When the
  write is not confirmed in time, ChemDraft answers GNOME's session-end request with "not OK"
  and the reason "ChemDraft could not save your open documents", and exits with status 1.
- Menus: on the document window, as on Windows (`install_app_menu`). Edit ▸ Cut / Copy / Paste
  invoke WebKitGTK's native editing commands in the focused window. The webview receives
  Ctrl+X / C / V directly and uses the same clipboard events for menu clicks and shortcuts.
- 3D: Interactive 3D runs on the WebAssembly module built into the app (`packages/avogadro3d-adapter`),
  in a worker per session, as on macOS and Windows; nothing native ships for it. The x86_64 build
  offers it. An aarch64 Linux build leaves Interactive 3D out of the toolbars, menus, palettes and
  Customize gallery for the whole session (AGENTS.md §10) rather than showing it disabled; the
  shell's `engine3d_status` holds that rule. Spin 3D does not use the 3D engine and always stays.
- Clipboard: `linux_clipboard.rs`, GTK's clipboard (X11 and Wayland). Targets are MIME types, so
  the editor's payload types are written unchanged; plain text is also offered as `UTF8_STRING`,
  `STRING` and `TEXT` for older X11 applications. When reading, the plain-text entry is read
  ahead of the other text flavors just before it in its pass, never past an advertised chemistry
  type, so it keeps the `text/plain` name when an owner offers the same text twice. LibreOffice offers
  `text/plain;charset=utf-16` ahead of its UTF-8 copy; read first, that copy left no `text/plain`
  item and Writer text pasted as RTF source (#304). The repeat is still read when the UTF-8 copy
  cannot be.
- Local tools (OCSR engine installer) report themselves unsupported on Linux for now.
- Building locally: `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev
  libayatana-appindicator3-dev libsoup-3.0-dev libssl-dev libxdo-dev patchelf`, then
  `node scripts/build-opsin-runtime.mjs` and
  `LD_LIBRARY_PATH=$PWD/apps/desktop/src-tauri/resources/opsin/jre/lib/server APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true pnpm --filter @chemdraft/desktop build --bundles deb,appimage`.
  The `LD_LIBRARY_PATH` lets linuxdeploy find `libjvm.so` for the bundled OPSIN runtime. Apply the
  repack step in `linux-build.yml` before launching the AppImage.

## File types

The `.deb` registers `.chemdraft` (`application/x-chemdraft`), `.cdxml` (`chemical/x-cdxml`) and
`.cdx` (`chemical/x-cdx`): it installs `apps/desktop/src-tauri/linux/chemdraft-mime.xml` as
`/usr/share/mime/packages/chemdraft.xml`, and dpkg's shared-mime-info trigger updates the MIME
database on install and removal. The AppImage registers nothing by itself; its file types appear
only through an integration tool such as AppImageLauncher or appimaged.
