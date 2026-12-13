//! The install a tool consent belongs to.
//!
//! The identity comes from the same installed-plugin catalog record, and the same derivation, as
//! the app handoff consent (`app_handoff::catalog`): the record's install ID, or the fallback
//! derived from its install time and checksum for records written before IDs existed. A plugin
//! with no installed record is the bundled copy, which has one stable identity of its own.
use serde::Deserialize;
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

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

#[derive(Deserialize)]
struct Catalog {
    version: u32,
    plugins: Vec<Record>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    installed_at: String,
    source_checksum: String,
    handoff_install_id: Option<String>,
}

/// The identity a consent for `plugin_id` must carry right now. `catalog_dir` is the app data
/// directory holding `installed-plugins.json`; without one every plugin is the bundled copy.
pub(crate) fn current(catalog_dir: Option<&Path>, plugin_id: &str) -> Result<String, String> {
    let Some(dir) = catalog_dir else {
        return Ok(BUNDLED.into());
    };
    let file = match fs::File::open(dir.join("installed-plugins.json")) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(BUNDLED.into()),
        Err(_) => return Err("The installed plugin catalog is unavailable.".into()),
    };
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "The installed plugin catalog is unavailable.")?;
    if bytes.len() > 1024 * 1024 {
        return Err("The installed plugin catalog is invalid.".into());
    }
    let catalog: Catalog =
        serde_json::from_slice(&bytes).map_err(|_| "The installed plugin catalog is invalid.")?;
    if catalog.version != 1 {
        return Err("The installed plugin catalog version is unsupported.".into());
    }
    let mut records = catalog
        .plugins
        .iter()
        .filter(|record| record.id == plugin_id);
    let Some(record) = records.next() else {
        return Ok(BUNDLED.into());
    };
    if records.next().is_some() {
        return Err("The plugin has duplicate install records.".into());
    }
    Ok(format!(
        "installed:{}",
        record_install_id(
            record.handoff_install_id.as_deref(),
            &record.installed_at,
            &record.source_checksum
        )
    ))
}
