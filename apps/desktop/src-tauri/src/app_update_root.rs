//! The administrator side of the Linux `.deb` update: ChemDraft's own packaged binary, started by
//! `pkexec` as
//!
//! ```text
//! /usr/bin/pkexec --disable-internal-agent /usr/bin/chemdraft --chemdraft-install-update <package> <signature>
//! ```
//!
//! It trusts nothing the unprivileged app hands it. The `.deb` the app staged sits in a folder the
//! user owns, so any process running as that user could swap it while the password prompt is up,
//! and could start this same command with a package of its own. So, as root, before anything is
//! installed, this side:
//!
//! 1. refuses unless it is root through pkexec (`PKEXEC_UID` set) and the arguments are exactly the
//!    flag, an absolute path and a base64 signature;
//! 2. opens the path without following a final symlink, requires a regular file of at most
//!    [`MAX_PACKAGE_BYTES`], and reads it into memory once;
//! 3. verifies the minisign signature over **those in-memory bytes** against
//!    [`UPDATER_PUBLIC_KEY`], compiled into this binary (equal to `plugins.updater.pubkey` in
//!    tauri.linux.conf.json and tauri.windows.conf.json, which a test checks);
//! 4. reads the package's control file from the same bytes and requires `Package:` to be
//!    [`DEB_PACKAGE_NAME`] and `Version:` to be strictly newer than the installed version (asked of
//!    `dpkg-query` and compared by `dpkg --compare-versions`), so an older signed release can never
//!    be installed and the same one never reinstalled;
//! 5. writes the verified bytes into a fresh root-owned 0700 folder under `/var/cache` and runs
//!    `/usr/bin/dpkg -i` on that copy, with stdin closed and a minimal environment, then removes it.
//!
//! Each refusal exits with its own code ([`RootRefusal::exit_code`]) so the app can say exactly what
//! went wrong. `main.rs` hands the process here before any Tauri, GTK or webview code runs.
//!
//! Every decision is a pure function of its inputs (bytes, strings, exit codes), tested on every
//! host; only [`install_helper_requested`]'s Linux body touches the system.

use std::ffi::{OsStr, OsString};
use std::io::Read;
use std::path::{Path, PathBuf};

/// The argument that turns the packaged binary into the administrator-side installer.
pub const INSTALL_UPDATE_FLAG: &str = "--chemdraft-install-update";

/// The binary the `.deb` installs (Tauri's deb bundler puts the main binary, Cargo package
/// `chemdraft`, at `/usr/bin/<name>`), and the path the polkit action names.
pub const PACKAGED_BINARY: &str = "/usr/bin/chemdraft";

/// The `.deb`'s control `Package:` name. Tauri's deb bundler writes the product name in kebab case
/// (`ChemDraft` becomes `chem-draft`; README.md's `sudo apt remove chem-draft`).
pub const DEB_PACKAGE_NAME: &str = "chem-draft";

/// The polkit action for the password prompt (apps/desktop/src-tauri/linux/org.chemdraft.update.policy).
pub const POLKIT_ACTION_ID: &str = "org.chemdraft.update";

/// System tools, always by absolute path.
pub const PKEXEC: &str = "/usr/bin/pkexec";
pub const DPKG: &str = "/usr/bin/dpkg";
pub const DPKG_QUERY: &str = "/usr/bin/dpkg-query";

/// The only `PATH` the administrator side's children see (dpkg's maintainer scripts and triggers
/// need the sbin folders).
pub const ROOT_PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/// Where the root-owned copy of the package is staged.
pub const ROOT_STAGING_PARENT: &str = "/var/cache";

/// The largest package the administrator side reads. ChemDraft's `.deb` is well under 200 MB.
pub const MAX_PACKAGE_BYTES: u64 = 1 << 30;

/// The largest unpacked control archive read from a package.
const MAX_CONTROL_BYTES: u64 = 1 << 20;

/// The largest signature argument accepted (a Tauri `.sig` is about 400 base64 characters).
const MAX_SIGNATURE_CHARS: usize = 4096;

/// The updater's minisign public key (base64 of the key file, as Tauri's config holds it). Kept
/// equal to `plugins.updater.pubkey` in tauri.linux.conf.json and tauri.windows.conf.json by
/// `the_compiled_in_key_is_the_updater_key`.
pub const UPDATER_PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU5MkUwNjVEQTNDRjA3NzcKUldSM0I4K2pYUVl1V1g1MjJGa1NNTmZMUWFrTDRaMkM3STZyREZvN1ZCbWR2ZkQ4VGVPbEZCN1QK";

/// Why the administrator side refused or failed. Each has its own exit code, none of which is
/// pkexec's own (126 dismissed, 127 not authorized) or 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RootRefusal {
    /// Anything but `<binary> --chemdraft-install-update <absolute path> <base64 signature>`.
    Usage,
    /// Not root, or not started through pkexec.
    NotAuthorized,
    /// The staged package is missing, not a regular file, a symlink, too large, or unreadable.
    Unreadable,
    /// The bytes read fail minisign verification against [`UPDATER_PUBLIC_KEY`].
    BadSignature,
    /// Signed, but not a Debian package named [`DEB_PACKAGE_NAME`] with a valid version.
    NotChemDraftPackage,
    /// Not strictly newer than the installed version.
    NotNewer,
    /// The root-owned copy could not be made.
    StagingFailed,
    /// `dpkg -i` was ended by a signal, could not start, or exited with a code outside 1..=63.
    DpkgStopped,
    /// `dpkg-query` could not say which version of [`DEB_PACKAGE_NAME`] is installed.
    InstalledVersionUnknown,
    /// `dpkg -i` failed with its own exit code (1..=63), passed through unchanged.
    DpkgFailed(i32),
}

