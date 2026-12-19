//! The install receipt, `install.json`, and its schema versions.
//!
//! | Version | Written by | Keys |
//! | --- | --- | --- |
//! | 1 | installs before the hash-locked requirements (6635f42) | [`LegacyReceiptV1`]: constraints (`torchConstraint` …), no `receiptVersion` |
//! | 2 | 6635f42 onward | [`InstallReceipt`]: exact versions and the lock's SHA-256; `receiptVersion` from this change on |
//!
//! A version-2 receipt written by 6635f42 itself carries no `receiptVersion`; it is recognized by its
//! `requirementsSha256`. A version-1 receipt is never rejected as malformed: `ocsr_engine_status`
//! checks the engine it describes against the current pins and, if it matches, rewrites the receipt
//! in place (`upgrade.rs`).

use std::fmt;
use std::fs;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use super::pins::{self, ModelArtifact};
use super::platform::{EnginePlatform, EngineTarget};
use super::requirements::RequirementsProfile;
use super::InstallError;

pub const CURRENT_RECEIPT_VERSION: u32 = 2;
pub const LEGACY_RECEIPT_VERSION: u32 = 1;

fn current_receipt_version() -> u32 {
    CURRENT_RECEIPT_VERSION
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallReceipt {
    #[serde(default = "current_receipt_version")]
    pub receipt_version: u32,
    pub uv_version: String,
    pub uv_asset: String,
    pub uv_sha256: String,
    pub python_version: String,
    pub requirements_sha256: String,
    pub torch_version: String,
    pub torchvision_version: String,
    pub numpy_version: String,
    // Only the Intel profile records these fields. Omit them on the original profiles to keep
    // fresh installs and in-place upgrades byte-compatible with earlier version-2 receipts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rdkit_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opencv_python_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opencv_python_headless_version: Option<String>,
    pub molscribe_commit: String,
    pub molscribe_source_url: String,
    pub molscribe_source_sha256: String,
    pub model_revision: String,
    pub model_url: String,
    pub model_sha256: String,
    pub model_bytes: u64,
    pub installed_at: String,
    pub disk_bytes: u64,
    /// Present when an older receipt was rewritten after its engine was checked against these
    /// pins, rather than written by a fresh install.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upgraded_in_place: Option<InPlaceUpgrade>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InPlaceUpgrade {
    pub from_receipt_version: u32,
    pub upgraded_at: String,
}

impl InstallReceipt {
    /// The receipt a fresh install writes: today's pins and the model installs download.
    pub fn pinned(platform: &dyn EnginePlatform, disk_bytes: u64) -> Self {
        Self::recording(platform, disk_bytes, &pins::MODEL)
    }

    /// Today's pins with `model`, the accepted artifact the engine actually holds.
    pub fn recording(
        platform: &dyn EnginePlatform,
        disk_bytes: u64,
        model: &'static ModelArtifact,
    ) -> Self {
        let profile = RequirementsProfile::for_target(platform.target());
        let intel = platform.target() == EngineTarget::MacosX86_64;
        Self {
            receipt_version: CURRENT_RECEIPT_VERSION,
            uv_version: pins::UV_VERSION.to_string(),
            uv_asset: platform.uv_asset().to_string(),
            uv_sha256: platform.uv_sha256().to_string(),
            python_version: pins::PYTHON_VERSION.to_string(),
            requirements_sha256: profile.sha256.to_string(),
            torch_version: profile.torch.to_string(),
            torchvision_version: profile.torchvision.to_string(),
            numpy_version: profile.numpy.to_string(),
            rdkit_version: intel.then(|| profile.rdkit.to_string()),
            opencv_python_version: intel.then(|| profile.opencv_python.to_string()),
            opencv_python_headless_version: intel
                .then(|| profile.opencv_python_headless.to_string()),
            molscribe_commit: pins::MOLSCRIBE_COMMIT.to_string(),
            molscribe_source_url: pins::MOLSCRIBE_SOURCE_URL.to_string(),
            molscribe_source_sha256: pins::MOLSCRIBE_SOURCE_SHA256.to_string(),
            model_revision: model.revision.to_string(),
            model_url: model.url.to_string(),
            model_sha256: model.sha256.to_string(),
            model_bytes: model.bytes,
            installed_at: Utc::now().to_rfc3339(),
            disk_bytes,
            upgraded_in_place: None,
        }
    }

    pub fn matches_pins(&self, platform: &dyn EnginePlatform) -> bool {
        let profile = RequirementsProfile::for_target(platform.target());
        let intel = platform.target() == EngineTarget::MacosX86_64;
        self.receipt_version == CURRENT_RECEIPT_VERSION
            && self.uv_version == pins::UV_VERSION
            && self.uv_asset == platform.uv_asset()
            && self.uv_sha256 == platform.uv_sha256()
            && self.python_version == pins::PYTHON_VERSION
            && self.requirements_sha256 == profile.sha256
            && self.torch_version == profile.torch
            && self.torchvision_version == profile.torchvision
            && self.numpy_version == profile.numpy
            && self.rdkit_version.as_deref() == intel.then_some(profile.rdkit)
            && self.opencv_python_version.as_deref() == intel.then_some(profile.opencv_python)
            && self.opencv_python_headless_version.as_deref()
                == intel.then_some(profile.opencv_python_headless)
            && self.molscribe_commit == pins::MOLSCRIBE_COMMIT
            && self.molscribe_source_url == pins::MOLSCRIBE_SOURCE_URL
            && self.molscribe_source_sha256 == pins::MOLSCRIBE_SOURCE_SHA256
            && self.model_artifact().is_some()
    }

    /// The accepted model this receipt names, if its four model fields are exactly one accepted
    /// artifact's. Paths and sizes come from the returned artifact, never from the receipt.
    pub fn model_artifact(&self) -> Option<&'static ModelArtifact> {
        pins::accepted_model(
            &self.model_revision,
            &self.model_url,
            &self.model_sha256,
            self.model_bytes,
        )
    }
}

