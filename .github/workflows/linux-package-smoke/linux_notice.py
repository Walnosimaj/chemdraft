"""Wait for, verify and close ChemDraft's one-time "ChemDraft on Linux" notice in a smoke session.

Shared by x11-interaction.py (Xvfb with Openbox, run from action.yml) and toolbar-field.py
(XWayland under Weston and under KWin). Every smoke launch uses a fresh profile, so ChemDraft
shows the notice (apps/desktop/src/linuxUntestedNotice.ts) 2 s after the first document is
restored. While it is open it holds the utility-window suspension, so the floating toolbars stay
hidden, and it takes keyboard focus, so it must be closed before anything else is driven.

The box is a tauri-plugin-dialog message box: on Linux, rfd's GTK3 GtkMessageDialog
(rfd 0.16 src/backend/gtk3/message_dialog.rs), with the window title "ChemDraft on Linux", the
buttons "Report an issue…" (GTK_RESPONSE_OK, the default) and "OK" (GTK_RESPONSE_CANCEL).

Finding it. Two independent sources, either is enough:
- X11: a visible X window titled exactly "ChemDraft on Linux" whose _NET_WM_PID belongs to the
  launch (xdotool search --name on the session's DISPLAY: the Xvfb server under Openbox,
  XWayland under Weston and KWin).
- AT-SPI: a top-level accessible of the ChemDraft process that holds push buttons "OK" and
  "Report an issue…", and is named "ChemDraft on Linux" or has role alert or dialog. GTK3 names
  a GtkMessageDialog's accessible after its message type, "Information" for this info box, with
  role alert (gtkmessagedialog.c, setup_type), not after its window title, so matching the
  window title alone never finds it over AT-SPI.

Closing it, always with the "OK" answer and never by killing anything:
1. when AT-SPI lists it, AT-SPI's click action on the "OK" button (needs no keyboard focus);
2. otherwise, or if that did not close it, Escape to the X window: GtkDialog maps Escape to
   GTK_RESPONSE_DELETE_EVENT, which rfd returns as Cancel, which tauri-plugin-dialog returns as
   the cancel label, "OK". The window is first activated and focused with bounded xdotool calls
   (windowactivate --sync can wait forever), and the key goes by XTEST only when the box really
   has X focus; otherwise it is sent to the box's window alone with XSendEvent;
3. if the box is still open, the request a window manager sends when the user clicks the title
   bar's close button: a WM_DELETE_WINDOW client message, which GTK also answers with
   GTK_RESPONSE_DELETE_EVENT, so again "OK". The app decides; nothing is destroyed or killed.
Return (Enter) would choose "Report an issue…" and open a browser, so it is never sent, and
that button is never clicked.

Then it waits until no such X window and no such AT-SPI entry remains. If any step fails it
writes linux-notice-*.txt/.png diagnostics to the log folder and prints which X windows are
named like ChemDraft.

The automatic tour. Once the notice has closed, a fresh profile also opens "Take the Tour" by
itself (apps/desktop/src/tour/tourState.ts, useAutomaticTour): it polls every 200 ms and asks
the dialog host to open the tour once the document window has been idle, with no dialog open,
for 800 ms (IDLE_DELAY_MS), and only while the profile has not seen the tour. The native host
also requires the document to be focused (automatic_tour_idle in dialog_windows.rs), so each
caller makes a best-effort attempt to focus it before waiting here. The tour is a native dialog
window owned by the document, titled "Take the Tour" (TOUR_TITLE,
apps/desktop/src/tour/tourCommands.ts, and the "guidedTour" spec in dialog_windows.rs), and it
takes the keyboard when it opens. It can open during that focus attempt, so an already focused
tour is left alone and answered. It can also open some seconds after the notice closes and pull
the focus away from the document in the middle of later Edit commands. dismiss_guided_tour waits
for it and closes it with its own "Skip tour" button
(TourForm.tsx), which answers "cancel" and marks the tour seen, so it never opens again in this
profile; else with Escape, which TourForm maps to the same "cancel"; else with a close request.
If it never appears within the wait, that is printed and the check goes on, so a build without
the automatic tour still passes. Weston gives no window focus, so the automatic tour cannot open
there; its caller makes only an immediate presence check instead of taking the full wait.
"""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