impl RootRefusal {
    pub fn exit_code(self) -> i32 {
        match self {
            Self::Usage => 64,
            Self::NotAuthorized => 65,
            Self::Unreadable => 66,
            Self::BadSignature => 67,
            Self::NotChemDraftPackage => 68,
            Self::NotNewer => 69,
            Self::StagingFailed => 70,
            Self::DpkgStopped => 71,
            Self::InstalledVersionUnknown => 72,
            Self::DpkgFailed(code) => code,
        }
    }

    /// The refusal an exit code stands for: 64..=72 are the named ones, 1..=63 is dpkg's own
    /// failure. 0, pkexec's 126 and 127, and anything else are not refusals.
    pub fn from_exit_code(code: i32) -> Option<Self> {
        Some(match code {
            1..=63 => Self::DpkgFailed(code),
            64 => Self::Usage,
            65 => Self::NotAuthorized,
            66 => Self::Unreadable,
            67 => Self::BadSignature,
            68 => Self::NotChemDraftPackage,
            69 => Self::NotNewer,
            70 => Self::StagingFailed,
            71 => Self::DpkgStopped,
            72 => Self::InstalledVersionUnknown,
            _ => return None,
        })
    }

    /// One line for the log (stderr, which pkexec passes through to the app's).
    pub fn reason(self) -> &'static str {
        match self {
            Self::Usage => {
                "expected: --chemdraft-install-update <absolute .deb path> <base64 signature>"
            }
            Self::NotAuthorized => "must run as root through pkexec",
            Self::Unreadable => "the staged package is missing, not a regular file, or too large",
            Self::BadSignature => "the package failed minisign verification",
            Self::NotChemDraftPackage => "the package is not ChemDraft's Debian package",
            Self::NotNewer => "the package is not newer than the installed version",
            Self::StagingFailed => "could not make the root-owned copy of the package",
            Self::DpkgStopped => "dpkg -i did not finish",
            Self::InstalledVersionUnknown => "dpkg-query could not read the installed version",
            Self::DpkgFailed(_) => "dpkg -i failed",
        }
    }
}

/// What the unprivileged side asked for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HelperRequest {
    pub package: PathBuf,
    pub signature: String,
}

/// The arguments, `argv[0]` included: exactly `[<binary>, INSTALL_UPDATE_FLAG, <absolute path>,
/// <base64 signature>]`.
pub fn parse_helper_args(args: &[OsString]) -> Result<HelperRequest, RootRefusal> {
    let [_, flag, package, signature] = args else {
        return Err(RootRefusal::Usage);
    };
    if flag.as_os_str() != OsStr::new(INSTALL_UPDATE_FLAG) {
        return Err(RootRefusal::Usage);
    }
    let package = PathBuf::from(package);
    // `has_root`, not `is_absolute`: the parse is tested on Windows too.
    if !package.has_root() || package.file_name().is_none() {
        return Err(RootRefusal::Usage);
    }
    let signature = signature.to_str().ok_or(RootRefusal::Usage)?;
    if !is_base64_text(signature) {
        return Err(RootRefusal::Usage);
    }
    Ok(HelperRequest {
        package,
        signature: signature.to_owned(),
    })
}

fn is_base64_text(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= MAX_SIGNATURE_CHARS
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
}

/// Root (effective uid 0) and started by pkexec, which sets `PKEXEC_UID` to the caller's uid.
pub fn authorize(effective_uid: u32, pkexec_uid: Option<&OsStr>) -> Result<(), RootRefusal> {
    let caller = pkexec_uid
        .and_then(OsStr::to_str)
        .and_then(|uid| uid.parse::<u32>().ok());
    if effective_uid == 0 && caller.is_some() {
        Ok(())
    } else {
        Err(RootRefusal::NotAuthorized)
    }
}

/// minisign verification of `bytes` against a Tauri-style key and signature (each the base64 of
/// the minisign text file), as tauri-plugin-updater's `verify_signature` does.
pub fn verify_signature(
    bytes: &[u8],
    signature_base64: &str,
    public_key_base64: &str,
) -> Result<(), RootRefusal> {
    use minisign_verify::{PublicKey, Signature};
    let decode = |text: &str| -> Result<String, RootRefusal> {
        use base64::Engine;
        let raw = base64::engine::general_purpose::STANDARD
            .decode(text)
            .map_err(|_| RootRefusal::BadSignature)?;
        String::from_utf8(raw).map_err(|_| RootRefusal::BadSignature)
    };
    let public_key =
        PublicKey::decode(&decode(public_key_base64)?).map_err(|_| RootRefusal::BadSignature)?;
    let signature =
        Signature::decode(&decode(signature_base64)?).map_err(|_| RootRefusal::BadSignature)?;
    // `true`: accept legacy (non-prehashed) signatures, as the plugin's own check does.
    public_key
        .verify(bytes, &signature, true)
        .map_err(|_| RootRefusal::BadSignature)
}

/// A Debian package's control `Package:` and `Version:`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DebControl {
    pub package: String,
    pub version: String,
}

