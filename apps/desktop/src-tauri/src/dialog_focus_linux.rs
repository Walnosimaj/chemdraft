//! Linux: a dialog shown on X11 (XWayland included) takes the keyboard.
//!
//! Dialogs are built `focused(false)`, so Tao creates their GTK window with accept-focus off and
//! turns it on only after the first draw (tao 0.35 `platform_impl/linux/window.rs`). Tao also
//! queues the show on the main loop, and its `set_focus` does nothing for a window not yet visible,
//! so a dialog's first map went out with the X input hint False: KWin made the dialog its active
//! window, X focus stayed on the document, and keys meant for the dialog reached the document. KWin
//! offers focus once and ignores `_NET_ACTIVE_WINDOW` for its most recently activated window, so the
//! hint turning True 70 ms later changed nothing.
//!
//! `prepare_show` runs just before a dialog's show. Hidden: it turns accept-focus on before the
//! map, so the window manager's own activation moves X focus, and on the map asks once more for
//! the keyboard in case it did not. Shown already (raised from the menu while open): it asks at
//! once. A request uses the user time of the input that opened the dialog, so the X server ignores
//! it once focus has moved since (the user switched to another application), and is made only while
//! a ChemDraft window holds the keyboard. Native Wayland: nothing (dialogs already take it there).
//! A click in a dialog without the keyboard is handled in `palette_focus_linux.rs`.

use crate::panel_window::linux::{take_x11_click_focus, x11_user_time};
use gtk::{glib, prelude::*};
use tauri::{Runtime, WebviewWindow};

/// The pending map handler, stored on the dialog's GTK window so that two shows before one map
/// leave a single handler.
const MAP_FOCUS: &str = "chemdraft-dialog-map-focus";

/// Main thread, just before the dialog's show is queued.
pub(super) fn prepare_show<R: Runtime>(window: &WebviewWindow<R>) {
    let Ok(native) = window.gtk_window() else {
        return;
    };
    let x11 = native.display().backend().is_x11();
    match super::x11_dialog_show(x11, native.is_visible()) {
        super::X11DialogShow::Unchanged => {}
        super::X11DialogShow::AcceptBeforeMap => {
            native.set_accept_focus(true);
            focus_once_mapped(&native, window.label());
        }
        super::X11DialogShow::FocusNow => focus_without_keyboard(&native, window.label(), "reshow"),
    }
}

/// One map-event handler, which removes itself when it runs. A dialog closed before its map is
/// destroyed with the handler.
fn focus_once_mapped(native: &gtk::ApplicationWindow, label: &str) {
    // SAFETY: this private key only ever stores a SignalHandlerId, on the GTK thread.
    if let Some(stale) = unsafe { native.steal_data::<glib::SignalHandlerId>(MAP_FOCUS) } {
        native.disconnect(stale);
    }
    let label = label.to_owned();
    let handler = native.connect_map_event(move |native, _| {
        // SAFETY: same key and type as above.
        if let Some(handler) = unsafe { native.steal_data::<glib::SignalHandlerId>(MAP_FOCUS) } {
            native.disconnect(handler);
        }
        focus_without_keyboard(native, &label, "map");
        glib::Propagation::Proceed
    });
    // SAFETY: same key and type as above; GTK drops the value with the widget.
    unsafe { native.set_data(MAP_FOCUS, handler) };
}

/// Give a shown dialog X input focus when it lacks it while ChemDraft holds the keyboard. Before
/// the window manager has finished mapping the window, X refuses the request (the error trap in
/// `take_x11_click_focus` absorbs it) and the window manager's own activation, now accepted, does
/// the job.
fn focus_without_keyboard(native: &gtk::ApplicationWindow, label: &str, trigger: &str) {
    let x11 = native.display().backend().is_x11();
    let Some(time) = super::x11_dialog_focus_time(
        x11,
        native.is_visible(),
        native.has_toplevel_focus(),
        crate::foreground_belongs_to_app(),
        x11_user_time(native),
    ) else {
        return;
    };
    native.set_accept_focus(true);
    let sent = take_x11_click_focus(native, time);
    crate::palette_focus_acquire_log(format_args!(
        "linux-dialog-focus label={label} trigger={trigger} xsetinputfocus={sent}"
    ));
}
