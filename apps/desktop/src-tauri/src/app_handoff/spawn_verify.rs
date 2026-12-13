//! macOS companion starts. A start resolves the executable's path again, and macOS cannot keep a
//! file in place the way Windows does (`identity::App::with_verified_launch` holds handles that deny
//! writes and replacement until the process has started). So every companion process starts
//! suspended, and a companion step's process is let go only once it is confirmed to run the very
//! executable that was just read and hashed for it:
//!
//! - the kernel ran the program directly, with exactly the arguments given (no interpreter line);
//! - the executable file it maps is the file that was hashed, by device and inode;
//! - its code directory hash, as the kernel reports it, is one the hashed bytes carry;
//! - the hashed file has not changed since before it was read.
//!
//! A process that fails any of these is killed while still suspended, before any of its own code
//! runs. An executable that no started process could be confirmed to run (not a Mach-O program,
//! or without a code signature) is refused before anything starts.

use sha2::{Digest, Sha256, Sha384};
use std::{
    ffi::{c_char, c_int, c_void, CStr, CString, OsStr, OsString},
    fmt,
    fs::File,
    io::{self, Read},
    os::unix::{
        ffi::OsStrExt,
        fs::MetadataExt,
        io::{AsRawFd, FromRawFd, OwnedFd},
        process::ExitStatusExt,
    },
    path::Path,
    process::ExitStatus,
    ptr,
};

pub(in crate::app_handoff) const NOT_NATIVE: &str =
    "The companion executable is not a native macOS program, so ChemDraft did not start it.";
pub(in crate::app_handoff) const UNSIGNED: &str =
    "The companion executable has no macOS code signature that ChemDraft can check, so ChemDraft did not start it.";
pub(in crate::app_handoff) const TOO_LARGE: &str =
    "The companion executable is too large for ChemDraft to check before starting it.";
pub(in crate::app_handoff) const UNCONFIRMED: &str =
    "ChemDraft could not confirm which program the companion process runs, so it stopped the process before it ran.";
pub(in crate::app_handoff) const NOT_DIRECT: &str =
    "The companion process did not start directly from the checked executable, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const OTHER_FILE: &str =
    "The companion process did not run the checked executable file, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const OTHER_CODE: &str =
    "The companion process did not carry the checked executable's code signature, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const CHANGED: &str =
    "The companion executable changed while its process was starting, so ChemDraft stopped the process before it ran.";

/// The largest companion executable read whole for a start.
const LARGEST: u64 = 512 * 1024 * 1024;

extern "C" {
    // <spawn.h>, macOS 10.15 and later.
    fn posix_spawn_file_actions_addchdir_np(
        actions: *mut libc::posix_spawn_file_actions_t,
        path: *const c_char,
    ) -> c_int;
    // <sys/codesign.h>
    fn csops(pid: libc::pid_t, ops: u32, useraddr: *mut c_void, usersize: usize) -> c_int;
}

const CS_OPS_CDHASH: u32 = 5;
/// `PROC_PIDREGIONPATHINFO2` in <sys/proc_info.h>: the next region at or after an address that
/// maps a file, with that file's identity.
const PROC_PIDREGIONPATHINFO2: c_int = 22;
/// How many mapped regions a just-started process is searched for its executable.
const REGION_LIMIT: usize = 4096;

/// The length of a code directory hash, as the kernel reports it.
const CDHASH_LEN: usize = 20;
type CdHash = [u8; CDHASH_LEN];

/// A companion start: the executable, its arguments, its working folder and its whole environment.
pub(in crate::app_handoff) struct Command {
    /// The executable's path first, then its arguments.
    argv: Vec<OsString>,
    cwd: OsString,
    env: Vec<(OsString, OsString)>,
}