/// The control fields of the `.deb` in `bytes`: an `ar` archive whose first member is
/// `debian-binary` (format 2.x) and whose `control.tar.gz` (or `control.tar`) holds `./control`.
/// Any other shape is `NotChemDraftPackage`: ChemDraft's own packages are always this shape.
pub fn read_deb_control(bytes: &[u8]) -> Result<DebControl, RootRefusal> {
    let refuse = RootRefusal::NotChemDraftPackage;
    let members = ar_members(bytes).ok_or(refuse)?;
    let Some((first, version)) = members.first() else {
        return Err(refuse);
    };
    if *first != "debian-binary" || !version.starts_with(b"2.") {
        return Err(refuse);
    }
    let control_tar = match members
        .iter()
        .find(|(name, _)| name.starts_with("control.tar"))
    {
        Some((name, data)) if *name == "control.tar.gz" => {
            let mut unpacked = Vec::new();
            flate2::read::GzDecoder::new(*data)
                .take(MAX_CONTROL_BYTES + 1)
                .read_to_end(&mut unpacked)
                .map_err(|_| refuse)?;
            if unpacked.len() as u64 > MAX_CONTROL_BYTES {
                return Err(refuse);
            }
            unpacked
        }
        Some((name, data)) if *name == "control.tar" => data.to_vec(),
        _ => return Err(refuse),
    };
    let control = tar_file(&control_tar, &["./control", "control"]).ok_or(refuse)?;
    let control = std::str::from_utf8(control).map_err(|_| refuse)?;
    parse_control(control).ok_or(refuse)
}

/// `(name, data)` for each member of a common-format `ar` archive, or `None` if malformed.
fn ar_members(bytes: &[u8]) -> Option<Vec<(&str, &[u8])>> {
    let mut rest = bytes.strip_prefix(b"!<arch>\n")?;
    let mut members = Vec::new();
    while !rest.is_empty() {
        if rest.len() < 60 || &rest[58..60] != b"`\n" {
            return None;
        }
        let header = &rest[..60];
        let name = std::str::from_utf8(&header[..16]).ok()?.trim_end();
        let name = name.strip_suffix('/').unwrap_or(name);
        let size: usize = std::str::from_utf8(&header[48..58])
            .ok()?
            .trim_end()
            .parse()
            .ok()?;
        let body = rest.get(60..60usize.checked_add(size)?)?;
        members.push((name, body));
        let padded = 60 + size + (size % 2);
        rest = rest.get(padded..).unwrap_or(&[]);
    }
    Some(members)
}

/// The data of the first regular file in a ustar archive named one of `names`.
fn tar_file<'a>(archive: &'a [u8], names: &[&str]) -> Option<&'a [u8]> {
    let mut offset = 0usize;
    while let Some(header) = archive.get(offset..offset.checked_add(512)?) {
        if header.iter().all(|&byte| byte == 0) {
            return None;
        }
        let field = |range: std::ops::Range<usize>| {
            let raw = &header[range];
            let end = raw.iter().position(|&byte| byte == 0).unwrap_or(raw.len());
            &raw[..end]
        };
        let name = std::str::from_utf8(field(0..100)).ok()?;
        let prefix = if &header[257..262] == b"ustar" {
            std::str::from_utf8(field(345..500)).ok()?
        } else {
            ""
        };
        let size_text = std::str::from_utf8(field(124..136)).ok()?.trim();
        let size =
            usize::from_str_radix(if size_text.is_empty() { "0" } else { size_text }, 8).ok()?;
        let data_start = offset + 512;
        let data = archive.get(data_start..data_start.checked_add(size)?)?;
        let full_name = if prefix.is_empty() {
            name.to_owned()
        } else {
            format!("{prefix}/{name}")
        };
        if matches!(header[156], b'0' | 0) && names.contains(&full_name.as_str()) {
            return Some(data);
        }
        offset = data_start.checked_add(size.div_ceil(512).checked_mul(512)?)?;
    }
    None
}

/// `Package:` and `Version:` from a control file (field names are case-insensitive; a repeated
/// field or an invalid value is no answer).
fn parse_control(control: &str) -> Option<DebControl> {
    let mut package = None;
    let mut version = None;
    for line in control.lines() {
        if line.starts_with([' ', '\t']) {
            continue;
        }
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let slot = match name.trim().to_ascii_lowercase().as_str() {
            "package" => &mut package,
            "version" => &mut version,
            _ => continue,
        };
        if slot.replace(value.trim().to_owned()).is_some() {
            return None;
        }
    }
    let (package, version) = (package?, version?);
    (is_debian_package_name(&package) && is_debian_version(&version))
        .then_some(DebControl { package, version })
}

fn is_debian_package_name(name: &str) -> bool {
    name.len() >= 2
        && name.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
        && name.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.')
        })
}

/// A Debian version safe to pass as an argument: starts with a digit (so never an option), and
/// only the characters Debian allows.
pub fn is_debian_version(version: &str) -> bool {
    version.len() <= 256
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'~' | b':' | b'-'))
}

/// The verified package's control, or why it is refused: signature first (over exactly these
/// bytes), then the package name.
pub fn verify_package(
    bytes: &[u8],
    signature_base64: &str,
    public_key_base64: &str,
) -> Result<DebControl, RootRefusal> {
    verify_signature(bytes, signature_base64, public_key_base64)?;
    let control = read_deb_control(bytes)?;
    if control.package != DEB_PACKAGE_NAME {
        return Err(RootRefusal::NotChemDraftPackage);
    }
    Ok(control)
}

/// A command line for a system tool: program, arguments and the whole environment it gets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandLine {
    pub program: &'static str,
    pub args: Vec<OsString>,
    pub env: Vec<(&'static str, &'static str)>,
}

fn root_env() -> Vec<(&'static str, &'static str)> {
    vec![("PATH", ROOT_PATH), ("DEBIAN_FRONTEND", "noninteractive")]
}