NOTICE_TITLE = "ChemDraft on Linux"  # LINUX_UNTESTED_NOTICE_TITLE
NOTICE_OK = "OK"  # LINUX_UNTESTED_NOTICE_OK_LABEL, the cancel slot: only closes the box
NOTICE_REPORT = "Report an issue…"  # LINUX_UNTESTED_NOTICE_REPORT_LABEL; opens a browser
TOUR_TITLE = "Take the Tour"  # TOUR_TITLE in apps/desktop/src/tour/tourCommands.ts
TOUR_SKIP = "Skip tour"  # TourForm.tsx: answers {action: "cancel"}, which marks the tour seen
# The tour opens after 800 ms of idle document; a slow container (software rendering, a busy
# WebKit process) can delay that idle state by many seconds.
TOUR_SECONDS = 30
# The tour's content is a WebKit page; its accessible tree is deeper than a GTK message box.
TOUR_ATSPI_DEPTH = 25
# The box opens 2 s after the first document is restored, which follows WebKit's page load. Under
# software rendering in a container that load can trail the mapped document window by tens of
# seconds, so the wait is longer than the 30 s readiness screenshot allows.
NOTICE_SECONDS = 45
# Once the X window is up, how long AT-SPI may take to list it before the X path is used.
ATSPI_GRACE_SECONDS = 3
CLICK_CLOSE_SECONDS = 10
ESCAPE_CLOSE_SECONDS = 5
REQUEST_CLOSE_SECONDS = 10
DIAGNOSTIC_ATSPI_DEPTH = 4


class NoticeFailure(Exception):
    pass


def _run(*command, timeout=5):
    """Run one bounded command; never raises. Returns (status, stdout, stderr); status is None
    when the tool is missing, could not start, or did not finish in time."""
    try:
        result = subprocess.run(command, capture_output=True, timeout=timeout)
    except FileNotFoundError:
        return None, "", f"{command[0]} is not installed"
    except subprocess.TimeoutExpired:
        return None, "", f"{command[0]} did not finish within {timeout} s"
    except OSError as error:
        return None, "", f"{command[0]} could not run: {error}"
    return (result.returncode, result.stdout.decode(errors="replace"),
            result.stderr.decode(errors="replace"))


def _display():
    return os.environ.get("DISPLAY", "<unset>")


def x_notice_windows(owns):
    """The visible X windows titled exactly like the notice that belong to the launch.

    owns(pid) says whether a _NET_WM_PID belongs to the launch. A window without a readable
    _NET_WM_PID is kept: the display is private to this smoke session."""
    return x_titled_windows(NOTICE_TITLE, owns)


def x_titled_windows(title, owns):
    """The visible X windows titled exactly title that belong to the launch (see above)."""
    # Both titles have no regular-expression metacharacters, so they go in literally.
    _, found, _ = _run("xdotool", "search", "--onlyvisible", "--name", f"^{title}$")
    windows = []
    for window in found.split():
        if not window.isdigit():
            continue
        _, name, _ = _run("xdotool", "getwindowname", window)
        if name.strip() != title:
            continue
        _, pid, _ = _run("xdotool", "getwindowpid", window)
        pid = pid.strip()
        if pid.isdigit() and not owns(int(pid)):
            continue
        windows.append(window)
    return windows


def atspi_module():
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi

    Atspi.set_timeout(1000, 1000)
    return Atspi


def _children(node, limit=None):
    count = node.get_child_count()
    if limit is not None:
        count = min(count, limit)
    for index in range(count):
        child = node.get_child_at_index(index)
        if child is not None:
            yield child


def _application(Atspi, pid):
    desktop = Atspi.get_desktop(0)
    if desktop is None:
        raise NoticeFailure("the AT-SPI desktop is unavailable")
    return next((app for app in _children(desktop) if app.get_process_id() == pid), None)


def _buttons(Atspi, top, max_depth=8, max_nodes=400):
    buttons = {}
    stack = [(top, 0)]
    visited = 0
    while stack and visited < max_nodes:
        node, depth = stack.pop()
        visited += 1
        if node.get_role() == Atspi.Role.PUSH_BUTTON:
            buttons.setdefault(node.get_name(), node)
        if depth < max_depth:
            stack.extend((child, depth + 1) for child in _children(node, 100))
    return buttons


