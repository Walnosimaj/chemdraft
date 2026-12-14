use super::{
    identity::{App, ExecutableIdentity, Identity},
    temp_files,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    convert::Infallible,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

// Version 1 saved menu grants automatically. Version 2 records explicit remembered decisions.
const CONSENT_TEXT_VERSION: u32 = 2;
const SCHEMA_VERSION: u32 = 2;
const MAX_CONSENT_BYTES: usize = 1024 * 1024;
/// How many times a pick reads its rows' companions, when the rows keep changing meanwhile.
const PICK_READS: usize = 3;
static LOCK: Mutex<()> = Mutex::new(());

type AppScope<'a> = (&'a str, &'a str);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Decision {
    Allow,
    Refuse,
}

#[derive(Debug)]
struct Conflict;

impl std::fmt::Display for Conflict {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Conflicting app handoff consents. Revoke the app's consents in Plugin Manager, then pick the app again.")
    }
}

impl std::error::Error for Conflict {}

pub(super) fn is_conflict(error: &io::Error) -> bool {
    error.get_ref().is_some_and(|cause| cause.is::<Conflict>())
}

fn revocation_id(prefix: &str, scope: impl Serialize) -> String {
    use sha2::{Digest, Sha256};
    // The random picker ID stays private. The manager gets a one-way, revocation-only reference.
    let scope = serde_json::to_vec(&scope).expect("consent scope is serializable");
    format!("{prefix}-{:x}", Sha256::digest(scope))
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Row {
    pub plugin_id: String,
    pub app_id: String,
    pub app_path: PathBuf,
    pub app_identity: Identity,
    pub template_digest: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    handoff_install_id: Option<String>,
    consent_text_version: u32,
    pub granted: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub refused: bool,
    pub at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pipeline: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    picked_companion: Option<ExecutableIdentity>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

impl Row {
    fn ungranted(
        plugin_id: &str,
        app_id: String,
        app_path: PathBuf,
        mut app_identity: Identity,
        pipeline: Option<&str>,
    ) -> Self {
        app_identity.companion = None;
        Self {
            plugin_id: plugin_id.into(),
            app_id,
            app_path,
            app_identity,
            template_digest: String::new(),
            handoff_install_id: None,
            consent_text_version: CONSENT_TEXT_VERSION,
            granted: false,
            refused: false,
            at: timestamp(),
            pipeline: pipeline.map(str::to_owned),
            revision: None,
            picked_companion: None,
            extra: BTreeMap::new(),
        }
    }

    pub(super) fn consent_id(&self) -> String {
        revocation_id("consent", (&self.plugin_id, &self.app_id, &self.pipeline))
    }

    pub(super) fn conflict_id(&self) -> String {
        revocation_id("conflict", self.app_scope())
    }

    fn app_scope(&self) -> AppScope<'_> {
        (&self.plugin_id, &self.app_id)
    }

    pub(super) fn grants(
        &self,
        app: &App,
        pipeline: Option<&str>,
        digest: &str,
        install_id: &str,
    ) -> bool {
        self.decision(app, pipeline, digest, install_id) == Some(Decision::Allow)
    }

    pub(super) fn decision(
        &self,
        app: &App,
        pipeline: Option<&str>,
        digest: &str,
        install_id: &str,
    ) -> Option<Decision> {
        if self.pipeline.as_deref() == pipeline
            && app.identity.companion.is_some() == pipeline.is_some()
            && self.belongs_to_install(install_id)
            && self.app_path == app.path
            && self.app_identity.matches(&app.identity)
            && self.consent_text_version == CONSENT_TEXT_VERSION
            && self.template_digest == digest
        {
            match (self.granted, self.refused) {
                (true, false) => Some(Decision::Allow),
                (false, true) => Some(Decision::Refuse),
                _ => None,
            }
        } else {
            None
        }
    }

    pub(super) fn is_current(&self, install_id: &str) -> bool {
        self.consent_text_version == CONSENT_TEXT_VERSION && self.belongs_to_install(install_id)
    }

    pub(super) fn belongs_to_install(&self, install_id: &str) -> bool {
        self.handoff_install_id.as_deref() == Some(install_id)
    }

    pub(super) fn accepts_companion(&self, app: &App, digest: &str) -> bool {
        self.app_identity.companion.is_none()
            || self.template_digest != digest
            || self.app_identity.matches(&app.identity)
            || self
                .picked_companion
                .as_ref()
                .zip(app.identity.companion.as_ref())
                .is_some_and(|(picked, current)| picked.matches(current))
    }

    fn record(
        &mut self,
        app: &App,
        digest: String,
        install_id: &str,
        decision: Decision,
    ) -> io::Result<()> {
        if self.app_path != app.path
            || !self.app_identity.main_matches(&app.identity)
            || self.pipeline.is_some() != app.identity.companion.is_some()
            || !self.accepts_companion(app, &digest)
            || digest.is_empty()
        {
            return Err(io::Error::other("App handoff consent scope changed."));
        }
        self.app_identity.update_from(&app.identity);
        self.template_digest = digest;
        self.handoff_install_id = Some(install_id.into());
        self.consent_text_version = CONSENT_TEXT_VERSION;
        self.granted = decision == Decision::Allow;
        self.refused = decision == Decision::Refuse;
        self.at = timestamp();
        self.picked_companion = None;
        self.revision = Some(temp_files::nonce()?);
        Ok(())
    }

    pub(super) fn same_grant(&self, other: &Self) -> bool {
        self.plugin_id == other.plugin_id
            && self.app_id == other.app_id
            && self.app_path == other.app_path
            && self.app_identity.matches(&other.app_identity)
            && self.template_digest == other.template_digest
            && self.handoff_install_id == other.handoff_install_id
            && self.consent_text_version == other.consent_text_version
            && self.granted == other.granted
            && self.refused == other.refused
            && self.at == other.at
            && self.pipeline == other.pipeline
            && self.revision == other.revision
    }

    fn for_operation(&self, pipeline: Option<&str>) -> Self {
        Self::ungranted(
            &self.plugin_id,
            self.app_id.clone(),
            self.app_path.clone(),
            self.app_identity.clone(),
            pipeline,
        )
    }
}

pub(super) struct Entry {
    pub row: Row,
    persisted: bool,
}

impl Entry {
    fn unchanged(&self, rows: &[Row], current: Option<&Row>) -> bool {
        if self.persisted {
            current.is_some_and(|row| row.same_grant(&self.row))
        } else {
            // Another operation can change independently while this one is being confirmed.
            current.is_none()
                && rows.iter().any(|row| {
                    row.app_scope() == self.row.app_scope()
                        && row.app_path == self.row.app_path
                        && row.app_identity.main_matches(&self.row.app_identity)
                })
        }
    }

    fn operation_index(&self, rows: &[Row]) -> Option<usize> {
        rows.iter().position(|row| {
            row.app_scope() == self.row.app_scope() && row.pipeline == self.row.pipeline
        })
    }
}

pub(super) struct Authorization {
    pub row: Row,
    before: Option<Entry>,
}

impl From<Row> for Authorization {
    fn from(row: Row) -> Self {
        Self { row, before: None }
    }
}

#[derive(Debug)]
pub(super) enum ListedConsent {
    Operation(Row),
    Conflict(Row),
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    schema_version: u32,
    rows: Vec<Row>,
    // Older v2 readers ignore this field and can only grant from rows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    quarantined_rows: Vec<Row>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

impl Document {
    fn empty() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            rows: Vec::new(),
            quarantined_rows: Vec::new(),
            extra: BTreeMap::new(),
        }
    }

    fn quarantine_conflicts(&mut self) {
        // A v1 group with distinct operations could otherwise become valid in v2.
        // Keep every conflicting row out of older readers' grant lookup.
        let mut conflicts: BTreeSet<_> = self.quarantined_rows.iter().map(Row::app_scope).collect();
        let mut apps = BTreeMap::<_, &Row>::new();
        let mut operations = BTreeSet::new();
        for row in &self.rows {
            let app = row.app_scope();
            let first = apps.entry(app).or_insert(row);
            let pipeline = if self.schema_version == 1 {
                None
            } else {
                row.pipeline.as_deref()
            };
            if first.app_path != row.app_path
                || !first.app_identity.main_matches(&row.app_identity)
                || !operations.insert((app, pipeline))
            {
                conflicts.insert(app);
            }
        }
        if conflicts.is_empty() {
            return;
        }
        let quarantine: Vec<_> = self
            .rows
            .iter()
            .map(|row| conflicts.contains(&row.app_scope()))
            .collect();
        for (row, quarantine) in std::mem::take(&mut self.rows).into_iter().zip(quarantine) {
            if quarantine {
                self.quarantined_rows.push(row);
            } else {
                self.rows.push(row);
            }
        }
    }

    /// Removes the rows `matches` selects (it is told whether a row is quarantined), records the
    /// removed consent IDs of `plugin`, and returns how many removed rows belonged to others. A
    /// removed conflict group is also recorded under the conflict ID the Plugin Manager lists it by;
    /// no arming or result holds a conflict ID, so disarming it does nothing.
    fn remove(
        &mut self,
        plugin: &str,
        revoked: &mut BTreeSet<String>,
        matches: impl Fn(&Row, bool) -> bool,
    ) -> usize {
        let mut others = 0;
        for (rows, quarantined) in [(&mut self.rows, false), (&mut self.quarantined_rows, true)] {
            rows.retain(|row| {
                if !matches(row, quarantined) {
                    return true;
                }
                if row.plugin_id == plugin {
                    revoked.insert(row.consent_id());
                    if quarantined {
                        revoked.insert(row.conflict_id());
                    }
                } else {
                    others += 1;
                }
                false
            });
        }
        others
    }

    fn require_unambiguous(&self, scope: AppScope<'_>) -> io::Result<()> {
        if self
            .quarantined_rows
            .iter()
            .any(|row| row.app_scope() == scope)
        {
            Err(io::Error::other(Conflict))
        } else {
            Ok(())
        }
    }
}

