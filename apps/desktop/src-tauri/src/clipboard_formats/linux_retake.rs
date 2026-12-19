//! Taking the clipboard back, once, from a clipboard manager that replaced a ChemDraft copy with
//! its own copy of the picture (GitHub #304).
//!
//! GPaste 51 saves every new picture it sees on the clipboard and then takes the clipboard over,
//! offering only its saved copy (`image/png`, `image/tiff`, `image/jpeg`, …). ChemDraft's own
//! `application/x-chemdraft-selection+json` is gone, so a paste gives a picture instead of the
//! structure. GPaste does nothing when the picture equals the last one it saved, so publishing the
//! same offer again, once, ends it with no fight.
//!
//! This module is the decision only: plain times, target names and a stored offer, no GTK. The
//! GTK side (`linux_clipboard.rs`) records each write, asks [`RetakeWatch::should_query`] on every
//! clipboard owner change, reads the new owner's targets asynchronously, and re-publishes whatever
//! [`RetakeWatch::offer_replaced`] hands back. It compiles on every host so the tests run anywhere.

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

/// How long after a ChemDraft copy a picture-only replacement is taken for a clipboard manager's.
/// GPaste replaced the offer in under 25 ms in the reporter's log.
pub(crate) const RETAKE_WINDOW: Duration = Duration::from_millis(500);

/// How long the offer is kept for a re-publish: the window, plus time for the asynchronous targets
/// reply to an owner change seen inside the window. After this the offer is dropped.
pub(crate) const KEEP_OFFER_FOR: Duration = Duration::from_millis(1000);
const _: () = assert!(KEEP_OFFER_FOR.as_millis() > RETAKE_WINDOW.as_millis());

/// One ChemDraft copy. A reply carrying an older copy's id is stale and changes nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct CopyId(u64);

struct WatchedCopy<T> {
    id: CopyId,
    written_at: Instant,
    /// The offer to publish again; taken by the one re-publish, or dropped when the time is up.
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
            .any(|kind| kind == CHEMDRAFT_SELECTION_TYPE)
        {
            return None;
        }
        self.next_id += 1;
        let id = CopyId(self.next_id);
        self.copy = Some(WatchedCopy {
            id,
            written_at: at,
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

    /// The clipboard owner changed at `changed_at`. Returns the copy whose replacement is worth
    /// reading the new owner's targets for, or `None` (no copy, already re-published, expired, or
    /// outside the window), so unrelated clipboard traffic costs no round trip.
    pub(crate) fn should_query(&self, changed_at: Instant) -> Option<CopyId> {
        let watched = self.copy.as_ref()?;
        (watched.offer.is_some()
            && changed_at.saturating_duration_since(watched.written_at) <= RETAKE_WINDOW)
            .then_some(watched.id)
    }

    /// The targets of the owner that replaced `copy` at `changed_at` arrived. `ours` says
    /// ChemDraft owns the clipboard (its own owner change, or it already took it back). Returns
    /// the offer to publish again, at most once per copy, only for a picture-only offer without
    /// [`CHEMDRAFT_SELECTION_TYPE`] seen inside the window.
    pub(crate) fn offer_replaced(
        &mut self,
        copy: CopyId,
        changed_at: Instant,
        ours: bool,
        targets: &[impl AsRef<str>],
    ) -> Option<T> {
        if ours || !is_picture_only_offer(targets) {
            return None;
        }
        let watched = self.copy.as_mut().filter(|watched| watched.id == copy)?;
        if changed_at.saturating_duration_since(watched.written_at) > RETAKE_WINDOW {
            return None;
        }
        watched.offer.take()
    }
}

/// Every content target is a picture, there is at least one, and ChemDraft's type is not there.
fn is_picture_only_offer(targets: &[impl AsRef<str>]) -> bool {
    let mut content = targets
        .iter()
        .map(AsRef::as_ref)
        .filter(|name| !BOOKKEEPING_TARGETS.contains(name))
        .peekable();
    content.peek().is_some()
        && content.all(|name| {
            name != CHEMDRAFT_SELECTION_TYPE
                && name
                    .get(..6)
                    .is_some_and(|prefix| prefix.eq_ignore_ascii_case("image/"))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    const CHEMDRAFT_WRITE: [&str; 3] = [CHEMDRAFT_SELECTION_TYPE, "image/png", "image/svg+xml"];

    /// The targets GPaste 51 offered after replacing a ChemDraft copy (GitHub #304).
    const GPASTE_PICTURE: [&str; 12] = [
        "TIMESTAMP",
        "TARGETS",
        "MULTIPLE",
        "SAVE_TARGETS",
        "image/png",
        "image/tiff",
        "image/jpeg",
        "image/avif",
        "image/bmp",
        "image/x-icon",
        "image/x-ico",
        "image/vnd.microsoft.icon",
    ];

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

    /// What the GTK side does for one owner change: ask, then judge the targets that arrive.
    fn replaced_by(
        watch: &mut RetakeWatch<&'static str>,
        changed_at: Instant,
        ours: bool,
        targets: &[&str],
    ) -> Option<&'static str> {
        let copy = watch.should_query(changed_at)?;
        watch.offer_replaced(copy, changed_at, ours, targets)
    }

    #[test]
    fn it_re_publishes_once_when_a_picture_only_offer_replaces_the_copy_within_the_window() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_PICTURE),
            Some("offer")
        );
    }

