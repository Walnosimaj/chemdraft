<p align="center">
  <img src="site/assets/chemdraft-icon.png" width="96" alt="ChemDraft icon">
</p>

<h1 align="center">ChemDraft</h1>

<p align="center">
  <b>A free, open-source chemical drawing app for macOS and Windows, with a beta for Linux.</b>
</p>

<p align="center">
  <a href="https://coderabbit.ai"><img src="https://img.shields.io/coderabbit/prs/github/jgassens/ChemDraft?utm_source=oss&utm_medium=github&utm_campaign=jgassens%2FChemDraft&labelColor=171717&color=FF570A&link=https%3A%2F%2Fcoderabbit.ai&label=CodeRabbit+Reviews" alt="CodeRabbit Pull Request Reviews"></a>
</p>

<p align="center">
  <a href="https://github.com/jgassens/ChemDraft/releases/latest">Download</a> ·
  <a href="https://chemdraft.ai">Website</a> ·
  <a href="#plugins">Plugins</a> ·
  <a href="#use-chemdraft-from-scripts-and-ai-assistants">Agents</a> ·
  <a href="https://github.com/jgassens/ChemDraft/issues">Report a problem</a>
</p>

<p align="center">
  <a href="https://buymeacoffee.com/gassensmith"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="45"></a>
</p>

<p align="center">
  <img src="site/assets/workspace-reaction-scheme.webp" width="760" alt="A Suzuki coupling drawn in ChemDraft">
</p>

ChemDraft is a desktop app for drawing molecules and reactions, checking them, and putting them into
papers, slides, exams and figures. It opens and saves CDXML and CDX, keeps your documents as ordinary
files on your own computer, and needs no account. New chemistry goes into plugins, so the core app
stays small. This README describes ChemDraft 1.2.5.

## Download

Every release ships three builds from the same commit and version number:

| Platform | Package | Notes |
|---|---|---|
| macOS, Apple silicon | `.dmg` | Signed and notarized by Apple. Updates are offered inside the app. |
| macOS, Intel | `.dmg` | macOS 11 or later. Signed and notarized. Updates inside the app. |
| Windows x64 | setup `.exe` installer | Installs for the current user. Not code-signed yet, so SmartScreen may warn once: choose "More info", then "Run anyway". Updates inside the app. |