pub(super) struct Store(PathBuf);

impl Store {
    pub(super) fn new(app_local_data_dir: &Path) -> Self {
        Self(app_local_data_dir.join("app-handoff").join("consents.json"))
    }

    pub(super) fn list(&self) -> io::Result<Vec<ListedConsent>> {
        let _lock = LOCK.lock().unwrap();
        let document = self.read()?;
        let mut seen_conflicts = BTreeSet::new();
        let conflicts = document
            .quarantined_rows
            .iter()
            .filter(|&row| seen_conflicts.insert(row.app_scope()))
            .cloned()
            .map(ListedConsent::Conflict);
        Ok(document
            .rows
            .into_iter()
            .filter(|row| !row.template_digest.is_empty())
            .map(ListedConsent::Operation)
            .chain(conflicts)
            .collect())
    }

    pub(super) fn for_app(&self, plugin: &str, app: &str) -> io::Result<Vec<Row>> {
        let _lock = LOCK.lock().unwrap();
        let document = self.read()?;
        document.require_unambiguous((plugin, app))?;
        Ok(document
            .rows
            .into_iter()
            .filter(|row| row.plugin_id == plugin && row.app_id == app)
            .collect())
    }

    pub(super) fn get(
        &self,
        plugin: &str,
        app: &str,
        pipeline: Option<&str>,
    ) -> io::Result<Option<Entry>> {
        let rows = self.for_app(plugin, app)?;
        Ok(rows
            .iter()
            .find(|row| row.pipeline.as_deref() == pipeline)
            .map(|row| Entry {
                row: row.clone(),
                persisted: true,
            })
            .or_else(|| {
                rows.first().map(|row| Entry {
                    row: row.for_operation(pipeline),
                    persisted: false,
                })
            }))
    }

