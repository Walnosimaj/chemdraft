//! Invariant: the deny entries in every scoped filesystem permission protect the existing files and
//! folders under `<app data>/external-tools` from every webview scope.
//!
//! The external-tools folder is owned by native commands only. Every capability that gives a window
//! a scoped `fs:` permission must, for each representative path in that folder, either not allow it
//! or carry a deny entry that matches it. A broad allow such as `$HOME/**` is therefore judged
//! against the deny list of the same permission block.
//!
//! One exception is deliberate: a bare `fs:allow-read` takes no path. It reads from a handle
//! (resource id) that an earlier call already opened, so it reaches only what `fs:allow-open` can
//! open, and `fs:allow-open` carries the same deny entries. No other `fs:` permission may be
//! granted without a scope.
//!
//! The inventory is the generated ACL data that `build.rs` hands to `generate_context!()`: every
//! capability file Tauri read (nested folders, TOML and capability lists included), plus the locked
//! plugin manifests. Patterns are matched with the `glob` crate and the match options Tauri's fs
//! scope uses, which ignore ASCII case on every platform. A `dir/**` pattern does not match `dir`
//! itself, so every protected folder is asserted both as the root and as a descendant.

use glob::{MatchOptions, Pattern};
use std::collections::BTreeMap;
use tauri::utils::acl::{
    capability::{Capability, PermissionEntry},
    manifest::Manifest,
    Value as AclValue,
};

const BUNDLE_IDENTIFIERS: [&str; 2] = ["org.chemdraft.desktop", "org.chemdraft.desktop.dev"];

/// Filesystem permissions that carry no path scope (they act on an already open handle).
const HANDLE_ONLY_PERMISSIONS: [&str; 1] = ["allow-read"];

/// The options Tauri's fs scope matches with (`MatchOptions::default()` ignores ASCII case). A deny
/// entry is matched as Tauri does: dot-prefixed names need a literal dot on unix and not on
/// Windows. An allow entry is matched with the leading-dot rule off, so a dot-prefixed folder name
/// can never hide an allow.
fn match_options(deny: bool) -> MatchOptions {
    MatchOptions {
        require_literal_separator: true,
        require_literal_leading_dot: deny && cfg!(unix),
        ..Default::default()
    }
}