Get them from the [latest release](https://github.com/jgassens/ChemDraft/releases/latest), or from
[chemdraft.ai](https://chemdraft.ai), which links to the same files. Older builds and notes are on the
[releases page](https://github.com/jgassens/ChemDraft/releases).

For managed or shared Windows machines, the all-users installer installs to `C:\Program Files\ChemDraft` and requires administrator rights for installation and every update. It uses a separate `latest-allusers.json` update feed; installing it alongside the per-user installer gives you two copies. For silent deployment from an elevated prompt, run `ChemDraft_<version>_x64-allusers-setup.exe /S`. The offline all-users installer, `ChemDraft_<version>_x64-allusers-offline-setup.exe`, carries the WebView2 runtime for machines that cannot download it; it has no update feed of its own. Release installers are built only by the GitHub-hosted Windows release workflow. See the [Windows release guide](docs/releasing/windows-updates.md).

**Linux (beta).** Linux is a community-tested beta. Each Linux beta is named after the release it
comes from, plus β, and is attached to that release as a `.deb` and an AppImage; for example
ChemDraft 1.2.3β ships as `ChemDraft_1.2.3-beta_amd64.deb` and
`ChemDraft_1.2.3-beta_amd64.AppImage`. Not every release has a Linux beta; the
[releases page](https://github.com/jgassens/ChemDraft/releases) lists those that do. It offers a `.deb`
(Ubuntu 22.04+, Linux Mint 21+, Debian 12+ and relatives) and an x86-64 AppImage
(glibc 2.35 or later). How it differs from the macOS and Windows builds:

- macOS and Windows releases never wait for Linux, so the Linux beta may lag behind.
- There is no built-in updater on Linux yet; download new versions by hand.
- It leaves beta once it passes testing on real desktops (GNOME, KDE and Cinnamon, on X11 and
  Wayland) and has its own update system. See the [roadmap](ROADMAP.md#linux) and
  [docs/releasing/linux.md](docs/releasing/linux.md).

To install the Linux beta:

1. Open the [latest release](https://github.com/jgassens/ChemDraft/releases/latest) and look for
   the files that end in `_amd64.deb` and `_amd64.AppImage`. Not every release has them, because
   macOS and Windows releases do not wait for Linux. If the latest release has none, take the
   newest release that has them from the [releases page](https://github.com/jgassens/ChemDraft/releases).
2. Download the `.deb` or the AppImage, and `SHA256SUMS-linux.txt`. To check the download, run
   `sha256sum --ignore-missing -c SHA256SUMS-linux.txt` in the same folder, and make sure the
   `OK` line names the file you are about to install. If your browser renamed the download (for
   example `ChemDraft_<version>-beta_amd64(1).deb`), the check skips it; give it its original name
   first.
3. Install it. Use the name of the file you downloaded; replace `<version>` with the version in it, such as 1.2.3.
   - `.deb`: `sudo apt install ./ChemDraft_<version>-beta_amd64.deb`, then start ChemDraft from your
     app menu or with `chemdraft`. To remove it: `sudo apt remove chem-draft`.
   - AppImage: `chmod +x ChemDraft_<version>-beta_amd64.AppImage`, then
     `./ChemDraft_<version>-beta_amd64.AppImage`. If it stops with "Cannot mount AppImage, please
     check your FUSE setup", run `./ChemDraft_<version>-beta_amd64.AppImage --appimage-extract-and-run`
     instead, or install your distribution's FUSE 2 package (`libfuse2t64` on Ubuntu 24.04,
     `libfuse2` on Ubuntu 22.04).

If something goes wrong, [open an issue](https://github.com/jgassens/ChemDraft/issues). Say which
distribution and desktop you use (for example Ubuntu 24.04 with GNOME), whether it runs on X11 or
Wayland, and which package you installed. Start ChemDraft from a terminal (`chemdraft`, or the
AppImage) and paste what it prints.

## What ChemDraft does

**Draw**

- Molecules, reactions and mechanisms: bonds, rings, wedges, wavy bonds for unknown stereochemistry,
  atom labels and abbreviations, charges, radicals and lone pairs, brackets and repeat units.
- Reaction arrows with formatted conditions, mechanism arrows, text, shapes, editable tables,
  pictures and structure templates.
- Paste a SMILES string or a molfile and get an editable structure.
- Drawing style presets: ChemDraft Synthetic, Document style, ACS 1996-style, RSC journal-style
  and a hand-drawn Sketch style. See the
  [preset values and sources](packages/chem-core/README.md#native-drawing-presets).
- New to the app? **Help ▸ Take the Tour**.

<p align="center">
  <img src="site/assets/brevetoxin-nicolaou.webp" width="480" alt="Brevetoxin B drawn by ChemDraft with eleven fused oxygen-containing rings shaded in pastel colors and lettered A to K">
  <br><sub>Brevetoxin B with shaded rings lettered A–K, and H and Me at the ring fusions.</sub>
</p>

**Check**

- The Molecular Inspector computes about sixty properties offline with RDKit, including formula,
  average and exact mass, InChI and InChIKey, logP and TPSA, plus estimated pKa.
- Isotope patterns and common adduct m/z values for mass spectrometry.
- Search a selected structure in PubChem or Reaxys through your browser, with consent on first use
  for each site. Turn it off under Preferences ▸ Online structure search.

<p align="center">
  <img src="site/assets/inspector-isotope-envelope.webp" width="380" alt="Diclofenac beside the Molecular Inspector showing ion m/z values and its theoretical isotope envelope">
  <img src="site/assets/inspector-ionizable-sites.webp" width="380" alt="A lipopeptide beside the Molecular Inspector showing estimated pKa values at ionizable sites">
  <br><sub>Diclofenac's isotope envelope and estimated pKa values on a lipopeptide's ionizable sites.</sub>
</p>

**See it in 3D**

- **Spin 3D** builds a 3D conformer with RDKit, lets you turn it with the mouse, and lays the view
  you choose back onto the page. It warns or refuses when flattening would change stereochemistry.
- **Interactive 3D Workspace** (Structure menu) is experimental. It runs on a module built into
  ChemDraft, using Avogadro's UFF force field, not a separate helper program.

<p align="center">
  <img src="site/assets/spin-3d-helicene.gif" width="420" alt="Spin 3D turning a helicene out of the page in the ChemDraft Mac app">
  <br><sub>Spin 3D in the Mac app, turning a helicene out of the page.</sub>
</p>

**Files and sharing**

- Open and save ChemDraft documents, CDXML and binary CDX.
- Export SVG, PDF, PNG, JPEG, TIFF, GIF, BMP, CDXML, CDX, SDF and SMILES. To get a molfile, use **Edit ▸ Copy As ▸ MOL Text**.
- Copy tables into Word, Excel or PowerPoint as real tables. There is no Office add-in in 1.2.5.

**About CDXML and CDX compatibility.** We claim only what our test fixtures cover. Atoms, bonds,
coordinates, charges, isotopes, radicals, wedges, E/Z geometry, superatoms, basic R-groups, text,
simple arrows, plus signs, basic brackets and styles are supported. More advanced chemistry
(R-group logic, S-groups, polymers, atom lists, mapping, some arrow types) works only where fixtures
exist. Complex graphics, embedded images, unusual fonts and proprietary style state are preserved or
approximated at best. When something can't be represented, ChemDraft keeps it or warns you; it does
not drop it silently. Each release's notes list the current known limitations.

## Plugins

Plugins add capabilities without growing the core app. Install the official ones from
**Plugins ▸ Add or Remove Plugins…**. Each lives in its own repository, declares what it is allowed
to touch, and updates only from its own GitHub releases, checked against a SHA-256 checksum.

- **Name to Structure (OPSIN).** Type a systematic name and insert its structure. If OPSIN doesn't
  recognize a name, an offline dictionary of common names, trade names and CAS registry numbers is
  tried.
- **Name from Structure (Orthonym).** Names the selected structure. Every name shown was read back
  by OPSIN as exactly the drawn structure. Installing it downloads a local naming engine (about
  100 MB).
- **NMR Shift Predictor.** ¹H and ¹³C shift estimates from an OpenChemLib-native HOSE-fragment
  lookup over statistics derived from NMRShiftDB2 assignments. ¹H multiplicities and coupling
  constants are first-order estimates and are labeled as such. An environment with no match gets
  no invented shift, and partial results carry warnings. The predictor's database carries
  NMRShiftDB2's ODbL-derived terms, which are separate from the plugin's code license.
- **Structure from Image (MolScribe). Experimental.** Recognizes a drawn structure from an image or
  screenshot. It works best on clean, computer-drawn structures; hand-drawn, sketch-style or
  color-filled drawings and images with grid lines are often misread. You review every result
  before it is inserted. Installing it downloads a local recognition engine (about 2.5 GB), and
  recognition runs on your computer.

<p align="center">
  <img src="site/assets/brevetoxin-nmr-1h.webp" width="480" alt="Predicted proton NMR spectrum of brevetoxin B beside its structure, with peaks assigned to drawn atoms">
  <br><sub>Predicted ¹H NMR from the optional NMR plugin: shift estimates with first-order multiplets, assigned to drawn atoms. Predicted, not measured.</sub>
</p>

**AI assistant.** ChemDraft 1.2.5 contains the host side of an in-app assistant: a plugin can run a
local Claude Code or Codex session that reads your document and places results on the page through
ChemDraft's own tools, with one undo step per request. The assistant plugin itself is developed and
distributed separately; it is not part of this open-source repository and is not in the built-in
plugin list.

**Vibe code your own plugin.** **Plugins ▸ Vibe Code Your Own Plugin…** saves a starter brief you
hand to a coding assistant. It explains the plugin interface and walks the assistant through
building, packaging and testing. Install the result with **Plugins ▸ Add or Remove Plugins… ▸ Add
plugin from package…**, and only install plugins you trust. The full guide is
[docs/plugin-architecture/AUTHORING.md](docs/plugin-architecture/AUTHORING.md), and
[`examples/plugins/mass-fragment-demo`](examples/plugins/mass-fragment-demo) is a complete working
example.

## Use ChemDraft from scripts and AI assistants

These three surfaces run from a copy of the source code, not from the downloaded app. They need
Git, Node 24 and pnpm 10.12.1 on macOS or Windows, plus a JDK for name-to-structure. They all call
the same document code as the desktop app, so a drawing made by an assistant matches the one on the
canvas. Setup for each is in [skills/chemdraft/references/setup.md](skills/chemdraft/references/setup.md).

<p align="center">
  <img src="site/assets/fujita-cage.webp" width="360" alt="ChemDraft drawing of a Fujita palladium cage with four differently colored ligand panels">
  <br><sub>Real output: Claude Code, with the ChemDraft skill, built and rendered a Fujita cage with shaded ligand panels.</sub>
</p>

**Headless CLI** ([packages/chemdraft-cli](packages/chemdraft-cli/README.md)). Render, build
documents, draw grids and reactions, analyze, convert names, check stereochemistry, predict NMR and
export, without opening a window. Results are JSON Lines on stdout. Always use `pnpm -s` so stdout
stays clean:

```sh
pnpm -s chemdraft render --smiles 'CCO' --out ethanol.svg
```

**MCP server** ([packages/chemdraft-mcp](packages/chemdraft-mcp/README.md)). A local stdio MCP
server that exposes the same operations as typed tools to Claude Code, Claude Desktop and other MCP
clients. To register it with Claude Code:

```sh
claude mcp add chemdraft -- pnpm -s --dir "<checkout>" chemdraft-mcp
```

**Agent Skill** ([skills/chemdraft](skills/chemdraft/SKILL.md)). One skill folder in the open Agent
Skills format. It teaches an assistant to use ChemDraft's tools instead of drawing molecules by
hand or quoting chemistry numbers from memory. On macOS, link it into Claude Code:

```sh
mkdir -p "$HOME/.claude/skills"
ln -s "<checkout>/skills/chemdraft" "$HOME/.claude/skills/chemdraft"
```

## Building from source

You need Git, Node 24, pnpm 10.12.1 and Rust (the toolchain is pinned in
[rust-toolchain.toml](rust-toolchain.toml)), plus a JDK to build the bundled OPSIN runtime. Then:

```sh
pnpm install
node scripts/build-opsin-runtime.mjs   # once per machine; never copy it between platforms
```

- **macOS:** `./run-app` builds and launches the packaged app (Apple silicon);
  `./run-app -t x86_64-apple-darwin` builds the Intel app; `./run-app --dev` runs with hot reload.
- **Windows:** `pnpm dev`, or `pnpm --filter @chemdraft/desktop build --bundles nsis` for an
  installer.
- **Linux (beta):** on Ubuntu 22.04 or later, Debian 12 or later and their relatives, first install
  the system libraries:
  `sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libsoup-3.0-dev libssl-dev libxdo-dev patchelf`.
  Then `pnpm dev` runs with hot reload. Building the `.deb` and AppImage is described in
  [docs/releasing/linux.md](docs/releasing/linux.md).

Builds from a branch other than `main` run as a separate app, "ChemDraft (dev)", so they never
replace an installed ChemDraft.
Before sending a change, run the same checks as CI:

```sh
pnpm lint
pnpm vitest run
node --test "scripts/*.test.mjs" "tools/release/*.test.mjs"
pnpm build
git diff --check
cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml --check
cargo clippy --all-targets --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

[AGENTS.md](AGENTS.md) has the full development rules, platform notes and verification guidance.
Release builds are documented in [docs/releasing/](docs/releasing/three-builds.md).

## Contributing

Bug reports, feature requests and pull requests are all welcome.

- In the app, **Help ▸ Report a Bug…** starts a report for you. Or open a
  [GitHub issue](https://github.com/jgassens/ChemDraft/issues) with the app version, your operating
  system (on Linux, also your desktop and whether it runs on X11 or Wayland) and the steps that
  reproduce the problem.
- Code changes go in through pull requests. Every change has to work on macOS Apple silicon, macOS
  Intel and Windows and keep the Linux build working, and CI must pass on all of its hosts
  (Linux included) before it merges. Read
  [AGENTS.md](AGENTS.md) first; it applies to human contributors and AI coding assistants alike.
- Upcoming work is on the [roadmap](ROADMAP.md).

If ChemDraft helps your work, you can [support its development](https://buymeacoffee.com/gassensmith).

Read the [code signing policy](https://chemdraft.ai/code-signing) and the [privacy policy](https://chemdraft.ai/privacy).

## License

- The ChemDraft core is licensed under [Apache-2.0](LICENSE).
- The plugin SDK packages ([`@chemdraft/plugin-api`](packages/plugin-api) and
  [`@chemdraft/plugin-host`](packages/plugin-host)) and the example plugins in
  [`examples/plugins`](examples/plugins) are MIT.
- [NOTICE](NOTICE) ships with every distribution and lists attribution and third-party notices.
- Official plugins live in their own repositories under their own licenses. Code and data licenses
  are separate: the NMR predictor's database carries NMRShiftDB2's ODbL-derived terms.
