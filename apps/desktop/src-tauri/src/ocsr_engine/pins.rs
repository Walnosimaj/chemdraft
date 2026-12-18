//! Supply-chain pins for the user-installed OCSR engine.
//!
//! Bumping any value in this file is a deliberate, reviewed dependency change. Keep the bundled
//! requirements file, the install receipt, NOTICE, and the dependency inventory in sync.

pub const PROTOCOL_VERSION: u32 = 2;
pub const REQUIRED_DISK_BYTES: u64 = 3_000_000_000;
pub const PYTHON_VERSION: &str = "3.10";
pub const MOLSCRIBE_COMMIT: &str = "7296a30413eb55436702011efdff78131f66d162";
pub const MOLSCRIBE_SOURCE_URL: &str =
    "https://github.com/thomas0809/MolScribe/archive/7296a30413eb55436702011efdff78131f66d162.tar.gz";
/// The archive at `MOLSCRIBE_SOURCE_URL`, measured 2026-09-24. A requirements file cannot hash-lock
/// a URL, so Rust downloads and verifies the tarball and uv installs the local file `--no-deps`.
pub const MOLSCRIBE_SOURCE_BYTES: u64 = 5_727_892;
pub const MOLSCRIBE_SOURCE_SHA256: &str =
    "8e323f473b96c80ff88112f2653a064a443fcfd918654a0d7e0f7866bd5ee2d6";
pub const MOLSCRIBE_SOURCE_FILENAME: &str =
    "molscribe-7296a30413eb55436702011efdff78131f66d162.tar.gz";
/// The versions `resources/ocsr/requirements.txt` locks (with hashes) for the packages the
/// engine is reviewed against; a test asserts the lock agrees.
pub const TORCH_VERSION: &str = "2.14.0";
pub const TORCHVISION_VERSION: &str = "0.29.0";
pub const NUMPY_VERSION: &str = "1.26.4";
pub const RDKIT_VERSION: &str = "2026.3.6";
pub const OPENCV_VERSION: &str = "4.11.0.86";
/// SHA-256 of the bundled, hash-locked `resources/ocsr/requirements.txt`, taken with line endings
/// normalized to LF (a Windows checkout may write CRLF). The installer refuses a requirements file
/// that differs, and a test fails until this is updated after a re-lock.
pub const REQUIREMENTS_LOCK_SHA256: &str =
    "6c71c47f1bf1ee6c419948121ab3923b50dff75488445e4dbd3c0a84b08d7383";
/// SHA-256 of the bundled, hash-locked `resources/ocsr/requirements-macos-x86_64.txt`, taken with
/// line endings normalized to LF (a Windows checkout may write CRLF). The installer refuses a
/// requirements file that differs, and a test fails until this is updated after a re-lock.
pub const REQUIREMENTS_LOCK_SHA256_MACOS_X86_64: &str =
    "28413a92463e53747917d84d7c469fb59b44ddcd637bb382b82f70d15e643b20";
/// The yujieq/MolScribe Hugging Face revision every accepted model file comes from.
pub const MODEL_REVISION: &str = "a0189776b7415b82795c7ee81eed311bf5c8724b";

/// Where the float16 model is hosted. PROVISIONAL: the hosting choice is pending with the owner;
/// this one constant is all that changes when it is settled.
pub const MODEL_FP16_URL: &str = "https://github.com/jgassens/ChemDraft-MolScribe-Weights/releases/download/fp16-v1/swin_base_char_aux_1m.fp16.pth";

/// One model checkpoint file, as a receipt records it. A receipt names an artifact only when all
/// four of its recorded fields (revision, URL, SHA-256, size) equal one artifact's; the file name is
/// never read from a receipt, only from the matched artifact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelArtifact {
    pub revision: &'static str,
    pub url: &'static str,
    pub filename: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

/// What a new install downloads: the float32 checkpoint at [`MODEL_REVISION`], with every tensor
/// rounded to float16 by `scripts/ocsr/convert/convert_molscribe_fp16.py` and verified bit-exact
/// against that rounding. MolScribe widens it back to float32 when it loads, so inference runs in
/// float32 as before.
pub const MODEL: ModelArtifact = ModelArtifact {
    revision: MODEL_REVISION,
    url: MODEL_FP16_URL,
    filename: "swin_base_char_aux_1m.fp16.pth",
    bytes: 194_273_060,
    sha256: "62fc3d9282b10904c2ed60f67aed599ef967d490a39e1ac72595be299dfdcfb1",
};

