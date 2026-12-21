# Check and publish four required builds

Every release ships four builds from the same commit under one version: an Apple-silicon DMG, an
Intel DMG, the Windows x64 NSIS installers, and Linux. The Windows build comes as three installers
from the same workflow run: per-user, all-users, and all-users offline (WebView2 bundled); all three
are required. The Linux build is a `.deb` and an AppImage from the same workflow run, each with its
updater `.sig`, plus `latest-linux.json`; all of them are required. Every build is validated against
the same commit and version. Keep the GitHub release **draft** throughout verification. Both the
release body check and the final attached-asset gate below must pass.

## Record the final bytes

After signing, notarization and stapling have finished, collect the four required builds and their
records, the Windows `.exe.sig` files, `latest.json`, `latest-allusers.json`, the Linux `.sig` files,
`latest-linux.json`, and both generated appcasts in one staging directory.

- `ChemDraft_X.Y.Z_aarch64.dmg` and `ChemDraft_X.Y.Z_aarch64.dmg.build.json`
- `ChemDraft_X.Y.Z_x86_64.dmg` and `ChemDraft_X.Y.Z_x86_64.dmg.build.json`
- `ChemDraft_X.Y.Z_x64-setup.exe` and `ChemDraft_X.Y.Z_x64-setup.exe.build.json`
- `ChemDraft_X.Y.Z_x64-allusers-setup.exe` and `ChemDraft_X.Y.Z_x64-allusers-setup.exe.build.json`
- `ChemDraft_X.Y.Z_x64-allusers-offline-setup.exe` and
  `ChemDraft_X.Y.Z_x64-allusers-offline-setup.exe.build.json` (no `.exe.sig` and no feed)
- `ChemDraft_X.Y.Z_amd64.deb`, `ChemDraft_X.Y.Z_amd64.deb.build.json` and
  `ChemDraft_X.Y.Z_amd64.deb.sig`
- `ChemDraft_X.Y.Z_amd64.AppImage`, `ChemDraft_X.Y.Z_amd64.AppImage.build.json` and
  `ChemDraft_X.Y.Z_amd64.AppImage.sig`
- `latest-linux.json`, with exactly the `linux-x86_64-deb` and `linux-x86_64-appimage` entries

The Linux packages are the files Tauri writes, under the same `vX.Y.Z` tag, with the `.deb`'s
package version `X.Y.Z`. No release file has `-beta` in its name, and no `.rpm` is ever released:
the checkers refuse both.