    #[test]
    fn it_never_re_publishes_twice_for_the_same_copy() {
        let t0 = Instant::now();
        let (mut watch, id) = copied(t0);
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_PICTURE).is_some());
        // GPaste, or another manager, replaces the re-published offer again inside the window.
        assert_eq!(watch.should_query(t0 + ms(60)), None);
        assert_eq!(
            watch.offer_replaced(id, t0 + ms(60), false, &GPASTE_PICTURE),
            None
        );
        assert_eq!(
            watch.offer_replaced(id, t0 + ms(80), false, &["image/png"]),
            None
        );
    }

    #[test]
    fn it_never_re_publishes_when_the_user_copies_something_else_in_another_app() {
        let t0 = Instant::now();
        for targets in [
            &["TARGETS", "UTF8_STRING", "text/plain", "STRING"][..],
            &["TARGETS", "text/html", "text/plain;charset=utf-8"][..],
            &["TARGETS", "image/png", "text/plain", "text/html"][..],
            &["TARGETS", "text/uri-list", "x-special/gnome-copied-files"][..],
            &["TARGETS", "image/png", "application/x-qt-image"][..],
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
    fn it_never_re_publishes_after_the_window() {
        let t0 = Instant::now();
        let (mut watch, id) = copied(t0);
        let late = t0 + RETAKE_WINDOW + ms(1);
        assert_eq!(watch.should_query(late), None);
        // A reply for an owner change seen too late is refused even if it is asked about.
        assert_eq!(watch.offer_replaced(id, late, false, &GPASTE_PICTURE), None);
        // The window's edge still counts.
        assert_eq!(
            replaced_by(&mut watch, t0 + RETAKE_WINDOW, false, &GPASTE_PICTURE),
            Some("offer")
        );
    }

    #[test]
    fn it_never_re_publishes_when_the_new_offer_carries_the_chemdraft_type() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        let targets = ["TARGETS", "image/png", CHEMDRAFT_SELECTION_TYPE];
        assert_eq!(replaced_by(&mut watch, t0 + ms(25), false, &targets), None);
        // The allowance is kept for a real picture-only replacement.
        assert!(replaced_by(&mut watch, t0 + ms(40), false, &GPASTE_PICTURE).is_some());
    }

    #[test]
    fn it_never_re_publishes_when_chemdrafts_write_lacked_the_chemdraft_type() {
        let t0 = Instant::now();
        let mut watch = RetakeWatch::new();
        assert_eq!(
            watch.record_copy(t0, ["image/png", "image/svg+xml"], "picture"),
            None
        );
        assert_eq!(watch.should_query(t0 + ms(25)), None);
        // It also drops the earlier copy's offer: that copy is no longer on the clipboard.
        let (mut watch, earlier) = copied(t0);
        watch.record_copy(t0 + ms(100), ["text/plain"], "text");
        assert_eq!(
            watch.offer_replaced(earlier, t0 + ms(110), false, &GPASTE_PICTURE),
            None
        );
    }

    #[test]
    fn a_new_copy_starts_a_fresh_window_and_a_fresh_retake() {
        let t0 = Instant::now();
        let (mut watch, first) = copied(t0);
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_PICTURE).is_some());
        let t1 = t0 + ms(2000);
        let second = watch
            .record_copy(t1, CHEMDRAFT_WRITE, "second offer")
            .unwrap();
        assert_ne!(first, second);
        assert_eq!(
            replaced_by(&mut watch, t1 + ms(25), false, &GPASTE_PICTURE),
            Some("second offer")
        );
        assert_eq!(
            replaced_by(&mut watch, t1 + ms(50), false, &GPASTE_PICTURE),
            None
        );
    }

    #[test]
    fn chemdrafts_own_owner_change_is_ignored() {
        let t0 = Instant::now();
        let (mut watch, _) = copied(t0);
        // ChemDraft's own write fires owner-change too; it is ours, whatever the targets say.
        assert_eq!(replaced_by(&mut watch, t0, true, &CHEMDRAFT_WRITE), None);
        assert_eq!(replaced_by(&mut watch, t0, true, &GPASTE_PICTURE), None);
        // And it uses up nothing: GPaste's replacement right after is still taken back.
        assert!(replaced_by(&mut watch, t0 + ms(25), false, &GPASTE_PICTURE).is_some());
    }

    #[test]
    fn a_reply_about_an_earlier_copy_is_ignored() {
        let t0 = Instant::now();
        let (mut watch, earlier) = copied(t0);
        watch
            .record_copy(t0 + ms(10), CHEMDRAFT_WRITE, "newer offer")
            .unwrap();
        assert_eq!(
            watch.offer_replaced(earlier, t0 + ms(20), false, &GPASTE_PICTURE),
            None
        );
        assert_eq!(
            replaced_by(&mut watch, t0 + ms(30), false, &GPASTE_PICTURE),
            Some("newer offer")
        );
    }

    #[test]
    fn bookkeeping_targets_and_case_do_not_change_what_counts_as_pictures_only() {
        assert!(is_picture_only_offer(&GPASTE_PICTURE));
        assert!(is_picture_only_offer(&[
            "IMAGE/PNG",
            "DELETE",
            "INSERT_PROPERTY"
        ]));
        assert!(!is_picture_only_offer(&BOOKKEEPING_TARGETS));
        assert!(!is_picture_only_offer(&["PIXMAP"]));
        assert!(!is_picture_only_offer(&["imag"]));
    }

    #[test]
    fn the_offer_is_dropped_when_its_time_is_up_or_a_new_copy_replaces_it() {
        let t0 = Instant::now();
        let offer = Rc::new(());
        let mut watch = RetakeWatch::new();
        let id = watch
            .record_copy(t0, CHEMDRAFT_WRITE, Rc::clone(&offer))
            .unwrap();
        assert_eq!(Rc::strong_count(&offer), 2);
        watch.expire(id);
        assert_eq!(Rc::strong_count(&offer), 1);
        assert_eq!(watch.should_query(t0 + ms(25)), None);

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
        assert_eq!(watch.should_query(t0 + ms(25)), Some(newer));

        watch.forget();
        assert_eq!(Rc::strong_count(&next), 1);
        assert_eq!(watch.should_query(t0 + ms(25)), None);
    }
}
