# Windows Updates

- [ ] Run `node scripts/pin-external-tools.mjs --check` before a release; refresh pins if it differs.
- [ ] For any pin bump, run that check on both Windows and macOS; each run checks only its host platform.

ChemDraft on Windows updates itself with Tauri's updater (`tauri-plugin-updater`). It behaves like
the macOS Sparkle updater ([`macos-updates.md`](macos-updates.md)):

- A released app checks the update feed **at most once a day**, 15 seconds after launch.
- It **asks before installing**. It never installs silently.
- **File > Check for Updates…** starts the same check at any time, and reports "up to date" or any
  failure.

When the user accepts, ChemDraft downloads the installer and verifies its signature. It then **saves
the open document** and runs the installer in passive mode, which shows only a progress bar. The
installer closes ChemDraft and reopens it on the new version, with the document restored from the
session.

The save must come first, because on Windows the updater ends the process itself (`exit(0)`) and
skips the normal quit path. If the save fails, the update stops and the app stays open. See
`apps/desktop/src/appUpdates.ts`.

If the installer never starts (its UAC prompt is cancelled, or Windows refuses to run it), ChemDraft
reports that the update could not be installed and keeps running with its window and document as they
were. The next check, File > Check for Updates… or the next daily one, offers the update again. The
plugin's own `check` installs a hook that hides every window and drops every native handle *before*
it launches the installer, which left ChemDraft running with no window when the launch failed
(1.2.3 to 1.2.4, all-users, UAC cancelled: os error 1223). ChemDraft therefore answers `check`
itself with a hook that does nothing before the launch (`apps/desktop/src-tauri/src/app_update_install.rs`),
and the webview also shows and focuses its window after any failed install.

## Which builds update

- **Only the released app.** It is built from `main`, or with `CHEMDRAFT_STABLE_BUILD=1`, and has
  the identifier `org.chemdraft.desktop`.
- A branch build ("ChemDraft (dev)", with its own identifier) and a `pnpm dev` session never check.
  Choosing File > Check for Updates… in one says so in the status bar. The native side refuses
  every updater command on such a build as well, on Windows and Linux, whatever the webview asks
  (`route` in `apps/desktop/src-tauri/src/app_update_install.rs`).

## Choose an installer

Both NSIS installers ship the same ChemDraft version from the same commit:

| Installer | Use | Default program location | Update feed |
| --- | --- | --- | --- |
| `ChemDraft_<ver>_x64-setup.exe` | Personal installation, no admin required | `%LOCALAPPDATA%\ChemDraft` | `latest.json` |
| `ChemDraft_<ver>_x64-allusers-setup.exe` | Managed or shared machines; available to every account | `C:\Program Files\ChemDraft` | `latest-allusers.json` |

All-users offline installer (includes the WebView2 runtime, about 180 MB larger; for PCs without internet access)

`ChemDraft_<ver>_x64-allusers-offline-setup.exe` uses the same all-users overlay, installation scope,
file associations and `latest-allusers.json` endpoint. Once internet access is available, it updates
by downloading the normal all-users installer. It has no separate feed or updater `.sig`; no
feed entry may point at the offline installer. It receives the same Authenticode signing and verification as
the other installers, and is included in the `windows-release` workflow artifact on dispatch dry
runs and uploaded beside them when `upload_to_release` is supplied.

The all-users installer creates an all-users Start Menu shortcut and requires administrator rights
for installation, uninstallation, and **every update**, including updates accepted inside ChemDraft.
On a normal unelevated launch it requests UAC elevation; a standard user sees an **admin-credentials
UAC prompt** and needs an administrator to supply credentials. Passive mode does not suppress UAC.
If credentials are unavailable, choose Later and ask the machine administrator to deploy the update.
Cancelling the UAC prompt is safe too: ChemDraft reports `The operation was canceled by the user.
(os error 1223)`, stays open with the document, and offers the update again at the next check.

For silent deployment, run this from an **elevated prompt**:

```text
ChemDraft_<ver>_x64-allusers-setup.exe /S
```

The all-users build reads its own feed, which always points at the all-users installer. The existing
per-user installer, filename and `latest.json` channel are unchanged. Installing both on one machine
gives **two copies**; uninstall one first before switching scope. The installers do not migrate or
remove the other copy. Both register `.chemdraft` only; a retained per-user association can override
the machine association. See the [scope audit](../architecture/windows-installer-scope.md).