impl Command {
    pub(in crate::app_handoff) fn new(
        program: &Path,
        args: &[OsString],
        cwd: &Path,
        env: Vec<(OsString, OsString)>,
    ) -> Self {
        Self {
            argv: std::iter::once(program.as_os_str().to_owned())
                .chain(args.iter().cloned())
                .collect(),
            cwd: cwd.as_os_str().to_owned(),
            env,
        }
    }

    /// The executable's path, then the arguments the process is given.
    pub(in crate::app_handoff) fn argv(&self) -> &[OsString] {
        &self.argv
    }

    /// Starts the process suspended, in a process group of its own, with standard input on
    /// `/dev/null`, standard output and error on new pipes, no other descriptor, an empty signal
    /// mask and SIGPIPE at its default. It runs only once `Child::resume` lets it go.
    pub(in crate::app_handoff) fn spawn(&mut self) -> io::Result<Child> {
        let argv = self
            .argv
            .iter()
            .map(|arg| c_string(arg))
            .collect::<io::Result<Vec<_>>>()?;
        let env = self
            .env
            .iter()
            .map(|(key, value)| {
                let mut pair = key.as_bytes().to_vec();
                pair.push(b'=');
                pair.extend_from_slice(value.as_bytes());
                CString::new(pair).map_err(|_| nul_byte())
            })
            .collect::<io::Result<Vec<_>>>()?;
        let cwd = c_string(&self.cwd)?;
        let argv_pointers = pointers(&argv);
        let env_pointers = pointers(&env);
        let (stdout, stdout_end) = pipe()?;
        let (stderr, stderr_end) = pipe()?;
        let mut actions = FileActions::new()?;
        actions.open_null(0)?;
        actions.dup2(&stdout_end, 1)?;
        actions.dup2(&stderr_end, 2)?;
        actions.chdir(&cwd)?;
        let attributes = Attributes::new()?;
        let mut pid = 0;
        // SAFETY: every pointer is valid for the call: the C strings and the null-terminated
        // pointer arrays outlive it, and the actions and attributes are initialized.
        let status = unsafe {
            libc::posix_spawn(
                &mut pid,
                argv[0].as_ptr(),
                &actions.0,
                &attributes.0,
                argv_pointers.as_ptr(),
                env_pointers.as_ptr(),
            )
        };
        if status != 0 {
            return Err(io::Error::from_raw_os_error(status));
        }
        Ok(Child {
            pid,
            status: None,
            stdout: Some(File::from(stdout)),
            stderr: Some(File::from(stderr)),
        })
    }
}

fn nul_byte() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        "a companion argument, folder or environment value contains a NUL byte",
    )
}

fn c_string(text: &OsStr) -> io::Result<CString> {
    CString::new(text.as_bytes()).map_err(|_| nul_byte())
}

/// The null-terminated pointer array `posix_spawn` reads `strings` from.
fn pointers(strings: &[CString]) -> Vec<*mut c_char> {
    strings
        .iter()
        .map(|string| string.as_ptr().cast_mut())
        .chain(Some(ptr::null_mut()))
        .collect()
}

fn check(status: c_int) -> io::Result<()> {
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(status))
    }
}

/// A pipe as (read end, write end). Both ends close on exec and sit above the standard
/// descriptors, which the start replaces in the child.
fn pipe() -> io::Result<(OwnedFd, OwnedFd)> {
    let mut ends = [0; 2];
    // SAFETY: `ends` has room for the two descriptors pipe() writes.
    if unsafe { libc::pipe(ends.as_mut_ptr()) } == -1 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: pipe() returned two new descriptors that nothing else owns.
    let (read, write) = unsafe { (OwnedFd::from_raw_fd(ends[0]), OwnedFd::from_raw_fd(ends[1])) };
    Ok((private(read)?, private(write)?))
}

fn private(end: OwnedFd) -> io::Result<OwnedFd> {
    // SAFETY: F_DUPFD_CLOEXEC duplicates a descriptor this function owns.
    let raw = unsafe { libc::fcntl(end.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 3) };
    if raw == -1 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: fcntl returned a new descriptor that nothing else owns.
    Ok(unsafe { OwnedFd::from_raw_fd(raw) })
}