/// The receipt installs wrote before the Python packages were hash-locked: range constraints
/// instead of exact versions, and no record of the requirements file.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LegacyReceiptV1 {
    pub uv_version: String,
    pub uv_asset: String,
    pub uv_sha256: String,
    pub python_version: String,
    pub torch_constraint: String,
    pub torchvision_constraint: String,
    pub numpy_constraint: String,
    pub molscribe_commit: String,
    pub molscribe_source_url: String,
    pub model_revision: String,
    pub model_url: String,
    pub model_sha256: String,
    pub model_bytes: u64,
    pub installed_at: String,
    pub disk_bytes: u64,
}

impl LegacyReceiptV1 {
    /// Every recorded pin that the current pins do not name identically. The constraints are not
    /// compared: the upgrade checks the exact versions actually installed instead. The model fields
    /// are reported as one key, `model`, when they do not name one accepted artifact as a whole.
    pub fn pin_mismatches(&self, platform: &dyn EnginePlatform) -> Vec<&'static str> {
        [
            ("uvVersion", self.uv_version == pins::UV_VERSION),
            ("uvAsset", self.uv_asset == platform.uv_asset()),
            ("uvSha256", self.uv_sha256 == platform.uv_sha256()),
            ("pythonVersion", self.python_version == pins::PYTHON_VERSION),
            (
                "molscribeCommit",
                self.molscribe_commit == pins::MOLSCRIBE_COMMIT,
            ),
            (
                "molscribeSourceUrl",
                self.molscribe_source_url == pins::MOLSCRIBE_SOURCE_URL,
            ),
            // The model fields are one group: together they must name one accepted artifact.
            ("model", self.model_artifact().is_some()),
        ]
        .into_iter()
        .filter_map(|(key, matches)| (!matches).then_some(key))
        .collect()
    }

    /// The accepted model this receipt names (see [`InstallReceipt::model_artifact`]).
    pub fn model_artifact(&self) -> Option<&'static ModelArtifact> {
        pins::accepted_model(
            &self.model_revision,
            &self.model_url,
            &self.model_sha256,
            self.model_bytes,
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReceiptRead {
    Current(InstallReceipt),
    Legacy(LegacyReceiptV1),
}

/// Why a receipt could not be used. `Display` is the technical detail for the log; the UI gets
/// [`ReceiptError::plain_message`] and never a parser message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReceiptError {
    Unreadable(String),
    Malformed(String),
    NewerVersion(u32),
}

impl ReceiptError {
    pub fn plain_message(&self) -> &'static str {
        match self {
            Self::Unreadable(_) | Self::Malformed(_) => {
                "The recognition engine’s installation record is damaged. Install the engine again."
            }
            Self::NewerVersion(_) => {
                "The recognition engine was installed by a newer version of ChemDraft. Update \
                 ChemDraft, or install the engine again."
            }
        }
    }
}