/// `dpkg-query -W -f=${Version} chem-draft`.
pub fn installed_version_command() -> CommandLine {
    CommandLine {
        program: DPKG_QUERY,
        args: vec!["-W".into(), "-f=${Version}".into(), DEB_PACKAGE_NAME.into()],
        env: root_env(),
    }
}

/// The installed version from `dpkg-query`'s exit code and output.
pub fn installed_version(code: Option<i32>, stdout: &[u8]) -> Result<String, RootRefusal> {
    let version = std::str::from_utf8(stdout)
        .map(str::trim)
        .map_err(|_| RootRefusal::InstalledVersionUnknown)?;
    if code == Some(0) && is_debian_version(version) {
        Ok(version.to_owned())
    } else {
        Err(RootRefusal::InstalledVersionUnknown)
    }
}

/// `dpkg --compare-versions <candidate> gt <installed>`; both are checked versions, so neither can
/// be read as an option.
pub fn compare_versions_command(candidate: &str, installed: &str) -> CommandLine {
    CommandLine {
        program: DPKG,
        args: vec![
            "--compare-versions".into(),
            candidate.into(),
            "gt".into(),
            installed.into(),
        ],
        env: root_env(),
    }
}

/// `dpkg --compare-versions` exits 0 when the relation holds and 1 when it does not.
pub fn newer_outcome(code: Option<i32>) -> Result<(), RootRefusal> {
    match code {
        Some(0) => Ok(()),
        Some(1) => Err(RootRefusal::NotNewer),
        _ => Err(RootRefusal::InstalledVersionUnknown),
    }
}

/// `dpkg -i <root-owned copy>`.
pub fn dpkg_install_command(package: &Path) -> CommandLine {
    CommandLine {
        program: DPKG,
        args: vec!["-i".into(), package.as_os_str().to_owned()],
        env: root_env(),
    }
}

/// `dpkg -i`'s exit code (`None`: a signal ended it).
pub fn dpkg_outcome(code: Option<i32>) -> Result<(), RootRefusal> {
    match code {
        Some(0) => Ok(()),
        Some(code @ 1..=63) => Err(RootRefusal::DpkgFailed(code)),
        _ => Err(RootRefusal::DpkgStopped),
    }
}

/// The unprivileged side's elevation: pkexec, with its own terminal agent disabled (no prompt on
/// the terminal ChemDraft was started from), runs ChemDraft's packaged binary as the installer.
/// Returns the program and its arguments.
pub fn pkexec_command(
    staged_package: &Path,
    signature_base64: &str,
) -> (&'static str, Vec<OsString>) {
    (
        PKEXEC,
        vec![
            "--disable-internal-agent".into(),
            PACKAGED_BINARY.into(),
            INSTALL_UPDATE_FLAG.into(),
            staged_package.as_os_str().to_owned(),
            signature_base64.into(),
        ],
    )
}

/// Reads the staged package once: no final symlink, a regular file (the same one that was
/// checked), at most `limit` bytes. Opened non-blocking so a FIFO planted there cannot hang root.
#[cfg(unix)]
pub fn read_staged_package(path: &Path, limit: u64) -> Result<Vec<u8>, RootRefusal> {
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let refuse = |_| RootRefusal::Unreadable;
    let before = std::fs::symlink_metadata(path).map_err(refuse)?;
    if !before.file_type().is_file() || before.len() > limit {
        return Err(RootRefusal::Unreadable);
    }
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
        .open(path)
        .map_err(refuse)?;
    let opened = file.metadata().map_err(refuse)?;
    if !opened.file_type().is_file() || opened.dev() != before.dev() || opened.ino() != before.ino()
    {
        return Err(RootRefusal::Unreadable);
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(refuse)?;
    if bytes.len() as u64 > limit {
        return Err(RootRefusal::Unreadable);
    }
    Ok(bytes)
}

/// A fresh 0700 folder made by `mkdtemp` (owned by whoever runs this: root, in the helper), holding
/// one copy of the package; removed with its contents when dropped.
#[cfg(unix)]
pub struct RootStaging {
    folder: PathBuf,
    package: PathBuf,
}

#[cfg(unix)]
impl RootStaging {
    pub fn create(parent: &Path, bytes: &[u8]) -> std::io::Result<Self> {
        use std::io::Write;
        use std::os::unix::ffi::{OsStrExt, OsStringExt};
        use std::os::unix::fs::OpenOptionsExt;
        let template = parent.join("chemdraft-update-XXXXXX");
        let mut template = std::ffi::CString::new(template.as_os_str().as_bytes())
            .map_err(std::io::Error::other)?
            .into_bytes_with_nul();
        // SAFETY: `template` is a writable NUL-terminated buffer that outlives the call; mkdtemp
        // replaces the X's in place and creates the folder with mode 0700.
        let made = unsafe { libc::mkdtemp(template.as_mut_ptr().cast()) };
        if made.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        template.pop();
        let folder = PathBuf::from(OsString::from_vec(template));
        let staging = Self {
            package: folder.join("update.deb"),
            folder,
        };
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(&staging.package)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(staging)
    }

    pub fn package(&self) -> &Path {
        &self.package
    }
}

#[cfg(unix)]
impl Drop for RootStaging {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.folder);
    }
}