struct FileActions(libc::posix_spawn_file_actions_t);

impl FileActions {
    fn new() -> io::Result<Self> {
        let mut actions = ptr::null_mut();
        // SAFETY: initializes the actions object that Drop destroys.
        check(unsafe { libc::posix_spawn_file_actions_init(&mut actions) })?;
        Ok(Self(actions))
    }

    fn open_null(&mut self, fd: c_int) -> io::Result<()> {
        // SAFETY: the actions object is initialized, and the path is a static C string.
        check(unsafe {
            libc::posix_spawn_file_actions_addopen(
                &mut self.0,
                fd,
                c"/dev/null".as_ptr(),
                libc::O_RDONLY,
                0,
            )
        })
    }

    fn dup2(&mut self, from: &OwnedFd, to: c_int) -> io::Result<()> {
        // SAFETY: the actions object is initialized, and `from` stays open through the start.
        check(unsafe { libc::posix_spawn_file_actions_adddup2(&mut self.0, from.as_raw_fd(), to) })
    }

    fn chdir(&mut self, path: &CStr) -> io::Result<()> {
        // SAFETY: the actions object is initialized, and the path outlives the start.
        check(unsafe { posix_spawn_file_actions_addchdir_np(&mut self.0, path.as_ptr()) })
    }
}

impl Drop for FileActions {
    fn drop(&mut self) {
        // SAFETY: the actions object was initialized in `new`.
        unsafe { libc::posix_spawn_file_actions_destroy(&mut self.0) };
    }
}

struct Attributes(libc::posix_spawnattr_t);

impl Attributes {
    fn new() -> io::Result<Self> {
        let mut raw = ptr::null_mut();
        // SAFETY: initializes the attributes object that Drop destroys.
        check(unsafe { libc::posix_spawnattr_init(&mut raw) })?;
        let mut attributes = Self(raw);
        let flags = libc::POSIX_SPAWN_START_SUSPENDED
            | libc::POSIX_SPAWN_SETPGROUP
            | libc::POSIX_SPAWN_SETSIGMASK
            | libc::POSIX_SPAWN_SETSIGDEF
            | libc::POSIX_SPAWN_CLOEXEC_DEFAULT;
        let mut signals: libc::sigset_t = 0;
        // SAFETY: the attributes object is initialized, and `signals` is a valid signal set.
        unsafe {
            check(libc::posix_spawnattr_setflags(
                &mut attributes.0,
                flags as libc::c_short,
            ))?;
            check(libc::posix_spawnattr_setpgroup(&mut attributes.0, 0))?;
            libc::sigemptyset(&mut signals);
            check(libc::posix_spawnattr_setsigmask(
                &mut attributes.0,
                &signals,
            ))?;
            libc::sigaddset(&mut signals, libc::SIGPIPE);
            check(libc::posix_spawnattr_setsigdefault(
                &mut attributes.0,
                &signals,
            ))?;
        }
        Ok(attributes)
    }
}

impl Drop for Attributes {
    fn drop(&mut self) {
        // SAFETY: the attributes object was initialized in `new`.
        unsafe { libc::posix_spawnattr_destroy(&mut self.0) };
    }
}

/// A companion process started by `Command::spawn`, which this process alone reaps.
pub(in crate::app_handoff) struct Child {
    pid: libc::pid_t,
    status: Option<ExitStatus>,
    pub(in crate::app_handoff) stdout: Option<File>,
    pub(in crate::app_handoff) stderr: Option<File>,
}

impl Child {
    pub(in crate::app_handoff) fn id(&self) -> u32 {
        self.pid as u32
    }