    /// Order the grant check and launch against revocations and other consent writes.
    pub(super) fn with_authorization<T>(
        &self,
        authorization: &Authorization,
        launch: impl FnOnce(&Row) -> T,
    ) -> io::Result<Option<T>> {
        self.with_checked_row(&authorization.row, authorization.before.as_ref(), launch)
    }

    #[cfg(test)]
    pub(super) fn with_grant<T>(
        &self,
        expected: &Row,
        launch: impl FnOnce(&Row) -> T,
    ) -> io::Result<Option<T>> {
        self.with_checked_row(expected, None, launch)
    }

    fn with_checked_row<T>(
        &self,
        expected: &Row,
        before: Option<&Entry>,
        launch: impl FnOnce(&Row) -> T,
    ) -> io::Result<Option<T>> {
        let _lock = LOCK.lock().unwrap();
        let document = self.read()?;
        document.require_unambiguous(expected.app_scope())?;
        if let Some(before) = before {
            let current = before
                .operation_index(&document.rows)
                .map(|i| &document.rows[i]);
            return Ok(before
                .unchanged(&document.rows, current)
                .then(|| launch(expected)));
        }
        Ok(document
            .rows
            .iter()
            .find(|row| row.granted && row.same_grant(expected))
            .map(launch))
    }

