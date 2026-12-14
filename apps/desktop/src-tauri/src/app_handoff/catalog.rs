use super::{command_line::Pipeline, temp_files};
use serde::Deserialize;
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};
use tauri::{AppHandle, Manager};

fn install_gate() -> MutexGuard<'static, ()> {
    static GATE: Mutex<()> = Mutex::new(());
    super::arming::wait_lock(&GATE).unwrap_or_else(PoisonError::into_inner)
}

// installedPluginStore.ts commits by renaming its temporary catalog. The pinned
// fs plugin performs rename synchronously. Keep its ACL/path checks and the rename
// together in the same gate used for the final install check and process start.
pub(super) fn commit<T>(rename: impl FnOnce() -> T) -> T {
    let _commit = install_gate();
    rename()
}

/// Runs `action` while no installed-plugin catalog commit and no app handoff launch can interleave.
/// Callers that bind a decision to an install check that install again inside it.
pub(crate) fn while_installs_hold<T>(action: impl FnOnce() -> T) -> T {
    let _held = install_gate();
    action()
}

pub(crate) fn ordered_filesystem<R: tauri::Runtime>() -> impl tauri::plugin::Plugin<R> {
    CatalogFs(tauri_plugin_fs::init())
}

// tauri-plugin-fs 2.5.1 registers setup, invocation and drag/drop event hooks.
struct CatalogFs<P>(P);

impl<R: tauri::Runtime, P: tauri::plugin::Plugin<R>> tauri::plugin::Plugin<R> for CatalogFs<P> {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }

    fn on_event(&mut self, app: &AppHandle<R>, event: &tauri::RunEvent) {
        self.0.on_event(app, event)
    }

    fn extend_api(&mut self, invoke: tauri::ipc::Invoke<R>) -> bool {
        if invoke.message.command() == "rename" {
            commit(|| self.0.extend_api(invoke))
        } else {
            self.0.extend_api(invoke)
        }
    }
}

pub(super) const OFFICIAL_COMPANION_PLUGINS: &[(&str, &str)] = &[(
    "org.chemdraft.handoff.crystalBuilder",
    "jgassens/ChemDraft-CrystalBuilder-Plugin",
)];

pub(super) fn is_development_build(identifier: &str) -> bool {
    identifier == "org.chemdraft.desktop.dev"
}

#[derive(Deserialize)]
struct Catalog {
    version: u32,
    plugins: Vec<Installed>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Installed {
    id: String,
    version: String,
    staged_path: String,
    source_checksum: String,
    installed_at: String,
    handoff_install_id: Option<String>,
    source: Option<String>,
    repository: Option<String>,
    #[serde(default)]
    checksum_verified: bool,
}

#[derive(Deserialize)]
pub(super) struct Manifest {
    id: String,
    version: String,
    pub name: String,
    permissions: Vec<String>,
    #[serde(default)]
    setup: bool,
    #[serde(default)]
    contributes: Contributions,
    #[serde(default)]
    companions: Vec<Pipeline>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contributions {
    #[serde(default)]
    commands: Vec<Command>,
    #[serde(default)]
    menus: Vec<Menu>,
    #[serde(default)]
    assistant_tools: Vec<AssistantTool>,
}

#[derive(Deserialize)]
struct AssistantTool {
    name: String,
}

#[derive(Deserialize)]
struct Command {
    id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Menu {
    command_id: String,
}

/// Remembered consent may survive a compatible update. A running tool invocation
/// always belongs to the exact install record it started with.
#[derive(Clone, Eq, PartialEq)]
#[cfg_attr(test, derive(Default))]
pub(super) struct InstallRevision {
    pub menu_commands: Vec<String>,
    version: String,
    checksum: String,
    installed_at: String,
    install_id: Option<String>,
}

impl InstallRevision {
    pub(super) fn launch<T>(
        &self,
        read: impl FnOnce() -> Result<InstallRevision, String>,
        start: impl FnOnce() -> T,
    ) -> Result<T, String> {
        let _launch = install_gate();
        if read().as_ref() == Ok(self) {
            Ok(start())
        } else {
            Err("The app handoff plugin installation changed before launch.".into())
        }
    }

