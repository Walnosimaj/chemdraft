fn main() {
    // Bake the worktree label (exported by run-app) into the crate as a tracked compile input, so
    // main_window_title()'s option_env! reads it AND cargo recompiles lib.rs when it changes. A bare
    // env var isn't a tracked input — rerun-if-env-changed only re-runs THIS script, it doesn't force
    // the crate to recompile — so re-emitting it as rustc-env is what actually makes the title update.
    // See AGENTS.md.
    println!("cargo:rerun-if-env-changed=CHEMDRAFT_WORKTREE_LABEL");
    if let Ok(label) = std::env::var("CHEMDRAFT_WORKTREE_LABEL") {
        println!("cargo:rustc-env=CHEMDRAFT_WORKTREE_LABEL={label}");
    }
    #[cfg(target_os = "macos")]
    stage_sparkle_framework_for_cargo_executables();
    ensure_opsin_runtime_dir();
    emit_product_name();
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "window_first_paint",
            "popup_canvas_context_menu",
            "popup_toolbar_context_menu",
            "file_warnings_open",
            "file_warnings_request",
            "file_warnings_publish",
            "file_warnings_ready",
            "file_warnings_action",
            "file_warnings_close",
            "file_warnings_dismiss",
            "assistant_mcp_session_open",
            "assistant_mcp_session_close",
            "assistant_mcp_respond",
            "assistant_mcp_status",
            "diagnose_download_host",
            "open_structure_search",
            "set_structure_search_enabled",
            "plugin_starter_computer",
            "macos_product_version",
            "app_handoff_menu_invocation",
            "app_handoff_assistant_invocation",
            "app_handoff_call",
            "app_handoff_consent_list",
            "app_handoff_consent_revoke",
            "app_handoff_consent_clear_plugin",
            "external_tool_status",
            "external_tool_install",
            "external_tool_cancel_install",
            "external_tool_uninstall",
            "external_tool_sign_in",
            "external_tool_consent_set",
            "external_tool_consent_list",
            "external_tool_consent_revoke",
            "external_tool_consent_clear_plugin",
            "external_tool_run_start",
            "external_tool_run_poll",
            "external_tool_run_cancel",
            "external_tool_conversation_clear",
            "read_plugin_package",
            "preferences_ready",
            "dialog_open",
            "dialog_request",
            "dialog_send",
            "dialog_publish",
            "dialog_close",
            "document_canvas_occlusion",
            "open_toolset_window",
            "close_toolset_window",
            "suspend_toolset_windows",
            "focus_toolset_window",
            "toggle_toolset_window",
            "list_toolset_window_states",
            "focus_main_document_window_if_app_active",
            "set_menu_checked",
            "set_keybinding_scheme",
            "desktop_preferences",
            "plugin_storage_read",
            "plugin_storage_write",
            "plugin_storage_delete",
            "open_plugin_panel_window",
            "plugin_panel_action_forward",
            "plugin_panel_event_forward",
            "register_plugin_panel_input_focus",
            "set_plugin_panel_input_focus",
            "set_plugin_panel_full_size",
            "open_toolset_popover",
            "prewarm_toolset_popover",
            "prewarm_toolset_tooltip",
            "show_toolset_popover_window",
            "show_toolset_tooltip_window",
            "hide_toolset_tooltip_window",
            "set_current_window_global_position",
            "clamp_current_inspector_frame",
            "resize_toolset_window",
            "current_window_logical_work_area",
            "monitor_logical_bounds_at",
            "start_window_drag",
            "quit_after_flush",
            "quit_prompt_showing",
            "cancel_quit",
            "set_quit_prompt_enabled",
            "prepare_quit_prompt",
            "resume_quit_after_prompt",
            "confirm_prompted_quit",
            "request_quit_after_close",
            "close_toolset_popover",
            "route_toolset_command",
            "set_palette_command_hit_boxes",
            "sync_plugin_menu_items",
            "read_clipboard_payload",
            "write_clipboard_items",
            "write_clipboard_text_items",
            "write_clipboard_image",
            "open_tool_palette",
            "close_tool_palette",
            "focus_tool_palette",
            "toggle_tool_palette",
            "tool_palette_state",
            "route_palette_command",
            "toggle_spin3d_debugger_window",
            "opsin_status",
            "opsin_name_to_structure",
            "naming_engine_status",
            "naming_engine_install",
            "naming_engine_cancel_install",
            "naming_engine_uninstall",
            "name_structure_raw",
            "naming_cancel",
            "ocsr_engine_status",
            "ocsr_engine_install",
            "ocsr_engine_cancel_install",
            "ocsr_engine_uninstall",
            "ocsr_recognize_image",
            "ocsr_recognize_cancel",
            "pick_screen_color",
            "acquire_color_pick_lock",
            "release_color_pick_lock",
            "screen_capture_available",
            "screen_capture_permission_status",
            "request_screen_capture_permission",
            "open_screen_capture_settings",
            "capture_screen_region",
            "relaunch_app",
            "retain_recognition_screen_capture",
            "reveal_recognition_screen_captures",
            "engine3d_status",
            "agent_bridge_status",
            "palette_focus_diagnostic",
            "perf_log_clock",
            "perf_log_append",
            "perf_log_complete",
            "perf_log_window_state",
            "window_logical_position",
            "take_pending_open_document",
            "open_problem_report_email",
            "open_issue_tracker",
            "take_pending_crash_report",
        ]),
    ))
    .expect("failed to run Tauri build script");
}