    /// `pick_guarded` with nothing else to check at the write (the setup's chooser).
    pub(super) fn pick(
        &self,
        plugin: &str,
        app: App,
        read_companion: impl FnMut(&Row) -> Option<ExecutableIdentity>,
    ) -> io::Result<String> {
        self.pick_guarded(plugin, app, read_companion, || Ok::<(), Infallible>(()))
            .map(|picked| picked.unwrap_or_else(|never| match never {}))
    }

    /// Saves `app` as a picked app of `plugin` and returns its ID, the ID of a row that already
    /// names it if there is one. A row of that ID whose approved companion now reads differently
    /// (`read_companion`) records the companion found, which only lets it reach a fresh consent
    /// prompt.
    ///
    /// `read_companion` can be slow (it can check a signature with codesign), so it runs with no
    /// lock held, on the rows as read just before. The consent lock is then taken, and those
    /// readings are used only for rows that are still exactly as read; if any changed, the rows
    /// are read again. `guard` runs last, with the consent lock held, and the write happens while
    /// what it returned is held. Its refusal writes nothing and is returned as it is.
    pub(super) fn pick_guarded<G, E>(
        &self,
        plugin: &str,
        app: App,
        mut read_companion: impl FnMut(&Row) -> Option<ExecutableIdentity>,
        guard: impl FnOnce() -> Result<G, E>,
    ) -> io::Result<Result<String, E>> {
        for _ in 0..PICK_READS {
            let rows = {
                let _lock = super::arming::wait_lock(&LOCK).unwrap();
                rechecked_rows(&self.read()?, plugin, &app)
            };
            let readings = rows
                .iter()
                .map(|row| Ok((row_key(row)?, read_companion(row))))
                .collect::<io::Result<Vec<_>>>()?;
            let _lock = super::arming::wait_lock(&LOCK).unwrap();
            let mut document = self.read()?;
            let Some((id, changed)) = apply_pick(&mut document, plugin, &app, &readings)? else {
                continue;
            };
            let _guard = match guard() {
                Ok(guard) => guard,
                Err(refusal) => return Ok(Err(refusal)),
            };
            if changed {
                self.write(document)?;
            }
            return Ok(Ok(id));
        }
        Err(io::Error::other(
            "The app handoff consent store kept changing while the chosen app was checked.",
        ))
    }

    #[cfg(test)]
    pub(super) fn insert(&self, row: Row) -> io::Result<()> {
        self.update(|document| {
            document.rows.push(row);
            Ok(())
        })
    }

    #[cfg(test)]
    pub(super) fn replace(
        &self,
        before: &Entry,
        app: &App,
        digest: String,
        install_id: &str,
    ) -> io::Result<Row> {
        self.remember(before, app, digest, install_id, Decision::Allow)
    }

    /// `remember_guarded` with nothing else to check at the write.
    #[cfg(test)]
    pub(super) fn remember(
        &self,
        before: &Entry,
        app: &App,
        digest: String,
        install_id: &str,
        decision: Decision,
    ) -> io::Result<Row> {
        self.remember_guarded(before, app, digest, install_id, decision, || {
            Ok::<(), Infallible>(())
        })
        .map(|saved| saved.unwrap_or_else(|never| match never {}))
    }

