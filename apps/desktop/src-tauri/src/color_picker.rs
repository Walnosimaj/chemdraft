//! System screen color picker behind the Custom Color dialog's Eyedropper
//! button (maintainer direction, PR #677). Each platform uses its own picker,
//! so no platform captures the screen and none needs a screen-recording
//! permission: macOS `NSColorSampler`, Linux the desktop portal's
//! `Screenshot.PickColor`. Windows does not call this command — the webview's
//! EyeDropper API is its system picker, and the capability grant excludes
//! Windows, so the ACL denies the invoke there; the Unsupported arm below is
//! only reachable if that grant is ever widened.
//!
//! Cancellation (Esc in the system picker) is a normal outcome, distinct from
//! failure: the frontend leaves the form unchanged on Cancelled and shows the
//! message on error.

use serde::Serialize;
#[cfg(target_os = "macos")]
use tauri::AppHandle;

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum PickColorResponse {
    // Constructed only by the macOS/Linux implementations; elsewhere the
    // command reports Unsupported (the webview picker is that platform's).
    #[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
    Picked { hex: String },
    #[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
    Cancelled,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub(crate) enum PickColorError {
    // Only non-macOS/Linux builds construct this; the frontend never calls
    // the command there, so reaching it is a wiring bug worth surfacing.
    #[cfg_attr(any(target_os = "macos", target_os = "linux"), allow(dead_code))]
    Unsupported(String),
    Failed(String),
}

fn failed(message: impl Into<String>) -> PickColorError {
    PickColorError::Failed(message.into())
}

/// Unit-interval sRGB components to a `#rrggbb` string, clamped and rounded.
#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
fn hex_from_unit_rgb(red: f64, green: f64, blue: f64) -> String {
    let channel = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", channel(red), channel(green), channel(blue))
}

/// One native pick at a time, process-wide: the per-form guard cannot stop
/// two dialogs (or a retry after a timeout) stacking a second system picker
/// on a still-live first one.
static PICK_IN_FLIGHT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
struct PickInFlight;

#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
impl PickInFlight {
    fn acquire() -> Option<Self> {
        use std::sync::atomic::Ordering;
        PICK_IN_FLIGHT
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Self)
    }
}

impl Drop for PickInFlight {
    fn drop(&mut self) {
        PICK_IN_FLIGHT.store(false, std::sync::atomic::Ordering::Release);
    }
}

/// Host-generated Custom Color dialog labels: `dialog-main-customColor-<slot>`.
/// Must stay in step with the capability's window pattern.
fn is_custom_color_dialog_label(label: &str) -> bool {
    match label.strip_prefix("dialog-main-customColor-") {
        Some(slot) => !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit()),
        None => false,
    }
}

