//! The pure rules behind `engine3d_status`: which build targets offer Interactive 3D, and which
//! engine switches the shell hands to each WebAssembly worker. The shell holds the one copy of the
//! availability rule; the Structure menu and the webview both read it from here.

use std::collections::BTreeMap;

/// The engine's own switches, read from the shell's environment and passed verbatim to each
/// worker's `init`. The engine owns their defaults: an unset switch is left out, never defaulted
/// here. `CHEMDRAFT_ENGINE3D_LOG` is the shell's diagnostic flag, not an engine switch.
pub(crate) const ENGINE3D_SWITCH_ENV_VARS: [&str; 4] = [
    "CHEMDRAFT_ENGINE3D_TIMING",
    "CHEMDRAFT_ENGINE3D_NO_REUSE",
    "CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG",
    "CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE",
];

/// Interactive 3D runs on the built-in module on every build target except aarch64 Linux, which
/// keeps it hidden (owner's answer, 2026-12-09).
pub(crate) fn interactive3d_available_for_target(target_triple: &str) -> bool {
    target_triple != "aarch64-unknown-linux-gnu"
}

/// The engine switches `lookup` reports as set, values unchanged (`"0"` stays `"0"`, `""` stays
/// `""`).
pub(crate) fn engine3d_switches_from(
    lookup: impl Fn(&str) -> Option<String>,
) -> BTreeMap<String, String> {
    ENGINE3D_SWITCH_ENV_VARS
        .iter()
        .filter_map(|&name| lookup(name).map(|value| (name.to_string(), value)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interactive3d_is_hidden_only_on_aarch64_linux() {
        assert!(!interactive3d_available_for_target(
            "aarch64-unknown-linux-gnu"
        ));
        for target in [
            "aarch64-apple-darwin",
            "x86_64-apple-darwin",
            "x86_64-pc-windows-msvc",
            "x86_64-unknown-linux-gnu",
            "unknown",
        ] {
            assert!(interactive3d_available_for_target(target), "{target}");
        }
    }

    #[test]
    fn switches_pass_set_values_verbatim_and_leave_unset_ones_out() {
        let switches = engine3d_switches_from(|name| match name {
            "CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG" => Some("0".to_string()),
            "CHEMDRAFT_ENGINE3D_TIMING" => Some("1".to_string()),
            "CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE" => Some(String::new()),
            _ => None,
        });
        let expected: BTreeMap<String, String> = [
            ("CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE", ""),
            ("CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG", "0"),
            ("CHEMDRAFT_ENGINE3D_TIMING", "1"),
        ]
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect();
        assert_eq!(switches, expected);
    }

    #[test]
    fn switches_never_carry_the_log_flag_or_a_helper_override() {
        let switches = engine3d_switches_from(|name| Some(format!("{name}=set")));
        // Exactly the four switches: no helper override, and not the shell's log flag.
        let names: Vec<&str> = switches.keys().map(String::as_str).collect();
        assert_eq!(
            names,
            [
                "CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE",
                "CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG",
                "CHEMDRAFT_ENGINE3D_NO_REUSE",
                "CHEMDRAFT_ENGINE3D_TIMING",
            ]
        );
        assert!(!switches.contains_key("CHEMDRAFT_ENGINE3D_LOG"));
        for name in ENGINE3D_SWITCH_ENV_VARS {
            assert_eq!(switches.get(name), Some(&format!("{name}=set")));
        }
    }
}