/// The float32 checkpoint installs downloaded before [`MODEL`]. It is still accepted so engines that
/// already hold it keep working with no re-download; nothing downloads it again. Removing it from
/// [`ACCEPTED_MODELS`] is what would force those engines to be installed again.
pub const LEGACY_FP32_MODEL: ModelArtifact = ModelArtifact {
    revision: MODEL_REVISION,
    url: "https://huggingface.co/yujieq/MolScribe/resolve/a0189776b7415b82795c7ee81eed311bf5c8724b/swin_base_char_aux_1m.pth",
    filename: "swin_base_char_aux_1m.pth",
    bytes: 1_134_940_406,
    sha256: "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
};

/// Every model an installed engine may hold. The first is what installs download.
pub const ACCEPTED_MODELS: [&ModelArtifact; 2] = [&MODEL, &LEGACY_FP32_MODEL];

/// The accepted artifact whose recorded fields are exactly these, all four from the same artifact.
pub fn accepted_model(
    revision: &str,
    url: &str,
    sha256: &str,
    bytes: u64,
) -> Option<&'static ModelArtifact> {
    ACCEPTED_MODELS.into_iter().find(|artifact| {
        artifact.revision == revision
            && artifact.url == url
            && artifact.sha256 == sha256
            && artifact.bytes == bytes
    })
}

pub use crate::local_engine::pins::*;
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_verification_accepts_pinned_bytes_and_rejects_tampering() {
        let bytes = b"pinned fixture";
        let (_, checksum) = sha256_reader(&bytes[..]).expect("hash fixture");
        assert_eq!(
            verify_reader(&bytes[..], Some(bytes.len() as u64), &checksum),
            Ok(bytes.len() as u64)
        );
        assert!(verify_reader(&b"tampered"[..], None, &checksum)
            .expect_err("tampering must fail")
            .contains("SHA-256"));
    }

    #[test]
    fn size_verification_is_independent_of_checksum() {
        let bytes = b"abc";
        let (_, checksum) = sha256_reader(&bytes[..]).expect("hash fixture");
        assert!(verify_reader(&bytes[..], Some(4), &checksum)
            .expect_err("wrong size must fail")
            .contains("expected 4 bytes"));
    }

    #[test]
    fn text_digest_ignores_line_ending_style_but_not_content() {
        let lf = text_sha256(b"torch==2.14.0 \\\n    --hash=sha256:ab\n");
        assert_eq!(
            lf,
            text_sha256(b"torch==2.14.0 \\\r\n    --hash=sha256:ab\r\n")
        );
        assert_ne!(lf, text_sha256(b"torch==2.14.1 \\\n    --hash=sha256:ab\n"));
        let (_, plain) = sha256_reader(&b"a\nb"[..]).expect("hash");
        assert_eq!(text_sha256(b"a\r\nb"), plain);
    }

    #[test]
    fn each_accepted_model_matches_only_as_a_whole() {
        assert_eq!(ACCEPTED_MODELS[0], &MODEL, "installs download the first");
        assert_eq!(MODEL.revision, LEGACY_FP32_MODEL.revision);
        assert_ne!(MODEL.filename, LEGACY_FP32_MODEL.filename);
        assert_ne!(MODEL.url, LEGACY_FP32_MODEL.url);
        assert_ne!(MODEL.sha256, LEGACY_FP32_MODEL.sha256);
        assert_ne!(MODEL.bytes, LEGACY_FP32_MODEL.bytes);
        for artifact in ACCEPTED_MODELS {
            assert_eq!(
                accepted_model(
                    artifact.revision,
                    artifact.url,
                    artifact.sha256,
                    artifact.bytes
                ),
                Some(artifact)
            );
        }
        let (new, old) = (&MODEL, &LEGACY_FP32_MODEL);
        for (url, sha256, bytes) in [
            (new.url, new.sha256, old.bytes),
            (new.url, old.sha256, new.bytes),
            (old.url, new.sha256, new.bytes),
            (old.url, old.sha256, new.bytes),
            (old.url, new.sha256, old.bytes),
            (new.url, old.sha256, old.bytes),
        ] {
            assert_eq!(accepted_model(MODEL_REVISION, url, sha256, bytes), None);
        }
        assert_eq!(
            accepted_model("0".repeat(40).as_str(), new.url, new.sha256, new.bytes),
            None
        );
    }

    #[test]
    fn digest_verification_rejects_a_tampered_digest() {
        assert!(verify_digest(3, "bad", Some(3), &"0".repeat(64))
            .expect_err("tampered digest")
            .contains("SHA-256"));
    }
}