#[tauri::command]
pub(crate) async fn pick_screen_color(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<PickColorResponse, PickColorError> {
    // Defense in depth behind the capability grant: only a Custom Color
    // dialog window (host-generated label, numeric slot) may pick.
    if !is_custom_color_dialog_label(window.label()) {
        return Err(failed(
            "The system color picker is only available from the Custom Color dialog.",
        ));
    }
    // Only the macOS implementation needs the handle (main-thread dispatch).
    #[cfg(not(target_os = "macos"))]
    let _ = &app;
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let in_flight = match PickInFlight::acquire() {
        Some(guard) => guard,
        None => {
            return Err(failed("A system color pick is already in progress."))
        }
    };
    #[cfg(target_os = "macos")]
    {
        pick_macos(app, in_flight).await
    }
    #[cfg(target_os = "linux")]
    {
        pick_linux(in_flight).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Err(PickColorError::Unsupported(
            "This platform's color picker is the webview EyeDropper, not the native command."
                .to_string(),
        ))
    }
}

/// macOS: `NSColorSampler` presents the system magnifier; its handler runs on
/// the main thread with the chosen color, or nil when the user presses Esc.
/// AppKit retains the sampler until the session completes, and the sampler
/// needs no screen-recording permission. The picked color is converted to
/// sRGB before reading components, since the sampler may return a
/// display-native color space.
#[cfg(target_os = "macos")]
async fn pick_macos(
    app: AppHandle,
    in_flight: PickInFlight,
) -> Result<PickColorResponse, PickColorError> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};
    use std::sync::{mpsc, Mutex};

    let (sender, receiver) = mpsc::channel::<Result<PickColorResponse, PickColorError>>();
    let sender = Mutex::new(Some(sender));
    app.run_on_main_thread(move || {
        // run_on_main_thread guarantees the main thread; the marker is how
        // AppKit types assert it. Without it, fail clearly instead of
        // presenting UI off-thread.
        if MainThreadMarker::new().is_none() {
            if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = sender.send(Err(failed(
                    "The system color picker could not start on the main thread.",
                )));
            }
            return;
        }
        // The handler owns the single-flight guard: if the wait below times
        // out while the sampler is still up, the guard stays held until the
        // sampler actually answers, so a retry cannot stack a second one.
        let handler = block2::RcBlock::new(move |color: *mut NSColor| {
            let _in_flight = &in_flight;
            let outcome = match unsafe { color.as_ref() } {
                // Esc: AppKit calls the handler with nil.
                None => Ok(PickColorResponse::Cancelled),
                Some(color) => match color.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace()) {
                    Some(srgb) => Ok(PickColorResponse::Picked {
                        hex: hex_from_unit_rgb(
                            srgb.redComponent(),
                            srgb.greenComponent(),
                            srgb.blueComponent(),
                        ),
                    }),
                    None => Err(failed("The picked color could not be converted to sRGB.")),
                },
            };
            if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = sender.send(outcome);
            }
        });
        let sampler = NSColorSampler::new();
        // SAFETY: called on the main thread (checked above); the handler is
        // retained by AppKit until it fires exactly once, with a valid
        // NSColor pointer or nil.
        unsafe { sampler.showSamplerWithSelectionHandler(&handler) };
    })
    .map_err(|error| failed(format!("The system color picker could not start: {error}")))?;

    // The handler fires on the main thread, so waiting must not block it.
    // The timeout only guards a sampler session that never answers; picking
    // a color does not take ten minutes, and a stuck wait would leave the
    // dialog's Eyedropper button disabled for good.
    tauri::async_runtime::spawn_blocking(move || {
        receiver.recv_timeout(std::time::Duration::from_secs(600))
    })
    .await
    .map_err(|error| failed(format!("The system color picker stopped unexpectedly: {error}")))?
    .map_err(|_| failed("The system color picker closed without an answer."))?
}

