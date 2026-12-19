//! Taking the clipboard back, once, from a clipboard manager that replaced a ChemDraft copy with
//! its own copy of the picture (GitHub #304).
//!
//! What GPaste 51 does comes from the #304 report and the GPaste 51 source as quoted there; it has
//! not been reproduced on our test VM. As reported: with picture support on, GPaste saves every
//! new picture it sees on the clipboard and then takes the clipboard over, offering only its saved
//! copy (`image/png`, `image/tiff`, … and gdk-pixbuf's ICO aliases `application/ico` and
//! `text/ico`). ChemDraft's own `application/x-chemdraft-selection+json` is gone, so a paste gives
//! a picture instead of the structure. GPaste does nothing when the picture equals the last one it
//! saved, so publishing the same offer again, once, ends it with no fight.
//!
//! Qt-based managers (Klipper) are out of scope: they keep every format of the copy, so our type
//! survives and nothing here fires for them.
//!
//! This module is the decision only: plain times, target names and a stored offer, no GTK. The
//! GTK side (`linux_clipboard.rs`) records each write, reports every clipboard owner change to
//! [`RetakeWatch::owner_changed`] with the moment its signal fired, reads the new owner's targets
//! asynchronously, and re-publishes whatever [`RetakeWatch::offer_replaced`] hands back. It
//! compiles on every host so the tests run anywhere.

use std::time::{Duration, Instant};

/// ChemDraft's own clipboard type: its presence means the editable structure is on offer.
pub(crate) const CHEMDRAFT_SELECTION_TYPE: &str = "application/x-chemdraft-selection+json";

/// X11 bookkeeping targets; never content, so they never make an offer "not only pictures".
pub(crate) const BOOKKEEPING_TARGETS: [&str; 6] = [
    "TARGETS",
    "TIMESTAMP",
    "MULTIPLE",
    "SAVE_TARGETS",
    "DELETE",
    "INSERT_PROPERTY",
];

/// The exact non-`image/` names gdk-pixbuf's ICO loader registers. A picture manager built on
/// gdk-pixbuf (GPaste) advertises them beside its `image/*` types; nothing else outside `image/`
/// counts as a picture.
const PICTURE_ALIASES: [&str; 2] = ["application/ico", "text/ico"];

/// How long after a ChemDraft copy an owner change to a picture-only offer is taken for a
/// clipboard manager's. Judged from the moment the owner-change signal fired, never from when the
/// targets reply is handled. GPaste replaced the offer in under 25 ms in the reporter's log.
pub(crate) const RETAKE_WINDOW: Duration = Duration::from_millis(500);

/// The latest, after the copy, that a re-publish may happen. The targets reply is asynchronous;
/// this bounds how late it may be acted on, so a slow reply cannot push a retake past ~500 ms
/// after the copy, while a short stall between the owner change and its reply still retakes.
pub(crate) const RETAKE_DEADLINE: Duration = Duration::from_millis(600);
const _: () = assert!(RETAKE_DEADLINE.as_millis() >= RETAKE_WINDOW.as_millis());

/// How long the offer's bytes are kept after the copy; then they are dropped. Past the deadline
/// they could no longer be re-published anyway.
pub(crate) const KEEP_OFFER_FOR: Duration = Duration::from_millis(1000);
const _: () = assert!(KEEP_OFFER_FOR.as_millis() >= RETAKE_DEADLINE.as_millis());

/// At most this many target names go into the one log line about a retake.
const LOGGED_TARGETS: usize = 20;
/// Each logged target name is cut to this many characters.
const LOGGED_NAME_CHARS: usize = 64;

/// One ChemDraft copy. A reply carrying an older copy's id is stale and changes nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct CopyId(u64);

/// One owner change worth reading the new owner's targets for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct OwnerChangeQuery {
    copy: CopyId,
    /// Which owner change of this copy it is; a later one makes this query's reply stale.
    change: u64,
    /// When the owner-change signal fired.
    changed_at: Instant,
}

