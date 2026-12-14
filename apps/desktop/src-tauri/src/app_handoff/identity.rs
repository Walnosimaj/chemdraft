//! The identity of a chosen app and its companion: their paths, SHA-256 digests and signing
//! identities, recorded at consent and checked again before every launch.
//!
//! On macOS an app opens through LaunchServices (`/usr/bin/open` with the bundle path). Right
//! before the open starts, the bundle's path is resolved again, its main executable is looked up
//! again from its Info.plist, and that executable is hashed again; the open starts only if the
//! path, the executable and its digest all match the consented identity.
//!
//! A companion step's executable is read and hashed again the same way, through one handle, and
//! its process starts suspended: it runs only once verified to run those bytes
//! (`runner::spawn_verify`).
use super::{
    command_line::{self, OpenRoute, Pipeline, Platform},
    runner, temp_files,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Identity {
    pub main: ExecutableIdentity,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion: Option<ExecutableIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    bundle_id: Option<String>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ExecutableIdentity {
    path: PathBuf,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    signing_identity: Option<String>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
    /// The file's stamp when it was last measured, kept for the launch that measurement verified
    /// and never stored.
    #[cfg(target_os = "macos")]
    #[serde(skip)]
    measured: Option<runner::spawn_verify::Stamp>,
}

fn file_hash(file: &mut fs::File) -> io::Result<String> {
    let mut hash = Sha256::new();
    io::copy(file, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

impl ExecutableIdentity {
    #[cfg(target_os = "macos")]
    fn recheck_bytes(&self) -> Result<(), Error> {
        if self.path.canonicalize().map_err(|_| Error::Changed)? != self.path {
            return Err(Error::Changed);
        }
        let mut file = temp_files::open_plain_file(&self.path).map_err(|_| Error::Changed)?;
        if file_hash(&mut file).map_err(|_| Error::Changed)? != self.sha256 {
            return Err(Error::Changed);
        }
        #[cfg(test)]
        hashing::hashed();
        Ok(())
    }

    /// Reads the executable again through one handle, whole, and checks that its bytes still hash
    /// to the recorded digest. The handle and those bytes' code directory hashes go to the start,
    /// which confirms that its process runs this very file.
    #[cfg(target_os = "macos")]
    fn reread(&self) -> Result<runner::spawn_verify::Expected, Error> {
        use runner::spawn_verify::Expected;
        if self.path.canonicalize().map_err(|_| Error::Changed)? != self.path {
            return Err(Error::Changed);
        }
        let file = temp_files::open_plain_file(&self.path).map_err(|_| Error::Changed)?;
        let expected =
            Expected::read(file, &self.sha256).map_err(|unread| self.unread_error(unread))?;
        #[cfg(test)]
        hashing::hashed();
        Ok(expected)
    }

    fn measure(
        path: &Path,
        signed_object: &Path,
        held: &mut Vec<fs::File>,
        unreadable: Error,
    ) -> Result<Self, Error> {
        let mut options = fs::OpenOptions::new();
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
            options.share_mode(FILE_SHARE_READ);
        }
        let mut file = temp_files::open_plain_with(path, &mut options).map_err(|_| unreadable)?;
        #[cfg(target_os = "macos")]
        let measured = runner::spawn_verify::Stamp::of(&file).map_err(|_| unreadable)?;
        let sha256 = file_hash(&mut file).map_err(|_| unreadable)?;
        let signing_identity = signature(signed_object)?;
        held.push(file);
        Ok(Self {
            path: path.to_owned(),
            sha256,
            signing_identity,
            extra: BTreeMap::new(),
            #[cfg(target_os = "macos")]
            measured: Some(measured),
        })
    }

    /// The error for this executable when it could not be read for a start. Only one that was
    /// already too large when it was measured, and is unchanged since, is reported as too large to
    /// check: its bytes were never compared with the recorded digest. One that grew, or was
    /// replaced, after it was measured has changed.
    #[cfg(target_os = "macos")]
    fn unread_error(&self, unread: runner::spawn_verify::Unread) -> Error {
        use runner::spawn_verify::{Unread, TOO_LARGE};
        match unread {
            Unread::TooLarge(found) if self.measured == Some(found) => {
                Error::Unverifiable(TOO_LARGE)
            }
            Unread::TooLarge(_) | Unread::Changed => Error::Changed,
        }
    }

    pub(super) fn matches(&self, other: &Self) -> bool {
        self.path == other.path
            && self.sha256 == other.sha256
            && self.signing_identity == other.signing_identity
    }

    fn update_from(&mut self, current: &Self) {
        self.path.clone_from(&current.path);
        self.sha256.clone_from(&current.sha256);
        self.signing_identity.clone_from(&current.signing_identity);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Error {
    Missing,
    Changed,
    ToolMissing,
    /// The companion executable could not be checked before its start, for the reason given. It
    /// was not found to differ from the consented one.
    #[cfg(target_os = "macos")]
    Unverifiable(&'static str),
    #[cfg(any(windows, target_os = "macos"))]
    Signature(&'static str),
    #[cfg(windows)]
    WinTrust(i32),
}

impl Error {
    pub fn message(self) -> String {
        match self {
            #[cfg(any(windows, target_os = "macos"))]
            Self::Signature(message) => message,
            #[cfg(target_os = "macos")]
            Self::Unverifiable(message) => message,
            #[cfg(windows)]
            Self::WinTrust(status) => {
                use windows_sys::Win32::Foundation::{CERT_E_UNTRUSTEDROOT, TRUST_E_BAD_DIGEST};
                let reason = match status {
                    TRUST_E_BAD_DIGEST => "the executable digest does not match its signature",
                    CERT_E_UNTRUSTEDROOT => "the publisher certificate has an untrusted root",
                    _ => "Windows did not establish trust in the signature",
                };
                return format!(
                    "Authenticode verification failed: {reason} (WinVerifyTrust 0x{status:08X})."
                );
            }
            Self::Missing => "The chosen app is missing. Choose it again.",
            Self::Changed => "The chosen app or its companion changed. Choose the app again.",
            Self::ToolMissing => {
                "The declared companion executable is missing or leaves the app folder."
            }
        }
        .to_owned()
    }
}

pub(super) struct App {
    pub path: PathBuf,
    pub name: String,
    pub identity: Identity,
}

fn extension_is(path: &Path, expected: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(expected))
}

pub(super) fn valid_pick(platform: Platform, path: &Path) -> bool {
    extension_is(
        path,
        match platform {
            Platform::Mac => "app",
            Platform::Windows => "exe",
        },
    )
}

fn bundle_executable(bundle: &Path, plist: &Path) -> Result<PathBuf, Error> {
    let name = plist_key(plist, "CFBundleExecutable").ok_or(Error::Changed)?;
    if name.is_empty()
        || name.chars().any(temp_files::unsafe_name_char)
        || matches!(name.as_str(), "." | "..")
    {
        return Err(Error::Changed);
    }
    temp_files::plain_path(
        bundle,
        &Path::new("Contents").join("MacOS").join(name),
        false,
    )
    .map_err(|_| Error::Changed)
}

impl App {
    pub(super) fn read(
        platform: Platform,
        path: &Path,
        pipeline: Option<&Pipeline>,
    ) -> Result<Self, Error> {
        Self::read_holding(platform, path, pipeline, &mut Vec::new())
    }

    fn read_holding(
        platform: Platform,
        path: &Path,
        pipeline: Option<&Pipeline>,
        held: &mut Vec<fs::File>,
    ) -> Result<Self, Error> {
        if !valid_pick(platform, path) {
            return Err(Error::Changed);
        }
        let metadata = fs::symlink_metadata(path).map_err(|error| {
            if error.kind() == io::ErrorKind::NotFound {
                Error::Missing
            } else {
                Error::Changed
            }
        })?;
        if temp_files::reparse(&metadata) {
            return Err(Error::Changed);
        }
        let path = path.canonicalize().map_err(|_| Error::Changed)?;
        if !valid_pick(platform, &path) {
            return Err(Error::Changed);
        }
        let (main, root, bundle_id) = match platform {
            Platform::Mac if metadata.is_dir() => {
                let plist = temp_files::plain_path(
                    &path,
                    Path::new("Contents").join("Info.plist").as_path(),
                    false,
                )
                .map_err(|_| Error::Changed)?;
                let main = bundle_executable(&path, &plist)?;
                (
                    main,
                    path.as_path(),
                    plist_key(&plist, "CFBundleIdentifier"),
                )
            }
            Platform::Windows if metadata.is_file() => {
                (path.clone(), path.parent().ok_or(Error::Changed)?, None)
            }
            _ => return Err(Error::Changed),
        };
        let main = ExecutableIdentity::measure(&main, &path, held, Error::Changed)?;
        let companion = pipeline
            .map(|pipeline| {
                let relative = pipeline
                    .tool_path(platform)
                    .map_err(|_| Error::ToolMissing)?;
                let tool = temp_files::plain_path(root, &relative, false)
                    .map_err(|_| Error::ToolMissing)?;
                ExecutableIdentity::measure(&tool, &tool, held, Error::ToolMissing)
            })
            .transpose()?;
        let name = path
            .file_stem()
            .ok_or(Error::Changed)?
            .to_string_lossy()
            .into_owned();
        Ok(Self {
            path,
            name,
            identity: Identity {
                main,
                companion,
                bundle_id,
                extra: BTreeMap::new(),
            },
        })
    }

    pub(super) fn verify(
        &self,
        platform: Platform,
        pipeline: Option<&Pipeline>,
    ) -> Result<Self, Error> {
        self.verify_holding(platform, pipeline, &mut Vec::new())
    }

    fn verify_holding(
        &self,
        platform: Platform,
        pipeline: Option<&Pipeline>,
        held: &mut Vec<fs::File>,
    ) -> Result<Self, Error> {
        let current =
            Self::read_holding(platform, &self.path, pipeline, held).map_err(|error| {
                if error == Error::ToolMissing && self.identity.companion.is_some() {
                    Error::Changed
                } else {
                    error
                }
            })?;
        if self.path != current.path || !self.identity.matches(&current.identity) {
            return Err(Error::Changed);
        }
        Ok(current)
    }

    pub(super) fn tool(&self) -> Option<&Path> {
        self.identity
            .companion
            .as_ref()
            .map(|companion| companion.path.as_path())
    }

    pub(super) fn tool_for_spawn(&self) -> Result<runner::Program<'_>, Error> {
        let companion = self.identity.companion.as_ref().ok_or(Error::ToolMissing)?;
        // Called inside the process registry's start callback. On Windows the handles from
        // with_verified_launch still deny replacement until the process has started. macOS needs
        // a fresh path lookup and hash, and the start confirms its process runs those bytes.
        #[cfg(target_os = "macos")]
        let program = runner::Program::confirmed(&companion.path, companion.reread()?);
        #[cfg(not(target_os = "macos"))]
        let program = runner::Program::held(&companion.path);
        Ok(program)
    }

    pub(super) fn with_verified_launch<T>(
        &self,
        platform: Platform,
        pipeline: Option<&Pipeline>,
        launch: impl FnOnce(&Self) -> T,
    ) -> Result<T, Error> {
        // Keep the exact handles used for hashing through the launch callback, including
        // CreateProcess for companion steps. Windows denies writes and deletion while held.
        let mut held = Vec::new();
        let current = self.verify_holding(platform, pipeline, &mut held)?;
        // Hashing/signature checks take time. Look for replaced final components again before
        // handing the exact verified paths to the launcher.
        let plain = |path: &Path, directory: bool| {
            fs::symlink_metadata(path).is_ok_and(|meta| {
                !temp_files::reparse(&meta)
                    && if directory {
                        meta.is_dir()
                    } else {
                        meta.is_file()
                    }
            }) && path.canonicalize().is_ok_and(|canonical| canonical == path)
        };
        if !plain(&current.path, platform == Platform::Mac)
            || (platform == Platform::Mac && !plain(&current.identity.main.path, false))
            || current.tool().is_some_and(|path| !plain(path, false))
        {
            return Err(Error::Changed);
        }
        Ok(launch(&current))
    }

    /// Starts opening `file` in this app if `live` still holds right before the open starts
    /// (`None`: nothing started). Only starting it belongs in a click's launch boundary; read the
    /// receipt with `Opening::accepted` after leaving it.
    pub(super) fn open(
        &self,
        platform: Platform,
        file: &Path,
        live: impl FnOnce() -> bool,
    ) -> io::Result<Option<Opening>> {
        self.start_open(
            platform,
            command_line::open_command(
                platform,
                &self.path,
                &self.identity.main.path,
                file,
                OpenRoute::Document,
            ),
            live,
        )
    }

    pub(super) fn open_companion(
        &self,
        platform: Platform,
        file: &Path,
        workspace_output: bool,
        live: impl FnOnce() -> bool,
    ) -> io::Result<Option<Opening>> {
        self.start_open(
            platform,
            command_line::companion_open_command(
                platform,
                &self.path,
                &self.identity.main.path,
                file,
                workspace_output,
                || self.is_running(),
            ),
            live,
        )
    }

    #[cfg(target_os = "macos")]
    fn is_running(&self) -> bool {
        use objc2_app_kit::NSRunningApplication;
        use objc2_foundation::NSString;

        self.running_bundle_matches(|id| {
            objc2::rc::autoreleasepool(|_| {
                NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(
                    id,
                ))
                .iter()
                .filter(|app| !app.isTerminated())
                .filter_map(|app| app.bundleURL()?.to_file_path())
                .collect()
            })
        })
    }

    #[cfg(target_os = "macos")]
    fn running_bundle_matches(&self, lookup: impl FnOnce(&str) -> Vec<PathBuf>) -> bool {
        self.identity.bundle_id.as_deref().is_some_and(|id| {
            lookup(id)
                .iter()
                .any(|path| path.canonicalize().is_ok_and(|path| path == self.path))
        })
    }

    #[cfg(not(target_os = "macos"))]
    fn is_running(&self) -> bool {
        false
    }

    /// `live` is checked last, right before the open starts: on macOS rereading and hashing the
    /// app's executable comes first and takes time, and the click can end meanwhile.
    fn start_open(
        &self,
        platform: Platform,
        (program, args): (PathBuf, Vec<OsString>),
        live: impl FnOnce() -> bool,
    ) -> io::Result<Option<Opening>> {
        let mut command = Command::new(program);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            use windows_sys::Win32::System::Threading::{
                CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS,
            };
            command.creation_flags(CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS);
        }
        #[cfg(target_os = "macos")]
        if platform == Platform::Mac {
            self.recheck_bundle_executable()?;
        }
        if !live() {
            return Ok(None);
        }
        if platform == Platform::Mac {
            // open exits after submitting the LaunchServices request. The GUI app has
            // its own lifetime, so checking this receipt does not wait on or own it.
            return start_process(&mut command)
                .map(|open| Some(Opening::LaunchServicesRequest(open)));
        }
        // On Windows the process is the GUI app itself. Drop the detached process handle.
        start_process(&mut command)?;
        Ok(Some(Opening::started()))
    }

    #[cfg(target_os = "macos")]
    fn recheck_bundle_executable(&self) -> io::Result<()> {
        let changed = || io::Error::new(io::ErrorKind::PermissionDenied, Error::Changed.message());
        if self.path.canonicalize()? != self.path {
            return Err(changed());
        }
        let plist =
            temp_files::plain_path(&self.path, &Path::new("Contents").join("Info.plist"), false)?;
        let executable = bundle_executable(&self.path, &plist).map_err(|_| changed())?;
        if executable != self.identity.main.path {
            return Err(changed());
        }
        self.identity.main.recheck_bytes().map_err(|_| changed())
    }
}

/// Starts `command`. On macOS it starts while no companion start is creating its pipes
/// (`runner::spawn_verify::outside_pipe_creation`), so the new process holds none of their ends.
#[cfg(target_os = "macos")]
fn start_process(command: &mut Command) -> io::Result<Child> {
    runner::spawn_verify::outside_pipe_creation(|| command.spawn())
}

#[cfg(not(target_os = "macos"))]
fn start_process(command: &mut Command) -> io::Result<Child> {
    command.spawn()
}

/// `Command::output` through `start_process`: the output and errors are captured, and only the
/// start itself waits for pipe creation.
#[cfg(target_os = "macos")]
fn output(command: &mut Command) -> io::Result<std::process::Output> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    start_process(command)?.wait_with_output()
}

/// Lets a test act on the thread that rereads and hashes an executable, right after the hash.
#[cfg(all(test, target_os = "macos"))]
pub(super) mod hashing {
    use std::cell::RefCell;

    thread_local! {
        static HOOK: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
    }

    /// Calls `hook` each time this thread finishes hashing an executable again before a launch.
    pub(in crate::app_handoff) fn on_hash(hook: impl Fn() + 'static) {
        HOOK.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
    }

    pub(super) fn hashed() {
        HOOK.with(|slot| {
            if let Some(hook) = &*slot.borrow() {
                hook();
            }
        });
    }
}

/// An open that has started. On macOS `/usr/bin/open` exits once LaunchServices has taken the
/// request, so its exit status is the receipt. How long that takes is up to LaunchServices and
/// the opened app, so the receipt is read outside the launch boundary and every lock. On Windows
/// the started process is the app itself, and starting it is the receipt.
#[must_use = "read the receipt with `accepted`, after the launch boundary"]
pub(super) enum Opening {
    LaunchServicesRequest(Child),
    ProcessStarted,
}

impl Opening {
    /// An open whose start is its receipt.
    pub(super) fn started() -> Self {
        Self::ProcessStarted
    }

    pub(super) fn accepted(self) -> io::Result<()> {
        // Both success paths are receipts for sending a request. Neither platform supplies
        // an acknowledgment that the destination actually read the document.
        let Self::LaunchServicesRequest(mut open) = self else {
            return Ok(());
        };
        if open.wait()?.success() {
            Ok(())
        } else {
            Err(io::Error::other(
                "LaunchServices rejected the request to open the handoff file.",
            ))
        }
    }
}

impl Identity {
    pub(super) fn update_from(&mut self, current: &Self) {
        self.main.update_from(&current.main);
        self.bundle_id.clone_from(&current.bundle_id);
        if let (Some(previous), Some(tool)) = (&mut self.companion, &current.companion) {
            previous.update_from(tool);
        } else {
            self.companion.clone_from(&current.companion);
        }
    }

    pub(super) fn main_matches(&self, other: &Self) -> bool {
        self.main.matches(&other.main) && self.bundle_id == other.bundle_id
    }

    pub(super) fn matches(&self, other: &Self) -> bool {
        self.main_matches(other)
            && match (&self.companion, &other.companion) {
                (Some(first), Some(second)) => first.matches(second),
                (None, None) => true,
                _ => false,
            }
    }
}

#[cfg(target_os = "macos")]
fn plist_key(path: &Path, key: &str) -> Option<String> {
    // PlistBuddy reads XML and binary plists on the app's macOS 11 minimum.
    let output = output(
        Command::new("/usr/libexec/PlistBuddy")
            .args(["-c", &format!("Print :{key}")])
            .arg(path)
            .env_clear(),
    )
    .ok()?;
    output.status.success().then(|| {
        String::from_utf8_lossy(&output.stdout)
            .trim_end_matches(['\r', '\n'])
            .to_owned()
    })
}

#[cfg(not(target_os = "macos"))]
fn plist_key(_path: &Path, _key: &str) -> Option<String> {
    None
}

#[cfg(target_os = "macos")]
fn signature(path: &Path) -> Result<Option<String>, Error> {
    let codesign = |args: &[&str]| {
        output(
            Command::new("/usr/bin/codesign")
                .args(args)
                .arg(path)
                .env_clear(),
        )
        .map_err(|_| Error::Signature("Could not run codesign to verify the macOS signature."))
    };
    let verified = if path.is_dir() {
        codesign(&["--verify", "--strict", "--deep"])?
    } else {
        codesign(&["--verify", "--strict"])?
    };
    if !verified.status.success() {
        // Match the complete diagnostic for the selected object. An unsigned nested
        // component or a path containing diagnostic text must not excuse a broken seal.
        let unsigned = [
            path.as_os_str().as_encoded_bytes(),
            b": code object is not signed at all\n",
        ]
        .concat();
        if verified.stderr == unsigned {
            return Ok(None);
        }
        return Err(Error::Signature(
            "Strict verification of the macOS code signature failed.",
        ));
    }
    let output = codesign(&["-d", "--verbose=4"])?;
    if !output.status.success() {
        return Err(Error::Signature(
            "Could not inspect the verified macOS signature.",
        ));
    }
    let details = String::from_utf8_lossy(&output.stderr);
    if let Some(team) = details
        .lines()
        .find_map(|line| line.strip_prefix("TeamIdentifier="))
        .filter(|team| *team != "not set" && !team.is_empty())
    {
        return Ok(Some(format!("team:{team}")));
    }
    details
        .lines()
        .find_map(|line| line.strip_prefix("CDHash="))
        .map(|hash| Some(format!("cdhash:{hash}")))
        .ok_or(Error::Signature(
            "The app's signature has no code directory hash.",
        ))
}

#[cfg(windows)]
fn verified_publisher(
    status: i32,
    publisher: impl FnOnce() -> Result<String, Error>,
) -> Result<Option<String>, Error> {
    use windows_sys::Win32::Foundation::TRUST_E_NOSIGNATURE;
    match status {
        0 => publisher().map(Some),
        TRUST_E_NOSIGNATURE => Ok(None),
        status => Err(Error::WinTrust(status)),
    }
}

#[cfg(windows)]
fn signature(path: &Path) -> Result<Option<String>, Error> {
    use std::{os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::Security::{
        Cryptography::{CertGetNameStringW, CERT_NAME_SIMPLE_DISPLAY_TYPE},
        WinTrust::*,
    };
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: std::mem::size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: wide.as_ptr(),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: std::mem::size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_NONE,
        dwUnionChoice: WTD_CHOICE_FILE,
        Anonymous: WINTRUST_DATA_0 { pFile: &mut file },
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // The provider state and its certificate pointers are valid until WTD_STATEACTION_CLOSE.
    unsafe {
        let status = WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        let publisher = verified_publisher(status, || {
            let state = WTHelperProvDataFromStateData(data.hWVTStateData);
            if !state.is_null() {
                let signer = WTHelperGetProvSignerFromChain(state, 0, 0, 0);
                if !signer.is_null() {
                    let certificate = WTHelperGetProvCertFromChain(signer, 0);
                    if let Some(certificate) = certificate
                        .as_ref()
                        .filter(|certificate| !certificate.pCert.is_null())
                    {
                        let len = CertGetNameStringW(
                            certificate.pCert,
                            CERT_NAME_SIMPLE_DISPLAY_TYPE,
                            0,
                            ptr::null(),
                            ptr::null_mut(),
                            0,
                        );
                        if len > 1 {
                            let mut name = vec![0u16; len as usize];
                            if CertGetNameStringW(
                                certificate.pCert,
                                CERT_NAME_SIMPLE_DISPLAY_TYPE,
                                0,
                                ptr::null(),
                                name.as_mut_ptr(),
                                len,
                            ) == len
                            {
                                return Ok(String::from_utf16_lossy(&name[..name.len() - 1]));
                            }
                        }
                    }
                }
            }
            Err(Error::Signature(
                "Could not read the executable's Authenticode publisher.",
            ))
        });
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(
            ptr::null_mut(),
            &mut action,
            (&mut data as *mut WINTRUST_DATA).cast(),
        );
        publisher
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn signature(_path: &Path) -> Result<Option<String>, Error> {
    Ok(None)
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;
    use temp_files::TestDirectory;

    /// A sparse file `extra` bytes over the size a start reads whole, at `path`.
    #[cfg(target_os = "macos")]
    fn oversized(path: &Path, extra: u64) {
        use runner::spawn_verify::LARGEST;
        fs::File::create(path)
            .unwrap()
            .set_len(LARGEST + extra)
            .unwrap();
    }

    /// A companion that was already too large to read whole when it was checked, and is unchanged
    /// since, is reported as too large to check, not as changed. (Measuring hashes the whole file,
    /// so the stamp a measurement records is taken here directly.)
    #[cfg(target_os = "macos")]
    #[test]
    fn a_companion_too_large_when_measured_is_reported_as_too_large_to_check() {
        use runner::spawn_verify::{Stamp, TOO_LARGE};
        let dir = TestDirectory::new();
        let path = dir.0.canonicalize().unwrap().join("tool");
        oversized(&path, 1);
        let identity = ExecutableIdentity {
            path: path.clone(),
            sha256: "0".repeat(64),
            signing_identity: None,
            extra: BTreeMap::new(),
            measured: Some(Stamp::of(&fs::File::open(&path).unwrap()).unwrap()),
        };
        let error = identity.reread().err();
        assert_eq!(error, Some(Error::Unverifiable(TOO_LARGE)));
        assert_eq!(error.unwrap().message(), TOO_LARGE);
    }

    /// A companion that grew past the size a start reads whole after it was measured has changed.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_companion_that_grew_too_large_after_it_was_measured_has_changed() {
        use runner::spawn_verify::LARGEST;
        let dir = TestDirectory::new();
        let path = dir.0.canonicalize().unwrap().join("tool");
        fs::write(&path, b"#!/bin/sh\nexit 0\n").unwrap();
        let identity =
            ExecutableIdentity::measure(&path, &path, &mut Vec::new(), Error::ToolMissing).unwrap();
        assert!(identity.measured.is_some(), "the measurement kept no stamp");
        assert!(
            identity.reread().is_ok(),
            "the measured companion did not read"
        );
        fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(LARGEST + 1)
            .unwrap();
        assert_eq!(identity.reread().err(), Some(Error::Changed));
    }

    /// A companion that was too large when measured, then replaced by another file too large to
    /// read whole, has changed.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_too_large_companion_replaced_after_it_was_measured_has_changed() {
        use runner::spawn_verify::Stamp;
        let dir = TestDirectory::new();
        let root = dir.0.canonicalize().unwrap();
        let path = root.join("tool");
        oversized(&path, 1);
        let identity = ExecutableIdentity {
            path: path.clone(),
            sha256: "0".repeat(64),
            signing_identity: None,
            extra: BTreeMap::new(),
            measured: Some(Stamp::of(&fs::File::open(&path).unwrap()).unwrap()),
        };
        let replacement = root.join("replacement");
        oversized(&replacement, 2);
        fs::rename(&replacement, &path).unwrap();
        assert_eq!(identity.reread().err(), Some(Error::Changed));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_readable_signature_on_a_tampered_executable_is_refused() {
        let parent = TestDirectory::new();
        let path = parent.0.join("Test");
        fs::copy("/usr/bin/true", &path).unwrap();
        fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o700)).unwrap();
        let signed = Command::new("/usr/bin/codesign")
            .args(["-s", "-", "-f"])
            .arg(&path)
            .output()
            .unwrap();
        assert!(
            signed.status.success(),
            "{}",
            String::from_utf8_lossy(&signed.stderr)
        );
        assert!(signature(&path).unwrap().is_some());
        let mut bytes = fs::read(&path).unwrap();
        let loader = b"/usr/lib/dyld";
        let offset = bytes
            .windows(loader.len())
            .position(|part| part == loader)
            .unwrap();
        bytes[offset + 1] ^= 1;
        fs::write(&path, bytes).unwrap();
        assert!(Command::new("/usr/bin/codesign")
            .arg("-d")
            .arg(&path)
            .output()
            .unwrap()
            .status
            .success());
        assert!(matches!(signature(&path), Err(Error::Signature(_))));
    }

    #[cfg(windows)]
    #[test]
    fn only_a_successful_trust_check_reads_the_publisher() {
        use windows_sys::Win32::Foundation::{
            CERT_E_UNTRUSTEDROOT, TRUST_E_BAD_DIGEST, TRUST_E_NOSIGNATURE,
        };
        let unread = || panic!("read the publisher after a failed trust check");
        assert_eq!(verified_publisher(TRUST_E_NOSIGNATURE, unread), Ok(None));
        for (status, reason) in [
            (TRUST_E_BAD_DIGEST, "digest"),
            (CERT_E_UNTRUSTEDROOT, "untrusted root"),
            (1, "0x00000001"),
        ] {
            assert!(verified_publisher(status, unread)
                .unwrap_err()
                .message()
                .contains(reason));
        }
        assert_eq!(
            verified_publisher(0, || Ok("Publisher".into())),
            Ok(Some("Publisher".into()))
        );
    }

    #[cfg(target_os = "macos")]
    fn bundle(path: &Path) -> App {
        let contents = path.join("Contents");
        fs::create_dir_all(contents.join("MacOS")).unwrap();
        fs::write(contents.join("MacOS").join("Test"), b"#!/bin/sh\nexit 0\n").unwrap();
        fs::write(contents.join("Info.plist"),
            r#"<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.test.copy</string><key>CFBundleExecutable</key><string>Test</string></dict></plist>"#).unwrap();
        App::read(Platform::Mac, path, None).unwrap()
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn another_running_copy_with_the_same_identifier_uses_the_cold_start_route() {
        let parent = TestDirectory::new();
        let selected = bundle(&parent.0.join("Selected.app"));
        let other = bundle(&parent.0.join("Other.app"));
        let route = |running: &App| {
            command_line::companion_open_command(
                Platform::Mac,
                &selected.path,
                &selected.identity.main.path,
                Path::new("result.cif"),
                true,
                || {
                    selected.running_bundle_matches(|id| {
                        assert_eq!(Some(id), running.identity.bundle_id.as_deref());
                        vec![running.path.clone()]
                    })
                },
            )
            .1
        };
        assert_eq!(route(&other)[2], "--args");
        assert_eq!(route(&selected)[2], "--");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_bundle_replacement_after_verification_is_refused_before_open_starts() {
        let parent = TestDirectory::new();
        let target = bundle(&parent.0.join("Selected.app"));
        let result = target
            .with_verified_launch(Platform::Mac, None, |verified| {
                let replacement = parent.0.join("replacement");
                fs::write(&replacement, "changed").unwrap();
                fs::rename(replacement, &verified.identity.main.path).unwrap();
                verified.start_open(Platform::Mac, ("/usr/bin/true".into(), vec![]), || true)
            })
            .unwrap();
        assert_eq!(result.err().unwrap().to_string(), Error::Changed.message());
    }

    /// An assistant click that is live when its open enters the launch boundary expires while the
    /// open rereads and hashes the app's executable: `/usr/bin/open` (here `/usr/bin/true`) must
    /// not start.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_open_whose_click_expires_while_the_executable_is_hashed_starts_nothing() {
        use super::super::arming::{test_clock, State};
        use std::{
            cell::Cell,
            rc::Rc,
            time::{Duration, Instant},
        };
        let parent = TestDirectory::new();
        let target = bundle(&parent.0.join("Selected.app"));
        let state = State::default();
        let now = Instant::now();
        // The click's clock stands still until the hashing hook moves it past the deadline.
        let clock = test_clock::freeze(now);
        let invocation = state
            .arm_assistant(
                "org.chemdraft.handoff.crystalBuilder",
                "request-one",
                "send_file-invocation-one",
                now,
                Duration::from_secs(60),
                || Ok(Default::default()),
            )
            .unwrap();
        let arm = state.for_call(&invocation, now, true).unwrap();
        let proof = arm.submit(now).unwrap();
        proof.record_consent(true).unwrap();
        let deadline = arm.deadline();
        let hashed = Rc::new(Cell::new(false));
        {
            let hashed = hashed.clone();
            hashing::on_hash(move || {
                hashed.set(true);
                test_clock::pass(deadline);
            });
        }
        let result = target
            .with_verified_launch(Platform::Mac, None, |verified| {
                proof.launch_file(
                    &Default::default(),
                    || Ok(Default::default()),
                    || {
                        verified.start_open(Platform::Mac, ("/usr/bin/true".into(), vec![]), || {
                            proof.still_live()
                        })
                    },
                )
            })
            .unwrap();
        hashing::on_hash(|| {});
        drop(clock);
        assert!(hashed.get(), "the open never rehashed the executable");
        assert!(
            matches!(result, Ok(Ok(None))),
            "an expired click started its open"
        );
    }

    /// The liveness check comes before the process starts on both platforms: a program that
    /// cannot start shows whether a start was attempted.
    #[test]
    fn an_open_whose_click_ended_starts_nothing() {
        let app = App {
            path: PathBuf::from("Selected.exe"),
            name: "Selected".into(),
            identity: Identity {
                main: ExecutableIdentity {
                    path: PathBuf::from("Selected.exe"),
                    sha256: String::new(),
                    signing_identity: None,
                    extra: BTreeMap::new(),
                    #[cfg(target_os = "macos")]
                    measured: None,
                },
                companion: None,
                bundle_id: None,
                extra: BTreeMap::new(),
            },
        };
        let missing = || (PathBuf::from("chemdraft-no-such-program"), vec![]);
        assert!(matches!(
            app.start_open(Platform::Windows, missing(), || false),
            Ok(None)
        ));
        assert!(app
            .start_open(Platform::Windows, missing(), || true)
            .is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_failed_launchservices_receipt_reports_a_rejected_open_request() {
        let child = Command::new("/usr/bin/false").spawn().unwrap();
        assert_eq!(
            Opening::LaunchServicesRequest(child)
                .accepted()
                .unwrap_err()
                .to_string(),
            "LaunchServices rejected the request to open the handoff file."
        );
    }

    #[cfg(windows)]
    #[test]
    fn verified_executable_cannot_be_replaced_or_written_until_launch_returns() {
        use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;
        let parent = TestDirectory::new();
        let exe = parent.0.join("chosen.exe");
        fs::copy(std::env::current_exe().unwrap(), &exe).unwrap();
        let target = App::read(Platform::Windows, &exe, None).unwrap();
        let replacement = parent.0.join("replacement.exe");
        fs::write(&replacement, "replacement").unwrap();
        target
            .with_verified_launch(Platform::Windows, None, |_| {
                assert!(fs::rename(&replacement, &exe).is_err());
                let write = fs::OpenOptions::new().write(true).open(&exe).unwrap_err();
                assert_eq!(write.raw_os_error(), Some(ERROR_SHARING_VIOLATION as i32));
            })
            .unwrap();
        fs::rename(replacement, exe).unwrap();
    }
}