Every record contains `commit` (full 40-character SHA), `version`, `target` (target triple),
`clean: true`, `sha256` (lowercase hexadecimal SHA-256 of the artifact), and `size` (byte count).
For each Mac DMG, run `node tools/release/record-build.mjs --artifact <final.dmg> --target <triple>`
**after the final staple**, as shown in [macos-updates.md](macos-updates.md). Recording refuses a
dirty source tree, including staged changes and untracked files; keep staging outside the source tree.
Recording a DMG mounts it read-only and refuses an app whose embedded `ChemDraftSourceCommit`
differs from the checkout's HEAD. This requires macOS; an adjacent record cannot establish payload provenance.
Recording, feed verification, appcast generation, release body drafting and the final Mac publishing
gates also refuse an unsigned stamp (`ChemDraftUnsignedBuild` present with a value other than `false`), from
the [local-only unsigned stable escape](macos-updates.md#local-unsigned-stable-rebuilds-never-publish).
Those builds must never be published, even if subsequently signed or given matching build records.

The [Linux workflow](linux.md#releasing) builds, signs and records both packages and writes
`latest-linux.json`. Dispatch it from the release tag with `upload_to_release=vX.Y.Z`; any other
ref stops it before anything is built. After its smoke tests pass, it uploads exactly its files to
the existing draft: both packages, their records and `.sig` files, `latest-linux.json` and
`SHA256SUMS-linux.txt`. Without `upload_to_release`, download `linux-release-amd64` and upload
those same files to the draft.
After all planned manual uploads and release upload workflows for the tag have finished, refresh the
combined checksums from the assets attached to the draft. Do not change the draft's assets between this refresh and publication. From the repository
root, with `gh` authenticated for the draft, run (replace the tag and commit and use a fresh output path):

```text
node tools/release/check-release-assets.mjs --tag vX.Y.Z --commit <full-sha> --skip-dmg-provenance --write-checksums path/to/SHA256SUMS.txt && gh release upload vX.Y.Z path/to/SHA256SUMS.txt --clobber
```

The output's directory must already exist. The checksums are written to a new temporary file in
that directory and renamed over the output, so an existing file, hard link or symbolic link at the
output path is replaced, never written through. The combined `SHA256SUMS.txt` covers all other attached assets. Run the final Mac gate below after refreshing it.
The Windows workflow records source identity in the clean checkout and updates the hash and size
**after Authenticode signing**, retaining the recorded source identity. The Linux workflow records
each package after its last change and signs it after that. Any later byte change requires a new
record and new updater signatures and feeds.

## Combined release checksums

The Windows workflow creates and verifies an LF-only `SHA256SUMS.txt` for its staged artifact.
It uploads the Windows files without that local sums file, then downloads every attached asset,
regenerates the combined sums and uploads them with `gh release upload --clobber`. The Linux
workflow does the same after its upload. Recomputing from the attached bytes retains the other
builds' entries on reruns and works in any upload order.
After all Mac, Windows and Linux uploads finish, regenerate and upload the final combined file:

```text
node tools/release/release-checksums.mjs --tag vX.Y.Z
node tools/release/release-checksums.mjs --tag vX.Y.Z --verify
```

Tag write mode downloads the complete release into a temporary folder, hashes every regular file
except `SHA256SUMS.txt` itself, and uploads the replacement sums before deleting the folder.
Each line is `lowercase-hash␠␠filename` with LF endings. `--tag ... --verify` only downloads and
checks the existing sums. `--assets path/to/release-assets` writes only a local file; if used instead,
upload it explicitly with `gh release upload vX.Y.Z path/to/release-assets/SHA256SUMS.txt --clobber`.
The final asset checker requires sums to cover exactly all downloaded release files. Keep uploads
idle during checksum generation and verification; after any asset change, regenerate and recheck.
Do not use Windows PowerShell text output to rewrite the combined file.

## Draft the body on macOS

Prepare `release-notes/macos/ChemDraft_X.Y.Z_aarch64.md`,
`release-notes/macos-intel/ChemDraft_X.Y.Z_x86_64.md`, `release-notes/windows-X.Y.Z.md`, `release-notes/windows-X.Y.Z-update.md` (the short updater notes),
and `release-notes/linux-X.Y.Z.md`.
From the repository root on the release Mac run:

```text
node tools/release/draft-release-body.mjs --version X.Y.Z --tag vX.Y.Z --assets path/to/staging --no-gaps --out release-body.md
```

Use `--no-gaps` only after explicitly checking feature parity. Otherwise replace it with one or
more `--gap "macos:feature and reason"`, `--gap "macos-intel:feature and reason"`,
`--gap "windows:feature and reason"`, or `--gap "linux:feature and reason"`. The tool requires at
least one valid `--gap` or `--no-gaps` and rejects using both together. A gap must name a platform
and provide single-line text.
The body has `## macOS (Apple silicon)`, `## macOS (Intel)`, `## Windows` and `## Linux` sections,
in that order. Each holds its release notes; the Windows section then lists the three installers and
the Linux section the two packages. Review the Platform differences note before setting the body on
the draft. Without `--assets`, the current directory is checked; without `--out`, the body goes to stdout.

The body command requires all four builds and checks every record for the same commit, the requested version,
`clean: true`, and the appropriate target (`aarch64-apple-darwin`, `x86_64-apple-darwin`,
`x86_64-pc-windows-msvc`, or `x86_64-unknown-linux-gnu` for both Linux packages). It recomputes
SHA-256 and byte size for every artifact and checks the Windows and Linux updater files as the final
gate below does. It mounts each DMG read-only, reads each app's `Info.plist`,
and requires `ChemDraftSourceCommit` to match the expected source commit. Release DMGs must embed
this key before signing. This command therefore needs macOS, `hdiutil` and `plutil`.

The default tag is `vX.Y.Z`. The command always fetches the tag from `origin`, even if it exists
locally, and peels the fetched `FETCH_HEAD` to its commit. A fetch or resolution failure (including a
conflicting local tag) is fatal. `--commit <full-sha>` adds an
explicit assertion and **never overrides** the tag. If both are present they must agree. No artifact
record can substitute for an expected commit. Complete the production signature checks in
[macos-updates.md](macos-updates.md), [windows-signing.md](windows-signing.md) and
[linux.md](linux.md) too.

## Last step before un-drafting

1. Upload the final artifacts, their records, updater signatures and generated feeds to the
   existing draft release: all four builds. Run the platform acceptance checks in the platform guides.
2. Set the reviewed release body. Immediately before un-drafting, **on a Mac**, from a checkout of
   the release source with `gh` authenticated to read and upload draft assets and `APPLE_TEAM_ID`
   exported, regenerate and upload the combined sums, then download the final assets to a new,
   empty folder. The checksum upload and all three verification commands below are mandatory:

   ```text
   node tools/release/release-checksums.mjs --tag vX.Y.Z
   gh release download vX.Y.Z --dir path/to/final-download
   node tools/release/verify-macos-app.mjs --target aarch64-apple-darwin --release --dmg path/to/final-download/ChemDraft_X.Y.Z_aarch64.dmg --commit <full-sha>
   node tools/release/verify-macos-app.mjs --target x86_64-apple-darwin --release --dmg path/to/final-download/ChemDraft_X.Y.Z_x86_64.dmg --commit <full-sha>
   node tools/release/check-release-assets.mjs --tag vX.Y.Z --commit <full-sha> --feeds path/to/staging
   ```

   The checksum command uploads `SHA256SUMS.txt` covering every attached asset before the final
   checker downloads it. The two release verifiers mount the downloaded DMGs read-only, verify the
   apps inside, and check each DMG's staple and Gatekeeper assessment. The process staples only the DMG, never requiring
   an app staple. The final asset command downloads all assets again to a temporary directory and cleans it up.
   It requires both DMGs, the three Windows installers, both Linux packages, and their records, and
   names every missing Linux file when Linux is absent or incomplete. It rejects extra builds or
   records, including unexpected `.deb`, `.AppImage`, `.sig`, `.msi`, `.zip`, `.pkg` and `.tar.gz`
   files, every `.rpm`, and every file with `-beta` in its name (only the per-user and all-users
   `.exe.sig` files, the two Linux `.sig` files, `latest.json`, `latest-allusers.json` and
   `latest-linux.json` are allowed updater assets; an offline `.exe.sig` is refused). For each of
   the two updater installers it requires its `.exe.sig` and feed (`latest.json` per-user,
   `latest-allusers.json` all-users), checks the manifest version, exact `windows-x86_64-nsis`
   platform key and that installer's release download URL, and requires the manifest signature to
   match its `.exe.sig`. For Linux it requires both package `.sig` files and `latest-linux.json`,
   checks the feed's version, exactly the `linux-x86_64-deb` and `linux-x86_64-appimage` keys and
   each package's release download URL, and requires each feed signature to match its `.sig`. It
   verifies every updater signature against the final package bytes, including the Minisign key ID
   and authenticated comment, and requires it to be signed for `X.Y.Z`, using
   `plugins.updater.pubkey` from the checked-in `apps/desktop/src-tauri/tauri.windows.conf.json`
   (Windows and Linux use one signing key).
   These updater checks run offline on every platform. It recomputes hashes and sizes, mounts
   every DMG to compare its embedded commit with its record and the expected commit, and checks common
   source identity against the freshly fetched origin tag. It needs macOS, `hdiutil` and `plutil`.
   Without `--feeds` it needs no npm dependencies (the Windows and Linux upload jobs run it with none
   installed); with `--feeds` it needs the repository's dependencies installed (`pnpm install`), since
   the appcast checks use `jsdom`. For an already-downloaded complete folder, add `--assets path/to/downloaded`; without
   a tag, folder checks require `--version X.Y.Z --commit <full-sha>` and cannot attest tag identity.

   `--feeds path/to/staging` also checks the five update feeds in the staging directory from
   [Record the final bytes](#record-the-final-bytes). The two appcasts are not release assets; the
   three JSON feeds are also attached to the release, and the staged copies must match them. The
   staging path is resolved by the filesystem (symbolic links and `..` followed in order). It
   requires all five (`appcast.xml`, `appcast-intel.xml`, `latest.json`, `latest-allusers.json` and
   `latest-linux.json`), each a regular file with exactly that name, not a symbolic link, a
   directory or a name differing only in case. Each appcast must pass the macOS appcast checks and
   hold exactly one item for `X.Y.Z`, read as Sparkle reads it. Sparkle takes an item's version from
   a `<sparkle:version>` directly in the item or, the legacy way, from the `sparkle:version`
   attribute of its direct `<enclosure>`, so exactly one item in the whole appcast may claim `X.Y.Z`
   by either (an older item whose enclosure says `sparkle:version="X.Y.Z"` fails). That item needs
   exactly one `<sparkle:version>` of `X.Y.Z` directly in it (not inside `<description>` or
   elsewhere), an enclosure `sparkle:version`, when present, that agrees with it, and exactly one full
   `<enclosure>` directly in the item (not inside `<sparkle:deltas>`) whose URL is that version's
   release download of the DMG for its architecture (Apple silicon in `appcast.xml`, Intel in
   `appcast-intel.xml`), so a swapped pair fails. Each JSON feed is checked in full on its own, by the
   same manifest check the asset gate uses: version `X.Y.Z`, exactly its platform keys, and each
   platform entry an object with that version's release download URL of its own file (the per-user
   installer in `latest.json`, the all-users installer in `latest-allusers.json`, each Linux package
   in `latest-linux.json`) and a non-empty signature. It must also be byte-identical to the attached
   copy when there is one. With `--allow-incomplete` the feeds are still all required and fully
   checked, even when the matching installers are not attached yet. Every missing or bad feed is
   reported in one run.

   With `--feeds`, the checker also refuses, before writing anything, a `--write-checksums` output
   that could replace or write through a staged feed. The output is taken as the filesystem resolves
   its directory as given (each symbolic link followed before `..`, so `alias/../appcast.xml` lands
   where `alias` really points) plus its file name, and is refused when that is the staging
   directory itself, anywhere inside it, or one of the five feeds (compared case-insensitively on
   macOS and Windows). An output that already exists is refused when it is a symbolic link (to
   anything), or when it is the same file as a staged feed (same device and inode: a hard link to it,
   wherever it is). Without `--feeds`, the gate behaves as before and checks no staged feed.
3. **Un-draft only after both release verifiers succeed and the strict attached-asset command reports PASS.** Do not change assets
   between that pass and publishing; regenerate and upload sums and rerun verification after any
   replacement. Then land generated feeds (`appcast.xml`, `appcast-intel.xml`, `latest.json`,
   `latest-allusers.json` and `latest-linux.json`) through the normal PR flow once their artifact URLs are publicly reachable.

The Windows and Linux workflows run this checker **inside their upload jobs after uploading**, with
their existing `contents: write` token so draft assets are visible. Other jobs retain read access. Their
`--allow-incomplete` mode permits wholly missing macOS, Windows or Linux artifact/record pairs and lists
their missing filenames (for Linux, also its `.sig` files and `latest-linux.json`), while fully
checking every supplied build. A supplied per-user or all-users installer
still requires its verified `.exe.sig` and matching `latest.json` or `latest-allusers.json`. The
checker can defer Windows when its installers, records and updater assets are all absent, and Linux
likewise. A partial Linux updater set (one `.sig` without the other, or a `.sig` without
`latest-linux.json`) fails in both modes. Partial pairs, invalid records, hashes, sizes, extra builds
and tag mismatches fail even in incomplete mode. INCOMPLETE is **not permission to un-draft**.

On Linux and Windows, the checker prints that embedded DMG provenance was skipped and requires
`--skip-dmg-provenance` to proceed; the Windows and Linux workflows pass it. macOS always mounts each DMG.
The final manual publishing gate above must run on a Mac **without `--allow-incomplete` or
`--skip-dmg-provenance`**, including when Mac assets arrive after the Windows or Linux upload.