def atspi_notice(Atspi, pid):
    """Look for the notice in the process's AT-SPI tree.

    Returns (found, note, answered): found is None or (description, OK button); note says what
    was seen; answered is False when AT-SPI did not answer, so absence is unknown."""
    if Atspi is None:
        return None, "AT-SPI is unavailable", False
    try:
        app = _application(Atspi, pid)
        if app is None:
            return None, f"process {pid} is not registered with AT-SPI", True
        tops = []
        for top in _children(app):
            role = top.get_role()
            name = top.get_name()
            tops.append(f"{top.get_role_name()} {name!r}")
            if name != NOTICE_TITLE and role not in (Atspi.Role.ALERT, Atspi.Role.DIALOG):
                continue
            buttons = _buttons(Atspi, top)
            if NOTICE_OK in buttons and NOTICE_REPORT in buttons:
                return (f"{top.get_role_name()} {name!r}", buttons[NOTICE_OK]), "listed", True
            tops[-1] += f" with buttons {sorted(buttons)!r}"
        return None, f"no notice among the top-level accessibles {tops!r}", True
    except NoticeFailure as error:
        return None, str(error), False
    except Exception as error:  # GLib.Error while windows register or the bus is slow
        return None, f"AT-SPI did not answer: {error}", False


def press_escape(window, what="notice"):
    """Escape on the box answers "OK". Never Return, which would choose "Report an issue…".

    Escape on the tour answers "cancel" (TourForm.tsx), the same as "Skip tour"."""
    # Bounded and without --sync: windowactivate --sync waits for a window manager that may
    # never confirm (it timed out on the document while the notice was up).
    _run("xdotool", "windowactivate", window, timeout=5)
    _run("xdotool", "windowfocus", window, timeout=5)
    time.sleep(0.3)
    # Without -f, xdotool reports the focused top-level client window, as search returns it.
    status, focus, error = _run("xdotool", "getwindowfocus", timeout=5)
    focus = focus.strip()
    if status == 0 and focus == window:
        _run("xdotool", "key", "--clearmodifiers", "Escape", timeout=5)
        print(f"Pressed Escape (XTEST) with the {what} window {window} focused", flush=True)
    else:
        held = focus if status == 0 and focus else f"no window ({error.strip() or 'unknown'})"
        _run("xdotool", "key", "--window", window, "Escape", timeout=5)
        print(f"Sent Escape to the {what} window {window} with XSendEvent; X focus is on {held}, "
              "so XTEST keys would not reach it", flush=True)


# Runs in a child process, so an X error cannot end the harness: asks the client that owns the
# window to close it, exactly as a window manager does for a click on the title bar's close
# button (ICCCM WM_DELETE_WINDOW). The application decides; nothing is destroyed.
CLOSE_REQUEST = r"""
import ctypes
import ctypes.util
import os
import sys

library = ctypes.util.find_library("X11")
if not library:
    sys.exit("libX11 not found")
xlib = ctypes.CDLL(library)
xlib.XOpenDisplay.restype = ctypes.c_void_p
xlib.XOpenDisplay.argtypes = [ctypes.c_char_p]
xlib.XInternAtom.restype = ctypes.c_ulong
xlib.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
xlib.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long,
                            ctypes.c_void_p]
xlib.XFlush.argtypes = [ctypes.c_void_p]
xlib.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
xlib.XCloseDisplay.argtypes = [ctypes.c_void_p]


class XClientMessageEvent(ctypes.Structure):
    _fields_ = [("type", ctypes.c_int), ("serial", ctypes.c_ulong), ("send_event", ctypes.c_int),
                ("display", ctypes.c_void_p), ("window", ctypes.c_ulong),
                ("message_type", ctypes.c_ulong), ("format", ctypes.c_int),
                ("data", ctypes.c_long * 5)]


class XEvent(ctypes.Union):
    _fields_ = [("xclient", XClientMessageEvent), ("pad", ctypes.c_long * 24)]


display = xlib.XOpenDisplay(os.environ.get("DISPLAY", "").encode() or None)
if not display:
    sys.exit(f"cannot open X display {os.environ.get('DISPLAY')!r}")
window = int(sys.argv[1])
event = XEvent()
event.xclient.type = 33  # ClientMessage
event.xclient.window = window
event.xclient.message_type = xlib.XInternAtom(display, b"WM_PROTOCOLS", 0)
event.xclient.format = 32
event.xclient.data[0] = xlib.XInternAtom(display, b"WM_DELETE_WINDOW", 0)
event.xclient.data[1] = 0  # CurrentTime
if not xlib.XSendEvent(display, window, 0, 0, ctypes.byref(event)):
    sys.exit("XSendEvent refused the close request")
xlib.XSync(display, 0)
xlib.XCloseDisplay(display)
"""