    /// Saves `decision` for `before`'s operation, as taken for `app`. Fails if the stored operation
    /// changed since `before` was read. `guard` runs with the consent lock held, once the store is
    /// read and before anything is checked or changed, and the write happens while what it
    /// returned is held. Its refusal writes nothing and is returned as it is.
    pub(super) fn remember_guarded<G, E>(
        &self,
        before: &Entry,
        app: &App,
        digest: String,
        install_id: &str,
        decision: Decision,
        guard: impl FnOnce() -> Result<G, E>,
    ) -> io::Result<Result<Row, E>> {
        let _lock = super::arming::wait_lock(&LOCK).unwrap();
        let mut document = self.read()?;
        let _guard = match guard() {
            Ok(guard) => guard,
            Err(refusal) => return Ok(Err(refusal)),
        };
        let mut row = before.row.clone();
        row.record(app, digest, install_id, decision)?;
        document.require_unambiguous(row.app_scope())?;
        let rows = &mut document.rows;
        let current = before.operation_index(rows);
        if !before.unchanged(rows, current.map(|i| &rows[i])) {
            return Err(io::Error::other(
                "App handoff consent changed while it was open.",
            ));
        }
        if let Some(index) = current {
            rows[index] = row.clone();
        } else {
            rows.push(row.clone());
        }
        self.write(document)?;
        Ok(Ok(row))
    }

    pub(super) fn allow_once(
        before: Entry,
        app: &App,
        digest: String,
        install_id: &str,
    ) -> io::Result<Authorization> {
        let mut row = before.row.clone();
        row.record(app, digest, install_id, Decision::Allow)?;
        Ok(Authorization {
            row,
            before: Some(before),
        })
    }

    /// Waits for launches holding the consent lock, then invalidates the selected decision.
    pub(super) fn revoke(&self, plugin: &str, consent_id: &str) -> io::Result<Vec<String>> {
        let _lock = super::arming::wait_lock(&LOCK).unwrap();
        let mut document = self.read()?;
        let mut revoked = BTreeSet::new();
        let conflict = document
            .quarantined_rows
            .iter()
            .find(|row| row.plugin_id == plugin && row.conflict_id() == consent_id)
            .map(|row| row.app_id.clone());
        let app = if let Some(app) = conflict {
            document.remove(plugin, &mut revoked, |row, _| {
                row.app_scope() == (plugin, app.as_str())
            });
            app
        } else {
            let row = document
                .rows
                .iter_mut()
                .find(|row| {
                    row.plugin_id == plugin
                        && !row.template_digest.is_empty()
                        && row.consent_id() == consent_id
                })
                .ok_or(io::ErrorKind::NotFound)?;
            row.granted = false;
            row.refused = false;
            row.at = timestamp();
            row.revision = Some(temp_files::nonce()?);
            revoked.insert(consent_id.to_owned());
            row.app_id.clone()
        };
        self.write_revocation(document, plugin, Some(&app), &mut revoked)?;
        Ok(revoked.into_iter().collect())
    }

    /// Like `revoke`, for every consent of the plugin; uninstalling a plugin clears them.
    pub(super) fn clear(&self, plugin: &str) -> io::Result<()> {
        let _lock = super::arming::wait_lock(&LOCK).unwrap();
        let mut document = self.read()?;
        let mut revoked = BTreeSet::new();
        document.remove(plugin, &mut revoked, |row, _| row.plugin_id == plugin);
        if revoked.is_empty() {
            // Nothing to remove. Rewriting could still trip the size fallback and drop others.
            return Ok(());
        }
        self.write_revocation(document, plugin, None, &mut revoked)
    }

    /// Saves a revocation or clear, which must always land: one that fails to save leaves the
    /// grant active. Rewriting a store the reader accepted can make it larger (the flipped grant
    /// gets a wider timestamp and a revision key, legacy rows gain keys, conflicts move to
    /// `quarantinedRows`), so when the result does not fit, more rows are removed until it does.
    /// Rows are only ever removed, so no grant widens, and always as whole app scopes, so a
    /// consent box or job opened before the revocation finds nothing it can match: first
    /// conflict groups, which grant nothing; then the revoked app's other operations; then the
    /// plugin's other consents; and as a last resort every consent. IDs removed from `plugin`
    /// are returned so they are disarmed too, and removing other plugins' rows is logged.
    fn write_revocation(
        &self,
        mut document: Document,
        plugin: &str,
        app: Option<&str>,
        revoked: &mut BTreeSet<String>,
    ) -> io::Result<()> {
        let mut others = 0;
        let mut step = 0;
        let bytes = loop {
            if let Some(bytes) = encode(&mut document)? {
                break bytes;
            }
            others += match step {
                0 => document.remove(plugin, revoked, |_, quarantined| quarantined),
                1 => match app {
                    Some(app) => {
                        document.remove(plugin, revoked, |row, _| row.app_scope() == (plugin, app))
                    }
                    None => 0,
                },
                2 => document.remove(plugin, revoked, |row, _| row.plugin_id == plugin),
                3 => {
                    let removed = document.remove(plugin, revoked, |_, _| true);
                    document = Document::empty();
                    removed
                }
                _ => {
                    return Err(io::Error::other(
                        "App handoff consent exceeds the 1 MiB store limit.",
                    ))
                }
            };
            step += 1;
        };
        if others > 0 {
            eprintln!(
                "The app handoff consent store was full, so saving a revocation also removed {others} consents of other plugins."
            );
        }
        self.persist(&bytes)
    }