impl fmt::Display for ReceiptError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable(detail) => write!(formatter, "install receipt unreadable: {detail}"),
            Self::Malformed(detail) => write!(formatter, "install receipt malformed: {detail}"),
            Self::NewerVersion(version) => write!(
                formatter,
                "install receipt version {version} is newer than this build's {CURRENT_RECEIPT_VERSION}"
            ),
        }
    }
}

pub fn read_receipt(path: &Path) -> Result<ReceiptRead, ReceiptError> {
    let text =
        fs::read_to_string(path).map_err(|error| ReceiptError::Unreadable(error.to_string()))?;
    parse_receipt(&text)
}

/// A receipt only if it is the current version; a legacy one needs the upgrade check first.
pub fn read_current_receipt(path: &Path) -> Option<InstallReceipt> {
    match read_receipt(path) {
        Ok(ReceiptRead::Current(receipt)) => Some(receipt),
        _ => None,
    }
}

pub fn parse_receipt(text: &str) -> Result<ReceiptRead, ReceiptError> {
    let malformed = |error: serde_json::Error| ReceiptError::Malformed(error.to_string());
    let mut value: serde_json::Value = serde_json::from_str(text).map_err(malformed)?;
    // 6635f42 wrote the version-2 shape before receipts carried their version.
    let version = crate::local_engine::receipt::receipt_version(
        &value,
        LEGACY_RECEIPT_VERSION,
        CURRENT_RECEIPT_VERSION,
        "requirementsSha256",
    )
    .map_err(ReceiptError::Malformed)?;
    match version {
        LEGACY_RECEIPT_VERSION => serde_json::from_value(value)
            .map(ReceiptRead::Legacy)
            .map_err(malformed),
        CURRENT_RECEIPT_VERSION => {
            value
                .as_object_mut()
                .expect("version dispatch checked object")
                .insert(
                    "receiptVersion".to_string(),
                    serde_json::Value::from(CURRENT_RECEIPT_VERSION),
                );
            serde_json::from_value(value)
                .map(ReceiptRead::Current)
                .map_err(malformed)
        }
        newer if newer > CURRENT_RECEIPT_VERSION => Err(ReceiptError::NewerVersion(newer)),
        other => Err(ReceiptError::Malformed(format!("receiptVersion {other}"))),
    }
}