/// The offer to publish again, and how long after the copy the owner change was.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Retake<T> {
    pub(crate) offer: T,
    pub(crate) replaced_after: Duration,
}

struct WatchedCopy<T> {
    id: CopyId,
    written_at: Instant,
    /// Owner changes seen since the copy, ChemDraft's own included.
    changes: u64,
    /// The offer to publish again; taken by the one re-publish (whether or not publishing
    /// succeeds), or dropped when the time is up.
    offer: Option<T>,
}

/// The retake state for one clipboard. `T` is the offer the GTK side publishes again.
pub(crate) struct RetakeWatch<T> {
    copy: Option<WatchedCopy<T>>,
    next_id: u64,
}

impl<T> RetakeWatch<T> {
    pub(crate) const fn new() -> Self {
        Self {
            copy: None,
            next_id: 0,
        }
    }

    /// ChemDraft wrote a copy at `at` advertising `written_types`. Replaces any earlier copy,
    /// dropping its offer. Returns the copy to watch, or `None` when the write did not carry
    /// [`CHEMDRAFT_SELECTION_TYPE`] (a picture-only copy of ours is nothing to defend).
    pub(crate) fn record_copy<'a>(
        &mut self,
        at: Instant,
        written_types: impl IntoIterator<Item = &'a str>,
        offer: T,
    ) -> Option<CopyId> {
        self.copy = None;
        if !written_types
            .into_iter()
            .any(|kind| kind.eq_ignore_ascii_case(CHEMDRAFT_SELECTION_TYPE))
        {
            return None;
        }
        self.next_id += 1;
        let id = CopyId(self.next_id);
        self.copy = Some(WatchedCopy {
            id,
            written_at: at,
            changes: 0,
            offer: Some(offer),
        });
        Some(id)
    }

    /// ChemDraft's write failed or was superseded outside this watch: nothing is defended.
    pub(crate) fn forget(&mut self) {
        self.copy = None;
    }

    /// The copy's time is up: drop its offer. A newer copy is left alone.
    pub(crate) fn expire(&mut self, copy: CopyId) {
        if let Some(watched) = self.copy.as_mut().filter(|watched| watched.id == copy) {
            watched.offer = None;
        }
    }

    /// The clipboard owner changed; its signal fired at `changed_at`. Counts the change (so a
    /// reply about an earlier change goes stale) and returns the query to send for the new owner's
    /// targets, or `None` (no copy, already re-published, expired, or outside the window), so
    /// unrelated clipboard traffic costs no round trip.
    pub(crate) fn owner_changed(&mut self, changed_at: Instant) -> Option<OwnerChangeQuery> {
        let watched = self.copy.as_mut()?;
        watched.changes += 1;
        (watched.offer.is_some()
            && changed_at.saturating_duration_since(watched.written_at) <= RETAKE_WINDOW)
            .then_some(OwnerChangeQuery {
                copy: watched.id,
                change: watched.changes,
                changed_at,
            })
    }

    /// The targets of the owner behind `query` arrived at `replied_at`. `ours` says ChemDraft owns
    /// the clipboard now (its own owner change, or it already took it back). Returns the offer to
    /// publish again, at most once per copy, only when all of these hold:
    ///
    /// - the targets are a picture-only offer without [`CHEMDRAFT_SELECTION_TYPE`];
    /// - the owner change was inside [`RETAKE_WINDOW`] of the copy (checked when it was queried);
    /// - no later owner change was seen (the user may have copied something else since);
    /// - the reply came within [`RETAKE_DEADLINE`] of the copy.
    ///
    /// The offer is taken when it is handed back: if publishing it fails, it is not retried.
    pub(crate) fn offer_replaced(
        &mut self,
        query: OwnerChangeQuery,
        replied_at: Instant,
        ours: bool,
        targets: &[impl AsRef<str>],
    ) -> Option<Retake<T>> {
        if ours || !is_picture_only_offer(targets) {
            return None;
        }
        let watched = self
            .copy
            .as_mut()
            .filter(|watched| watched.id == query.copy && watched.changes == query.change)?;
        let replaced_after = query
            .changed_at
            .saturating_duration_since(watched.written_at);
        if replaced_after > RETAKE_WINDOW
            || replied_at.saturating_duration_since(watched.written_at) > RETAKE_DEADLINE
        {
            return None;
        }
        let offer = watched.offer.take()?;
        Some(Retake {
            offer,
            replaced_after,
        })
    }
}