    fn read(&self) -> io::Result<Document> {
        let dir = self.0.parent().expect("consent directory");
        // Legacy Windows consent directories inherited permissions. The grant file itself
        // has always required a protected owner-only DACL.
        match temp_files::plain_dir(dir) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(Document::empty());
            }
            Err(error) => return Err(error),
        }
        let file = match temp_files::open_plain_file(&self.0) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(Document::empty());
            }
            Err(error) => return Err(error),
        };
        #[cfg(unix)]
        temp_files::require_private_owner(&file.metadata()?)?;
        #[cfg(windows)]
        require_private_file_acl(&file)?;
        let bytes = temp_files::read_bounded_file(file, MAX_CONSENT_BYTES)?;
        let mut document: Document = serde_json::from_slice(&bytes)?;
        if !matches!(document.schema_version, 1 | SCHEMA_VERSION) {
            return Err(io::Error::other(
                "Unknown app handoff consent schema version.",
            ));
        }
        // Classify conflicts under the on-disk schema without writing anything.
        document.quarantine_conflicts();
        Ok(document)
    }

    #[cfg(test)]
    fn update<T>(&self, change: impl FnOnce(&mut Document) -> io::Result<T>) -> io::Result<T> {
        let _lock = LOCK.lock().unwrap();
        let mut document = self.read()?;
        let changed = change(&mut document)?;
        self.write(document)?;
        Ok(changed)
    }

    fn write(&self, mut document: Document) -> io::Result<()> {
        let bytes = encode(&mut document)?.ok_or_else(|| {
            io::Error::other("App handoff consent exceeds the 1 MiB store limit.")
        })?;
        self.persist(&bytes)
    }

    /// Writes bytes from `encode`, which already checked them against the reader's limit.
    fn persist(&self, bytes: &[u8]) -> io::Result<()> {
        let dir = self.0.parent().expect("consent directory");
        temp_files::private_dir(dir, true)?;
        temp_files::plain_dir(dir)?;
        let dir = dir.canonicalize()?;
        let temp = dir.join(format!("consents-{}.tmp", temp_files::nonce()?));
        let result = (|| {
            let mut file = create_private(&temp)?;
            file.write_all(bytes)?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, &self.0)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result
    }
}

/// Whether `row` of the store names `app` as a picked app of `plugin`.
fn names_app(row: &Row, plugin: &str, app: &App) -> bool {
    row.plugin_id == plugin
        && row.app_path == app.path
        && row.app_identity.main_matches(&app.identity)
}

/// The ID a pick of `app` reuses: the first row of `plugin` that names it. Legacy stores can
/// already have aliases after a companion change; reusing the first unambiguous match keeps later
/// grants from changing which ID a re-pick returns.
fn picked_id(document: &Document, plugin: &str, app: &App) -> Option<String> {
    document
        .rows
        .iter()
        .find(|row| names_app(row, plugin, app))
        .map(|row| row.app_id.clone())
}

/// The rows a pick of `app` rechecks for a changed companion: those of the ID it reuses that have
/// an approved companion.
fn rechecked_rows(document: &Document, plugin: &str, app: &App) -> Vec<Row> {
    let Some(id) = picked_id(document, plugin, app) else {
        return Vec::new();
    };
    document
        .rows
        .iter()
        .filter(|row| {
            row.plugin_id == plugin && row.app_id == id && row.app_identity.companion.is_some()
        })
        .cloned()
        .collect()
}