def request_close(window, what="notice"):
    """Ask the box to close as the title bar's close button would; GTK answers "OK"."""
    _, protocols, _ = _run("xprop", "-id", window, "WM_PROTOCOLS")
    if "WM_DELETE_WINDOW" not in protocols:
        print(f"The {what} window {window} does not list WM_DELETE_WINDOW in WM_PROTOCOLS "
              f"({protocols.strip() or 'xprop gave nothing'}); not sending a close request",
              flush=True)
        return
    status, _, error = _run(sys.executable, "-c", CLOSE_REQUEST, window, timeout=10)
    if status == 0:
        print(f"Sent the window manager's close request (WM_DELETE_WINDOW) to the {what} window "
              f"{window}", flush=True)
    else:
        print(f"Could not send a close request to the {what} window {window}: "
              f"{error.strip() or f'status {status}'}", flush=True)


def _wait_gone(Atspi, pid, owns, alive, seconds, atspi_saw):
    """Wait until no notice X window and no notice AT-SPI entry remain. Returns (gone, remaining)."""
    deadline = time.monotonic() + seconds
    while True:
        alive()
        windows = x_notice_windows(owns)
        found, note, answered = atspi_notice(Atspi, pid)
        # If AT-SPI never listed the box, a silent AT-SPI cannot be holding it either.
        atspi_clear = found is None and (answered or not atspi_saw)
        if not windows and atspi_clear:
            return True, ""
        if time.monotonic() >= deadline:
            remaining = []
            if windows:
                remaining.append(f"X window(s) {', '.join(windows)}")
            if found is not None:
                remaining.append(f"AT-SPI {found[0]}")
            elif not atspi_clear:
                remaining.append(f"AT-SPI unknown ({note})")
            return False, "; ".join(remaining)
        time.sleep(0.5)


def _dismiss(pid, owns, alive, Atspi):
    deadline = time.monotonic() + NOTICE_SECONDS
    x_seen_at = None
    while True:
        alive()
        windows = x_notice_windows(owns)
        found, note, _ = atspi_notice(Atspi, pid)
        now = time.monotonic()
        if found is not None:
            break
        if windows:
            x_seen_at = now if x_seen_at is None else x_seen_at
            if now - x_seen_at >= ATSPI_GRACE_SECONDS or now >= deadline:
                break
        elif now >= deadline:
            raise NoticeFailure(
                f"The {NOTICE_TITLE!r} notice did not appear within {NOTICE_SECONDS} s of the "
                f"document window on this fresh profile: no visible X window titled "
                f"{NOTICE_TITLE!r} on DISPLAY={_display()}, and AT-SPI: {note}. The first-launch "
                "Linux notice may have regressed")
        time.sleep(0.5)

    atspi_text = found[0] if found is not None else f"not listed ({note})"
    print(f"First-launch notice {NOTICE_TITLE!r} is up: X window(s) "
          f"{', '.join(windows) or 'none'} on DISPLAY={_display()}; AT-SPI {atspi_text}",
          flush=True)
    attempts = []
    if found is not None:
        print(f"Choosing {NOTICE_OK!r} with AT-SPI's click action", flush=True)
        # Act once. The box may close before the action's D-Bus reply arrives, so a missing
        # reply is not a failure by itself; the box having closed is the check.
        try:
            if not Atspi.Action.do_action(found[1], 0):
                print(f"The notice's {NOTICE_OK!r} button refused its click action", flush=True)
        except Exception as error:  # GLib.Error: no reply in time
            print(f"The {NOTICE_OK!r} click action did not reply ({error}); checking that the box "
                  "closed", flush=True)
        attempts.append(f"AT-SPI click on {NOTICE_OK!r}")
        gone, remaining = _wait_gone(Atspi, pid, owns, alive, CLICK_CLOSE_SECONDS, True)
        if gone:
            return attempts[-1]
        print(f"The notice is still open {CLICK_CLOSE_SECONDS} s after the click ({remaining})",
              flush=True)
    for label, act, seconds in (("Escape", press_escape, ESCAPE_CLOSE_SECONDS),
                                ("the close request (WM_DELETE_WINDOW)", request_close,
                                 REQUEST_CLOSE_SECONDS)):
        windows = x_notice_windows(owns) or windows
        if not windows:
            break
        for window in windows:
            act(window)
        attempts.append(label)
        gone, remaining = _wait_gone(Atspi, pid, owns, alive, seconds, found is not None)
        if gone:
            return label
        print(f"The notice is still open {seconds} s after {label} ({remaining})", flush=True)
    gone, remaining = _wait_gone(Atspi, pid, owns, alive, 0, found is not None)
    if gone and attempts:
        return f"{attempts[-1]}, closed late"
    raise NoticeFailure(f"The {NOTICE_TITLE!r} notice did not close after "
                        f"{', then '.join(attempts) or 'no possible action'}: still present: "
                        f"{remaining or 'nothing reachable to act on'}")