/// Cargo test binaries are launched from `target/<profile>/deps`, not from an app bundle. The
/// Sparkle bridge links with `@executable_path/../Frameworks`, so expose the prepared framework at
/// that build-only location as well. Tauri still copies the real framework into packaged apps.
#[cfg(target_os = "macos")]
fn stage_sparkle_framework_for_cargo_executables() {
    use std::os::unix::fs::symlink;

    let Ok(out_dir) = std::env::var("OUT_DIR") else {
        return;
    };
    let Some(profile_dir) = std::path::Path::new(&out_dir).ancestors().nth(3) else {
        return;
    };
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("Sparkle.framework");
    if !source.is_dir() {
        return;
    }

    let frameworks_dir = profile_dir.join("Frameworks");
    std::fs::create_dir_all(&frameworks_dir)
        .expect("failed to create the Cargo test Frameworks directory");
    let destination = frameworks_dir.join("Sparkle.framework");
    if !destination.exists() {
        symlink(&source, &destination).expect("failed to link Sparkle for Cargo test executables");
    }

    println!("cargo:rerun-if-changed={}", source.display());
}

/// Hand the crate this build's effective product name as `CHEMDRAFT_PRODUCT_NAME`, for the Linux
/// updater's administrator side, which installs only this build's own `.deb`: Tauri's deb bundler
/// names the package after the product name (app_update_root::deb_package_name), and a branch build
/// is "ChemDraft (dev)" through the CLI's `--config` overlay (scripts/desktop-tauri.mjs).
///
/// Read the way tauri-build reads the config: the config files for the target, then the CLI's
/// `--config` overlays, which it passes to the build as the JSON merge patch in `TAURI_CONFIG`. The
/// variable is always emitted, empty when the name cannot be read, so the crate never sees a value
/// inherited from the shell; an empty name makes the updater refuse every `.deb` (fails closed).
fn emit_product_name() {
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    let product_name = effective_product_name().unwrap_or_else(|error| {
        println!(
            "cargo:warning=no product name for the Linux updater ({error}); this build refuses every .deb update"
        );
        String::new()
    });
    println!("cargo:rustc-env=CHEMDRAFT_PRODUCT_NAME={product_name}");
}

fn effective_product_name() -> Result<String, String> {
    let triple = std::env::var("TARGET").map_err(|error| format!("TARGET: {error}"))?;
    let target = tauri_utils::platform::Target::from_triple(&triple);
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let (mut config, _) = tauri_utils::config::parse::read_from(target, dir)
        .map_err(|error| format!("config: {error}"))?;
    if let Ok(overlay) = std::env::var("TAURI_CONFIG") {
        let overlay: serde_json::Value =
            serde_json::from_str(&overlay).map_err(|error| format!("TAURI_CONFIG: {error}"))?;
        json_patch::merge(&mut config, &overlay);
    }
    match config.get("productName") {
        // A control character could end the `cargo:` line and start another directive.
        Some(serde_json::Value::String(name))
            if !name.trim().is_empty() && !name.chars().any(char::is_control) =>
        {
            Ok(name.clone())
        }
        _ => Err("productName is missing or not a plain name".into()),
    }
}

/// Make the OPSIN Java runtime path exist so `tauri_build` can resolve it, even when the runtime has
/// not been built.
///
/// `tauri.conf.json` lists `resources/opsin/jre` as a bundle resource, and `tauri_build` PANICS on a
/// resource path that does not exist. The runtime is ~47 MB produced by
/// `scripts/build-opsin-runtime.sh` and is gitignored as rebuildable, so it is present on a developer
/// machine that has built it and absent on every fresh checkout — which is exactly how CI failed:
/// `failed to run Tauri build script: resource path resources/opsin/jre doesn't exist`.
///
/// Creating the directory is safe rather than a papering-over, because absence is already a supported
/// state at RUNTIME: `opsin::java_binary` looks for `jre/bin/java` and reports OPSIN unavailable when
/// it is missing, which is the behaviour the feature was built with ("say so honestly when it
/// cannot"). An empty directory therefore reads as "no runtime", not as a broken one.
///
/// The warning is the point of the function beyond the mkdir: a bundle built without the runtime ships
/// an app whose name-to-structure declines, and that should never be discovered by a user.
fn ensure_opsin_runtime_dir() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/opsin/jre");
    // The TARGET's launcher name (a build script's own cfg! describes the host).
    let java = if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        "java.exe"
    } else {
        "java"
    };
    // Without this the script's output is cached, so building the runtime afterwards leaves the
    // "absent" warning firing on a tree that now has it — the warning would outlive the condition it
    // reports, which is worse than not warning at all.
    println!(
        "cargo:rerun-if-changed={}",
        path.join("bin").join(java).display()
    );
    if path.join("bin").join(java).exists() {
        return;
    }
    if let Err(error) = std::fs::create_dir_all(&path) {
        println!("cargo:warning=could not create {}: {error}", path.display());
        return;
    }
    println!(
        "cargo:warning=OPSIN Java runtime absent at resources/opsin/jre — building without it. \
Name-to-structure will report itself unavailable. Run scripts/build-opsin-runtime.sh to include it."
    );
}