    /// Lets a suspended child run.
    pub(in crate::app_handoff) fn resume(&self) -> io::Result<()> {
        // SAFETY: a signal to a child this process has not reaped, so its pid is still its own.
        if self.status.is_some() || unsafe { libc::kill(self.pid, libc::SIGCONT) } == -1 {
            return Err(io::Error::other(
                "the companion process ended before it could run",
            ));
        }
        Ok(())
    }

    /// Sends SIGKILL, which also ends a suspended child, unless the child was already reaped.
    pub(in crate::app_handoff) fn kill(&mut self) -> io::Result<()> {
        if self.status.is_some() {
            return Ok(());
        }
        // SAFETY: as in `resume`, the child is not reaped, so its pid is still its own.
        if unsafe { libc::kill(self.pid, libc::SIGKILL) } == -1 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    pub(in crate::app_handoff) fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.reap(libc::WNOHANG)
    }

    #[cfg(test)]
    pub(in crate::app_handoff) fn wait(&mut self) -> io::Result<ExitStatus> {
        loop {
            if let Some(status) = self.reap(0)? {
                return Ok(status);
            }
        }
    }

    /// Reaps the child once it has exited. A stopped child is not reported (no WUNTRACED).
    fn reap(&mut self, options: c_int) -> io::Result<Option<ExitStatus>> {
        if let Some(status) = self.status {
            return Ok(Some(status));
        }
        let mut status = 0;
        loop {
            // SAFETY: waits only for this child, with a valid out-pointer.
            match unsafe { libc::waitpid(self.pid, &mut status, options) } {
                0 => return Ok(None),
                -1 => {
                    let error = io::Error::last_os_error();
                    if error.kind() != io::ErrorKind::Interrupted {
                        return Err(error);
                    }
                }
                _ => {
                    let status = ExitStatus::from_raw(status);
                    self.status = Some(status);
                    return Ok(Some(status));
                }
            }
        }
    }
}

/// A start refused before its process ran, and why.
#[derive(Debug)]
struct Refusal(&'static str);

impl fmt::Display for Refusal {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0)
    }
}

impl std::error::Error for Refusal {}

/// The start error for a process refused before it ran.
pub(in crate::app_handoff) fn refused(reason: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, Refusal(reason))
}

/// Why a start was refused before its process ran, if that is what `error` reports.
pub(in crate::app_handoff) fn refusal(error: &io::Error) -> Option<&'static str> {
    error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<Refusal>())
        .map(|refusal| refusal.0)
}

/// Why an executable could not be read for a start.
pub(in crate::app_handoff) enum Unread {
    /// It could not be read, or its bytes do not hash to the recorded digest.
    Changed,
    /// It is larger than `LARGEST`.
    TooLarge,
}

/// What a started companion process must be confirmed to run: the file read and hashed through
/// the handle held here, and the code directory hashes its bytes carry.
pub(in crate::app_handoff) struct Expected {
    file: File,
    stamp: Stamp,
    code: Result<Vec<CdHash>, &'static str>,
}

/// A file's identity and the times any write or new name changes, read from its open handle.
#[derive(PartialEq, Eq)]
struct Stamp {
    dev: u64,
    ino: u64,
    size: u64,
    nlink: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl Stamp {
    fn of(file: &File) -> io::Result<Self> {
        let metadata = file.metadata()?;
        Ok(Self {
            dev: metadata.dev(),
            ino: metadata.ino(),
            size: metadata.size(),
            nlink: metadata.nlink(),
            modified: (metadata.mtime(), metadata.mtime_nsec()),
            changed: (metadata.ctime(), metadata.ctime_nsec()),
        })
    }
}

impl Expected {
    /// Reads `file` whole through this one handle. Its bytes must hash to `sha256`, and the code
    /// directory hashes come from those same bytes.
    pub(in crate::app_handoff) fn read(mut file: File, sha256: &str) -> Result<Self, Unread> {
        let stamp = Stamp::of(&file).map_err(|_| Unread::Changed)?;
        if stamp.size > LARGEST {
            return Err(Unread::TooLarge);
        }
        let mut bytes = Vec::new();
        file.by_ref()
            .take(LARGEST + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Unread::Changed)?;
        if bytes.len() as u64 > LARGEST {
            return Err(Unread::TooLarge);
        }
        if format!("{:x}", Sha256::digest(&bytes)) != sha256 {
            return Err(Unread::Changed);
        }
        Ok(Self {
            file,
            stamp,
            code: code_directory_hashes(&bytes),
        })
    }