    /// Withdrawal cancels menu-contributing plugins. A menu command can be disabled by the
    /// current selection while its plugin remains installed and active.
    pub fn menus_withdrawn(&self, menu: &std::collections::HashMap<String, bool>) -> bool {
        !self.menu_commands.is_empty() && !self.menu_commands.iter().any(|id| menu.contains_key(id))
    }
}

pub(super) struct Plugin {
    pub manifest: Manifest,
    pub revision: InstallRevision,
    pub handoff_install_id: String,
    developer_sideload: bool,
}

impl Plugin {
    pub(super) fn read(app: &AppHandle, id: &str) -> Result<Self, String> {
        let base = app
            .path()
            .app_data_dir()
            .map_err(|_| "ChemDraft's installed plugin catalog is unavailable.")?;
        load(&base, id, is_development_build(&app.config().identifier))
    }

    pub(super) fn require_setup(&self, version: &str) -> Result<(), String> {
        if !self.manifest.setup || self.manifest.version != version {
            return Err(
                "This installed plugin version does not match the declared setup hook.".into(),
            );
        }
        Ok(())
    }

    pub(super) fn consent_note(&self) -> &'static str {
        if self.developer_sideload {
            "\n\nThis hand-installed package is accepted only because this is a ChemDraft development build."
        } else {
            ""
        }
    }

    pub(super) fn owns_menu_command(&self, id: &str) -> bool {
        id.starts_with("plugin.")
            && self
                .manifest
                .contributes
                .commands
                .iter()
                .any(|command| command.id == id)
            && self
                .manifest
                .contributes
                .menus
                .iter()
                .any(|menu| menu.command_id == id)
    }

    pub(super) fn declares_shared_assistant_tool(&self, name: &str) -> bool {
        self.manifest
            .permissions
            .iter()
            .any(|permission| permission == "assistant.tools.share")
            && self
                .manifest
                .contributes
                .assistant_tools
                .iter()
                .filter(|tool| tool.name == name)
                .count()
                == 1
    }

