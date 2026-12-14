//! The install a tool consent belongs to.
//!
//! The identity comes from the same installed-plugin catalog record, and the same derivation, as
//! the app handoff consent (`app_handoff::catalog`): the record's install ID, or the fallback
//! derived from its install time and checksum for records written before IDs existed. A plugin
//! with no installed record is the bundled copy, which has one stable identity of its own.
//!
//! A record counts only when the package it names is present and is the one it describes. When a
//! record exists but cannot be the live install, the app cannot tell which copy of the id is live,
//! so no identity is given until the catalog and the installed package agree.
use serde::Deserialize;
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
};

/// The largest `installed-plugins.json` read, in bytes. The installer refuses to write a larger
/// catalog (`MAX_INSTALLED_PLUGIN_CATALOG_BYTES` in `apps/desktop/src/plugins/installedPluginStore.ts`);
/// the two values must stay equal.
pub(crate) const MAX_CATALOG_BYTES: usize = 1024 * 1024;

/// Consent identity of a plugin that ships inside the app.
pub(crate) const BUNDLED: &str = "bundled";

/// The install identity a catalog record carries. One derivation, shared with the app handoff.
pub(crate) fn record_install_id(
    handoff_install_id: Option<&str>,
    installed_at: &str,
    source_checksum: &str,
) -> String {
    handoff_install_id
        .map(str::to_owned)
        .unwrap_or_else(|| format!("legacy:{installed_at}:{source_checksum}"))
}

/// One catalog entry. An entry that does not parse is kept only as far as its id, so it can be
/// told apart from a record of some other plugin.
enum Entry {
    Record(Record),
    Unreadable { id: Option<String> },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    version: String,
    staged_path: String,
    installed_at: String,
    source_checksum: String,
    handoff_install_id: Option<String>,
}

/// The installed-plugin catalog as read once. Resolving several identities from one snapshot gives
/// them one consistent view of the catalog.
pub(crate) struct Snapshot {
    base: PathBuf,
    entries: Vec<Entry>,
}

impl Snapshot {
    /// `catalog_dir` is the app data directory holding `installed-plugins.json`. It must be known:
    /// without it nothing says which plugins are installed.
    pub(crate) fn read(catalog_dir: Option<&Path>) -> Result<Self, String> {
        let dir = catalog_dir.ok_or("The installed plugin catalog location is not set.")?;
        let unavailable = || "The installed plugin catalog is unavailable.".to_string();
        let invalid = || "The installed plugin catalog is invalid.".to_string();
        let entries = match fs::File::open(dir.join("installed-plugins.json")) {
            Ok(file) => {
                let mut bytes = Vec::new();
                file.take(MAX_CATALOG_BYTES as u64 + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| unavailable())?;
                if bytes.len() > MAX_CATALOG_BYTES {
                    return Err(invalid());
                }
                let catalog: serde_json::Value =
                    serde_json::from_slice(&bytes).map_err(|_| invalid())?;
                if catalog.get("version").and_then(serde_json::Value::as_u64) != Some(1) {
                    return Err("The installed plugin catalog version is unsupported.".into());
                }
                catalog
                    .get("plugins")
                    .and_then(serde_json::Value::as_array)
                    .ok_or_else(invalid)?
                    .iter()
                    .map(
                        |value| match serde_json::from_value::<Record>(value.clone()) {
                            Ok(record) => Entry::Record(record),
                            Err(_) => Entry::Unreadable {
                                id: value
                                    .get("id")
                                    .and_then(serde_json::Value::as_str)
                                    .map(str::to_owned),
                            },
                        },
                    )
                    .collect()
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(_) => return Err(unavailable()),
        };
        Ok(Self {
            base: dir.to_path_buf(),
            entries,
        })
    }

    /// The identity a consent for `plugin_id` must carry right now. Records of other plugins that
    /// cannot be read are skipped, as the installer skips them.
    pub(crate) fn identity(&self, plugin_id: &str) -> Result<String, String> {
        let mut found = None;
        for entry in &self.entries {
            match entry {
                Entry::Record(record) if record.id == plugin_id => {
                    if found.replace(record).is_some() {
                        return Err("The plugin has duplicate install records.".into());
                    }
                }
                Entry::Unreadable { id } if id.as_deref() == Some(plugin_id) => {
                    return Err("The plugin's install record is invalid.".into());
                }
                _ => {}
            }
        }
        let Some(record) = found else {
            return Ok(BUNDLED.into());
        };
        // A record whose package is missing or different is not the live install, and the live
        // copy of the id (possibly the bundled one) is then not the record's. Authorize neither.
        crate::app_handoff::installed_package_matches(
            &self.base,
            &record.id,
            &record.staged_path,
            &record.source_checksum,
            &record.version,
        )
        .map_err(|mismatch| {
            mismatch.explain(
                "The plugin's install record does not match an installed package, so its tool \
                 permissions are unavailable until the two agree.",
            )
        })?;
        Ok(format!(
            "installed:{}",
            record_install_id(
                record.handoff_install_id.as_deref(),
                &record.installed_at,
                &record.source_checksum
            )
        ))
    }
}

/// The identity a consent for `plugin_id` must carry right now.
pub(crate) fn current(catalog_dir: Option<&Path>, plugin_id: &str) -> Result<String, String> {
    Snapshot::read(catalog_dir)?.identity(plugin_id)
}