/// The offer is pictures only: ChemDraft's type is not there, there is at least one `image/*`
/// type, and every other content target is `image/*` or one of gdk-pixbuf's exact ICO aliases
/// ([`PICTURE_ALIASES`]). Any other `text/*` or `application/*` (or anything else) means the user
/// copied something that is not just a picture. Names compare case-insensitively.
fn is_picture_only_offer(targets: &[impl AsRef<str>]) -> bool {
    let mut has_image = false;
    for name in targets
        .iter()
        .map(AsRef::as_ref)
        .filter(|name| !BOOKKEEPING_TARGETS.contains(name))
    {
        if name.eq_ignore_ascii_case(CHEMDRAFT_SELECTION_TYPE) {
            return false;
        }
        if is_image_type(name) {
            has_image = true;
        } else if !PICTURE_ALIASES
            .iter()
            .any(|alias| alias.eq_ignore_ascii_case(name))
        {
            return false;
        }
    }
    has_image
}

fn is_image_type(name: &str) -> bool {
    name.len() > 6
        && name
            .get(..6)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("image/"))
}

/// The foreign targets for one stderr line: Debug-escaped (quotes, control characters), at most
/// [`LOGGED_TARGETS`] names of at most [`LOGGED_NAME_CHARS`] characters each, and a count of the
/// rest. Target names come from another application and are not trusted.
pub(crate) fn describe_targets(targets: &[impl AsRef<str>]) -> String {
    let mut shown = targets
        .iter()
        .take(LOGGED_TARGETS)
        .map(|name| {
            let name = name.as_ref();
            match name.char_indices().nth(LOGGED_NAME_CHARS) {
                Some((end, _)) => format!("{:?}…", &name[..end]),
                None => format!("{name:?}"),
            }
        })
        .collect::<Vec<_>>()
        .join(", ");
    if targets.len() > LOGGED_TARGETS {
        shown.push_str(&format!(", … {} more", targets.len() - LOGGED_TARGETS));
    }
    format!("[{shown}]")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    const CHEMDRAFT_WRITE: [&str; 3] = [CHEMDRAFT_SELECTION_TYPE, "image/png", "image/svg+xml"];

    /// Exactly what GPaste 51 advertised after replacing a ChemDraft copy on the reporter's KDE
    /// Wayland desktop (`wl-paste --list-types`, GitHub #304), in order.
    const GPASTE_51_TARGETS: [&str; 16] = [
        "image/png",
        "image/tiff",
        "image/jpeg",
        "image/avif",
        "image/bmp",
        "image/x-bmp",
        "image/x-MS-bmp",
        "image/x-icon",
        "image/x-ico",
        "image/x-win-bitmap",
        "image/vnd.microsoft.icon",
        "application/ico",
        "image/ico",
        "image/icon",
        "text/ico",
        "image/webp",
    ];

    /// The same offer read through XWayland: GTK's TARGETS reply adds the X11 bookkeeping targets.
    fn gpaste_51_via_xwayland() -> Vec<&'static str> {
        let mut targets = vec!["TIMESTAMP", "TARGETS", "MULTIPLE", "SAVE_TARGETS"];
        targets.extend(GPASTE_51_TARGETS);
        targets
    }

    fn ms(count: u64) -> Duration {
        Duration::from_millis(count)
    }

    fn copied(at: Instant) -> (RetakeWatch<&'static str>, CopyId) {
        let mut watch = RetakeWatch::new();
        let id = watch
            .record_copy(at, CHEMDRAFT_WRITE, "offer")
            .expect("a write with the ChemDraft type is watched");
        (watch, id)
    }

    /// What the GTK side does for one owner change whose targets reply comes back at once.
    fn replaced_by(
        watch: &mut RetakeWatch<&'static str>,
        changed_at: Instant,
        ours: bool,
        targets: &[&str],
    ) -> Option<&'static str> {
        let query = watch.owner_changed(changed_at)?;
        watch
            .offer_replaced(query, changed_at, ours, targets)
            .map(|retake| retake.offer)
    }

    #[test]
    fn linux_retake_the_reported_gpaste_51_offer_is_taken_back_once() {
        let t0 = Instant::now();
        let (mut watch, id) = copied(t0);
        let query = watch.owner_changed(t0 + ms(25)).unwrap();
        assert_eq!(
            watch.offer_replaced(query, t0 + ms(30), false, &GPASTE_51_TARGETS),
            Some(Retake {
                offer: "offer",
                replaced_after: ms(25)
            })
        );
        assert_eq!(query.copy, id);
        // GPaste, or another manager, replaces the re-published offer again inside the window.
        assert_eq!(watch.owner_changed(t0 + ms(60)), None);
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(80), false, &GPASTE_51_TARGETS),
            None
        );
    }

    #[test]
    fn linux_retake_the_reported_gpaste_51_offer_read_through_xwayland_is_taken_back() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(25), false, &gpaste_51_via_xwayland()),
            Some("offer")
        );
    }

    #[test]
    fn linux_retake_never_when_the_user_copies_something_else_in_another_app() {
        let t0 = Instant::now();
        for targets in [
            &["text/plain", "image/png"][..],
            &["text/uri-list", "image/png"][..],
            &["text/html"][..],
            &["application/x-qt-image", "image/png"][..],
            &["TARGETS", "UTF8_STRING", "text/plain", "STRING"][..],
            &["TARGETS", "text/html", "text/plain;charset=utf-8"][..],
            &["TARGETS", "image/png", "text/plain", "text/html"][..],
            &["TARGETS", "text/uri-list", "x-special/gnome-copied-files"][..],
            &["image/png", "application/octet-stream"][..],
            &["image/png", "text/ico", "text/plain"][..],
            &["image/png", "UTF8_STRING"][..],
            // The ICO aliases alone are not a picture offer.
            &["application/ico", "text/ico"][..],
            &["TARGETS", "TIMESTAMP"][..],
            &[][..],
        ] {
            let (mut watch, _) = copied(t0);
            assert_eq!(
                replaced_by(&mut watch, t0 + ms(25), false, targets),
                None,
                "{targets:?}"
            );
        }
    }

    #[test]
    fn linux_retake_window_is_judged_from_the_owner_change_not_the_reply() {
        let t0 = Instant::now();
        // The main thread stalled between the owner change at 25 ms and its reply at 580 ms: the
        // change was inside the window and the reply inside the deadline, so it still retakes.
        let (mut watch, _) = copied(t0);
        let query = watch.owner_changed(t0 + ms(25)).unwrap();
        let retake = watch
            .offer_replaced(query, t0 + ms(580), false, &GPASTE_51_TARGETS)
            .unwrap();
        assert_eq!(retake.replaced_after, ms(25));

        // The window's edge still counts; one past it is never queried.
        let (mut watch, _) = copied(t0);
        assert_eq!(watch.owner_changed(t0 + RETAKE_WINDOW + ms(1)), None);
        assert_eq!(
            replaced_by(&mut watch, t0 + RETAKE_WINDOW, false, &GPASTE_51_TARGETS),
            Some("offer")
        );
    }

    #[test]
    fn linux_retake_a_late_reply_cannot_push_the_retake_past_the_deadline() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        let query = watch.owner_changed(t0 + ms(25)).unwrap();
        assert_eq!(
            watch.offer_replaced(
                query,
                t0 + RETAKE_DEADLINE + ms(1),
                false,
                &GPASTE_51_TARGETS
            ),
            None
        );
        // At the deadline itself it is still acted on.
        let (mut watch, _) = copied(t0);
        let query = watch.owner_changed(t0 + ms(25)).unwrap();
        assert!(watch
            .offer_replaced(query, t0 + RETAKE_DEADLINE, false, &GPASTE_51_TARGETS)
            .is_some());
    }

    #[test]
    fn linux_retake_a_reply_followed_by_another_owner_change_is_stale() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        let gpaste = watch.owner_changed(t0 + ms(25)).unwrap();
        // The user copied text in another app before GPaste's reply was handled.
        let text = watch.owner_changed(t0 + ms(40)).unwrap();
        assert_eq!(
            watch.offer_replaced(gpaste, t0 + ms(45), false, &GPASTE_51_TARGETS),
            None
        );
        assert_eq!(
            watch.offer_replaced(text, t0 + ms(50), false, &["text/plain", "UTF8_STRING"]),
            None
        );
        // A later picture-only owner change, judged on its own, is still taken back.
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(70), false, &GPASTE_51_TARGETS),
            Some("offer")
        );
    }

    #[test]
    fn linux_retake_a_failed_retake_is_not_retried() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        // The offer is handed back; the GTK side's publish then fails (X11 rejected the
        // timestamp). It logs once; nothing here gives the offer back.
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_51_TARGETS).is_some());
        // GPaste's next owner change inside the window finds nothing to retake.
        assert_eq!(watch.owner_changed(t0 + ms(40)), None);
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(60), false, &GPASTE_51_TARGETS),
            None
        );
    }

    #[test]
    fn linux_retake_never_when_the_new_offer_carries_the_chemdraft_type() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        for targets in [
            &["TARGETS", "image/png", CHEMDRAFT_SELECTION_TYPE][..],
            &["image/png", "APPLICATION/X-CHEMDRAFT-SELECTION+JSON"][..],
        ] {
            assert_eq!(replaced_by(&mut watch, t0 + ms(25), false, targets), None);
        }
        // The allowance is kept for a real picture-only replacement.
        assert!(replaced_by(&mut watch, t0 + ms(40), false, &GPASTE_51_TARGETS).is_some());
    }

    #[test]
    fn linux_retake_never_when_chemdrafts_write_lacked_the_chemdraft_type() {
        let t0 = Instant::now();
        let mut watch = RetakeWatch::new();
        assert_eq!(
            watch.record_copy(t0, ["image/png", "image/svg+xml"], "picture"),
            None
        );
        assert_eq!(watch.owner_changed(t0 + ms(25)), None);
        // It also drops the earlier copy's offer: that copy is no longer on the clipboard.
        let (mut watch, _) = copied(t0);
        let earlier = watch.owner_changed(t0 + ms(5)).unwrap();
        watch.record_copy(t0 + ms(100), ["text/plain"], "text");
        assert_eq!(
            watch.offer_replaced(earlier, t0 + ms(110), false, &GPASTE_51_TARGETS),
            None
        );
    }

    #[test]
    fn linux_retake_a_new_copy_starts_a_fresh_window_and_a_fresh_retake() {
        let t0 = Instant::now();
        let (mut watch, first) = copied(t0);
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_51_TARGETS).is_some());
        let t1 = t0 + ms(2000);
        let second = watch
            .record_copy(t1, CHEMDRAFT_WRITE, "second offer")
            .unwrap();
        assert_ne!(first, second);
        assert_eq!(
            replaced_by(&mut watch, t1 + ms(25), false, &GPASTE_51_TARGETS),
            Some("second offer")
        );
        assert_eq!(
            replaced_by(&mut watch, t1 + ms(50), false, &GPASTE_51_TARGETS),
            None
        );
    }

    #[test]
    fn linux_retake_chemdrafts_own_owner_change_is_ignored() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        // ChemDraft's own write fires owner-change too; it is ours, whatever the targets say.
        assert_eq!(replaced_by(&mut watch, t0, true, &CHEMDRAFT_WRITE), None);
        assert_eq!(replaced_by(&mut watch, t0, true, &GPASTE_51_TARGETS), None);
        // And it uses up nothing: GPaste's replacement right after is still taken back.
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_51_TARGETS).is_some());
    }

    #[test]
    fn linux_retake_a_reply_about_an_earlier_copy_is_ignored() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        let earlier = watch.owner_changed(t0 + ms(5)).unwrap();
        watch
            .record_copy(t0 + ms(10), CHEMDRAFT_WRITE, "newer offer")
            .unwrap();
        assert_eq!(
            watch.offer_replaced(earlier, t0 + ms(20), false, &GPASTE_51_TARGETS),
            None
        );
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(30), false, &GPASTE_51_TARGETS),
            Some("newer offer")
        );
    }

    #[test]
    fn linux_retake_bookkeeping_targets_aliases_and_case_in_the_picture_only_rule() {
        assert!(is_picture_only_offer(&GPASTE_51_TARGETS));
        assert!(is_picture_only_offer(&gpaste_51_via_xwayland()));
        assert!(is_picture_only_offer(&[
            "IMAGE/PNG",
            "Application/ICO",
            "TEXT/ICO",
            "DELETE",
            "INSERT_PROPERTY"
        ]));
        assert!(!is_picture_only_offer(&BOOKKEEPING_TARGETS));
        assert!(!is_picture_only_offer(&["PIXMAP"]));
        assert!(!is_picture_only_offer(&["imag"]));
        assert!(!is_picture_only_offer(&["image/"]));
        // Only the exact aliases: a near miss is not a picture.
        assert!(!is_picture_only_offer(&["image/png", "text/icon"]));
        assert!(!is_picture_only_offer(&["image/png", "application/x-ico"]));
        // Bookkeeping names are exact X11 atoms.
        assert!(!is_picture_only_offer(&["image/png", "targets"]));
    }

    #[test]
    fn linux_retake_the_offer_is_dropped_when_its_time_is_up_or_a_new_copy_replaces_it() {
        let t0 = Instant::now();
        let offer = Rc::new(());
        let mut watch = RetakeWatch::new();
        let id = watch
            .record_copy(t0, CHEMDRAFT_WRITE, Rc::clone(&offer))
            .unwrap();
        assert_eq!(Rc::strong_count(&offer), 2);
        watch.expire(id);
        assert_eq!(Rc::strong_count(&offer), 1);
        assert_eq!(watch.owner_changed(t0 + ms(25)), None);

        let id = watch
            .record_copy(t0, CHEMDRAFT_WRITE, Rc::clone(&offer))
            .unwrap();
        let next = Rc::new(());
        let newer = watch
            .record_copy(t0 + ms(5), CHEMDRAFT_WRITE, Rc::clone(&next))
            .unwrap();
        assert_eq!(Rc::strong_count(&offer), 1);
        // Expiring the replaced copy leaves the newer one alone.
        watch.expire(id);
        assert_eq!(Rc::strong_count(&next), 2);
        assert_eq!(
            watch.owner_changed(t0 + ms(25)).map(|q| q.copy),
            Some(newer)
        );

        watch.forget();
        assert_eq!(Rc::strong_count(&next), 1);
        assert_eq!(watch.owner_changed(t0 + ms(25)), None);
    }

    #[test]
    fn linux_retake_the_log_line_escapes_and_bounds_foreign_target_names() {
        assert_eq!(
            describe_targets(&["image/png", "text/ico"]),
            r#"["image/png", "text/ico"]"#
        );
        // Quotes, newlines and escape sequences cannot forge or break the line.
        let hostile = describe_targets(&["a\"b\nc\u{1b}[31m"]);
        assert_eq!(hostile, r#"["a\"b\nc\u{1b}[31m"]"#);
        assert!(!hostile.contains('\n') && !hostile.contains('\u{1b}'));
        // At most 20 names, each cut at 64 characters (on a character boundary).
        let long = "é".repeat(100);
        let many = vec![long.as_str(); 25];
        let line = describe_targets(&many);
        assert!(line.ends_with(", … 5 more]"), "{line}");
        assert_eq!(line.matches('…').count(), 21);
        assert_eq!(line.matches(&"é".repeat(64)).count(), 20);
        assert!(!line.contains(&"é".repeat(65)));
        assert_eq!(describe_targets(&[] as &[&str]), "[]");
    }
}