    pub(super) fn pipeline(&self, id: &str) -> Result<Pipeline, String> {
        let mut matches = self
            .manifest
            .companions
            .iter()
            .filter(|pipeline| pipeline.id == id);
        let pipeline = matches
            .next()
            .ok_or("The installed plugin does not declare that companion pipeline.")?;
        if matches.next().is_some() {
            return Err("The installed plugin declares the companion pipeline twice.".into());
        }
        pipeline.validate()?;
        Ok(pipeline.clone())
    }
}

pub(super) fn load(base: &Path, id: &str, developer: bool) -> Result<Plugin, String> {
    let repository = OFFICIAL_COMPANION_PLUGINS
        .iter()
        .find(|(plugin, _)| *plugin == id)
        .map(|(_, repository)| *repository)
        .ok_or("This plugin is outside the official app handoff catalog.")?;
    let unreadable = "ChemDraft could not read the installed app handoff plugin.";
    let catalog = temp_files::read_bounded(
        &base.join("installed-plugins.json"),
        crate::external_tools::identity::MAX_CATALOG_BYTES,
    )
    .map_err(|_| unreadable)?;
    let catalog: Catalog =
        serde_json::from_slice(&catalog).map_err(|_| "The installed plugin catalog is invalid.")?;
    if catalog.version != 1 {
        return Err("The installed plugin catalog version is unsupported.".into());
    }
    let mut entries = catalog.plugins.iter().filter(|plugin| plugin.id == id);
    let record = entries
        .next()
        .ok_or("The app handoff plugin is no longer installed.")?;
    if entries.next().is_some() {
        return Err("The app handoff plugin has duplicate install records.".into());
    }
    let checksum_valid = record.source_checksum.len() == 64
        && record
            .source_checksum
            .bytes()
            .all(|ch| ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch));
    let verified = record.source.as_deref() == Some("catalog")
        && record.repository.as_deref() == Some(repository)
        && record.checksum_verified
        && checksum_valid;
    let sideload = developer && matches!(record.source.as_deref(), None | Some("sideload"));
    if !(verified || sideload) {
        return Err("The app handoff plugin needs a checksum-verified install from its official catalog repository.".into());
    }
    let relative = package_relative(id, &record.staged_path, &record.source_checksum)?;
    let root = base
        .canonicalize()
        .map_err(|_| "ChemDraft's installed plugin catalog is unavailable.")?;
    let manifest_path = temp_files::plain_path(&root, &relative.join("manifest.json"), false)
        .map_err(|_| "The app handoff plugin manifest is missing from its installed package.")?;
    let manifest = read_installed_manifest(&manifest_path).map_err(|error| match error {
        ManifestRead::TooLarge => MANIFEST_TOO_LARGE.to_string(),
        ManifestRead::Unreadable => unreadable.to_string(),
    })?;
    let manifest: Manifest = serde_json::from_slice(&manifest)
        .map_err(|_| "The installed app handoff manifest is invalid.")?;
    if manifest.id != id
        || manifest.version != record.version
        || !["apps.handoff", "native.execute"].iter().all(|permission| {
            manifest
                .permissions
                .iter()
                .any(|declared| declared == permission)
        })
    {
        return Err(
            "The installed plugin must still declare apps.handoff and native.execute.".into(),
        );
    }
    Ok(Plugin {
        revision: InstallRevision {
            menu_commands: manifest
                .contributes
                .menus
                .iter()
                .map(|menu| menu.command_id.clone())
                .collect(),
            version: record.version.clone(),
            checksum: record.source_checksum.clone(),
            installed_at: record.installed_at.clone(),
            install_id: record.handoff_install_id.clone(),
        },
        manifest,
        // The one derivation of an install's identity, shared with external-tool consent.
        handoff_install_id: crate::external_tools::identity::record_install_id(
            record.handoff_install_id.as_deref(),
            &record.installed_at,
            &record.source_checksum,
        ),
        developer_sideload: sideload,
    })
}

/// Use the installer catalog only to select between the two host-owned package locations.
fn package_relative(id: &str, staged_path: &str, source_checksum: &str) -> Result<PathBuf, String> {
    let checksum_valid = source_checksum.len() == 64
        && source_checksum
            .bytes()
            .all(|ch| ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch));
    if staged_path == format!("installed-plugins/{id}") {
        Ok(PathBuf::from("installed-plugins").join(id))
    } else if checksum_valid
        && staged_path == format!("installed-plugins/packages/{source_checksum}")
    {
        Ok(PathBuf::from("installed-plugins")
            .join("packages")
            .join(source_checksum))
    } else {
        Err("The app handoff plugin has an invalid installation path.".into())
    }
}

/// The largest installed `manifest.json` read, in bytes. The installer refuses a package whose
/// manifest is larger (`MAX_PLUGIN_MANIFEST_BYTES` in `apps/desktop/src/plugins/installPluginPackage.ts`);
/// the two values must stay equal.
pub(crate) const MAX_MANIFEST_BYTES: usize = 1024 * 1024;

/// Why an installed package is unusable when its manifest exceeds [`MAX_MANIFEST_BYTES`], which a
/// package installed by an earlier build can.
const MANIFEST_TOO_LARGE: &str = "The installed plugin's manifest.json is larger than 1 MiB, \
     which this version of ChemDraft does not read. Reinstall the plugin from a current package.";

enum ManifestRead {
    TooLarge,
    Unreadable,
}

/// An installed manifest's bytes, as the installer decoded them: at most [`MAX_MANIFEST_BYTES`], and
/// without one leading UTF-8 byte order mark, which the installer's `TextDecoder` drops.
fn read_installed_manifest(path: &Path) -> Result<Vec<u8>, ManifestRead> {
    let mut bytes = temp_files::read_bounded(path, MAX_MANIFEST_BYTES).map_err(|error| {
        // `read_bounded` reports only an over-limit file as invalid data.
        if error.kind() == std::io::ErrorKind::InvalidData {
            ManifestRead::TooLarge
        } else {
            ManifestRead::Unreadable
        }
    })?;
    const BOM: &[u8] = b"\xEF\xBB\xBF";
    if bytes.starts_with(BOM) {
        bytes.drain(..BOM.len());
    }
    Ok(bytes)
}

/// Why an installed package is not the one its catalog record describes.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PackageMismatch {
    /// Missing, unreadable, or naming another id or version.
    Differs,
    /// Its manifest exceeds [`MAX_MANIFEST_BYTES`].
    ManifestTooLarge,
}