/// `main.rs` calls this first. `None`: not the installer, start the app. `Some(code)`: the
/// installer ran (or refused); exit with `code`. Only Linux has an installer; elsewhere the flag is
/// never special.
#[cfg(target_os = "linux")]
pub fn install_helper_requested() -> Option<i32> {
    let args: Vec<OsString> = std::env::args_os().collect();
    if args.get(1).map(OsString::as_os_str) != Some(OsStr::new(INSTALL_UPDATE_FLAG)) {
        return None;
    }
    let code = match linux::install(&args) {
        Ok(()) => 0,
        Err(refusal) => {
            eprintln!(
                "ChemDraft update helper: {} (exit {})",
                refusal.reason(),
                refusal.exit_code()
            );
            refusal.exit_code()
        }
    };
    Some(code)
}

#[cfg(not(target_os = "linux"))]
pub fn install_helper_requested() -> Option<i32> {
    None
}

#[cfg(target_os = "linux")]
mod linux {
    use std::ffi::OsString;
    use std::path::Path;
    use std::process::{Command, Stdio};

    use super::{
        authorize, compare_versions_command, dpkg_install_command, dpkg_outcome, installed_version,
        installed_version_command, newer_outcome, parse_helper_args, read_staged_package,
        verify_package, CommandLine, RootRefusal, RootStaging, MAX_PACKAGE_BYTES,
        ROOT_STAGING_PARENT, UPDATER_PUBLIC_KEY,
    };

    fn command(line: &CommandLine) -> Command {
        let mut command = Command::new(line.program);
        command
            .args(&line.args)
            .env_clear()
            .envs(line.env.iter().copied())
            .current_dir("/")
            .stdin(Stdio::null());
        command
    }

    pub(super) fn install(args: &[OsString]) -> Result<(), RootRefusal> {
        let request = parse_helper_args(args)?;
        // SAFETY: geteuid has no preconditions and cannot fail.
        let euid = unsafe { libc::geteuid() };
        authorize(euid, std::env::var_os("PKEXEC_UID").as_deref())?;
        let bytes = read_staged_package(&request.package, MAX_PACKAGE_BYTES)?;
        let control = verify_package(&bytes, &request.signature, UPDATER_PUBLIC_KEY)?;

        let query = command(&installed_version_command())
            .stderr(Stdio::null())
            .output()
            .map_err(|_| RootRefusal::InstalledVersionUnknown)?;
        let installed = installed_version(query.status.code(), &query.stdout)?;
        let compared = command(&compare_versions_command(&control.version, &installed))
            .status()
            .map_err(|_| RootRefusal::InstalledVersionUnknown)?;
        newer_outcome(compared.code())?;

        let staging = RootStaging::create(Path::new(ROOT_STAGING_PARENT), &bytes)
            .map_err(|_| RootRefusal::StagingFailed)?;
        drop(bytes);
        let status = command(&dpkg_install_command(staging.package())).status();
        let outcome = match status {
            Ok(status) => dpkg_outcome(status.code()),
            Err(_) => Err(RootRefusal::DpkgStopped),
        };
        drop(staging);
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use base64::Engine;

    // A throwaway minisign key made for these tests only (`tauri signer generate`, no password),
    // and two tiny .deb files signed with it: ChemDraft's package name, and another one. The
    // private key was discarded; it signs nothing else.
    const TEST_PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU0RjA2NDNFNzZBRDREQUQKUldTdFRhMTJQbVR3VkErTmlWRWIxeWRWOFhwRUIzNG5ZN0lNUGlZbW1TQWdTcUNlUTJ5N2psYmcK";
    const GOOD_DEB: &str = "ITxhcmNoPgpkZWJpYW4tYmluYXJ5ICAgMCAgICAgICAgICAgMCAgICAgMCAgICAgMTAwNjQ0ICA0ICAgICAgICAgYAoyLjAKY29udHJvbC50YXIuZ3ogIDAgICAgICAgICAgIDAgICAgIDAgICAgIDEwMDY0NCAgMTk0ICAgICAgIGAKH4sIAAAAAAAC/+3NwYrCMBDG8Z77FHkBa+OWCr2JvS548h5i1KA2Mh1hH9/Ywx72sHtZBeH/gzBDZj6mmvs0qKRz8Tx11jbNVLOftbbN8ruf/q39sMvC1MUL3EZ1ks9LSvrb3l/zN7Vx/uQOoTP+GC6znbi9ltsgY0xDZ2y1qNpyJf4YNXi9Sd5zl13blJ8uDppfkM6sc7Kfgn0YvcSrTmENo5p9/HrEygIAAAAAAAAAAAAAAAAA8L/usBLsPQAoAABkYXRhLnRhci5neiAgICAgMCAgICAgICAgICAgMCAgICAgMCAgICAgMTAwNjQ0ICA0NSAgICAgICAgYAofiwgAAAAAAAL/7cEBDQAAAMKg909tDjegAAAAAAAAAAAAgDcDmt4dJwAoAAAK";
    const GOOD_DEB_SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTdFRhMTJQbVR3Vk0rMlAraGFzQ3NES3FRSUxjaHZJMmdPZ1plRzRPMlVQV2tENUR3WmdOdWNuSFdWTUNmb2VhYXE3L0hHd0hEY3JZZVljVGFldm5pTldUWFg5K05PVEFrPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NjI4MTM1CWZpbGU6Z29vZC5kZWIKR2VIbFpHWnduK2xweEQvK3FjZlB6WlRsa2hFTXRjeDlTc1M3OGJFaVU1OW9qVStSZkpCS3VtUG5LNkkwQ28zR0I1VkhmWmpOSHgrcVpJWHlaOGtTQnc9PQo=";
    const OTHER_DEB: &str = "ITxhcmNoPgpkZWJpYW4tYmluYXJ5ICAgMCAgICAgICAgICAgMCAgICAgMCAgICAgMTAwNjQ0ICA0ICAgICAgICAgYAoyLjAKY29udHJvbC50YXIuZ3ogIDAgICAgICAgICAgIDAgICAgIDAgICAgIDEwMDY0NCAgMTkxICAgICAgIGAKH4sIAAAAAAAC/+3NzWoCQQzA8T3PU8wLaHfpIri3Qq+CIPQ+jKkO1Z0lG6GP31EPgge9aEH4/0II5INM32LuTfOuep66mLXtqRbXtW4us3O/ad6btvJ19Q8OowUt7zVnu7V3b/6iliH+hI10PttWdBKGwX2Jjin3nZ9PS7gPjdtkEu2gZS3s17PWLULqraRo51d5L7kX9ylj1DTY6dRkNP+dfo9HrgIAAAAAAAAAAAAAAAAAPNwfVjYccQAoAAAKZGF0YS50YXIuZ3ogICAgIDAgICAgICAgICAgIDAgICAgIDAgICAgIDEwMDY0NCAgNDUgICAgICAgIGAKH4sIAAAAAAAC/+3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAIA3A5reHScAKAAACg==";
    const OTHER_DEB_SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTdFRhMTJQbVR3Vk9mOTB1U2c5RzlYbnovVFN1eFJnbStOOEd3a2dERWJwS0dxc0llSVIzYTl6RkRSSjVKdjNpWFowdjA2bTNMUEx4RlN6aDZrMGdBcnRwRUNWdmpGeUFvPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NjI4MTM1CWZpbGU6b3RoZXIuZGViCndwMjJ0TGZCd2pVNUNqSFZ0OElkek81d2lTZUpmV0YrR2hwVDJ2Qzl0cjEzZHVMUlYrVWk1QkNVZDZScXpFcUhVeTViQzJpYlZEb0puRHBISkFCNENBPT0K";

    fn bytes(base64_text: &str) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD
            .decode(base64_text)
            .unwrap()
    }

