//! System screen color picker behind the Custom Color dialog's Eyedropper
//! button (maintainer direction, PR #677). Each platform uses its own picker,
//! so no platform captures the screen and none needs a screen-recording
//! permission: macOS `NSColorSampler`, Linux the desktop portal's
//! `Screenshot.PickColor`. Windows uses the webview's EyeDropper API as its
//! system picker, so it never calls `pick_screen_color` (the Unsupported arm
//! below); it does call the lock commands, because each dialog is its own
//! webview and only a host-side lock stops two dialogs stacking pickers.
//!
//! Cancellation (Esc in the system picker) is a normal outcome, distinct from
//! failure: the frontend leaves the form unchanged on Cancelled and shows the
//! message on error. One backend cannot keep that distinction: KDE's portal
//! backend reports any failed KWin reply as cancelled, so a failure there
//! looks like an Esc. That and the other protocol-level exceptions (wlroots
//! response 2, Windows sub-300 ms Esc, 900 s lease / supervised-cleanup-bound stacking, a Response
//! missed before the handle-token resubscribe) are listed in the manual
//! checklist's sign-off item; maintainer sign-off is pending for all.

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
    format!(
        "#{:02x}{:02x}{:02x}",
        channel(red),
        channel(green),
        channel(blue)
    )
}

/// One system pick at a time, process-wide, on every platform: the per-form
/// guard cannot stop two dialogs (each its own webview on Windows) stacking
/// a second system picker on a still-live first one. The lease expiry is the
/// backstop for a holder that dies without releasing (webview crash, a
/// native session that never answers): after it, the next pick may proceed
/// instead of reporting "already in progress" until the app restarts. It is
/// longer than every pick timeout; a picker still live past it (sampler
/// left up, portal interaction under supervision) can be stacked on by
/// the next pick — the bounded exception that keeps a dead holder from
/// disabling picking until restart.
const PICK_LEASE: std::time::Duration = std::time::Duration::from_secs(900);

struct PickLease {
    owner: String,
    acquired: std::time::Instant,
}

/// Lease state, split from the global so tests can drive expiry with an
/// injected clock instead of waiting out (or racing) the real lease.
struct PickLockState {
    lease: Option<PickLease>,
}

impl PickLockState {
    fn acquire_at(&mut self, owner: &str, now: std::time::Instant) -> bool {
        if let Some(lease) = self.lease.as_ref() {
            // A lease younger than PICK_LEASE blocks; at or past it, the
            // holder is presumed dead and the next pick steals the slot.
            // checked_duration_since: a clock reading before acquisition
            // (never in production) counts as still-held, not expired.
            match now.checked_duration_since(lease.acquired) {
                Some(age) if age >= PICK_LEASE => {}
                _ => return false,
            }
        }
        self.lease = Some(PickLease {
            owner: owner.to_string(),
            acquired: now,
        });
        true
    }

    fn release(&mut self, owner: &str) {
        if self
            .lease
            .as_ref()
            .is_some_and(|lease| lease.owner == owner)
        {
            self.lease = None;
        }
    }
}

static PICK_LOCK: std::sync::Mutex<PickLockState> =
    std::sync::Mutex::new(PickLockState { lease: None });

struct PickInFlight {
    owner: String,
}

impl PickInFlight {
    fn acquire(owner: String) -> Option<Self> {
        // Recover a poisoned mutex: the slot is a plain lease state, sound
        // after any panic, and treating poison as "busy" would disable
        // picking until restart — what the lease exists to prevent.
        let mut slot = PICK_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        // Construct the guard only on success: an eagerly built guard
        // dropped on the busy path would re-lock this mutex in Drop and
        // deadlock the caller.
        if slot.acquire_at(&owner, std::time::Instant::now()) {
            Some(Self { owner })
        } else {
            None
        }
    }
}

impl Drop for PickInFlight {
    fn drop(&mut self) {
        release_pick_lock(&self.owner);
    }
}