/// A row exactly as stored, to tell whether a reading taken from it still applies.
fn row_key(row: &Row) -> io::Result<Value> {
    Ok(serde_json::to_value(row)?)
}

/// Applies a pick of `app` to `document` with the companions read before (`readings`, keyed by
/// `row_key`), and returns the picked ID and whether the document changed. `None`: a row the pick
/// rechecks changed since the readings were taken.
fn apply_pick(
    document: &mut Document,
    plugin: &str,
    app: &App,
    readings: &[(Value, Option<ExecutableIdentity>)],
) -> io::Result<Option<(String, bool)>> {
    if let Some(id) = picked_id(document, plugin, app) {
        let mut changed = false;
        for row in document
            .rows
            .iter_mut()
            .filter(|row| row.plugin_id == plugin && row.app_id == id)
        {
            let Some(approved) = &row.app_identity.companion else {
                continue;
            };
            let key = row_key(row)?;
            let Some((_, reading)) = readings.iter().find(|(read, _)| *read == key) else {
                return Ok(None);
            };
            let picked = reading.clone().filter(|current| !approved.matches(current));
            let same = match (&row.picked_companion, &picked) {
                (Some(previous), Some(current)) => previous.matches(current),
                (None, None) => true,
                _ => false,
            };
            if !same {
                // This only lets the new companion reach a fresh consent prompt.
                row.picked_companion = picked;
                row.revision = Some(temp_files::nonce()?);
                changed = true;
            }
        }
        return Ok(Some((id, changed)));
    }
    if document
        .quarantined_rows
        .iter()
        .any(|row| names_app(row, plugin, app))
    {
        return Err(io::Error::other(Conflict));
    }
    let id = temp_files::nonce()?;
    document.rows.push(Row::ungranted(
        plugin,
        id.clone(),
        app.path.clone(),
        app.identity.clone(),
        None,
    ));
    Ok(Some((id, true)))
}

/// Serializes the document as it will be saved, or returns `None` if the saved file (with its
/// trailing newline) would exceed what `read` accepts.
fn encode(document: &mut Document) -> io::Result<Option<Vec<u8>>> {
    // The v1 reader refuses this version before it can use rows keyed only by app.
    document.schema_version = SCHEMA_VERSION;
    document.quarantine_conflicts();
    let bytes = serde_json::to_vec(&document)?;
    Ok((bytes.len() < MAX_CONSENT_BYTES).then_some(bytes))
}

fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339()
}

#[cfg(not(windows))]
fn create_private(path: &Path) -> io::Result<fs::File> {
    temp_files::create_file(path)
}

#[cfg(windows)]
const OWNER_ONLY_DACL: &str = "D:P(A;;FA;;;OW)";

#[cfg(windows)]
const OWNER_ONLY_DIRECTORY_DACL: &str = "D:P(A;OICI;FA;;;OW)";

#[cfg(windows)]
pub(super) fn require_private_file_acl(file: &fs::File) -> io::Result<()> {
    require_owner_only_acl(file, OWNER_ONLY_DACL)
}

#[cfg(windows)]
pub(super) fn require_private_directory_acl(file: &fs::File) -> io::Result<()> {
    require_owner_only_acl(file, OWNER_ONLY_DIRECTORY_DACL)
}