/// Linux: `org.freedesktop.portal.Screenshot.PickColor`. The portal presents
/// its own picker (no screen-recording permission for the app) and answers on
/// the Request object's Response signal: 0 = picked (`color` is an sRGB
/// `(ddd)`), 1 = user cancelled, 2 = ended some other way. The signal is
/// subscribed before the call, using the documented request-path convention,
/// so a fast answer cannot race past us.
#[cfg(target_os = "linux")]
async fn pick_linux(in_flight: PickInFlight) -> Result<PickColorResponse, PickColorError> {
    use futures_lite::StreamExt;
    use std::collections::HashMap;
    use std::time::Duration;
    use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};
    use zbus::{Connection, Proxy};

    // The portal spec asks for a handle_token that is unique and not
    // guessable: it names the Request object other local processes could
    // otherwise close or eavesdrop on.
    let mut random = [0_u8; 16];
    getrandom::fill(&mut random)
        .map_err(|_| failed("The system color picker could not start securely."))?;
    let token = format!(
        "chemdraft_pick_color_{}",
        random.iter().map(|byte| format!("{byte:02x}")).collect::<String>()
    );

    let connection = tokio::time::timeout(Duration::from_secs(10), Connection::session())
        .await
        .map_err(|_| failed("The session bus did not answer for the desktop portal."))?
        .map_err(|error| failed(format!("No session bus for the desktop portal: {error}")))?;
    let sender = connection
        .unique_name()
        .ok_or_else(|| failed("The session bus gave ChemDraft no unique name."))?
        .as_str()
        .trim_start_matches(':')
        .replace('.', "_");
    let request_path = format!("/org/freedesktop/portal/desktop/request/{sender}/{token}");
    // Every portal round-trip is bounded: zbus has no default reply timeout,
    // and an unbounded wait here locks the dialog with Cancel disabled.
    let setup = async {
        let request = Proxy::new(
            &connection,
            "org.freedesktop.portal.Desktop",
            request_path.as_str(),
            "org.freedesktop.portal.Request",
        )
        .await?;
        let responses = request.receive_signal("Response").await?;
        let portal = Proxy::new(
            &connection,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Screenshot",
        )
        .await?;
        Ok::<_, zbus::Error>((responses, portal))
    };
    let (mut responses, portal) = tokio::time::timeout(Duration::from_secs(10), setup)
        .await
        .map_err(|_| failed("The desktop portal did not answer."))?
        .map_err(|error| failed(format!("The desktop portal is unavailable: {error}")))?;
    let mut options: HashMap<&str, Value> = HashMap::new();
    options.insert("handle_token", Value::from(token.as_str()));
    // Empty parent window: ChemDraft's dialog is a utility window without a
    // portal window identifier; portals accept this and present unparented.
    // PickColor returns the Request handle promptly; the pick itself answers
    // later on the Response signal.
    let handle: OwnedObjectPath = match tokio::time::timeout(
        Duration::from_secs(30),
        portal.call("PickColor", &("", options)),
    )
    .await
    {
        Ok(Ok(handle)) => handle,
        Ok(Err(error)) => {
            return Err(failed(format!(
                "The desktop portal refused the color pick: {error}"
            )))
        }
        Err(_) => {
            if !close_portal_request(&connection, &request_path).await {
                std::mem::forget(in_flight);
            }
            return Err(failed("The desktop portal did not answer."));
        }
    };
    // A portal that ignores handle_token answers on a different Request
    // object than the one subscribed above; waiting would hang the dialog.
    if handle.as_str() != request_path {
        // Close the orphaned interaction instead of leaving its picker up.
        // If Close fails the picker may still be live: latch the guard.
        // Consequence: later picks report "already in progress" until the
        // app restarts — preferable to stacking a second system picker.
        if !close_portal_request(&connection, handle.as_str()).await {
            std::mem::forget(in_flight);
        }
        return Err(failed("The desktop portal answered on an unexpected request path."));
    }

    // Same hang guard as macOS: a portal that accepts the pick and never
    // answers must not lock the dialog for good.
    let message = match tokio::time::timeout(Duration::from_secs(600), responses.next()).await {
        Ok(Some(message)) => message,
        Ok(None) => {
            return Err(failed("The desktop portal closed the color pick without an answer."))
        }
        Err(_) => {
            if !close_portal_request(&connection, &request_path).await {
                std::mem::forget(in_flight);
            }
            return Err(failed("The system color picker closed without an answer."));
        }
    };
    let (response, results): (u32, HashMap<String, OwnedValue>) = message
        .body()
        .deserialize()
        .map_err(|error| failed(format!("The desktop portal sent an unreadable answer: {error}")))?;
    portal_outcome(response, &results)
}

/// Best-effort `Request.Close` so an abandoned pick does not leave the
/// portal's picker UI up or conflict with the next pick.
#[cfg(target_os = "linux")]
async fn close_portal_request(connection: &zbus::Connection, path: &str) -> bool {
    use std::time::Duration;
    let close = async {
        let request = zbus::Proxy::new(
            connection,
            "org.freedesktop.portal.Desktop",
            path,
            "org.freedesktop.portal.Request",
        )
        .await
        .ok()?;
        request.call::<_, _, ()>("Close", &()).await.ok()
    };
    matches!(tokio::time::timeout(Duration::from_secs(2), close).await, Ok(Some(())))
}

/// Portal Response codes: 0 = picked, 1 = user cancelled, anything else is
/// a failure — never a silent cancellation.
#[cfg(target_os = "linux")]
fn portal_outcome(
    response: u32,
    results: &std::collections::HashMap<String, zbus::zvariant::OwnedValue>,
) -> Result<PickColorResponse, PickColorError> {
    match response {
        0 => {
            let color = results
                .get("color")
                .and_then(unit_rgb_from_portal_value)
                .ok_or_else(|| failed("The desktop portal returned no usable color."))?;
            Ok(PickColorResponse::Picked {
                hex: hex_from_unit_rgb(color.0, color.1, color.2),
            })
        }
        1 => Ok(PickColorResponse::Cancelled),
        other => Err(failed(format!(
            "The desktop portal ended the color pick without a color (response {other})."
        ))),
    }
}