    /// Refuses, before anything starts, an executable that no started process could be confirmed
    /// to run.
    pub(in crate::app_handoff) fn startable(&self) -> Result<(), &'static str> {
        self.code.as_ref().map(drop).map_err(|reason| *reason)
    }

    /// Confirms that the suspended `child`, started from `argv`, runs this executable.
    pub(in crate::app_handoff) fn confirm(
        &self,
        child: &Child,
        argv: &[OsString],
    ) -> Result<(), &'static str> {
        let hashes = self.code.as_ref().map_err(|reason| *reason)?;
        let (path, arguments) = process_arguments(child.pid).map_err(|_| UNCONFIRMED)?;
        if argv.first().map(|program| program.as_bytes()) != Some(path.as_slice())
            || arguments.len() != argv.len()
            || arguments
                .iter()
                .zip(argv)
                .any(|(argument, expected)| argument.as_slice() != expected.as_bytes())
        {
            return Err(NOT_DIRECT);
        }
        maps_file(child.pid, &self.stamp)?;
        match running_code_directory_hash(child.pid) {
            Ok(running) if hashes.contains(&running) => {}
            Err(error) if error.raw_os_error() != Some(libc::EBADEXEC) => return Err(UNCONFIRMED),
            _ => return Err(OTHER_CODE),
        }
        if Stamp::of(&self.file).ok().as_ref() != Some(&self.stamp) {
            return Err(CHANGED);
        }
        Ok(())
    }
}

/// The path the kernel started `pid` from and the arguments it gave it (`KERN_PROCARGS2`).
fn process_arguments(pid: libc::pid_t) -> io::Result<(Vec<u8>, Vec<Vec<u8>>)> {
    let mut largest: c_int = 0;
    let mut size = size_of::<c_int>();
    let mut name = [libc::CTL_KERN, libc::KERN_ARGMAX];
    // SAFETY: reads one int into `largest`, whose size is passed.
    if unsafe {
        libc::sysctl(
            name.as_mut_ptr(),
            2,
            (&mut largest as *mut c_int).cast(),
            &mut size,
            ptr::null_mut(),
            0,
        )
    } == -1
    {
        return Err(io::Error::last_os_error());
    }
    let mut buffer = vec![0u8; usize::try_from(largest).unwrap_or(0).max(4096)];
    let mut size = buffer.len();
    let mut name = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    // SAFETY: the kernel writes at most `size` bytes into `buffer`.
    if unsafe {
        libc::sysctl(
            name.as_mut_ptr(),
            3,
            buffer.as_mut_ptr().cast(),
            &mut size,
            ptr::null_mut(),
            0,
        )
    } == -1
    {
        return Err(io::Error::last_os_error());
    }
    parse_process_arguments(&buffer[..size.min(buffer.len())])
        .ok_or_else(|| io::Error::other("unreadable process arguments"))
}

/// `KERN_PROCARGS2` holds the argument count, the start path, padding NULs, then the arguments.
fn parse_process_arguments(bytes: &[u8]) -> Option<(Vec<u8>, Vec<Vec<u8>>)> {
    let count = usize::try_from(i32::from_ne_bytes(bytes.get(..4)?.try_into().ok()?)).ok()?;
    let rest = bytes.get(4..)?;
    let path_end = rest.iter().position(|&byte| byte == 0)?;
    let path = rest[..path_end].to_vec();
    let mut rest = &rest[path_end..];
    while let [0, tail @ ..] = rest {
        rest = tail;
    }
    let mut arguments = Vec::new();
    for _ in 0..count {
        let end = rest.iter().position(|&byte| byte == 0)?;
        arguments.push(rest[..end].to_vec());
        rest = &rest[end + 1..];
    }
    Some((path, arguments))
}