struct Platform {
    name: &'static str,
    /// Scope variables, as written in the capability files, mapped to a concrete directory.
    variables: Vec<(&'static str, String)>,
}

fn platforms(identifier: &str) -> Vec<Platform> {
    let mac_home = "/Users/tester";
    let mac_support = format!("{mac_home}/Library/Application Support");
    let win_home = "C:/Users/tester";
    let win_roaming = format!("{win_home}/AppData/Roaming");
    let win_local = format!("{win_home}/AppData/Local");
    // The macOS volume is modelled as case-insensitive, as a default install is.
    vec![
        Platform {
            name: "macos",
            variables: vec![
                ("HOME", mac_home.to_string()),
                ("DOCUMENT", format!("{mac_home}/Documents")),
                ("DESKTOP", format!("{mac_home}/Desktop")),
                ("DOWNLOAD", format!("{mac_home}/Downloads")),
                ("TEMP", "/var/folders/xx/T".to_string()),
                ("APPDATA", format!("{mac_support}/{identifier}")),
                ("APPLOCALDATA", format!("{mac_support}/{identifier}")),
                ("DATA", mac_support.clone()),
                ("LOCALDATA", mac_support),
            ],
        },
        Platform {
            name: "windows",
            variables: vec![
                ("HOME", win_home.to_string()),
                ("DOCUMENT", format!("{win_home}/Documents")),
                ("DESKTOP", format!("{win_home}/Desktop")),
                ("DOWNLOAD", format!("{win_home}/Downloads")),
                ("TEMP", format!("{win_local}/Temp")),
                ("APPDATA", format!("{win_roaming}/{identifier}")),
                ("APPLOCALDATA", format!("{win_local}/{identifier}")),
                ("DATA", win_roaming),
                ("LOCALDATA", win_local),
            ],
        },
    ]
}

/// Expands a leading `$VARIABLE`. Any variable this table does not know, or a `$` anywhere else,
/// panics: an unresolved scope would otherwise be skipped silently.
fn resolve(platform: &Platform, pattern: &str) -> String {
    let pattern = pattern.replace('\\', "/");
    let Some(rest) = pattern.strip_prefix('$') else {
        assert!(!pattern.contains('$'), "unsupported `$` in scope {pattern}");
        return pattern;
    };
    let end = rest.find(|c: char| c != '_' && !c.is_ascii_alphanumeric());
    let (name, tail) = rest.split_at(end.unwrap_or(rest.len()));
    let Some((_, value)) = platform.variables.iter().find(|(known, _)| *known == name) else {
        panic!(
            "scope variable ${name} in {pattern} is not modelled for {}",
            platform.name
        );
    };
    assert!(!tail.contains('$'), "unsupported `$` in scope {pattern}");
    format!("{value}{tail}")
}

fn matches(platform: &Platform, entries: &[String], target: &str, deny: bool) -> bool {
    entries.iter().any(|entry| {
        Pattern::new(&resolve(platform, entry))
            .unwrap_or_else(|e| panic!("scope {entry}: {e}"))
            .matches_with(target, match_options(deny))
    })
}

fn entry_path(entry: &AclValue) -> String {
    match entry {
        AclValue::String(path) => Some(path),
        AclValue::Map(map) => match map.get("path") {
            Some(AclValue::String(path)) => Some(path),
            _ => None,
        },
        _ => None,
    }
    .unwrap_or_else(|| panic!("scope entry without a path: {entry:?}"))
    .clone()
}

/// One `fs:` permission of one capability that carries an allow list.
struct ScopedBlock {
    capability: String,
    identifier: String,
    allow: Vec<String>,
    deny: Vec<String>,
}

/// Reads the generated ACL data and returns every scoped `fs:` permission. Also asserts, for every
/// `fs:` permission any capability grants, that it is a plain command permission with no built-in
/// scope, and that an unscoped grant is one of the handle-only permissions.
fn scoped_fs_blocks() -> Vec<ScopedBlock> {
    let acl: BTreeMap<String, Manifest> = serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/acl-manifests.json"
    )))
    .expect("generated permission manifests");
    let capabilities: BTreeMap<String, Capability> =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/capabilities.json")))
            .expect("generated app capabilities");
    let fs_manifest = acl.get("fs").expect("fs plugin manifest");
    let mut blocks = Vec::new();
    for (name, capability) in &capabilities {
        for entry in &capability.permissions {
            let identifier = entry.identifier();
            if identifier.get_prefix() != Some("fs") {
                continue;
            }
            let base = identifier.get_base();
            let label = format!("{name}: {}", identifier.get());
            assert!(
                !fs_manifest.permission_sets.contains_key(base),
                "{label} is a permission set; grant command permissions with explicit scopes"
            );
            let permission = fs_manifest
                .permissions
                .get(base)
                .unwrap_or_else(|| panic!("{label} is not a known fs permission"));
            assert!(
                !permission.commands.allow.is_empty(),
                "{label} is not a command permission"
            );
            assert!(
                permission.scope.allow.as_ref().is_none_or(Vec::is_empty)
                    && permission.scope.deny.as_ref().is_none_or(Vec::is_empty),
                "{label} carries a built-in scope"
            );
            let allow = match entry {
                PermissionEntry::ExtendedPermission { scope, .. } => scope.allow.as_ref(),
                PermissionEntry::PermissionRef(_) => None,
            };
            let Some(allow) = allow.filter(|allow| !allow.is_empty()) else {
                // A bare grant must be one that takes no path; anything else would bypass every
                // deny list.
                assert!(
                    HANDLE_ONLY_PERMISSIONS.contains(&base),
                    "{label} is granted without a scope"
                );
                continue;
            };
            let deny = match entry {
                PermissionEntry::ExtendedPermission { scope, .. } => scope.deny.as_ref(),
                PermissionEntry::PermissionRef(_) => None,
            };
            blocks.push(ScopedBlock {
                capability: name.clone(),
                identifier: identifier.get().to_owned(),
                allow: allow.iter().map(entry_path).collect(),
                deny: deny.into_iter().flatten().map(entry_path).collect(),
            });
        }
    }
    blocks
}