## Why installed plugins and settings survive

The installer replaces the program files in `%LOCALAPPDATA%\ChemDraft` (per-user) or
`C:\Program Files\ChemDraft` (all-users). Plugins, settings, and the
document session live in the app data directory, which is keyed by the identifier and never touched
by a normal update. These remain per Windows account even when program files are shared. They are
there on the next launch, as on macOS.

## Checked-in configuration

The shared NSIS installer hook quotes both the executable path and `.chemdraft` document argument
for both installation scopes, so paths containing spaces remain openable.

A stable installer also registers the executable under App Paths, so Win+R and other programs find
it by name: `Software\Microsoft\Windows\CurrentVersion\App Paths\chemdraft.exe` in HKCU (per-user)
or HKLM (all-users), with the full path to `chemdraft.exe` as its default value and the install
folder as `Path`. Its uninstaller deletes that key only while its default still names this install's
`chemdraft.exe`. Branch (dev) builds also install `chemdraft.exe` but never write or delete the key,
so other programs only ever find stable. `scripts/desktop-tauri.mjs` sets
`CHEMDRAFT_REGISTER_APP_PATHS=1` only for a stable package build (`build` from `main` or with
`CHEMDRAFT_STABLE_BUILD=1`) and otherwise removes it, in any letter case, for a branch build or any
other Tauri command (`bundle` included); makensis reads it at compile time, so a branch installer
contains no App Paths code.