/// <sys/proc_info.h> `struct proc_regioninfo`, with the fields this file does not read kept as
/// padding of the same layout.
#[repr(C)]
struct RegionInfo {
    /// Protection, maximum protection, inheritance and flags.
    _head: [u32; 4],
    _offset: u64,
    /// Behavior, then the page and object counts up to the depth.
    _counts: [u32; 14],
    address: u64,
    size: u64,
}

/// <sys/proc_info.h> `struct proc_regionwithpathinfo`.
#[repr(C)]
struct RegionWithPath {
    region: RegionInfo,
    file: libc::vnode_info_path,
}

/// Confirms that `pid` maps the file `stamp` names. Started suspended and run directly, a process
/// maps only its executable and the system's dynamic loader, so this is its executable.
fn maps_file(pid: libc::pid_t, stamp: &Stamp) -> Result<(), &'static str> {
    let mut address = 0u64;
    for index in 0..REGION_LIMIT {
        // SAFETY: all-zero bytes are a valid value of this plain C struct.
        let mut region: RegionWithPath = unsafe { std::mem::zeroed() };
        let size = size_of::<RegionWithPath>() as c_int;
        // SAFETY: the kernel writes at most `size` bytes into `region`.
        let written = unsafe {
            libc::proc_pidinfo(
                pid,
                PROC_PIDREGIONPATHINFO2,
                address,
                (&mut region as *mut RegionWithPath).cast(),
                size,
            )
        };
        if written != size {
            // A started process maps at least its executable: an empty first answer is a failed
            // query, a later one the end of its mapped files.
            return Err(if index == 0 { UNCONFIRMED } else { OTHER_FILE });
        }
        let file = &region.file.vip_vi.vi_stat;
        // `st_dev` is a 32-bit `dev_t`, widened by MetadataExt::dev.
        if file.vst_dev == stamp.dev as u32 && file.vst_ino == stamp.ino {
            return Ok(());
        }
        match region.region.address.checked_add(region.region.size) {
            Some(next) if next > address => address = next,
            _ => return Err(OTHER_FILE),
        }
    }
    Err(OTHER_FILE)
}

/// The code directory hash of the executable `pid` runs, as the kernel validated it.
fn running_code_directory_hash(pid: libc::pid_t) -> io::Result<CdHash> {
    let mut hash = [0u8; CDHASH_LEN];
    // SAFETY: the kernel writes at most CDHASH_LEN bytes into `hash`.
    if unsafe { csops(pid, CS_OPS_CDHASH, hash.as_mut_ptr().cast(), hash.len()) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(hash)
}

const FAT_MAGIC: u32 = 0xcafe_babe;
const FAT_MAGIC_64: u32 = 0xcafe_babf;
const MH_MAGIC: u32 = 0xfeed_face;
const MH_MAGIC_64: u32 = 0xfeed_facf;
const LC_CODE_SIGNATURE: u32 = 0x1d;
const CSMAGIC_EMBEDDED_SIGNATURE: u32 = 0xfade_0cc0;
const CSMAGIC_CODEDIRECTORY: u32 = 0xfade_0c02;
const CSSLOT_CODEDIRECTORY: u32 = 0;
const CSSLOT_ALTERNATE_CODEDIRECTORIES: u32 = 0x1000;
const CSSLOT_ALTERNATE_CODEDIRECTORY_MAX: u32 = 5;
const CS_HASHTYPE_SHA256: u8 = 2;
const CS_HASHTYPE_SHA256_TRUNCATED: u8 = 3;
const CS_HASHTYPE_SHA384: u8 = 4;
/// More architectures than any universal binary carries.
const FAT_ARCH_LIMIT: usize = 32;

fn be32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

fn le32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

fn be64(bytes: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(
        bytes.get(at..at.checked_add(8)?)?.try_into().ok()?,
    ))
}

