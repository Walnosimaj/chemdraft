//! Invariant: no webview filesystem scope can reach the external-tools folder.
//!
//! The external-tools folder (`<app local data>/external-tools`) is owned by native commands only.
//! Every capability file that grants a filesystem permission to any window must either not allow a
//! path inside that folder, or carry a matching deny entry. The check resolves each scope variable
//! to a concrete directory for macOS and Windows and then matches the glob patterns, so a broad
//! allow such as `$HOME/**` is judged against the deny list of the same permission block.

use serde_json::Value;
use std::fs;
use std::path::PathBuf;

const BUNDLE_IDENTIFIERS: [&str; 2] = ["org.chemdraft.desktop", "org.chemdraft.desktop.dev"];

/// Filesystem permissions that carry no path scope (they act on an already open handle).
const SCOPE_FREE_PERMISSIONS: [&str; 1] = ["fs:allow-read"];

struct Platform {
    name: &'static str,
    case_insensitive: bool,
    /// Scope variables, as written in the capability files, mapped to a concrete directory.
    variables: Vec<(&'static str, String)>,
}

fn platforms(identifier: &str) -> Vec<Platform> {
    let mac_home = "/Users/tester";
    let mac_support = format!("{mac_home}/Library/Application Support");
    let win_home = "C:/Users/tester";
    let win_roaming = format!("{win_home}/AppData/Roaming");
    let win_local = format!("{win_home}/AppData/Local");
    vec![
        Platform {
            name: "macos",
            case_insensitive: false,
            variables: vec![
                ("$HOME", mac_home.to_string()),
                ("$DOCUMENT", format!("{mac_home}/Documents")),
                ("$DESKTOP", format!("{mac_home}/Desktop")),
                ("$DOWNLOAD", format!("{mac_home}/Downloads")),
                ("$TEMP", "/var/folders/xx/T".to_string()),
                ("$APPDATA", format!("{mac_support}/{identifier}")),
                ("$APPLOCALDATA", format!("{mac_support}/{identifier}")),
                ("$DATA", mac_support.clone()),
                ("$LOCALDATA", mac_support),
            ],
        },
        Platform {
            name: "windows",
            case_insensitive: true,
            variables: vec![
                ("$HOME", win_home.to_string()),
                ("$DOCUMENT", format!("{win_home}/Documents")),
                ("$DESKTOP", format!("{win_home}/Desktop")),
                ("$DOWNLOAD", format!("{win_home}/Downloads")),
                ("$TEMP", format!("{win_local}/Temp")),
                ("$APPDATA", format!("{win_roaming}/{identifier}")),
                ("$APPLOCALDATA", format!("{win_local}/{identifier}")),
                ("$DATA", win_roaming),
                ("$LOCALDATA", win_local),
            ],
        },
    ]
}

fn resolve(platform: &Platform, pattern: &str) -> String {
    let mut resolved = pattern.replace('\\', "/");
    // Longest names first so `$APPLOCALDATA` is not read as `$APP` plus text.
    let mut variables: Vec<_> = platform.variables.iter().collect();
    variables.sort_by_key(|(name, _)| std::cmp::Reverse(name.len()));
    for (name, value) in variables {
        if resolved.starts_with(name) {
            resolved = format!("{value}{}", &resolved[name.len()..]);
            break;
        }
    }
    resolved
}

fn segment_matches(pattern: &str, text: &str) -> bool {
    let (p, t): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut pi, mut ti, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

fn components_match(pattern: &[&str], path: &[&str]) -> bool {
    match pattern.split_first() {
        None => path.is_empty(),
        Some((&"**", rest)) => (0..=path.len()).any(|skip| components_match(rest, &path[skip..])),
        Some((first, rest)) => match path.split_first() {
            Some((head, tail)) => segment_matches(first, head) && components_match(rest, tail),
            None => false,
        },
    }
}

fn glob_matches(platform: &Platform, pattern: &str, path: &str) -> bool {
    let (pattern, path) = if platform.case_insensitive {
        (pattern.to_lowercase(), path.to_lowercase())
    } else {
        (pattern.to_string(), path.to_string())
    };
    let pattern_parts: Vec<&str> = pattern.split('/').filter(|s| !s.is_empty()).collect();
    let path_parts: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    components_match(&pattern_parts, &path_parts)
}

fn entry_path(entry: &Value) -> Option<&str> {
    entry.as_str().or_else(|| entry["path"].as_str())
}

fn capability_files() -> Vec<(String, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("capabilities");
    let mut files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    files.sort();
    files
        .into_iter()
        .map(|path| {
            let text = fs::read_to_string(&path).unwrap();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            let value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{name}: {e}"));
            (name, value)
        })
        .collect()
}

/// Folders and files inside external-tools that a scope must never reach.
fn protected_paths(platform: &Platform) -> Vec<String> {
    let mut paths = Vec::new();
    for root in ["$APPLOCALDATA", "$APPDATA"] {
        let base = resolve(platform, &format!("{root}/external-tools"));
        paths.push(base.clone());
        paths.push(format!("{base}/conversation/claude-mcp.json"));
        paths.push(format!("{base}/consents.json"));
        paths.push(format!("{base}/tools/codex/bin/codex"));
    }
    paths
}

#[test]
fn no_webview_fs_scope_reaches_the_external_tools_folder() {
    let mut checked_blocks = 0;
    for (file, capability) in capability_files() {
        let permissions = capability["permissions"].as_array().expect(&file);
        for permission in permissions {
            let Some(identifier) = permission
                .as_str()
                .or_else(|| permission["identifier"].as_str())
            else {
                continue;
            };
            if !identifier.starts_with("fs:") {
                continue;
            }
            let Some(allow) = permission["allow"].as_array() else {
                // A bare filesystem permission must be one that carries no path scope; anything
                // else (a default set, a global scope grant) would bypass every deny list.
                assert!(
                    SCOPE_FREE_PERMISSIONS.contains(&identifier),
                    "{file}: {identifier} is granted without a scope"
                );
                continue;
            };
            assert!(
                permission["identifier"].is_string(),
                "{file}: scoped entry without identifier"
            );
            let deny = permission["deny"].as_array().cloned().unwrap_or_default();
            checked_blocks += 1;
            for bundle in BUNDLE_IDENTIFIERS {
                for platform in platforms(bundle) {
                    for target in protected_paths(&platform) {
                        let matching = |entries: &[Value]| {
                            entries.iter().filter_map(entry_path).any(|pattern| {
                                glob_matches(&platform, &resolve(&platform, pattern), &target)
                            })
                        };
                        assert!(
                            !matching(allow.as_slice()) || matching(deny.as_slice()),
                            "{file}: {identifier} reaches {target} on {} ({bundle}) without a deny",
                            platform.name
                        );
                    }
                }
            }
        }
    }
    assert!(checked_blocks > 0, "no scoped filesystem permission found");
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
    for (file, capability) in capability_files() {
        for permission in capability["permissions"].as_array().unwrap() {
            let Some(identifier) = permission["identifier"]
                .as_str()
                .filter(|id| id.starts_with("fs:"))
            else {
                continue;
            };
            if permission["allow"].as_array().is_none() {
                continue;
            }
            let deny = permission["deny"].as_array().cloned().unwrap_or_default();
            for root in required {
                for suffix in ["external-tools", "external-tools/**"] {
                    let path = format!("{root}/{suffix}");
                    assert!(
                        deny.iter()
                            .filter_map(entry_path)
                            .any(|entry| entry == path),
                        "{file}: {identifier} must deny {path}"
                    );
                }
            }
        }
    }
}

#[test]
fn glob_matching_follows_the_scope_rules_the_checks_rely_on() {
    let mac = &platforms("org.chemdraft.desktop")[0];
    let win = &platforms("org.chemdraft.desktop")[1];
    let home_all = resolve(mac, "$HOME/**");
    assert!(glob_matches(
        mac,
        &home_all,
        "/Users/tester/Library/Application Support/org.chemdraft.desktop/external-tools/a"
    ));
    assert!(!glob_matches(mac, &home_all, "/Users/other/file"));
    let deny = resolve(win, "$APPLOCALDATA/external-tools/**");
    assert!(glob_matches(
        win,
        &deny,
        "C:/Users/Tester/AppData/Local/org.chemdraft.desktop/External-Tools/x/y"
    ));
    assert!(!glob_matches(
        win,
        &deny,
        "C:/Users/tester/AppData/Local/org.chemdraft.desktop/installed-plugins/x"
    ));
    assert!(glob_matches(mac, "/a/*.json", "/a/b.json"));
    assert!(!glob_matches(mac, "/a/*.json", "/a/b/c.json"));
}