impl PackageMismatch {
    /// The message for this mismatch, with `differs` as the caller's wording for the general case.
    pub(crate) fn explain(self, differs: &str) -> String {
        match self {
            Self::Differs => differs.to_string(),
            Self::ManifestTooLarge => MANIFEST_TOO_LARGE.to_string(),
        }
    }
}

/// The two manifest fields a catalog record is checked against; every other field is ignored.
#[derive(Deserialize)]
struct InstalledIdentity {
    id: String,
    version: String,
}

/// Whether the package a catalog record names is present on disk and is the one the record
/// describes: its manifest carries the record's id and version. A record that fails this is not
/// something the app can have loaded.
pub(crate) fn installed_package_matches(
    base: &Path,
    id: &str,
    staged_path: &str,
    source_checksum: &str,
    version: &str,
) -> Result<(), PackageMismatch> {
    use PackageMismatch::Differs;
    let relative = package_relative(id, staged_path, source_checksum).map_err(|_| Differs)?;
    let root = base.canonicalize().map_err(|_| Differs)?;
    let path = temp_files::plain_path(&root, &relative.join("manifest.json"), false)
        .map_err(|_| Differs)?;
    let bytes = read_installed_manifest(&path).map_err(|error| match error {
        ManifestRead::TooLarge => PackageMismatch::ManifestTooLarge,
        ManifestRead::Unreadable => Differs,
    })?;
    // Only the identity is read, so a package whose companion pipelines this build cannot parse
    // still matches its record.
    let manifest: InstalledIdentity = serde_json::from_slice(&bytes).map_err(|_| Differs)?;
    if manifest.id == id && manifest.version == version {
        Ok(())
    } else {
        Err(Differs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const ID: &str = "org.test.plugin";

    struct Package(PathBuf);
    impl Package {
        fn with_manifest(bytes: &[u8]) -> Self {
            let base = std::env::temp_dir().join(format!(
                "chemdraft-catalog-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let package = base.join("installed-plugins").join(ID);
            fs::create_dir_all(&package).unwrap();
            fs::write(package.join("manifest.json"), bytes).unwrap();
            Self(base)
        }
        fn matches(&self, version: &str) -> Result<(), PackageMismatch> {
            installed_package_matches(&self.0, ID, &format!("installed-plugins/{ID}"), "", version)
        }
    }
    impl Drop for Package {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn manifest(padding: usize) -> Vec<u8> {
        let mut bytes = format!(r#"{{"id":"{ID}","version":"1.0.0"}}"#).into_bytes();
        bytes.resize(bytes.len() + padding, b' ');
        bytes
    }

    #[test]
    fn a_manifest_with_one_leading_byte_order_mark_matches_its_record() {
        let mut bytes = b"\xEF\xBB\xBF".to_vec();
        bytes.extend(manifest(0));
        let package = Package::with_manifest(&bytes);
        assert_eq!(package.matches("1.0.0"), Ok(()));
        // The id and version checks still apply.
        assert_eq!(package.matches("2.0.0"), Err(PackageMismatch::Differs));

        let mut twice = b"\xEF\xBB\xBF\xEF\xBB\xBF".to_vec();
        twice.extend(manifest(0));
        assert_eq!(
            Package::with_manifest(&twice).matches("1.0.0"),
            Err(PackageMismatch::Differs)
        );
    }

    #[test]
    fn a_manifest_is_read_up_to_the_shared_limit_and_a_larger_one_is_named() {
        let at_limit = manifest(0);
        let at_limit = manifest(MAX_MANIFEST_BYTES - at_limit.len());
        assert_eq!(at_limit.len(), MAX_MANIFEST_BYTES);
        assert_eq!(Package::with_manifest(&at_limit).matches("1.0.0"), Ok(()));

        let over = manifest(MAX_MANIFEST_BYTES + 1 - manifest(0).len());
        let mismatch = Package::with_manifest(&over).matches("1.0.0").unwrap_err();
        assert_eq!(mismatch, PackageMismatch::ManifestTooLarge);
        assert_eq!(mismatch.explain("differs"), MANIFEST_TOO_LARGE);
        assert_eq!(PackageMismatch::Differs.explain("differs"), "differs");
    }
}