/// The code directory hashes the Mach-O program in `bytes` carries, one per signed slice and code
/// directory, as `csops(CS_OPS_CDHASH)` reports them for a process running it. SHA-1 code
/// directories are left out: the kernel prefers a SHA-2 one, which every supported macOS signs.
fn code_directory_hashes(bytes: &[u8]) -> Result<Vec<CdHash>, &'static str> {
    let slices = match be32(bytes, 0) {
        Some(magic @ (FAT_MAGIC | FAT_MAGIC_64)) => {
            fat_slices(bytes, magic == FAT_MAGIC_64).ok_or(NOT_NATIVE)?
        }
        _ => vec![bytes],
    };
    let mut native = false;
    let mut hashes = Vec::new();
    for slice in slices {
        if let Some(signature) = thin_signature(slice) {
            native = true;
            hashes.extend(signature.map(signature_hashes).unwrap_or_default());
        }
    }
    match (native, hashes.is_empty()) {
        (false, _) => Err(NOT_NATIVE),
        (true, true) => Err(UNSIGNED),
        (true, false) => Ok(hashes),
    }
}

fn fat_slices(bytes: &[u8], wide: bool) -> Option<Vec<&[u8]>> {
    let count = be32(bytes, 4)? as usize;
    if count == 0 || count > FAT_ARCH_LIMIT {
        return None;
    }
    let entry = if wide { 32 } else { 20 };
    (0..count)
        .map(|index| {
            let at = 8 + index * entry;
            let (offset, size) = if wide {
                (be64(bytes, at + 8)?, be64(bytes, at + 16)?)
            } else {
                (
                    u64::from(be32(bytes, at + 8)?),
                    u64::from(be32(bytes, at + 12)?),
                )
            };
            let start = usize::try_from(offset).ok()?;
            bytes.get(start..start.checked_add(usize::try_from(size).ok()?)?)
        })
        .collect()
}

/// For a thin Mach-O `slice`, its embedded signature, if it has one in bounds; `None` for any
/// other file.
fn thin_signature(slice: &[u8]) -> Option<Option<&[u8]>> {
    let header: usize = match le32(slice, 0)? {
        MH_MAGIC => 28,
        MH_MAGIC_64 => 32,
        _ => return None,
    };
    let count = le32(slice, 16)?;
    let commands = slice.get(header..header.checked_add(le32(slice, 20)? as usize)?)?;
    let mut at = 0usize;
    let mut signature = None;
    for _ in 0..count {
        let size = le32(commands, at + 4)? as usize;
        if size < 8 {
            return None;
        }
        if le32(commands, at)? == LC_CODE_SIGNATURE {
            let offset = le32(commands, at + 8)? as usize;
            let length = le32(commands, at + 12)? as usize;
            signature = offset
                .checked_add(length)
                .and_then(|end| slice.get(offset..end));
        }
        at = at.checked_add(size)?;
    }
    Some(signature)
}

fn signature_hashes(blob: &[u8]) -> Vec<CdHash> {
    if be32(blob, 0) != Some(CSMAGIC_EMBEDDED_SIGNATURE) {
        return Vec::new();
    }
    let count = be32(blob, 8).unwrap_or(0) as usize;
    (0..count.min(64))
        .filter_map(|index| {
            let slot = be32(blob, 12 + index * 8)?;
            let offset = be32(blob, 16 + index * 8)? as usize;
            let alternate = CSSLOT_ALTERNATE_CODEDIRECTORIES
                ..CSSLOT_ALTERNATE_CODEDIRECTORIES + CSSLOT_ALTERNATE_CODEDIRECTORY_MAX;
            if slot != CSSLOT_CODEDIRECTORY && !alternate.contains(&slot) {
                return None;
            }
            code_directory_hash(blob.get(offset..)?)
        })
        .collect()
}