pub fn write_receipt(path: &Path, receipt: &InstallReceipt) -> Result<(), InstallError> {
    crate::local_engine::receipt::write_receipt::<super::install::MolScribeSpec>(path, receipt)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::ocsr_engine::platform::{MacArchitecture, MacPlatform};

    /// The owner's real receipt from an install made before 6635f42, key for key.
    pub(crate) const OWNER_LEGACY_RECEIPT: &str = r#"{
  "uvVersion": "0.12.18",
  "uvAsset": "uv-aarch64-apple-darwin.tar.gz",
  "uvSha256": "cf40e0c6a202190ccd9e0406dcfdd5b2d6668a9a5c779b17948963df32aafe5b",
  "pythonVersion": "3.10",
  "torchConstraint": "~=2.14.0",
  "torchvisionConstraint": "~=0.29.0",
  "numpyConstraint": "~=1.26.4",
  "molscribeCommit": "7296a30413eb55436702011efdff78131f66d162",
  "molscribeSourceUrl": "https://github.com/thomas0809/MolScribe/archive/7296a30413eb55436702011efdff78131f66d162.tar.gz",
  "modelRevision": "a0189776b7415b82795c7ee81eed311bf5c8724b",
  "modelUrl": "https://huggingface.co/yujieq/MolScribe/resolve/a0189776b7415b82795c7ee81eed311bf5c8724b/swin_base_char_aux_1m.pth",
  "modelSha256": "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
  "modelBytes": 1134940406,
  "installedAt": "2026-09-24T21:32:08.676809+00:00",
  "diskBytes": 2414387108
}"#;

    // Literal pretty-JSON fixtures from the field order and pins at 32b1737c. Keep the
    // expected bytes independent of InstallReceipt's current serialization and pin constants.
    fn original_receipt_fixture(target: EngineTarget) -> &'static str {
        match target {
            EngineTarget::MacosAarch64 => {
                r#"{
  "receiptVersion": 2,
  "uvVersion": "0.12.18",
  "uvAsset": "uv-aarch64-apple-darwin.tar.gz",
  "uvSha256": "cf40e0c6a202190ccd9e0406dcfdd5b2d6668a9a5c779b17948963df32aafe5b",
  "pythonVersion": "3.10",
  "requirementsSha256": "6c71c47f1bf1ee6c419948121ab3923b50dff75488445e4dbd3c0a84b08d7383",
  "torchVersion": "2.14.0",
  "torchvisionVersion": "0.29.0",
  "numpyVersion": "1.26.4",
  "molscribeCommit": "7296a30413eb55436702011efdff78131f66d162",
  "molscribeSourceUrl": "https://github.com/thomas0809/MolScribe/archive/7296a30413eb55436702011efdff78131f66d162.tar.gz",
  "molscribeSourceSha256": "8e323f473b96c80ff88112f2653a064a443fcfd918654a0d7e0f7866bd5ee2d6",
  "modelRevision": "a0189776b7415b82795c7ee81eed311bf5c8724b",
  "modelUrl": "https://huggingface.co/yujieq/MolScribe/resolve/a0189776b7415b82795c7ee81eed311bf5c8724b/swin_base_char_aux_1m.pth",
  "modelSha256": "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
  "modelBytes": 1134940406,
  "installedAt": "2026-09-24T21:32:08.676809+00:00",
  "diskBytes": 2414387108
}"#
            }
            EngineTarget::WindowsX86_64 => {
                r#"{
  "receiptVersion": 2,
  "uvVersion": "0.12.18",
  "uvAsset": "uv-x86_64-pc-windows-msvc.zip",
  "uvSha256": "cae6a3bc25239f83dffb467a4b180508d9da23986c04639ebfa44e43e6a84bff",
  "pythonVersion": "3.10",
  "requirementsSha256": "6c71c47f1bf1ee6c419948121ab3923b50dff75488445e4dbd3c0a84b08d7383",
  "torchVersion": "2.14.0",
  "torchvisionVersion": "0.29.0",
  "numpyVersion": "1.26.4",
  "molscribeCommit": "7296a30413eb55436702011efdff78131f66d162",
  "molscribeSourceUrl": "https://github.com/thomas0809/MolScribe/archive/7296a30413eb55436702011efdff78131f66d162.tar.gz",
  "molscribeSourceSha256": "8e323f473b96c80ff88112f2653a064a443fcfd918654a0d7e0f7866bd5ee2d6",
  "modelRevision": "a0189776b7415b82795c7ee81eed311bf5c8724b",
  "modelUrl": "https://huggingface.co/yujieq/MolScribe/resolve/a0189776b7415b82795c7ee81eed311bf5c8724b/swin_base_char_aux_1m.pth",
  "modelSha256": "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
  "modelBytes": 1134940406,
  "installedAt": "2026-09-24T21:32:08.676809+00:00",
  "diskBytes": 2414387108
}"#
            }
            other => panic!("no original-profile fixture for {other:?}"),
        }
    }

    /// `fixture` with its four model fields naming the float16 model, as literals: the expected
    /// bytes stay independent of the pin constants.
    fn fp16_fixture(fixture: &str) -> String {
        let replaced = fixture
            .replace(
                r#""modelUrl": "https://huggingface.co/yujieq/MolScribe/resolve/a0189776b7415b82795c7ee81eed311bf5c8724b/swin_base_char_aux_1m.pth""#,
                r#""modelUrl": "https://github.com/jgassens/ChemDraft-MolScribe-Weights/releases/download/fp16-v1/swin_base_char_aux_1m.fp16.pth""#,
            )
            .replace(
                "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
                "62fc3d9282b10904c2ed60f67aed599ef967d490a39e1ac72595be299dfdcfb1",
            )
            .replace(r#""modelBytes": 1134940406"#, r#""modelBytes": 194273060"#);
        assert_ne!(replaced, fixture);
        replaced
    }

    fn temp_file(label: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!(
            "chemdraft-ocsr-receipt-{label}-{}-{}",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::create_dir_all(&root).expect("test root");
        root.join("install.json")
    }

    #[test]
    fn fresh_and_upgraded_original_receipts_keep_the_previous_bytes() {
        use crate::local_engine::platform::for_target;

        for target in [EngineTarget::MacosAarch64, EngineTarget::WindowsX86_64] {
            let platform = for_target(target).expect("platform");
            let fixture = original_receipt_fixture(target);
            let path = temp_file("original-bytes");

            // A fresh install records the float16 model in the same four fields, in the same place.
            let mut fresh = InstallReceipt::pinned(platform.as_ref(), 2_414_387_108);
            fresh.installed_at = "2026-09-24T21:32:08.676809+00:00".to_string();
            write_receipt(&path, &fresh).expect("write fresh receipt");
            assert_eq!(
                fs::read(&path).expect("fresh bytes"),
                fp16_fixture(fixture).as_bytes()
            );

            // An engine that holds the float32 model keeps the receipt it was written with.
            let mut receipt = InstallReceipt::recording(
                platform.as_ref(),
                2_414_387_108,
                &pins::LEGACY_FP32_MODEL,
            );
            receipt.installed_at = "2026-09-24T21:32:08.676809+00:00".to_string();
            write_receipt(&path, &receipt).expect("write float32 receipt");
            assert_eq!(fs::read(&path).expect("float32 bytes"), fixture.as_bytes());

            receipt.upgraded_in_place = Some(InPlaceUpgrade {
                from_receipt_version: 1,
                upgraded_at: "2026-09-25T00:00:00+00:00".to_string(),
            });
            let upgraded_fixture = format!(
                "{}{}",
                fixture.strip_suffix("\n}").expect("fixture ending"),
                r#",
  "upgradedInPlace": {
    "fromReceiptVersion": 1,
    "upgradedAt": "2026-09-25T00:00:00+00:00"
  }
}"#
            );
            write_receipt(&path, &receipt).expect("write upgraded receipt");
            assert_eq!(
                fs::read(&path).expect("upgraded bytes"),
                upgraded_fixture.as_bytes()
            );
            let _ = fs::remove_dir_all(path.parent().expect("root"));
        }
    }

    #[test]
    fn the_owners_legacy_receipt_parses_as_version_one_and_matches_the_pins() {
        let ReceiptRead::Legacy(legacy) = parse_receipt(OWNER_LEGACY_RECEIPT).expect("parses")
        else {
            panic!("a receipt without requirementsSha256 is version 1");
        };
        assert_eq!(legacy.torch_constraint, "~=2.14.0");
        assert_eq!(legacy.disk_bytes, 2_414_387_108);
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        assert!(legacy.pin_mismatches(&platform).is_empty());
        let other_model = OWNER_LEGACY_RECEIPT.replace("6f0df56f", "00000000");
        let Ok(ReceiptRead::Legacy(stale)) = parse_receipt(&other_model) else {
            panic!("still version 1");
        };
        assert_eq!(stale.pin_mismatches(&platform), ["model"]);
        assert_eq!(legacy.model_artifact(), Some(&pins::LEGACY_FP32_MODEL));
    }

    /// The four model fields of `artifact`, as a receipt's JSON names them.
    fn model_fields(artifact: &pins::ModelArtifact) -> [(&'static str, serde_json::Value); 4] {
        [
            ("modelRevision", artifact.revision.into()),
            ("modelUrl", artifact.url.into()),
            ("modelSha256", artifact.sha256.into()),
            ("modelBytes", artifact.bytes.into()),
        ]
    }

    #[test]
    fn receipts_name_an_accepted_model_only_with_all_four_fields_from_it() {
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        let fresh = InstallReceipt::pinned(&platform, 42);
        assert_eq!(fresh.model_artifact(), Some(&pins::MODEL));
        assert!(fresh.matches_pins(&platform));
        let float32 = InstallReceipt::recording(&platform, 42, &pins::LEGACY_FP32_MODEL);
        assert_eq!(float32.model_artifact(), Some(&pins::LEGACY_FP32_MODEL));
        assert!(float32.matches_pins(&platform));

        // Any one field taken from the other artifact names neither, in either receipt version.
        for (base, other) in [
            (&pins::MODEL, &pins::LEGACY_FP32_MODEL),
            (&pins::LEGACY_FP32_MODEL, &pins::MODEL),
        ] {
            let current = serde_json::to_value(InstallReceipt::recording(&platform, 42, base))
                .expect("receipt JSON");
            let mut legacy: serde_json::Value =
                serde_json::from_str(OWNER_LEGACY_RECEIPT).expect("legacy JSON");
            for (field, value) in model_fields(base) {
                legacy[field] = value;
            }
            for (field, value) in model_fields(other) {
                if field == "modelRevision" {
                    continue; // both artifacts come from the same revision
                }
                let mut mixed = current.clone();
                mixed[field] = value.clone();
                let ReceiptRead::Current(mixed) = parse_receipt(&mixed.to_string()).expect("v2")
                else {
                    panic!("version 2 receipt");
                };
                assert_eq!(mixed.model_artifact(), None, "{field}");
                assert!(!mixed.matches_pins(&platform), "{field}");

                let mut mixed = legacy.clone();
                mixed[field] = value;
                let ReceiptRead::Legacy(mixed) = parse_receipt(&mixed.to_string()).expect("v1")
                else {
                    panic!("version 1 receipt");
                };
                assert_eq!(mixed.model_artifact(), None, "{field}");
                assert_eq!(mixed.pin_mismatches(&platform), ["model"], "{field}");
            }
            let ReceiptRead::Legacy(whole) = parse_receipt(&legacy.to_string()).expect("v1") else {
                panic!("version 1 receipt");
            };
            assert_eq!(whole.model_artifact(), Some(base));
            assert!(whole.pin_mismatches(&platform).is_empty());
        }
    }

    #[test]
    fn current_receipts_round_trip_with_and_without_a_recorded_version() {
        let platform = MacPlatform::new(MacArchitecture::X86_64);
        let receipt = InstallReceipt::pinned(&platform, 42);
        let path = temp_file("round-trip");
        write_receipt(&path, &receipt).expect("write receipt");
        let text = fs::read_to_string(&path).expect("receipt text");
        assert!(text.contains("\"receiptVersion\": 2"));
        assert!(!text.contains("upgradedInPlace"));
        assert_eq!(
            read_receipt(&path).expect("read"),
            ReceiptRead::Current(receipt.clone())
        );
        assert!(!path.with_extension("json.tmp").exists());

        // What 6635f42 wrote: the version-2 keys without `receiptVersion`.
        let mut unversioned = serde_json::to_value(&receipt).expect("value");
        unversioned
            .as_object_mut()
            .expect("object")
            .remove("receiptVersion");
        assert_eq!(
            parse_receipt(&unversioned.to_string()).expect("read"),
            ReceiptRead::Current(receipt.clone())
        );

        let upgraded = InstallReceipt {
            upgraded_in_place: Some(InPlaceUpgrade {
                from_receipt_version: 1,
                upgraded_at: "2026-09-25T00:00:00+00:00".to_string(),
            }),
            ..receipt
        };
        write_receipt(&path, &upgraded).expect("rewrite receipt");
        assert_eq!(
            read_receipt(&path).expect("read"),
            ReceiptRead::Current(upgraded)
        );
        let _ = fs::remove_dir_all(path.parent().expect("root"));
    }

    #[test]
    fn stale_pins_are_detected() {
        let platform = MacPlatform::new(MacArchitecture::X86_64);
        let receipt = InstallReceipt::pinned(&platform, 42);
        assert!(receipt.matches_pins(&platform));
        assert!(!receipt.matches_pins(&MacPlatform::new(MacArchitecture::Aarch64)));
        let stale = InstallReceipt {
            model_sha256: "0".repeat(64),
            ..receipt
        };
        assert!(!stale.matches_pins(&platform));
    }

    #[test]
    fn cross_profile_receipts_are_rejected_even_with_matching_uv_pins() {
        use crate::local_engine::platform::{for_target, EngineTarget};

        let intel = for_target(EngineTarget::MacosX86_64).expect("Intel platform");
        for target in [EngineTarget::MacosAarch64, EngineTarget::WindowsX86_64] {
            let original = for_target(target).expect("original platform");
            for (source, destination) in [
                (intel.as_ref(), original.as_ref()),
                (original.as_ref(), intel.as_ref()),
            ] {
                let mut receipt = InstallReceipt::pinned(source, 42);
                assert!(receipt.matches_pins(source));
                // Remove the existing uv-asset guard as a reason for rejection: the lock and
                // package profile must independently reject this receipt.
                receipt.uv_asset = destination.uv_asset().to_string();
                receipt.uv_sha256 = destination.uv_sha256().to_string();
                assert!(!receipt.matches_pins(destination));
            }
        }
    }

    #[test]
    fn old_format_receipts_remain_healthy_on_the_original_profiles() {
        use crate::local_engine::platform::for_target;

        for target in [EngineTarget::MacosAarch64, EngineTarget::WindowsX86_64] {
            let platform = for_target(target).expect("platform");
            let fixture = original_receipt_fixture(target);
            for text in [
                fixture.to_string(),
                fixture.replace("  \"receiptVersion\": 2,\n", ""),
            ] {
                let ReceiptRead::Current(receipt) = parse_receipt(&text).expect("v2") else {
                    panic!("version 2 receipt");
                };
                assert!(receipt.matches_pins(platform.as_ref()), "{target:?}");
                assert_eq!(receipt.rdkit_version, None);
                assert_eq!(receipt.opencv_python_version, None);
                assert_eq!(receipt.opencv_python_headless_version, None);
            }
        }
    }

    #[test]
    fn intel_receipts_record_and_require_each_additional_package_pin() {
        use crate::local_engine::platform::for_target;

        let platform = for_target(EngineTarget::MacosX86_64).expect("Intel platform");
        let receipt = InstallReceipt::pinned(platform.as_ref(), 42);
        let value = serde_json::to_value(&receipt).expect("receipt JSON");
        assert!(receipt.matches_pins(platform.as_ref()));
        for (field, version) in [
            ("rdkitVersion", "2023.9.6"),
            ("opencvPythonVersion", "4.9.0.80"),
            ("opencvPythonHeadlessVersion", "4.9.0.80"),
        ] {
            assert_eq!(value[field], version);
            for omit in [true, false] {
                let mut incomplete = value.clone();
                if omit {
                    incomplete.as_object_mut().expect("object").remove(field);
                } else {
                    incomplete[field] = serde_json::Value::Null;
                }
                let ReceiptRead::Current(incomplete) =
                    parse_receipt(&incomplete.to_string()).expect("v2")
                else {
                    panic!("version 2 receipt");
                };
                assert!(!incomplete.matches_pins(platform.as_ref()), "{field}");
            }
        }
    }

    #[test]
    fn each_profile_package_pin_is_checked_in_the_receipt() {
        use crate::local_engine::platform::{for_target, EngineTarget};

        for target in [
            EngineTarget::MacosAarch64,
            EngineTarget::MacosX86_64,
            EngineTarget::WindowsX86_64,
        ] {
            let platform = for_target(target).expect("platform");
            let receipt = InstallReceipt::pinned(platform.as_ref(), 42);
            for field in [
                "requirementsSha256",
                "torchVersion",
                "torchvisionVersion",
                "numpyVersion",
                "rdkitVersion",
                "opencvPythonVersion",
                "opencvPythonHeadlessVersion",
            ] {
                let mut value = serde_json::to_value(&receipt).expect("receipt JSON");
                value[field] = serde_json::Value::from("stale");
                let ReceiptRead::Current(stale) = parse_receipt(&value.to_string()).expect("v2")
                else {
                    panic!("version 2 receipt");
                };
                assert!(
                    !stale.matches_pins(platform.as_ref()),
                    "{target:?}: {field}"
                );
            }
        }
    }

    #[test]
    fn unusable_receipts_carry_a_plain_message_and_never_the_parser_error() {
        let missing_field = parse_receipt(r#"{"receiptVersion": 2, "uvVersion": "0.12.18"}"#)
            .expect_err("incomplete");
        let broken_json = parse_receipt("{not json").expect_err("not json");
        let legacy_missing = parse_receipt(r#"{"uvVersion": "0.12.18"}"#).expect_err("partial v1");
        let newer = parse_receipt(r#"{"receiptVersion": 9}"#).expect_err("newer");
        assert_eq!(newer, ReceiptError::NewerVersion(9));
        let unreadable = read_receipt(Path::new("/nonexistent/chemdraft/install.json"))
            .expect_err("missing file");
        for error in [
            missing_field,
            broken_json,
            legacy_missing,
            newer,
            unreadable,
        ] {
            let plain = error.plain_message();
            for technical in [
                "missing field",
                "line",
                "column",
                "serde",
                "JSON",
                "receipt",
            ] {
                assert!(
                    !plain.contains(technical),
                    "{plain:?} contains {technical:?}"
                );
            }
            assert!(!error.to_string().is_empty());
        }
    }
}