    fn args(items: &[&str]) -> Vec<OsString> {
        items.iter().map(OsString::from).collect()
    }

    #[test]
    fn the_compiled_in_key_is_the_updater_key() {
        let config_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        for file in ["tauri.linux.conf.json", "tauri.windows.conf.json"] {
            let config: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(config_dir.join(file)).unwrap())
                    .unwrap();
            assert_eq!(
                config["plugins"]["updater"]["pubkey"].as_str(),
                Some(UPDATER_PUBLIC_KEY),
                "{file}"
            );
        }
    }

    #[test]
    fn the_polkit_action_names_the_packaged_binary_and_the_flag() {
        let config_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let linux: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(config_dir.join("tauri.linux.conf.json")).unwrap(),
        )
        .unwrap();
        let source = linux["bundle"]["linux"]["deb"]["files"]
            ["/usr/share/polkit-1/actions/org.chemdraft.update.policy"]
            .as_str()
            .expect("the .deb installs the polkit action");
        let policy = std::fs::read_to_string(config_dir.join(source)).unwrap();
        for expected in [
            format!("<action id=\"{POLKIT_ACTION_ID}\">"),
            format!(
                "<annotate key=\"org.freedesktop.policykit.exec.path\">{PACKAGED_BINARY}</annotate>"
            ),
            format!(
                "<annotate key=\"org.freedesktop.policykit.exec.argv1\">{INSTALL_UPDATE_FLAG}</annotate>"
            ),
        ] {
            assert!(policy.contains(&expected), "{expected}");
        }
    }

    #[test]
    fn the_helper_takes_exactly_the_flag_a_path_and_a_signature() {
        assert_eq!(
            parse_helper_args(&args(&[
                PACKAGED_BINARY,
                INSTALL_UPDATE_FLAG,
                "/tmp/chemdraft-update-1/chemdraft-update.deb",
                GOOD_DEB_SIGNATURE
            ])),
            Ok(HelperRequest {
                package: PathBuf::from("/tmp/chemdraft-update-1/chemdraft-update.deb"),
                signature: GOOD_DEB_SIGNATURE.to_owned()
            })
        );
        for refused in [
            args(&[PACKAGED_BINARY]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG, "/tmp/a.deb"]),
            args(&[
                PACKAGED_BINARY,
                INSTALL_UPDATE_FLAG,
                "/tmp/a.deb",
                "c2ln",
                "extra",
            ]),
            args(&[PACKAGED_BINARY, "--install-update", "/tmp/a.deb", "c2ln"]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG, "a.deb", "c2ln"]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG, "/", "c2ln"]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG, "/tmp/a.deb", ""]),
            args(&[PACKAGED_BINARY, INSTALL_UPDATE_FLAG, "/tmp/a.deb", "-rf"]),
            args(&[
                PACKAGED_BINARY,
                INSTALL_UPDATE_FLAG,
                "/tmp/a.deb",
                "c2ln\nx",
            ]),
            args(&[
                PACKAGED_BINARY,
                INSTALL_UPDATE_FLAG,
                "/tmp/a.deb",
                &"A".repeat(5000),
            ]),
        ] {
            assert_eq!(
                parse_helper_args(&refused),
                Err(RootRefusal::Usage),
                "{refused:?}"
            );
        }
    }

    #[test]
    fn only_root_through_pkexec_may_install() {
        assert_eq!(authorize(0, Some(OsStr::new("1000"))), Ok(()));
        for (euid, caller) in [
            (1000, Some("1000")),
            (0, None),
            (0, Some("")),
            (0, Some("ada")),
            (1000, None),
        ] {
            assert_eq!(
                authorize(euid, caller.map(OsStr::new)),
                Err(RootRefusal::NotAuthorized),
                "{euid} {caller:?}"
            );
        }
    }

    #[test]
    fn a_signed_chemdraft_package_passes() {
        assert_eq!(
            verify_package(&bytes(GOOD_DEB), GOOD_DEB_SIGNATURE, TEST_PUBLIC_KEY),
            Ok(DebControl {
                package: DEB_PACKAGE_NAME.into(),
                version: "1.2.6".into()
            })
        );
    }

    #[test]
    fn changed_bytes_fail_the_signature_check() {
        let mut tampered = bytes(GOOD_DEB);
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert_eq!(
            verify_package(&tampered, GOOD_DEB_SIGNATURE, TEST_PUBLIC_KEY),
            Err(RootRefusal::BadSignature)
        );
        // Another file's valid signature, the real key, and garbage are all refused.
        assert_eq!(
            verify_package(&bytes(GOOD_DEB), OTHER_DEB_SIGNATURE, TEST_PUBLIC_KEY),
            Err(RootRefusal::BadSignature)
        );
        assert_eq!(
            verify_package(&bytes(GOOD_DEB), GOOD_DEB_SIGNATURE, UPDATER_PUBLIC_KEY),
            Err(RootRefusal::BadSignature)
        );
        for signature in ["", "c2ln", "!!!!"] {
            assert_eq!(
                verify_package(&bytes(GOOD_DEB), signature, TEST_PUBLIC_KEY),
                Err(RootRefusal::BadSignature)
            );
        }
    }

    #[test]
    fn a_signed_package_of_another_name_is_refused() {
        assert_eq!(
            read_deb_control(&bytes(OTHER_DEB)),
            Ok(DebControl {
                package: "other-app".into(),
                version: "9.9.9".into()
            })
        );
        assert_eq!(
            verify_package(&bytes(OTHER_DEB), OTHER_DEB_SIGNATURE, TEST_PUBLIC_KEY),
            Err(RootRefusal::NotChemDraftPackage)
        );
    }

    #[test]
    fn anything_but_a_debian_package_is_not_chemdrafts() {
        let good = bytes(GOOD_DEB);
        let mut wrong_format = good.clone();
        // debian-binary's "2.0" becomes "3.0".
        let position = good.windows(4).position(|w| w == b"2.0\n").unwrap();
        wrong_format[position] = b'3';
        for refused in [
            Vec::new(),
            b"\x7fELF\x02\x01\x01".to_vec(),
            b"!<arch>\n".to_vec(),
            good[..good.len() / 2].to_vec(),
            wrong_format,
        ] {
            assert_eq!(
                read_deb_control(&refused),
                Err(RootRefusal::NotChemDraftPackage)
            );
        }
    }

    #[test]
    fn control_fields_are_read_strictly() {
        assert_eq!(
            parse_control("Package: chem-draft\nversion: 1:1.2.6~beta+1\nDescription: x\n y\n"),
            Some(DebControl {
                package: "chem-draft".into(),
                version: "1:1.2.6~beta+1".into()
            })
        );
        for refused in [
            "Version: 1.2.6\n",
            "Package: chem-draft\n",
            "Package: chem-draft\nPackage: other\nVersion: 1.2.6\n",
            "Package: chem-draft\nVersion: -1.2.6\n",
            "Package: chem-draft\nVersion: 1.2.6 ; rm\n",
            "Package: Chem-Draft\nVersion: 1.2.6\n",
        ] {
            assert_eq!(parse_control(refused), None, "{refused:?}");
        }
    }

    #[test]
    fn only_a_strictly_newer_version_installs() {
        assert_eq!(
            installed_version(Some(0), b"1.2.5\n"),
            Ok("1.2.5".to_owned())
        );
        assert_eq!(
            installed_version(Some(0), b"1.2.5~beta"),
            Ok("1.2.5~beta".to_owned())
        );
        for (code, stdout) in [
            (Some(1), &b"1.2.5"[..]),
            (Some(0), b""),
            (None, b"1.2.5"),
            (Some(0), b"--force"),
        ] {
            assert_eq!(
                installed_version(code, stdout),
                Err(RootRefusal::InstalledVersionUnknown)
            );
        }
        assert_eq!(newer_outcome(Some(0)), Ok(()));
        assert_eq!(newer_outcome(Some(1)), Err(RootRefusal::NotNewer));
        assert_eq!(
            newer_outcome(Some(2)),
            Err(RootRefusal::InstalledVersionUnknown)
        );
        assert_eq!(
            newer_outcome(None),
            Err(RootRefusal::InstalledVersionUnknown)
        );
    }

    #[test]
    fn system_tools_run_by_absolute_path_with_a_minimal_environment() {
        let env = vec![
            (
                "PATH",
                "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            ),
            ("DEBIAN_FRONTEND", "noninteractive"),
        ];
        assert_eq!(
            installed_version_command(),
            CommandLine {
                program: "/usr/bin/dpkg-query",
                args: args(&["-W", "-f=${Version}", "chem-draft"]),
                env: env.clone()
            }
        );
        assert_eq!(
            compare_versions_command("1.2.6", "1.2.5~beta"),
            CommandLine {
                program: "/usr/bin/dpkg",
                args: args(&["--compare-versions", "1.2.6", "gt", "1.2.5~beta"]),
                env: env.clone()
            }
        );
        assert_eq!(
            dpkg_install_command(Path::new("/var/cache/chemdraft-update-abc123/update.deb")),
            CommandLine {
                program: "/usr/bin/dpkg",
                args: args(&["-i", "/var/cache/chemdraft-update-abc123/update.deb"]),
                env
            }
        );
    }

    #[test]
    fn the_elevated_command_is_pkexec_running_chemdrafts_own_binary() {
        let (program, arguments) = pkexec_command(
            Path::new("/tmp/chemdraft-update-0011/chemdraft-update.deb"),
            GOOD_DEB_SIGNATURE,
        );
        assert_eq!(program, "/usr/bin/pkexec");
        assert_eq!(
            arguments,
            args(&[
                "--disable-internal-agent",
                "/usr/bin/chemdraft",
                "--chemdraft-install-update",
                "/tmp/chemdraft-update-0011/chemdraft-update.deb",
                GOOD_DEB_SIGNATURE,
            ])
        );
        // What the elevated side parses is exactly what the unprivileged side builds.
        let mut argv = vec![OsString::from(PACKAGED_BINARY)];
        argv.extend(arguments.into_iter().skip(2));
        assert!(parse_helper_args(&argv).is_ok());
        assert!(!format!("{program} {argv:?}").contains("sudo"));
    }

    #[test]
    fn dpkg_codes_pass_through_and_refusals_have_their_own() {
        assert_eq!(dpkg_outcome(Some(0)), Ok(()));
        assert_eq!(dpkg_outcome(Some(1)), Err(RootRefusal::DpkgFailed(1)));
        assert_eq!(dpkg_outcome(Some(2)), Err(RootRefusal::DpkgFailed(2)));
        assert_eq!(dpkg_outcome(Some(100)), Err(RootRefusal::DpkgStopped));
        assert_eq!(dpkg_outcome(None), Err(RootRefusal::DpkgStopped));

        let named = [
            RootRefusal::Usage,
            RootRefusal::NotAuthorized,
            RootRefusal::Unreadable,
            RootRefusal::BadSignature,
            RootRefusal::NotChemDraftPackage,
            RootRefusal::NotNewer,
            RootRefusal::StagingFailed,
            RootRefusal::DpkgStopped,
            RootRefusal::InstalledVersionUnknown,
        ];
        let mut codes: Vec<i32> = named.iter().map(|r| r.exit_code()).collect();
        assert_eq!(codes, (64..=72).collect::<Vec<_>>());
        codes.dedup();
        assert_eq!(codes.len(), named.len());
        for refusal in named {
            assert_eq!(
                RootRefusal::from_exit_code(refusal.exit_code()),
                Some(refusal)
            );
        }
        assert_eq!(
            RootRefusal::from_exit_code(1),
            Some(RootRefusal::DpkgFailed(1))
        );
        // Success and pkexec's own codes are never refusals.
        for code in [0, 126, 127, 73, 255, -1] {
            assert_eq!(RootRefusal::from_exit_code(code), None, "{code}");
        }
    }

    #[cfg(unix)]
    fn temp_folder(name: &str) -> PathBuf {
        let mut random = [0_u8; 6];
        getrandom::fill(&mut random).unwrap();
        let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let folder = std::env::temp_dir().join(format!("chemdraft-root-test-{name}-{suffix}"));
        std::fs::create_dir(&folder).unwrap();
        folder
    }

    #[cfg(unix)]
    #[test]
    fn the_staged_package_is_read_once_and_only_from_a_regular_file() {
        let folder = temp_folder("read");
        let package = folder.join("chemdraft-update.deb");
        std::fs::write(&package, b"package bytes").unwrap();
        assert_eq!(
            read_staged_package(&package, 1024),
            Ok(b"package bytes".to_vec())
        );
        // Too large, missing, a folder, a symlink to the real file, and a FIFO are all refused
        // (the FIFO without hanging).
        assert_eq!(
            read_staged_package(&package, 4),
            Err(RootRefusal::Unreadable)
        );
        assert_eq!(
            read_staged_package(&folder.join("missing.deb"), 1024),
            Err(RootRefusal::Unreadable)
        );
        assert_eq!(
            read_staged_package(&folder, 1024),
            Err(RootRefusal::Unreadable)
        );
        let link = folder.join("link.deb");
        std::os::unix::fs::symlink(&package, &link).unwrap();
        assert_eq!(
            read_staged_package(&link, 1024),
            Err(RootRefusal::Unreadable)
        );
        let fifo = folder.join("fifo.deb");
        let fifo_path =
            std::ffi::CString::new(std::os::unix::ffi::OsStrExt::as_bytes(fifo.as_os_str()))
                .unwrap();
        // SAFETY: a valid NUL-terminated path.
        assert_eq!(unsafe { libc::mkfifo(fifo_path.as_ptr(), 0o600) }, 0);
        assert_eq!(
            read_staged_package(&fifo, 1024),
            Err(RootRefusal::Unreadable)
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_root_copy_is_private_and_removed_afterwards() {
        use std::os::unix::fs::PermissionsExt;
        let parent = temp_folder("staging");
        let staging = RootStaging::create(&parent, b"verified bytes").unwrap();
        let copy = staging.package().to_path_buf();
        let folder = copy.parent().unwrap().to_path_buf();
        assert!(folder
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("chemdraft-update-"));
        assert_eq!(folder.parent(), Some(parent.as_path()));
        assert_eq!(
            std::fs::metadata(&folder).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            std::fs::metadata(&copy).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(std::fs::read(&copy).unwrap(), b"verified bytes");
        drop(staging);
        assert!(!folder.exists());
        std::fs::remove_dir_all(&parent).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn staging_fails_cleanly_when_the_parent_is_missing() {
        let folder = temp_folder("missing-parent");
        assert!(RootStaging::create(&folder.join("absent"), b"x").is_err());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