fn code_directory_hash(directory: &[u8]) -> Option<CdHash> {
    if be32(directory, 0)? != CSMAGIC_CODEDIRECTORY {
        return None;
    }
    let directory = directory.get(..be32(directory, 4)? as usize)?;
    let digest = match *directory.get(37)? {
        CS_HASHTYPE_SHA256 | CS_HASHTYPE_SHA256_TRUNCATED => Sha256::digest(directory).to_vec(),
        CS_HASHTYPE_SHA384 => Sha384::digest(directory).to_vec(),
        _ => return None,
    };
    digest.get(..CDHASH_LEN)?.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn process_arguments_skip_the_start_path_padding_and_keep_empty_arguments() {
        let mut bytes = 3i32.to_ne_bytes().to_vec();
        bytes.extend_from_slice(b"/bin/tool\0\0\0\0/bin/tool\0\0x y\0HOME=/\0");
        let (path, arguments) = parse_process_arguments(&bytes).unwrap();
        assert_eq!(path, b"/bin/tool");
        assert_eq!(arguments, [&b"/bin/tool"[..], b"", b"x y"]);
        let mut short = 4i32.to_ne_bytes().to_vec();
        short.extend_from_slice(b"/bin/tool\0/bin/tool\0a\0");
        assert!(parse_process_arguments(&short).is_none());
    }

    #[test]
    fn only_a_signed_mach_o_program_has_code_directory_hashes() {
        assert_eq!(
            code_directory_hashes(b"#!/bin/sh\nexit 0\n"),
            Err(NOT_NATIVE)
        );
        assert_eq!(code_directory_hashes(b""), Err(NOT_NATIVE));
        // A truncated universal header names no slice.
        assert_eq!(
            code_directory_hashes(&[0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 1]),
            Err(NOT_NATIVE)
        );
        // A 64-bit Mach-O header with no load commands carries no signature.
        let mut thin = MH_MAGIC_64.to_le_bytes().to_vec();
        thin.resize(32, 0);
        assert_eq!(code_directory_hashes(&thin), Err(UNSIGNED));
    }

    #[test]
    fn a_program_without_its_signature_has_no_code_directory_hash() {
        let directory =
            std::env::temp_dir().join(format!("chemdraft-unsigned-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let program = directory.join("true");
        std::fs::copy("/usr/bin/true", &program).unwrap();
        let removed = std::process::Command::new("/usr/bin/codesign")
            .arg("--remove-signature")
            .arg(&program)
            .output()
            .unwrap();
        let bytes = std::fs::read(&program).unwrap();
        std::fs::remove_dir_all(&directory).unwrap();
        assert!(
            removed.status.success(),
            "{}",
            String::from_utf8_lossy(&removed.stderr)
        );
        assert_eq!(code_directory_hashes(&bytes), Err(UNSIGNED));
    }

    /// The kernel reports, for a process running `/usr/bin/true` (a signed universal binary on
    /// current macOS), one of the code directory hashes its bytes carry.
    #[test]
    fn the_running_slice_of_a_universal_binary_has_one_of_its_code_directory_hashes() {
        let bytes = std::fs::read("/usr/bin/true").unwrap();
        let hashes = code_directory_hashes(&bytes).unwrap();
        assert!(!hashes.is_empty());
        let mut command = Command::new(Path::new("/usr/bin/true"), &[], Path::new("/"), vec![]);
        let mut child = command.spawn().unwrap();
        let running = running_code_directory_hash(child.pid).unwrap();
        child.kill().unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGKILL));
        assert!(hashes.contains(&running));
    }
}