/// The portal's `color` result: a `(ddd)` structure of unit-interval sRGB.
#[cfg(target_os = "linux")]
fn unit_rgb_from_portal_value(value: &zbus::zvariant::OwnedValue) -> Option<(f64, f64, f64)> {
    use zbus::zvariant::Value;
    let Value::Structure(structure) = &**value else {
        return None;
    };
    match structure.fields() {
        [Value::F64(red), Value::F64(green), Value::F64(blue)]
            if red.is_finite() && green.is_finite() && blue.is_finite() =>
        {
            Some((*red, *green, *blue))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_rgb_becomes_clamped_rounded_hex() {
        assert_eq!(hex_from_unit_rgb(0.2, 0.4, 0.6), "#336699");
        assert_eq!(hex_from_unit_rgb(0.0, 0.0, 0.0), "#000000");
        assert_eq!(hex_from_unit_rgb(1.0, 1.0, 1.0), "#ffffff");
        assert_eq!(hex_from_unit_rgb(-0.5, 1.5, 0.5), "#00ff80");
    }

    #[test]
    fn response_shape_matches_the_frontend_contract() {
        assert_eq!(
            serde_json::to_value(PickColorResponse::Picked {
                hex: "#336699".to_string()
            })
            .unwrap(),
            serde_json::json!({ "status": "picked", "hex": "#336699" })
        );
        assert_eq!(
            serde_json::to_value(PickColorResponse::Cancelled).unwrap(),
            serde_json::json!({ "status": "cancelled" })
        );
        assert_eq!(
            serde_json::to_value(failed("nope")).unwrap(),
            serde_json::json!({ "kind": "failed", "message": "nope" })
        );
        assert_eq!(
            serde_json::to_value(PickColorError::Unsupported("nope".to_string())).unwrap(),
            serde_json::json!({ "kind": "unsupported", "message": "nope" })
        );
    }

    #[test]
    fn caller_label_must_be_a_custom_color_dialog() {
        assert!(is_custom_color_dialog_label("dialog-main-customColor-1"));
        assert!(is_custom_color_dialog_label("dialog-main-customColor-42"));
        for label in [
            "main",
            "dialog-main-customColor-",
            "dialog-main-customColor-x",
            "dialog-main-customColor-1x",
            "dialog-main-pageSize-1",
            "plugin-panel-customColor-1",
        ] {
            assert!(!is_custom_color_dialog_label(label), "{label}");
        }
    }

    #[test]
    fn only_one_native_pick_runs_at_a_time() {
        let first = PickInFlight::acquire().expect("first pick acquires");
        assert!(PickInFlight::acquire().is_none());
        drop(first);
        assert!(PickInFlight::acquire().is_some());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn portal_response_codes_distinguish_pick_cancel_and_failure() {
        use std::collections::HashMap;
        use zbus::zvariant::{OwnedValue, Structure, Value};

        let mut results = HashMap::new();
        let color = Structure::from((0.2, 0.4, 0.6));
        results.insert(
            "color".to_string(),
            OwnedValue::try_from(Value::Structure(color)).unwrap(),
        );
        assert_eq!(
            portal_outcome(0, &results).unwrap(),
            PickColorResponse::Picked {
                hex: "#336699".to_string()
            }
        );
        assert_eq!(
            portal_outcome(1, &HashMap::new()).unwrap(),
            PickColorResponse::Cancelled
        );
        assert!(portal_outcome(2, &HashMap::new()).is_err());
        assert!(portal_outcome(0, &HashMap::new()).is_err());

        // A non-finite channel is a failure, not a silently zeroed color.
        let mut nan_results = HashMap::new();
        let nan_color = Structure::from((f64::NAN, 0.4, 0.6));
        nan_results.insert(
            "color".to_string(),
            OwnedValue::try_from(Value::Structure(nan_color)).unwrap(),
        );
        assert!(portal_outcome(0, &nan_results).is_err());
    }
}