- **Crate:** `tauri-plugin-updater` 2.12.0, Windows and Linux only (`cfg(any(windows,
  target_os = "linux"))`; Apache-2.0 OR MIT). Linux uses it with its own feed and the same key; see
  [Linux release](linux.md#updates).
- **Frontend package:** `@tauri-apps/plugin-updater` 2.12.0 (Apache-2.0 OR MIT).
- **Per-user feed:** `https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest.json`.
- **All-users feed:** `https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest-allusers.json`.
  Both sit next to the macOS `appcast.xml` and `appcast-intel.xml`; joint releases use the same commit and version for all four builds, including Linux (`latest-linux.json`).
- **All-users overlay:** `apps/desktop/src-tauri/tauri.allusers.conf.json`, passed with `--config`
  in the release workflow. It sets NSIS `installMode: "perMachine"` and the separate feed. Both
  installers use the association quoting hook at `windows/installer-hooks.nsh` from the Windows
  config, along with its updater public key and passive update mode.
- **Public key:** `plugins.updater.pubkey` in `apps/desktop/src-tauri/tauri.windows.conf.json`.
- **Signed version:** `plugins.updater.requireSignedVersion` is `true` in
  `tauri.windows.conf.json` (the all-users overlay inherits it). Every updater `.sig` must carry the
  version it is released as, `version:X.Y.Z` in its trusted comment, which the signature covers.
  The app installs an update only when that version equals the feed's `version`; otherwise it shows
  "This update's signature doesn't match its version. Nothing was installed." and keeps running.
  Tauri CLI 2.11.5 writes the field: `tauri signer sign --app-version X.Y.Z`, as the release workflow
  signs, and `tauri build` itself when it signs updater artifacts. `@tauri-apps/cli` is pinned to
  that exact version in `apps/desktop/package.json`.
  - ChemDraft 1.2.5 and earlier do not have the setting on and accept these signatures as well.
  - From 1.2.6 on, the app refuses a signature without a version, so every release from 1.2.6 on
    must be signed with its version.
- **Private key:** `%USERPROFILE%\.tauri\chemdraft-updater.key`.
  - It is outside the repository. Never commit it, and never print it.
  - It has no password, so the Windows account protects it, the way the login Keychain protects the
    Sparkle key.
  - Override its location with `CHEMDRAFT_UPDATER_KEY_PATH`. `TAURI_SIGNING_PRIVATE_KEY`, if set,
    wins over both.
  - CI uses the repository secret `TAURI_SIGNING_PRIVATE_KEY`, populated by the owner from this
    same key. See [Windows installer signing](windows-signing.md) for SignPath setup and secret handling.
- **Permission:** the document window alone gets `updater:default`, from
  `capabilities/app-updates.json`. That capability is marked `"platforms": ["windows", "linux"]`:
  the updater plugin exists only in Windows and Linux builds, and Tauri skips a capability for
  another platform before it resolves any permission name, so macOS builds never look
  `updater:default` up.

**Back up the private key.** Put the key file in your password manager, or another store you trust.
Without it, installed copies can never be updated again, and every user would have to download the
next installer by hand once.

## Publishing an update

The updater compares the installed app's version with the feed's `version`. Every Windows release
must therefore raise `version` in `apps/desktop/src-tauri/tauri.conf.json`, and must never reuse a
published version. The same value is kept in three more files; step 1 of
[Publishing an update](macos-updates.md#publishing-an-update) lists all four.

### GitHub Actions path

This is the only release path (owner rule, 2026-10-22). The manual-dispatch [Windows release workflow](../../.github/workflows/windows-release.yml) builds
both installers on `windows-latest`, optionally Authenticode-signs the CI artifacts through SignPath
Foundation, then signs each installer's **final bytes** for the Tauri updater with
`tauri signer sign … --app-version X.Y.Z` (the version from `tauri.conf.json`) and generates
`latest.json` and `latest-allusers.json` with the existing `release:windows-manifest` generator.
The [signing guide](windows-signing.md) covers the owner's SignPath application, trusted build setup,
repository secrets/variables, workflow inputs and release checks.

Dispatch on the release tag with the same tag in `ref`; optionally provide a tracked Windows notes
file and an existing draft release tag in `upload_to_release`. The final `windows-release` artifact
contains all three installers, each `.exe.build.json`, the two updater `.exe.sig` files, both feeds, and checksums. Missing signing secrets produce
explicit warnings and dry-run output. Optional uploads refuse published releases; the workflow never
publishes a release or commits the feeds. Collect all four platform builds (both DMGs, all three
Windows installers and both Linux packages) and their `.build.json` records
and run the [joint release body check](four-builds.md) against the release tag, declaring gaps or
`--no-gaps`. As the last step before un-drafting on a Mac, run both DMG verifiers with
`--release --dmg` as listed in [the final checklist](four-builds.md#last-step-before-un-drafting), and require
`node tools/release/check-release-assets.mjs --tag vX.Y.Z --commit <full-sha> --feeds path/to/staging`
to report PASS over the attached GitHub assets and the five staged update feeds without skip or
incomplete flags. The workflow runs the asset
checker after upload inside the same draft-visible job, explicitly skipping mounted DMG provenance
on Windows. Wholly missing build pairs produce INCOMPLETE; every supplied build is still checked.
The checker verifies both `latest.json` and `latest-allusers.json` against their own installer's
`.exe.sig`, and requires each signature's signed version to be the release version. A Windows-only
upload is not a publishing pass.
Publish the joint release only after the strict gate passes, then **commit `latest-allusers.json`
together with `latest.json` to `main` at each release**, only after both installer URLs work. Never
point an all-users feed entry at the per-user installer. Build records bind SHA-256 and size to the
final signed bytes.

The workflow's variant list shares build/rename, identity checks, build records, signing,
verification and upload. Tauri initially names each installer `ChemDraft_<ver>_x64-setup.exe`; the
workflow stages it with the variant suffix outside the checkout, records it, and only then builds the
next variant, which overwrites that output. Adding a future variant with no feed requires a variant
entry and config, plus its suffix in `BUILD_TARGETS` (`tools/release/record-build.mjs`) so the asset
checker accepts it; it still goes through signing and upload.

The offline variant adds the generated `ci-offline.conf.json` (written to the runner's temporary
directory, outside the checkout) after the all-users overlay. The
generator, `scripts/windows-offline-installer.mjs`, sets `offlineInstaller` with `silent: true` for
WebView2 and disables updater artifacts without changing file associations. This variant skips
updater signing and feed generation while retaining Authenticode signing, its build record and upload. The workflow
assertion rejects offline updater signatures and any generated feed whose platform download URL names
the offline installer (release notes may mention it), and the asset checker refuses an offline `.exe.sig`.

To regenerate the all-users feed from its already signed CI artifact:

```text
pnpm -s release:windows-manifest --version X.Y.Z --installer "release-assets/ChemDraft_X.Y.Z_x64-allusers-setup.exe" --out release-assets/latest-allusers.json --notes release-notes.md
```

The same version, branch-build, and missing/empty-signature guards apply to both installers. The
generator verifies each signature against the checked-in updater public key, and requires its signed
version to be `--version`, before it writes the feed.

### Windows VM path (retired)

Retired for all installer builds (owner rule, 2026-10-22): use only installers built by the GitHub
Actions path above, including for Windows testing. The historical commands below explain the
per-user artifact and feed; do not run installer builds locally or in a VM. An updater signature
does not provide Authenticode signing. If Authenticode
is applied separately, do it **before** the final `tauri signer sign` and manifest generation: an
existing `.sig` is invalid once any installer bytes change. SignPath Foundation requires verifiable
CI builds; submitting a VM-built installer through the workflow is not supported.

1. On `main` (or with `CHEMDRAFT_STABLE_BUILD=1`), with the key on this machine, build the installer:

   ```bash
   pnpm --filter @chemdraft/desktop build --bundles nsis
   ```

   The build prints `Stable build: signing the installer for the in-app updater.` and writes
   `ChemDraft_X.Y.Z_x64-setup.exe` plus `ChemDraft_X.Y.Z_x64-setup.exe.sig` to
   `apps/desktop/src-tauri/target/release/bundle/nsis/`. If it prints "without the updater key", the
   key was not found, and this installer cannot be published as an update.

2. Create GitHub release `vX.Y.Z` (it may already exist from the macOS release). Upload the exact
   `ChemDraft_X.Y.Z_x64-setup.exe`. The `.sig` does not need uploading, because its contents go into
   the feed.

3. Write the feed:

   ```bash
   pnpm release:windows-manifest --version X.Y.Z --installer "apps/desktop/src-tauri/target/release/bundle/nsis/ChemDraft_X.Y.Z_x64-setup.exe" --notes release-notes.md
   ```

   The script refuses a version with a leading `v`, an installer from a different version, a branch
   ("dev") installer, a missing or empty signature, a signature that does not verify against the
   checked-in public key, and a signature whose signed version is missing or is not `X.Y.Z`.

4. Commit `latest.json` and `latest-allusers.json` together to `main` **only after** both release assets are downloadable. An app that sees
   the feed first would fail its download. Do not hand-edit a generated entry: the signature covers
   the installer bytes, not the file name.

## Verification

Test only with the installers the `windows-release` workflow built on a GitHub-hosted runner
(owner rule, 2026-10-22; [`windows-release.yml`](../../.github/workflows/windows-release.yml)).
Never build an installer on a local machine or in a VM for a test. Never build a test branch with a
changed endpoint or version. The workflow takes no such options, and a test installer is not a
release installer.

Download the `windows-release` artifact of the run. Use the installers and `.exe.sig` files in it.

### Before the feed is live: offline checks

These need no installed app and no network feed.

1. Check each updater signature against the checked-in public key, and its signed version
   (`tools/release/verify-windows-updater.ts`; the version comes from the installer's name, or from
   `--version X.Y.Z`):

   ```text
   pnpm exec tsx tools/release/verify-windows-updater.ts path/to/ChemDraft_X.Y.Z_x64-setup.exe --version X.Y.Z
   pnpm exec tsx tools/release/verify-windows-updater.ts path/to/ChemDraft_X.Y.Z_x64-allusers-setup.exe --version X.Y.Z
   ```

2. Open `latest.json` and `latest-allusers.json` from the artifact. Each `version` must be the
   release version, and each `url` must name that scope's own installer. The all-users feed must
   never name the per-user installer or the offline installer.
3. To rebuild a feed from an installer and its `.sig`, use the generator's real options
   (`tools/release/windows-update-manifest.ts`). Notes are optional and come from any file you name
   with `--notes`; `--out` picks the output file. Write it outside the checkout (here, `../latest.check.json`, a sibling of the repo folder): pnpm runs the script from the repository root, and `latest.json` there is the live per-user feed, so it must not be overwritten:

   ```text
   pnpm release:windows-manifest --version X.Y.Z --installer path/to/ChemDraft_X.Y.Z_x64-setup.exe --out ../latest.check.json
   ```

   The `url` in a generated feed always points at the GitHub release `vX.Y.Z`. The generator has no
   option for a local address.

### The update itself

A released app reads only the feed address checked in to its config: `latest.json` for the per-user
installer, `latest-allusers.json` for the all-users installer, both on `main`
(`tauri.windows.conf.json`, `tauri.allusers.conf.json`). The app has no setting to read another
feed. So there is no local feed for these installers, and the update can be tried only once both
feeds are live on `main`, after both installer URLs download.

You need two CI-built releases: an older one already published, and the newer one whose feed is live.

Run one scope at a time. Never keep both copies installed. Uninstall one scope before testing the
other.

1. Install the older release's installer for the scope under test: `ChemDraft_<ver>_x64-setup.exe`
   (per-user) or `ChemDraft_<ver>_x64-allusers-setup.exe` (all-users; it asks for administrator rights).
2. Launch it and draw something. Leave the document open.
3. Wait for the automatic check, or choose File > Check for Updates…. Check that the offer names
   the newer version and shows its notes. Then cancel the offer (Cancel button) and confirm the
   window stays usable. These cancel checks need the older app, so do them before the uninstall.
4. For the all-users scope only: open the offer again, choose "Install and Restart", and cancel the
   administrator prompt. The ChemDraft window must stay open and usable, with the drawing intact.
   The updater that runs here belongs to the older, installed release, not to the newer installer,
   so this step tests the older release's code. Count it as a check of the cancel behaviour only
   when the older release already contains it (1.2.5 or later, for example 1.2.5-RC1 updating to
   RC2, or a CI pre-release with a higher version). An update from the release before the fix shows
   that earlier release's behaviour; to test the fix in its first release, install that release and
   offer it a higher version.
5. Open the offer again and run the real update. Check these:
   - choosing "Install and Restart" downloads the update, saves the session, and shows the passive
     installer;
   - ChemDraft reopens on the newer version;
   - the drawing made before the update is restored.
6. Uninstall that scope before testing the other.

For the all-users scope, also check these (they have not been verified; the historical run below
covered only the per-user updater):

- Program Files holds the app, and the all-users Start Menu shortcut exists.
- As a standard user, ChemDraft starts. The quoted HKLM `.chemdraft` command opens a document whose
  path has spaces. Win+R `chemdraft` starts it too (the HKLM App Paths entry). OPSIN, the naming
  engine, installed plugins and Interactive 3D work, with no writes to Program Files.
- Accepting an update asks for administrator credentials. With them, the machine copy is replaced,
  the drawing is restored in the original account, and no `%LOCALAPPDATA%\ChemDraft` copy appears.
- Silent deployment works from an elevated prompt (`ChemDraft_<ver>_x64-allusers-setup.exe /S`), and
  so does uninstall.

The NSIS installer remembers the folder it last installed to. A silent install (`/S`) without
`/D=<folder>` reuses that folder. To be sure of the default folder, pass it explicitly:

- per-user: `ChemDraft_<ver>_x64-setup.exe /S /D=%LOCALAPPDATA%\ChemDraft`;
- all-users, from an **elevated** prompt:
  `ChemDraft_<ver>_x64-allusers-setup.exe /S /D=C:\Program Files\ChemDraft`.

`/D` must be the last argument and must not be quoted, even when the path contains spaces.

To drive the prompt from a script: it is a Windows task dialog, and on Windows 11 its buttons are
exposed to UI Automation as bare panes with no Invoke pattern. Find the window instead
(`FindWindow("#32770", "ChemDraft Update")`) and send it `TDM_CLICK_BUTTON` (`0x466`) with `IDOK`
(1) for "Install and Restart" or `IDCANCEL` (2) for "Cancel".

This was run on 2026-09-25 with signed 0.3.5 → 0.3.6 builds. The 0.3.5 app fetched the feed,
prompted with both versions and the notes, and downloaded and verified the installer. It then saved
the session and exited. ChemDraft 0.3.6 reopened 11 seconds later with the drawing intact, and its
own launch check found it up to date.

A tampered installer, or a manifest signed with another key, must fail the check with a signature
error and leave the app running. A signature whose signed version is missing or differs from the
feed's must fail with "This update's signature doesn't match its version. Nothing was installed."
and leave the app running. `appUpdates.test.ts` covers both paths.