#[cfg(windows)]
fn current_user<T>(
    read: impl FnOnce(windows_sys::Win32::Security::PSID) -> io::Result<T>,
) -> io::Result<T> {
    use windows_sys::Win32::{
        Security::{GetTokenInformation, TokenUser},
        System::SystemServices::SE_TOKEN_USER,
    };
    let mut user = SE_TOKEN_USER::default();
    let mut size = 0;
    // GetCurrentProcessToken() is the Windows SDK pseudo-handle ((HANDLE)-4). SE_TOKEN_USER
    // includes aligned storage for both TOKEN_USER and a maximum-sized SID.
    unsafe {
        if GetTokenInformation(
            (-4isize) as _,
            TokenUser,
            (&raw mut user).cast(),
            std::mem::size_of_val(&user) as u32,
            &mut size,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        read(user.Anonymous1.User.Sid)
    }
}

#[cfg(windows)]
fn require_owner_only_acl(file: &fs::File, expected: &str) -> io::Result<()> {
    use std::{os::windows::io::AsRawHandle, ptr, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{
            Authorization::{
                ConvertSecurityDescriptorToStringSecurityDescriptorW, GetSecurityInfo,
                SE_FILE_OBJECT,
            },
            EqualSid, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION,
        },
    };
    let mut descriptor = ptr::null_mut();
    let mut owner = ptr::null_mut();
    // Inspect the handle we will read, keeping the policy identical to creation.
    unsafe {
        let status = GetSecurityInfo(
            file.as_raw_handle(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION,
            &mut owner,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            &mut descriptor,
        );
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        let mut sddl = ptr::null_mut();
        let mut len = 0;
        let converted = ConvertSecurityDescriptorToStringSecurityDescriptorW(
            descriptor,
            1,
            DACL_SECURITY_INFORMATION,
            &mut sddl,
            &mut len,
        );
        let result = if converted == 0 {
            Err(io::Error::last_os_error())
        } else {
            let acl = slice::from_raw_parts(sddl, len as usize);
            let acl = acl.strip_suffix(&[0]).unwrap_or(acl);
            if acl.iter().copied().eq(expected.encode_utf16()) && !owner.is_null() {
                current_user(|sid| {
                    if EqualSid(owner, sid) != 0 {
                        Ok(())
                    } else {
                        Err(io::Error::new(
                            io::ErrorKind::PermissionDenied,
                            "The handoff location belongs to another Windows user.",
                        ))
                    }
                })
            } else {
                Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "The handoff location does not have a protected current-user-only DACL.",
                ))
            }
        };
        LocalFree(sddl.cast());
        LocalFree(descriptor.cast());
        result
    }
}

#[cfg(windows)]
pub(super) fn create_private(path: &Path) -> io::Result<fs::File> {
    use std::{
        os::windows::{ffi::OsStrExt, io::FromRawHandle},
        ptr,
    };
    use windows_sys::Win32::{
        Foundation::INVALID_HANDLE_VALUE,
        Storage::FileSystem::{CreateFileW, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, FILE_GENERIC_WRITE},
    };
    let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    with_security_attributes(OWNER_ONLY_DACL, |attributes| unsafe {
        let handle = CreateFileW(
            path.as_ptr(),
            FILE_GENERIC_WRITE,
            0,
            attributes,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            ptr::null_mut(),
        );
        if handle == INVALID_HANDLE_VALUE {
            Err(io::Error::last_os_error())
        } else {
            Ok(fs::File::from_raw_handle(handle))
        }
    })
}

#[cfg(windows)]
pub(super) fn create_private_dir(path: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::CreateDirectoryW;
    let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    with_security_attributes(OWNER_ONLY_DIRECTORY_DACL, |attributes| unsafe {
        if CreateDirectoryW(path.as_ptr(), attributes) == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    })
}

#[cfg(windows)]
fn with_security_attributes<T>(
    dacl: &str,
    create: impl FnOnce(&windows_sys::Win32::Security::SECURITY_ATTRIBUTES) -> io::Result<T>,
) -> io::Result<T> {
    use std::ptr;
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{
            Authorization::{
                ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            },
            SECURITY_ATTRIBUTES,
        },
    };
    // Assign the token user explicitly: a token's default owner can also be a group.
    let sddl = current_user(|sid| unsafe {
        let mut string_sid = ptr::null_mut();
        if ConvertSidToStringSidW(sid, &mut string_sid) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut sddl: Vec<u16> = "O:".encode_utf16().collect();
        let mut p = string_sid;
        while *p != 0 {
            sddl.push(*p);
            p = p.add(1);
        }
        LocalFree(string_sid.cast());
        sddl.extend(dacl.encode_utf16().chain(Some(0)));
        Ok(sddl)
    })?;
    let mut descriptor = ptr::null_mut();
    unsafe {
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            1,
            &mut descriptor,
            ptr::null_mut(),
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.cast(),
            bInheritHandle: 0,
        };
        let result = create(&attributes);
        LocalFree(descriptor.cast());
        result
    }
}