/// Existing files and folders inside external-tools that a scope must never reach, laid out as the
/// native code writes them: `conversation_dir` (`runs/<plugin>/<conversation>`), the managed
/// installs (`<tool>/<version>`, `<tool>/<version>.partial`) and the consent store.
fn protected_paths(platform: &Platform) -> Vec<String> {
    let mut paths = Vec::new();
    for root in ["$APPLOCALDATA", "$APPDATA"] {
        let base = resolve(platform, &format!("{root}/external-tools"));
        let conversation = format!("{base}/runs/org.example.notes/c0ffee0123456789");
        paths.extend([
            base.clone(),
            format!("{base}/consents.json"),
            format!("{base}/runs"),
            format!("{base}/runs/org.example.notes"),
            conversation.clone(),
            format!("{conversation}/claude-mcp.json"),
            format!("{conversation}/system-prompt.md"),
        ]);
        for (tool, version) in [("claude", "2.1.308"), ("codex", "0.163.0")] {
            paths.extend([
                format!("{base}/{tool}"),
                format!("{base}/{tool}/{version}"),
                format!("{base}/{tool}/{version}/{tool}"),
                format!("{base}/{tool}/{version}.partial"),
                format!("{base}/{tool}/{version}.partial/download"),
            ]);
        }
    }
    paths
}

#[test]
fn no_webview_fs_scope_reaches_the_external_tools_folder() {
    let blocks = scoped_fs_blocks();
    assert!(!blocks.is_empty(), "no scoped filesystem permission found");
    for block in &blocks {
        for bundle in BUNDLE_IDENTIFIERS {
            for platform in platforms(bundle) {
                for target in protected_paths(&platform) {
                    assert!(
                        !matches(&platform, &block.allow, &target, false)
                            || matches(&platform, &block.deny, &target, true),
                        "{}: {} reaches {target} on {} ({bundle}) without a deny",
                        block.capability,
                        block.identifier,
                        platform.name
                    );
                }
            }
        }
    }
}

#[test]
fn every_scoped_fs_block_names_the_external_tools_deny_entries() {
    let required = [
        "$APPLOCALDATA",
        "$APPDATA",
        "$LOCALDATA/org.chemdraft.desktop",
        "$LOCALDATA/org.chemdraft.desktop.dev",
        "$DATA/org.chemdraft.desktop",
        "$DATA/org.chemdraft.desktop.dev",
    ];
    for block in scoped_fs_blocks() {
        for root in required {
            for suffix in ["external-tools", "external-tools/**"] {
                let path = format!("{root}/{suffix}");
                assert!(
                    block.deny.contains(&path),
                    "{}: {} must deny {path}",
                    block.capability,
                    block.identifier
                );
            }
        }
    }
}

#[test]
fn glob_matching_follows_the_scope_rules_the_checks_rely_on() {
    let all = platforms("org.chemdraft.desktop");
    let (mac, win) = (&all[0], &all[1]);
    let options = match_options(false);
    let deny_options = match_options(true);
    let home_all = Pattern::new(&resolve(mac, "$HOME/**")).unwrap();
    assert!(home_all.matches_with(
        "/Users/tester/Library/Application Support/org.chemdraft.desktop/external-tools/a",
        options
    ));
    assert!(!home_all.matches_with("/Users/other/file", options));
    // `dir/**` does not match `dir` itself, which is why roots are asserted separately.
    let deny = Pattern::new(&resolve(win, "$APPLOCALDATA/external-tools/**")).unwrap();
    assert!(!deny.matches_with(
        "C:/Users/tester/AppData/Local/org.chemdraft.desktop/external-tools",
        deny_options
    ));
    // ASCII case is ignored on every platform, macOS included.
    assert!(deny.matches_with(
        "C:/Users/Tester/AppData/Local/org.chemdraft.desktop/External-Tools/x/y",
        deny_options
    ));
    assert!(!deny.matches_with(
        "C:/Users/tester/AppData/Local/org.chemdraft.desktop/installed-plugins/x",
        deny_options
    ));
    assert!(Pattern::new("/a/*.json")
        .unwrap()
        .matches_with("/A/B.JSON", options));
    assert!(!Pattern::new("/a/*.json")
        .unwrap()
        .matches_with("/a/b/c.json", options));
}

#[test]
#[should_panic(expected = "is not modelled")]
fn resolve_rejects_an_unknown_variable() {
    resolve(
        &platforms("org.chemdraft.desktop")[0],
        "$APPLOG/external-tools",
    );
}
