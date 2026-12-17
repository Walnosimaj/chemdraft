//! The Mac's operating system version, read locally for the one-time "ChemDraft 1.3 needs macOS 14"
//! notice (`src/macos14Notice.ts`). Nothing is sent anywhere. Other operating systems have no macOS
//! version, so the command answers `None` there.
use serde::Serialize;

/// The macOS version as `{ major, minor }`. Marketing numbers: 10.15, 11.0, 12.7, 13.6, 14.0, 15.1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct MacosProductVersion {
    pub major: u32,
    pub minor: u32,
}

/// Converts the raw `NSInteger` fields; a negative or oversized value is not a version.
#[cfg(any(target_os = "macos", test))]
fn version_from_raw(major: isize, minor: isize) -> Option<MacosProductVersion> {
    let major = u32::try_from(major).ok()?;
    let minor = u32::try_from(minor).ok()?;
    // macOS has never reported major 0; treat it as an unreadable answer.
    (major > 0).then_some(MacosProductVersion { major, minor })
}

#[cfg(target_os = "macos")]
fn read_version() -> Option<MacosProductVersion> {
    let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
    version_from_raw(version.majorVersion, version.minorVersion)
}

#[cfg(not(target_os = "macos"))]
fn read_version() -> Option<MacosProductVersion> {
    None
}

/// `None` on Windows and Linux, and when macOS gives an unreadable answer.
#[tauri::command]
pub fn macos_product_version() -> Option<MacosProductVersion> {
    read_version()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_versions_convert_and_bad_ones_are_unreadable() {
        assert_eq!(
            version_from_raw(13, 6),
            Some(MacosProductVersion {
                major: 13,
                minor: 6
            })
        );
        assert_eq!(
            version_from_raw(10, 15),
            Some(MacosProductVersion {
                major: 10,
                minor: 15
            })
        );
        assert_eq!(version_from_raw(0, 0), None);
        assert_eq!(version_from_raw(-1, 0), None);
        assert_eq!(version_from_raw(14, -1), None);
    }

    #[test]
    fn serializes_as_major_and_minor() {
        let json = serde_json::to_string(&MacosProductVersion {
            major: 14,
            minor: 2,
        })
        .unwrap();
        assert_eq!(json, r#"{"major":14,"minor":2}"#);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_reports_a_plausible_version() {
        let version = macos_product_version().expect("macOS version is readable");
        assert!(version.major >= 10);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn other_systems_have_no_macos_version() {
        assert_eq!(macos_product_version(), None);
    }
}