/// Release only the caller's own lease: a stale holder must not free a
/// newer pick that stole its expired lease.
fn release_pick_lock(owner: &str) {
    let mut slot = PICK_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    slot.release(owner);
}

/// Unique owner per native pick: a stale holder whose lease expired must
/// not free a newer pick from the same dialog slot (same label) when it
/// finally answers. Windows gets the same property from its token.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn native_pick_owner(label: &str) -> String {
    static NEXT_NATIVE_PICK: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let sequence = NEXT_NATIVE_PICK.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{label}:native:{sequence}")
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
    let in_flight = match PickInFlight::acquire(native_pick_owner(window.label())) {
        Some(guard) => guard,
        None => return Err(failed("A system color pick is already in progress.")),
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

/// Windows: acquire the app-wide pick lock before opening the webview
/// EyeDropper. The token ties release to this pick, so a late release from
/// an abandoned pick cannot free a newer one.
#[tauri::command]
pub(crate) fn acquire_color_pick_lock(
    window: tauri::WebviewWindow,
    token: String,
) -> Result<(), PickColorError> {
    if !is_custom_color_dialog_label(window.label()) {
        return Err(failed(
            "The system color picker is only available from the Custom Color dialog.",
        ));
    }
    if !is_valid_pick_token(&token) {
        return Err(failed("The system color picker could not start."));
    }
    // The guard is deliberately leaked into the lease: release is the
    // paired command below (or lease expiry if this webview dies first).
    match PickInFlight::acquire(format!("{}:{token}", window.label())) {
        Some(guard) => {
            std::mem::forget(guard);
            Ok(())
        }
        None => Err(failed("A system color pick is already in progress.")),
    }
}

/// The frontend's per-pick token (a UUID today): non-empty and bounded, so
/// a caller cannot stuff an unbounded string into the lease owner. Length
/// is bytes, matching `String::len`.
fn is_valid_pick_token(token: &str) -> bool {
    !token.is_empty() && token.len() <= 128
}

#[tauri::command]
pub(crate) fn release_color_pick_lock(window: tauri::WebviewWindow, token: String) {
    if is_custom_color_dialog_label(window.label()) {
        release_pick_lock(&format!("{}:{token}", window.label()));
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
                    Some(srgb) => {
                        let (red, green, blue) = (
                            srgb.redComponent(),
                            srgb.greenComponent(),
                            srgb.blueComponent(),
                        );
                        // Same rejection as the Linux portal path: a
                        // non-finite channel is a failure, not a zeroed color.
                        if red.is_finite() && green.is_finite() && blue.is_finite() {
                            Ok(PickColorResponse::Picked {
                                hex: hex_from_unit_rgb(red, green, blue),
                            })
                        } else {
                            Err(failed("The picked color could not be converted to sRGB."))
                        }
                    }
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
    .map_err(|error| {
        failed(format!(
            "The system color picker stopped unexpectedly: {error}"
        ))
    })?
    .map_err(|error| match error {
        // Timeout is not a close: the sampler may still be on screen holding
        // the pick lock, so say so instead of claiming it closed.
        std::sync::mpsc::RecvTimeoutError::Timeout => failed(
            "The system color picker did not answer in time; finish or cancel it before picking again.",
        ),
        std::sync::mpsc::RecvTimeoutError::Disconnected => {
            failed("The system color picker closed without an answer.")
        }
    })?
}

/// Linux: `org.freedesktop.portal.Screenshot.PickColor`. The portal presents
/// its own picker (no screen-recording permission for the app) and answers on
/// the Request object's Response signal: 0 = picked (`color` is an sRGB
/// `(ddd)`), 1 = user cancelled, 2 = ended some other way. The portal is
/// activated first (see `activate_portal`), then the signal is subscribed
/// before the PickColor call, using the documented request-path convention,
/// so a fast answer cannot race past us.
#[cfg(target_os = "linux")]
async fn pick_linux(in_flight: PickInFlight) -> Result<PickColorResponse, PickColorError> {
    use futures_lite::StreamExt;
    use std::collections::HashMap;
    use std::time::Duration;
    use zbus::zvariant::{OwnedObjectPath, Value};
    use zbus::{Connection, Proxy};

    // The portal spec asks for a handle_token that is unique and not
    // guessable: it names the Request object other local processes could
    // otherwise close or eavesdrop on.
    let mut random = [0_u8; 16];
    getrandom::fill(&mut random)
        .map_err(|_| failed("The system color picker could not start securely."))?;
    let token = format!(
        "chemdraft_pick_color_{}",
        random
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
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
    // Activation gets its own 30 s bound, as wide as the PickColor call's:
    // a cold portal start can take most of the bus activation timeout
    // (~25 s), and squeezing it into the 10 s setup bound below would fail
    // first picks on slow sessions that the call itself would have survived.
    tokio::time::timeout(Duration::from_secs(30), activate_portal(&connection))
        .await
        .map_err(|_| failed("The desktop portal did not answer."))?
        .map_err(|error| failed(format!("The desktop portal is unavailable: {error}")))?;
    let setup = async {
        // Subscribe before the PickColor call below so a fast answer cannot
        // race past us.
        let responses = subscribe_portal_response(&connection, &request_path).await?;
        let portal = Proxy::new(
            &connection,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Screenshot",
        )
        .await
        .map_err(|error| error.to_string())?;
        Ok::<_, String>((responses, portal))
    };
    let (responses, portal) = tokio::time::timeout(Duration::from_secs(10), setup)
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
            // The call may still create the request late; supervised
            // cleanup keeps the lock while that interaction may be live
            // and releases it once it has ended — never permanently.
            supervise_portal_cleanup(connection, request_path, Some(responses), in_flight, true);
            return Err(failed(
                "The desktop portal did not answer; wait before picking again.",
            ));
        }
    };
    // A portal that ignores handle_token answers on a different Request
    // object than the one subscribed above. The portal spec's compatibility
    // fallback is to move the subscription to the returned handle and carry
    // on. A Response fired before the new subscription lands is missed
    // for good (sign-off exception: that pick/Esc surfaces as the neutral
    // failure below), so after subscribing we probe whether the Request
    // object still exists and fail fast instead of locking the dialog
    // for the 600 s hang guard on an interaction that already ended. A
    // Response fired after subscribing but during the probe is queued on
    // the stream even though the object is then gone, so the gone path
    // drains the stream briefly and honours a queued outcome first.
    let mut responses = if handle.as_str() == request_path {
        responses
    } else {
        match subscribe_portal_response(&connection, handle.as_str()).await {
            Ok(mut stream) => {
                if portal_request_gone(&connection, handle.as_str()).await {
                    return match tokio::time::timeout(Duration::from_millis(250), stream.next())
                        .await
                    {
                        Ok(Some(message)) => portal_message_outcome(&message),
                        _ => Err(failed("The color pick ended without a color.")),
                    };
                }
                stream
            }
            Err(error) => {
                supervise_portal_cleanup(
                    connection,
                    handle.as_str().to_string(),
                    None,
                    in_flight,
                    false,
                );
                return Err(failed(format!(
                    "The desktop portal answered on an unexpected request path and could not be followed: {error}"
                )));
            }
        }
    };
    let request_path = handle.as_str().to_string();

    // Same hang guard as macOS: a portal that accepts the pick and never
    // answers must not lock the dialog for good.
    let message = match tokio::time::timeout(Duration::from_secs(600), responses.next()).await {
        Ok(Some(message)) => message,
        Ok(None) => {
            return Err(failed(
                "The desktop portal closed the color pick without an answer.",
            ))
        }
        Err(_) => {
            supervise_portal_cleanup(connection, request_path, Some(responses), in_flight, false);
            return Err(failed(
                "The system color picker did not answer in time; it is being closed, so wait before picking again.",
            ));
        }
    };
    portal_message_outcome(&message)
}

/// Deserialize a portal Response signal and map it to the pick outcome.
#[cfg(target_os = "linux")]
fn portal_message_outcome(message: &zbus::Message) -> Result<PickColorResponse, PickColorError> {
    use std::collections::HashMap;
    use zbus::zvariant::OwnedValue;
    let (response, results): (u32, HashMap<String, OwnedValue>) =
        message.body().deserialize().map_err(|error| {
            failed(format!(
                "The desktop portal sent an unreadable answer: {error}"
            ))
        })?;
    portal_outcome(response, &results)
}

/// Start the portal frontend if it is not running yet. The PickColor call
/// would activate it on its own, and zbus's signal subscription tolerates
/// an unowned sender name, so this step is not load-bearing for either.
/// It earns its place two ways: the name's owner is pinned deterministically
/// before subscribing (no reliance on the stream's NameOwnerChanged
/// tracking to bind the match rule to the right unique name), and a
/// session with no portal installed fails fast and diagnosably
/// (ServiceUnknown) instead of at the PickColor call. `StartServiceByName`
/// on `org.freedesktop.DBus` is the explicit activation request; it answers
/// once the name is owned (started, or already running). The caller bounds
/// it at 30 s, matching the PickColor call, since a cold start can take
/// most of the bus activation timeout.
#[cfg(target_os = "linux")]
async fn activate_portal(connection: &zbus::Connection) -> Result<(), String> {
    let bus = zbus::fdo::DBusProxy::new(connection)
        .await
        .map_err(|error| error.to_string())?;
    let name = zbus::names::WellKnownName::try_from("org.freedesktop.portal.Desktop")
        .map_err(|error| error.to_string())?;
    // Flags 0: no special activation behavior. The reply (1 = started,
    // 2 = already running) needs no distinction here.
    bus.start_service_by_name(name, 0)
        .await
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Subscribe to a Request object's Response signal, bounded like every
/// other portal round-trip. The error is carried, not swallowed: a
/// failure here (e.g. the portal died between activation and subscribe)
/// or a timeout is exactly what the dialog's failure message should name.
#[cfg(target_os = "linux")]
async fn subscribe_portal_response(
    connection: &zbus::Connection,
    path: &str,
) -> Result<zbus::proxy::SignalStream<'static>, String> {
    use std::time::Duration;
    let subscribe = async {
        // Owned proxy: the stream must outlive this call (the cleanup
        // supervisor may own it), so it cannot borrow the path.
        let request = zbus::Proxy::new_owned(
            connection.clone(),
            "org.freedesktop.portal.Desktop",
            path.to_string(),
            "org.freedesktop.portal.Request",
        )
        .await
        .map_err(|error| error.to_string())?;
        request
            .receive_signal("Response")
            .await
            .map_err(|error| error.to_string())
    };
    tokio::time::timeout(Duration::from_secs(10), subscribe)
        .await
        .map_err(|_| "timed out subscribing to the portal's answer".to_string())?
}

#[cfg(target_os = "linux")]
#[derive(Debug, Eq, PartialEq)]
enum PortalClose {
    /// Close accepted: the interaction is ending.
    Closed,
    /// The request object does not exist. After a returned handle that
    /// means it already ended; on the call-timeout path it may instead
    /// mean the portal has not created it yet.
    Gone,
    /// Close failed for a reason that may be transient; the picker may
    /// still be live.
    Failed,
}

/// Whether the Request object no longer exists (its Response already
/// fired and was missed). Only a structured gone-class error proves it;
/// any other probe outcome means "assume live" and the caller waits on
/// the stream as usual.
#[cfg(target_os = "linux")]
async fn portal_request_gone(connection: &zbus::Connection, path: &str) -> bool {
    use std::time::Duration;
    let probe = async {
        let request = zbus::Proxy::new(
            connection,
            "org.freedesktop.portal.Desktop",
            path,
            "org.freedesktop.DBus.Introspectable",
        )
        .await?;
        // NoAutoStart: a dead portal must report gone, not be reactivated
        // by the probe (activation could outlast the probe bound and
        // read as false-live).
        request
            .call_with_flags::<_, _, String>(
                "Introspect",
                zbus::proxy::MethodFlags::NoAutoStart.into(),
                &(),
            )
            .await
            .map(|reply| reply.unwrap_or_default())
    };
    match tokio::time::timeout(Duration::from_secs(2), probe).await {
        Ok(Ok(_)) => false,
        Ok(Err(error)) => match &error {
            zbus::Error::MethodError(name, detail, _) => {
                classify_portal_close_error(Some(name.as_str()), detail.as_deref())
                    == PortalClose::Gone
            }
            _ => false,
        },
        Err(_) => false,
    }
}

/// Best-effort `Request.Close` so an abandoned pick does not leave the
/// portal's picker UI up or conflict with the next pick.
#[cfg(target_os = "linux")]
async fn close_portal_request(connection: &zbus::Connection, path: &str) -> PortalClose {
    use std::time::Duration;
    let close = async {
        let request = zbus::Proxy::new(
            connection,
            "org.freedesktop.portal.Desktop",
            path,
            "org.freedesktop.portal.Request",
        )
        .await?;
        // NoAutoStart: reactivating a dead portal just to close a request
        // it no longer owns is pure side effect; gone-class is the answer.
        request
            .call_with_flags::<_, _, ()>("Close", zbus::proxy::MethodFlags::NoAutoStart.into(), &())
            .await
            .map(|_| ())
    };
    match tokio::time::timeout(Duration::from_secs(2), close).await {
        Ok(Ok(())) => PortalClose::Closed,
        Ok(Err(error)) => match &error {
            zbus::Error::MethodError(name, detail, _) => {
                classify_portal_close_error(Some(name.as_str()), detail.as_deref())
            }
            _ => classify_portal_close_error(None, None),
        },
        Err(_) => PortalClose::Failed,
    }
}

/// Classify a failed `Request.Close` by its structured D-Bus error name
/// and detail. A request that no longer exists has already ended; only
/// other errors leave the interaction possibly live. Match the error
/// name, not substrings: a bare UnknownMethod / UnknownInterface can also
/// mean a live, nonconforming Request object without Close, which must
/// stay supervised, and detail text mentioning a missing object proves
/// nothing on its own. GDBus reports a missing object as UnknownMethod
/// with the "Object does not exist at path" detail; a dead destination
/// (portal exited) is NameHasNoOwner / ServiceUnknown. `None` is a
/// non-method error (transport, timeout upstream), which proves nothing
/// about the request, so it stays supervised.
#[cfg(target_os = "linux")]
fn classify_portal_close_error(name: Option<&str>, detail: Option<&str>) -> PortalClose {
    let gone = match name {
        Some(
            "org.freedesktop.DBus.Error.UnknownObject"
            | "org.freedesktop.DBus.Error.NameHasNoOwner"
            | "org.freedesktop.DBus.Error.ServiceUnknown",
        ) => true,
        Some("org.freedesktop.DBus.Error.UnknownMethod") => {
            detail.is_some_and(|text| text.contains("Object does not exist at path"))
        }
        _ => false,
    };
    if gone {
        PortalClose::Gone
    } else {
        PortalClose::Failed
    }
}

/// Own an abandoned portal interaction until it has ended, holding the
/// pick lock meanwhile so no second picker stacks on it. Retries Close and
/// watches for the Response; releases the lock when either shows the
/// interaction ended, and in all cases after a bounded supervision window
/// (the lease expiry is the final backstop). A transient portal failure
/// therefore delays the next pick, but never disables picking until the
/// app restarts.
#[cfg(target_os = "linux")]
fn supervise_portal_cleanup(
    connection: zbus::Connection,
    path: String,
    responses: Option<zbus::proxy::SignalStream<'static>>,
    in_flight: PickInFlight,
    request_may_not_exist_yet: bool,
) {
    use futures_lite::StreamExt;
    use std::time::Duration;
    tokio::spawn(async move {
        let _in_flight = in_flight;
        let mut responses = responses;
        let started = tokio::time::Instant::now();
        let deadline = started + Duration::from_secs(600);
        loop {
            match close_portal_request(&connection, &path).await {
                PortalClose::Closed => return,
                // Call-timeout path: the portal may not have exported the
                // Request object yet, so "gone" never proves "ended" — it
                // is indistinguishable from "not yet created" at any grace
                // length. On that path only Closed, a Response/stream end,
                // or the deadline frees the lock; otherwise a late-created
                // picker would appear unwatched with the lock free.
                PortalClose::Gone if !request_may_not_exist_yet => {
                    return;
                }
                PortalClose::Gone | PortalClose::Failed => {}
            }
            if tokio::time::Instant::now() >= deadline {
                return;
            }
            match responses.as_mut() {
                Some(stream) => {
                    // A Response (or the stream ending) means the
                    // interaction is over, whatever Close said.
                    if tokio::time::timeout(Duration::from_secs(5), stream.next())
                        .await
                        .is_ok()
                    {
                        return;
                    }
                }
                None => tokio::time::sleep(Duration::from_secs(5)).await,
            }
        }
    });
}

/// Portal Response codes: 0 = picked, 1 = user cancelled, anything else is
/// a failure — never a silent cancellation. Response 2 ("ended some other
/// way") gets neutral wording: some backends report a user Esc that way
/// (xdg-desktop-portal-wlr on wlroots/Sway turns its cancel into a D-Bus
/// error, which the portal frontend surfaces as 2), and it cannot be told
/// apart from a real failure — so it must not read as either a cancel or
/// an alarming error. KDE's backend, by contrast, reports cancelled (1)
/// for any failed KWin reply.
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
        2 => Err(failed("The color pick ended without a color.")),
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
        let first = PickInFlight::acquire("dialog-a".to_string()).expect("first pick acquires");
        assert!(PickInFlight::acquire("dialog-b".to_string()).is_none());
        // A stale owner cannot release someone else's lease.
        release_pick_lock("dialog-b");
        assert!(PickInFlight::acquire("dialog-b".to_string()).is_none());
        drop(first);
        assert!(PickInFlight::acquire("dialog-b".to_string()).is_some());
    }

    #[test]
    fn lease_expiry_lets_the_next_pick_steal_the_slot() {
        // Injected clock on a local state: no waiting out 900 s, and no
        // racing the global lock other tests use. Pins the boundary so a
        // regression dropping expiry (dead holder disables picking until
        // restart) cannot stay green.
        // Pin the documented lease length itself, not just the boundary
        // relative to it: docs/checklist promise 900 s.
        assert_eq!(PICK_LEASE, std::time::Duration::from_secs(900));
        let start = std::time::Instant::now();
        let mut state = PickLockState { lease: None };
        assert!(state.acquire_at("dialog-a", start));
        // Still held just before expiry; a stale release frees nothing.
        let before = start + PICK_LEASE - std::time::Duration::from_secs(1);
        assert!(!state.acquire_at("dialog-b", before));
        state.release("dialog-b");
        assert!(!state.acquire_at("dialog-b", before));
        // At expiry the next pick steals; the stale holder's later
        // release must not free the newer lease.
        assert!(state.acquire_at("dialog-b", start + PICK_LEASE));
        state.release("dialog-a");
        assert!(!state.acquire_at("dialog-c", start + PICK_LEASE));
        state.release("dialog-b");
        assert!(state.acquire_at("dialog-c", start + PICK_LEASE));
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
        // Response 2 is a failure with neutral wording (wlroots Esc lands
        // here), never a cancellation.
        assert_eq!(
            portal_outcome(2, &HashMap::new()),
            Err(failed("The color pick ended without a color."))
        );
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

    #[test]
    fn pick_token_bounds_are_enforced() {
        assert!(!is_valid_pick_token(""));
        assert!(is_valid_pick_token("x"));
        // A UUID, the frontend's actual token shape.
        assert!(is_valid_pick_token("123e4567-e89b-12d3-a456-426614174000"));
        assert!(is_valid_pick_token(&"x".repeat(128)));
        assert!(!is_valid_pick_token(&"x".repeat(129)));
        // The bound is bytes: 65 two-byte chars overflow it.
        assert!(!is_valid_pick_token(&"é".repeat(65)));
        assert!(is_valid_pick_token(&"é".repeat(64)));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn portal_close_error_classification_pins_gone_and_failed() {
        // Gone: the request object or its owner no longer exists.
        for name in [
            "org.freedesktop.DBus.Error.UnknownObject",
            "org.freedesktop.DBus.Error.NameHasNoOwner",
            "org.freedesktop.DBus.Error.ServiceUnknown",
        ] {
            assert_eq!(
                classify_portal_close_error(Some(name), None),
                PortalClose::Gone,
                "{name}"
            );
            // Detail text never demotes a gone name.
            assert_eq!(
                classify_portal_close_error(Some(name), Some("anything")),
                PortalClose::Gone,
                "{name}"
            );
        }
        // GDBus's missing-object shape: UnknownMethod plus its detail.
        assert_eq!(
            classify_portal_close_error(
                Some("org.freedesktop.DBus.Error.UnknownMethod"),
                Some(
                    "Object does not exist at path “/org/freedesktop/portal/desktop/request/1_2/x”"
                ),
            ),
            PortalClose::Gone
        );
        // Failed: a bare UnknownMethod / UnknownInterface can be a live,
        // nonconforming Request object without Close; it stays supervised.
        for (name, detail) in [
            (Some("org.freedesktop.DBus.Error.UnknownMethod"), None),
            (
                Some("org.freedesktop.DBus.Error.UnknownMethod"),
                Some("No such method 'Close'"),
            ),
            (Some("org.freedesktop.DBus.Error.UnknownInterface"), None),
            (
                Some("org.freedesktop.DBus.Error.UnknownInterface"),
                Some("Object does not exist at path “/x”"),
            ),
            (Some("org.freedesktop.DBus.Error.AccessDenied"), None),
            (Some("org.freedesktop.portal.Error.Failed"), None),
            // Detail alone proves nothing without a gone name.
            (None, Some("Object does not exist at path “/x”")),
            (None, None),
        ] {
            assert_eq!(
                classify_portal_close_error(name, detail),
                PortalClose::Failed,
                "{name:?} {detail:?}"
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn portal_response_codes_above_two_are_failures_naming_the_code() {
        use std::collections::HashMap;
        for code in [3, 4, u32::MAX] {
            assert_eq!(
                portal_outcome(code, &HashMap::new()),
                Err(failed(format!(
                    "The desktop portal ended the color pick without a color (response {code})."
                ))),
                "response {code}"
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn malformed_portal_colors_are_failures_not_colors() {
        use std::collections::HashMap;
        use zbus::zvariant::{OwnedValue, Structure, Value};

        let outcome_for = |value: Value| {
            let mut results = HashMap::new();
            results.insert("color".to_string(), OwnedValue::try_from(value).unwrap());
            portal_outcome(0, &results)
        };
        // Not a structure at all.
        assert!(outcome_for(Value::F64(0.5)).is_err());
        assert!(outcome_for(Value::from("336699")).is_err());
        // Wrong arity.
        assert!(outcome_for(Value::Structure(Structure::from((0.2, 0.4)))).is_err());
        assert!(outcome_for(Value::Structure(Structure::from((0.2, 0.4, 0.6, 0.8)))).is_err());
        // Wrong field types, even numeric ones.
        assert!(outcome_for(Value::Structure(Structure::from((51_i32, 102, 153)))).is_err());
        assert!(outcome_for(Value::Structure(Structure::from(("0.2", "0.4", "0.6")))).is_err());
        // Non-finite channels beyond NaN.
        assert!(outcome_for(Value::Structure(Structure::from((f64::INFINITY, 0.4, 0.6)))).is_err());
        assert!(outcome_for(Value::Structure(Structure::from((
            0.2,
            f64::NEG_INFINITY,
            0.6
        ))))
        .is_err());
    }
}