def dismiss_linux_notice(pid, logs, owns, alive, Atspi=None):
    """Wait for the notice, verify it, close it with "OK" and wait until it is gone.

    pid is the ChemDraft process; logs the folder that the job uploads; owns(pid) whether an X
    window's _NET_WM_PID belongs to the launch; alive() raises once the app or display is gone.
    Raises NoticeFailure (or alive()'s exception) after writing diagnostics to logs."""
    try:
        if Atspi is None:
            try:
                Atspi = atspi_module()
            except (ImportError, ValueError) as error:
                print(f"AT-SPI is unavailable ({error}); looking for the notice by X window title "
                      "only", flush=True)
        how = _dismiss(pid, owns, alive, Atspi)
    except Exception as error:
        print(f"Linux notice step failed: {error}", flush=True)
        write_diagnostics(Path(logs), Atspi, pid)
        raise
    print(f"First-launch notice closed with {NOTICE_OK!r} ({how})", flush=True)


def atspi_tour(Atspi, pid):
    """Look for the tour in the process's AT-SPI tree, as atspi_notice does for the notice.

    Returns (found, note, listed): found is None or (description, "Skip tour" button); listed
    is True when AT-SPI lists a window titled like the tour, False when it does not or AT-SPI is
    unavailable, and None when a query did not answer. The tour window is matched by its exact
    title, which GTK gives the window's accessible, and its button is searched inside the WebKit
    page it hosts."""
    if Atspi is None:
        return None, "AT-SPI is unavailable", False
    try:
        app = _application(Atspi, pid)
        if app is None:
            return None, f"process {pid} is not registered with AT-SPI", False
        tops = []
        for top in _children(app):
            name = top.get_name()
            tops.append(f"{top.get_role_name()} {name!r}")
            if name != TOUR_TITLE:
                continue
            buttons = _buttons(Atspi, top, TOUR_ATSPI_DEPTH, 3000)
            if TOUR_SKIP in buttons:
                return (f"{top.get_role_name()} {name!r}", buttons[TOUR_SKIP]), "listed", True
            # The window is up but its page has not exposed the button yet.
            return None, f"{tops[-1]} without {TOUR_SKIP!r} (buttons {sorted(buttons)!r})", True
        return None, f"no tour among the top-level accessibles {tops!r}", False
    except NoticeFailure as error:
        return None, str(error), None
    except Exception as error:  # GLib.Error while windows register or the bus is slow
        return None, f"AT-SPI did not answer: {error}", None


def _tour_gone(Atspi, pid, owns, alive, seconds, atspi_saw):
    """Wait until no tour X window and no tour AT-SPI frame remain. Returns (gone, remaining)."""
    deadline = time.monotonic() + seconds
    while True:
        alive()
        windows = x_titled_windows(TOUR_TITLE, owns)
        found, note, listed = atspi_tour(Atspi, pid)
        atspi_saw = atspi_saw or listed is True
        # If AT-SPI never listed the tour, a silent AT-SPI cannot be holding it either. Once AT-SPI
        # has listed it, only an answering query that no longer lists it proves the frame is gone.
        atspi_clear = listed is False or (listed is None and not atspi_saw)
        if not windows and atspi_clear:
            return True, ""
        if time.monotonic() >= deadline:
            remaining = []
            if windows:
                remaining.append(f"X window(s) {', '.join(windows)}")
            if listed:
                remaining.append(f"AT-SPI {found[0] if found is not None else note}")
            elif not atspi_clear:
                remaining.append(f"AT-SPI unknown ({note})")
            return False, "; ".join(remaining)
        time.sleep(0.5)


def dismiss_guided_tour(pid, owns, alive, Atspi=None, seconds=TOUR_SECONDS):
    """Wait for the automatic "Take the Tour" dialog, then close it with "Skip tour".

    Call it right after dismiss_linux_notice, in every session with a fresh profile: the tour
    opens only once the notice has closed and the document has been idle for 800 ms. Returns
    True when the tour was closed, False when it never appeared within seconds (printed, not a
    failure: a build without the automatic tour is still checked). Raises NoticeFailure if the
    tour appeared and did not close."""
    if Atspi is None:
        try:
            Atspi = atspi_module()
        except (ImportError, ValueError) as error:
            print(f"AT-SPI is unavailable ({error}); looking for the tour by X window title only",
                  flush=True)
    deadline = time.monotonic() + seconds
    present_since = None
    atspi_saw = False
    while True:
        alive()
        windows = x_titled_windows(TOUR_TITLE, owns)
        found, note, listed = atspi_tour(Atspi, pid)
        atspi_saw = atspi_saw or listed is True
        now = time.monotonic()
        if found is not None:
            break
        if windows or listed:
            # The page inside may take a moment to expose its button over AT-SPI. A listed tour
            # window is present even when neither its button nor an X window is reachable.
            present_since = now if present_since is None else present_since
            if now - present_since >= ATSPI_GRACE_SECONDS + 2 or now >= deadline:
                break
        elif present_since is not None:
            if listed is False:
                print("Automatic tour closed before its button or a fallback could be used",
                      flush=True)
                return True
            if now >= deadline:
                break
        elif now >= deadline:
            timing = ("in the immediate check" if seconds == 0 else
                      f"within {seconds} s of the notice closing")
            print(f"The automatic {TOUR_TITLE!r} dialog did not appear {timing} (no visible X "
                  f"window titled {TOUR_TITLE!r} on DISPLAY={_display()}; AT-SPI: {note}); "
                  "going on without it", flush=True)
            return False
        time.sleep(0.5)

    atspi_text = found[0] if found is not None else f"button not listed ({note})"
    print(f"Automatic tour {TOUR_TITLE!r} is up: X window(s) {', '.join(windows) or 'none'} on "
          f"DISPLAY={_display()}; AT-SPI {atspi_text}", flush=True)
    attempts = []
    if found is not None:
        print(f"Choosing {TOUR_SKIP!r} with AT-SPI's click action", flush=True)
        try:
            if not Atspi.Action.do_action(found[1], 0):
                print(f"The tour's {TOUR_SKIP!r} button refused its click action", flush=True)
        except Exception as error:  # GLib.Error: no reply in time
            print(f"The {TOUR_SKIP!r} click action did not reply ({error}); checking that the "
                  "tour closed", flush=True)
        attempts.append(f"AT-SPI click on {TOUR_SKIP!r}")
        gone, remaining = _tour_gone(Atspi, pid, owns, alive, CLICK_CLOSE_SECONDS, atspi_saw)
        if gone:
            print(f"Automatic tour closed with {attempts[-1]}", flush=True)
            return True
        print(f"The tour is still open {CLICK_CLOSE_SECONDS} s after the click ({remaining})",
              flush=True)
    for label, act, wait in (("Escape", press_escape, ESCAPE_CLOSE_SECONDS),
                             ("the close request (WM_DELETE_WINDOW)", request_close,
                              REQUEST_CLOSE_SECONDS)):
        windows = x_titled_windows(TOUR_TITLE, owns) or windows
        if not windows:
            break
        for window in windows:
            act(window, "tour")
        attempts.append(label)
        gone, remaining = _tour_gone(Atspi, pid, owns, alive, wait, atspi_saw)
        if gone:
            print(f"Automatic tour closed with {label}", flush=True)
            return True
        print(f"The tour is still open {wait} s after {label} ({remaining})", flush=True)
    gone, remaining = _tour_gone(Atspi, pid, owns, alive, 0, atspi_saw)
    if gone:
        how = f"with {attempts[-1]}, closed late" if attempts else "before a fallback could be used"
        print(f"Automatic tour closed {how}", flush=True)
        return True
    raise NoticeFailure(f"The {TOUR_TITLE!r} dialog did not close after "
                        f"{', then '.join(attempts) or 'no possible action'}: still present: "
                        f"{remaining or 'nothing reachable to act on'}")


def _atspi_tree(Atspi, pid):
    if Atspi is None:
        return "AT-SPI is unavailable in this harness.\n"
    lines = []
    deadline = time.monotonic() + 30
    try:
        desktop = Atspi.get_desktop(0)
        for app in _children(desktop):
            lines.append(f"application {app.get_name()!r} pid={app.get_process_id()}")
        app = _application(Atspi, pid)
    except Exception as error:
        return "\n".join(lines + [f"AT-SPI did not answer: {error}"]) + "\n"
    if app is None:
        return "\n".join(lines + [f"process {pid} is not registered with AT-SPI"]) + "\n"
    lines.append(f"--- ChemDraft (pid {pid}) to depth {DIAGNOSTIC_ATSPI_DEPTH} ---")
    stack = [(app, 0)]
    while stack:
        if time.monotonic() >= deadline or len(lines) >= 3000:
            lines.append("... stopped: 30 s or 3000 lines")
            break
        node, depth = stack.pop()
        try:
            states = node.get_state_set()
            flags = " ".join(name for name in ("showing", "visible", "active", "focused")
                             if states.contains(getattr(Atspi.StateType, name.upper())))
            lines.append(f"{'  ' * depth}{node.get_role_name()} {node.get_name()!r} "
                         f"children={node.get_child_count()} [{flags}]")
            if depth < DIAGNOSTIC_ATSPI_DEPTH:
                stack.extend(reversed([(child, depth + 1) for child in _children(node, 60)]))
        except Exception as error:
            lines.append(f"{'  ' * depth}<no answer: {error}>")
    return "\n".join(lines) + "\n"


def write_diagnostics(logs, Atspi, pid):
    """Record the X and AT-SPI state for a failed notice step; never raises."""
    try:
        logs.mkdir(parents=True, exist_ok=True)
        print(f"Writing Linux notice diagnostics for DISPLAY={_display()} to {logs}", flush=True)
        _, tree, error = _run("xwininfo", "-root", "-tree", timeout=15)
        (logs / "linux-notice-xwininfo-tree.txt").write_text(tree + error)

        _, found, error = _run("xdotool", "search", "--name", ".", timeout=10)
        rows, chemdraft = [], []
        for window in [item for item in found.split() if item.isdigit()][:500]:
            _, name, _ = _run("xdotool", "getwindowname", window)
            _, owner, _ = _run("xdotool", "getwindowpid", window)
            name, owner = name.strip(), owner.strip() or "?"
            rows.append(f"{window}\tpid={owner}\t{name!r}")
            if "chemdraft" in name.lower():
                _, info, _ = _run("xwininfo", "-id", window)
                fields = {key.strip(): value.strip() for key, _, value in
                          (line.partition(":") for line in info.splitlines()) if value}
                chemdraft.append(f"{window} {name!r} pid={owner} "
                                 f"map={fields.get('Map State', '?')} "
                                 f"at {fields.get('Absolute upper-left X', '?')},"
                                 f"{fields.get('Absolute upper-left Y', '?')} "
                                 f"size {fields.get('Width', '?')}x{fields.get('Height', '?')}")
        (logs / "linux-notice-x-windows.txt").write_text(
            "\n".join(rows) + ("\n" if rows else "") + error)

        (logs / "linux-notice-atspi.txt").write_text(_atspi_tree(Atspi, pid))

        capture = ["magick", "import"] if shutil.which("magick") else ["import"]
        screen = logs / "linux-notice-screen.png"
        status, out, error = _run(*capture, "-window", "root", str(screen), timeout=30)
        if status != 0:
            (logs / "linux-notice-screen.log").write_text(out + error)
        print(f"X windows named like ChemDraft on DISPLAY={_display()}: "
              f"{'; '.join(chemdraft) or 'none'}", flush=True)
        print("Linux notice diagnostics: linux-notice-xwininfo-tree.txt, "
              "linux-notice-x-windows.txt, linux-notice-atspi.txt, "
              f"{screen.name if status == 0 else 'linux-notice-screen.log (no screenshot)'}",
              flush=True)
    except Exception as error:  # diagnostics must never hide the real failure
        print(f"Could not write the Linux notice diagnostics: {error}", flush=True)
