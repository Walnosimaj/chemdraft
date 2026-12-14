//! Companion starts on macOS. A companion process is started suspended and is let run only after
//! these steps, in order:
//!
//! 1. Before the start, the executable is read whole through one handle. Its bytes must hash to
//!    the recorded SHA-256 digest and must be a Mach-O program with a well-formed embedded code
//!    signature; the code directory hashes that signature carries are kept with the handle.
//! 2. The process is started with `POSIX_SPAWN_START_SUSPENDED`, in a process group of its own.
//! 3. While it is suspended, the start confirms that:
//!    - the kernel ran the program directly, with exactly the arguments given;
//!    - the process maps the hashed file, by device and inode;
//!    - its code directory hash, as the kernel reports it, is one the hashed bytes carry;
//!    - the hashed file has not changed since before it was read.
//! 4. The step's deadline and stop flag are checked again (`runner`), and the process is resumed.
//!
//! An executable that fails step 1 is refused before anything starts. A process that fails a later
//! step is killed while still suspended, and reaped (`runner`).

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
    sync::{PoisonError, RwLock},
};

pub(in crate::app_handoff) const NOT_NATIVE: &str =
    "The companion executable is not a native macOS program, so ChemDraft did not start it.";
pub(in crate::app_handoff) const UNSIGNED: &str =
    "The companion executable has no macOS code signature that ChemDraft can check, so ChemDraft did not start it.";
pub(in crate::app_handoff) const MALFORMED: &str =
    "The companion executable's Mach-O load commands or code signature are malformed, so ChemDraft did not start it.";
pub(in crate::app_handoff) const TOO_LARGE: &str =
    "The companion executable is too large for ChemDraft to check before starting it.";
pub(in crate::app_handoff) const NOT_DIRECT: &str =
    "The companion process did not start directly from the checked executable, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const OTHER_FILE: &str =
    "The companion process did not run the checked executable file, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const OTHER_CODE: &str =
    "The companion process did not carry the checked executable's code signature, so ChemDraft stopped it before it ran.";
pub(in crate::app_handoff) const CHANGED: &str =
    "The companion executable changed while its process was starting, so ChemDraft stopped the process before it ran.";

/// The largest companion executable read whole for a start.
pub(in crate::app_handoff) const LARGEST: u64 = 512 * 1024 * 1024;

extern "C" {
    // <spawn.h>, macOS 10.15 and later.
    fn posix_spawn_file_actions_addchdir_np(
        actions: *mut libc::posix_spawn_file_actions_t,
        path: *const c_char,
    ) -> c_int;
    // <sys/codesign.h>
    fn csops(pid: libc::pid_t, ops: u32, useraddr: *mut c_void, usersize: usize) -> c_int;
    // <CommonCrypto/CommonDigest.h>, in libSystem.
    fn CC_SHA1(data: *const c_void, len: u32, md: *mut u8) -> *mut u8;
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
    /// `/dev/null`, standard output and error on new pipes, no other descriptor, the launching
    /// thread's signal mask and SIGPIPE at its default (as `std::process::Command` starts one). It
    /// runs only once `Child::resume` lets it go.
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

/// Held exclusively while `pipe` creates a pipe, and shared by every other process start in the
/// app handoff that goes through `outside_pipe_creation`. `pipe(2)` returns both ends without
/// close-on-exec, and macOS has no `pipe2`, so none of those starts runs until both ends of a new
/// pipe are close-on-exec. This covers app-handoff process starts only: other process starts in
/// the app are not coordinated with it, and a start that inherits a pipe end can at worst keep the
/// pipe open, so the step ends by its deadline. Companion starts need no share: with
/// `POSIX_SPAWN_CLOEXEC_DEFAULT` their processes get only the descriptors their file actions name.
static PIPE_CREATION: RwLock<()> = RwLock::new(());

/// Runs `start`, a process start through `std::process`, while no companion pipe is being created.
pub(in crate::app_handoff) fn outside_pipe_creation<T>(start: impl FnOnce() -> T) -> T {
    let _shared = PIPE_CREATION.read().unwrap_or_else(PoisonError::into_inner);
    start()
}

/// A pipe as (read end, write end). Both ends close on exec and sit above the standard
/// descriptors, which the start replaces in the child.
fn pipe() -> io::Result<(OwnedFd, OwnedFd)> {
    // Declared first, so it is released last: after the ends without close-on-exec are closed.
    let _exclusive = PIPE_CREATION
        .write()
        .unwrap_or_else(PoisonError::into_inner);
    let mut ends = [0; 2];
    // SAFETY: `ends` has room for the two descriptors pipe() writes.
    if unsafe { libc::pipe(ends.as_mut_ptr()) } == -1 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: pipe() returned two new descriptors that nothing else owns.
    let (read, write) = unsafe { (OwnedFd::from_raw_fd(ends[0]), OwnedFd::from_raw_fd(ends[1])) };
    Ok((private(read)?, private(write)?))
}

/// A close-on-exec copy of `end` above the standard descriptors. `end` itself is closed.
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
        let mut mask: libc::sigset_t = 0;
        let mut defaults: libc::sigset_t = 0;
        // SAFETY: the attributes object is initialized, and both signal sets are valid. With no
        // new set, pthread_sigmask only reads this thread's mask.
        unsafe {
            check(libc::posix_spawnattr_setflags(
                &mut attributes.0,
                flags as libc::c_short,
            ))?;
            check(libc::posix_spawnattr_setpgroup(&mut attributes.0, 0))?;
            // As `std::process::Command` does: the launching thread's blocked signals stay
            // blocked in the process, and SIGPIPE starts at its default action.
            check(libc::pthread_sigmask(
                libc::SIG_SETMASK,
                ptr::null(),
                &mut mask,
            ))?;
            check(libc::posix_spawnattr_setsigmask(&mut attributes.0, &mask))?;
            libc::sigemptyset(&mut defaults);
            libc::sigaddset(&mut defaults, libc::SIGPIPE);
            check(libc::posix_spawnattr_setsigdefault(
                &mut attributes.0,
                &defaults,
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

/// Why a started process was stopped before it ran.
#[derive(Debug)]
pub(in crate::app_handoff) enum Unconfirmed {
    /// It does not run the checked executable; the text says how.
    Mismatch(&'static str),
    /// The system did not let it be inspected, for the reason given.
    Unavailable(io::Error),
}

impl fmt::Display for Unconfirmed {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Mismatch(reason) => formatter.write_str(reason),
            Self::Unavailable(error) => write!(
                formatter,
                "Companion verification is unavailable: ChemDraft could not inspect the started process ({error}), so it stopped the process before it ran."
            ),
        }
    }
}

impl std::error::Error for Unconfirmed {}

/// The start error for a process stopped before it ran.
pub(in crate::app_handoff) fn refused(unconfirmed: Unconfirmed) -> io::Error {
    io::Error::new(io::ErrorKind::PermissionDenied, unconfirmed)
}

/// Why a start's process was stopped before it ran, if that is what `error` reports.
pub(in crate::app_handoff) fn refusal(error: &io::Error) -> Option<&Unconfirmed> {
    error.get_ref()?.downcast_ref()
}

/// Why an executable could not be read for a start.
pub(in crate::app_handoff) enum Unread {
    /// It could not be read, or its bytes do not hash to the recorded digest.
    Changed,
    /// It was larger than `LARGEST` when opened, with the stamp it had then.
    TooLarge(Stamp),
}

/// What a started companion process must be confirmed to run: the file read and hashed through
/// the handle held here, and the code directory hashes its bytes carry.
pub(in crate::app_handoff) struct Expected {
    file: File,
    stamp: Stamp,
    code: Result<Vec<CdHash>, &'static str>,
}

/// A file's identity and the times any write or new name changes, read from its open handle.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::app_handoff) struct Stamp {
    dev: u64,
    ino: u64,
    size: u64,
    nlink: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl Stamp {
    pub(in crate::app_handoff) fn of(file: &File) -> io::Result<Self> {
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
            return Err(Unread::TooLarge(stamp));
        }
        let mut bytes = Vec::new();
        file.by_ref()
            .take(LARGEST + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Unread::Changed)?;
        // It grew past the size it had when opened.
        if bytes.len() as u64 > LARGEST {
            return Err(Unread::Changed);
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
    ) -> Result<(), Unconfirmed> {
        #[cfg(test)]
        verifying::verifying(child.id());
        let hashes = self
            .code
            .as_ref()
            .map_err(|&reason| Unconfirmed::Mismatch(reason))?;
        let (path, arguments) = process_arguments(child.pid).map_err(Unconfirmed::Unavailable)?;
        if argv.first().map(|program| program.as_bytes()) != Some(path.as_slice())
            || arguments.len() != argv.len()
            || arguments
                .iter()
                .zip(argv)
                .any(|(argument, expected)| argument.as_slice() != expected.as_bytes())
        {
            return Err(Unconfirmed::Mismatch(NOT_DIRECT));
        }
        maps_file(child.pid, &self.stamp)?;
        match running_code_directory_hash(child.pid) {
            Ok(running) if hashes.contains(&running) => {}
            Ok(_) => return Err(Unconfirmed::Mismatch(OTHER_CODE)),
            // The kernel holds no valid code signature for the process.
            Err(error) if error.raw_os_error() == Some(libc::EBADEXEC) => {
                return Err(Unconfirmed::Mismatch(OTHER_CODE))
            }
            Err(error) => return Err(Unconfirmed::Unavailable(error)),
        }
        if Stamp::of(&self.file).ok().as_ref() != Some(&self.stamp) {
            return Err(Unconfirmed::Mismatch(CHANGED));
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
    parse_process_arguments(&buffer[..size.min(buffer.len())]).ok_or_else(|| {
        io::Error::other("the kernel's record of the process arguments is unreadable")
    })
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

/// What a region query that did not fill the record means. A started process maps at least its
/// executable, so a failed first query means the process could not be inspected. The kernel ends
/// the list of mapped files with `EINVAL`, so a later query that ends that way is the end of the
/// list; a later query that fails with any other OS error could not inspect the process.
fn failed_region_query(index: usize, written: c_int, error: io::Error) -> Unconfirmed {
    let os_error = written <= 0 && error.raw_os_error().is_some_and(|code| code != 0);
    if index > 0 && !(os_error && error.raw_os_error() != Some(libc::EINVAL)) {
        return Unconfirmed::Mismatch(OTHER_FILE);
    }
    Unconfirmed::Unavailable(if os_error {
        error
    } else {
        io::Error::other("the kernel's record of a mapped region is incomplete")
    })
}

/// Confirms that `pid` maps the file `stamp` names. Started suspended and run directly, a process
/// maps only its executable and the system's dynamic loader, so this is its executable.
fn maps_file(pid: libc::pid_t, stamp: &Stamp) -> Result<(), Unconfirmed> {
    let mut address = 0u64;
    for index in 0..REGION_LIMIT {
        // SAFETY: all-zero bytes are a valid value of this plain C struct.
        let mut region: RegionWithPath = unsafe { std::mem::zeroed() };
        let size = size_of::<RegionWithPath>() as c_int;
        // SAFETY: `__error` returns this thread's errno, which the query below may set.
        unsafe { *libc::__error() = 0 };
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
            let error = io::Error::last_os_error();
            return Err(failed_region_query(index, written, error));
        }
        let file = &region.file.vip_vi.vi_stat;
        // `st_dev` is a 32-bit `dev_t`, widened by MetadataExt::dev.
        if file.vst_dev == stamp.dev as u32 && file.vst_ino == stamp.ino {
            return Ok(());
        }
        match region.region.address.checked_add(region.region.size) {
            Some(next) if next > address => address = next,
            _ => return Err(Unconfirmed::Mismatch(OTHER_FILE)),
        }
    }
    Err(Unconfirmed::Mismatch(OTHER_FILE))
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
/// `struct load_command`: the command and its size.
const LOAD_COMMAND_SIZE: usize = 8;
/// `struct linkedit_data_command`, which `LC_CODE_SIGNATURE` is: the command, its size, and the
/// signature's file offset and size.
const LINKEDIT_DATA_COMMAND_SIZE: usize = 16;
const CSMAGIC_EMBEDDED_SIGNATURE: u32 = 0xfade_0cc0;
const CSMAGIC_CODEDIRECTORY: u32 = 0xfade_0c02;
/// A SuperBlob's magic, length and index count.
const SUPER_BLOB_HEADER: usize = 12;
/// One SuperBlob index entry: the slot and the blob's offset.
const BLOB_INDEX_SIZE: usize = 8;
/// A blob's magic and length.
const BLOB_HEADER: usize = 8;
/// A CodeDirectory's fields through `spare2`, which every version has.
const CODE_DIRECTORY_HEADER: usize = 44;
/// Where a CodeDirectory records its hash type.
const CODE_DIRECTORY_HASH_TYPE: usize = 37;
const CSSLOT_CODEDIRECTORY: u32 = 0;
const CSSLOT_ALTERNATE_CODEDIRECTORIES: u32 = 0x1000;
const CSSLOT_ALTERNATE_CODEDIRECTORY_MAX: u32 = 5;
const CS_HASHTYPE_SHA1: u8 = 1;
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

/// `bytes[at..at + length]`, if it lies wholly inside `bytes`.
fn within(bytes: &[u8], at: usize, length: usize) -> Option<&[u8]> {
    bytes.get(at..at.checked_add(length)?)
}

/// The code directory hashes the Mach-O program in `bytes` carries, one per signed slice and code
/// directory, as `csops(CS_OPS_CDHASH)` reports them for a process running it. Every load
/// command table, signature and code directory must be well formed, or the program is refused.
fn code_directory_hashes(bytes: &[u8]) -> Result<Vec<CdHash>, &'static str> {
    let slices = match be32(bytes, 0) {
        Some(magic @ (FAT_MAGIC | FAT_MAGIC_64)) => fat_slices(bytes, magic == FAT_MAGIC_64)?,
        _ => vec![bytes],
    };
    let mut native = false;
    let mut hashes = Vec::new();
    for slice in slices {
        match thin(slice)? {
            Thin::Foreign => {}
            Thin::Unsigned => native = true,
            Thin::Signed(signature) => {
                native = true;
                hashes.extend(signature_hashes(signature)?);
            }
        }
    }
    match (native, hashes.is_empty()) {
        (false, _) => Err(NOT_NATIVE),
        (true, true) => Err(UNSIGNED),
        (true, false) => Ok(hashes),
    }
}

/// The slices a universal binary's architecture table names, each inside the file.
fn fat_slices(bytes: &[u8], wide: bool) -> Result<Vec<&[u8]>, &'static str> {
    let count = be32(bytes, 4).ok_or(NOT_NATIVE)? as usize;
    // A Java class file starts with the same magic, followed by its version.
    if count == 0 || count > FAT_ARCH_LIMIT {
        return Err(NOT_NATIVE);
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
            within(
                bytes,
                usize::try_from(offset).ok()?,
                usize::try_from(size).ok()?,
            )
        })
        .collect::<Option<_>>()
        .ok_or(MALFORMED)
}

/// What a thin slice holds.
enum Thin<'a> {
    /// Not a Mach-O program this host runs.
    Foreign,
    /// A Mach-O program without a code signature.
    Unsigned,
    /// A Mach-O program and the bytes its `LC_CODE_SIGNATURE` names.
    Signed(&'a [u8]),
}

/// Reads a thin Mach-O slice's load command table. Each command must lie inside the table, the
/// table must hold every command the header counts, and a program has at most one
/// `LC_CODE_SIGNATURE`, of at least its own size, naming bytes inside the slice.
fn thin(slice: &[u8]) -> Result<Thin<'_>, &'static str> {
    let header = match le32(slice, 0) {
        Some(MH_MAGIC) => 28,
        Some(MH_MAGIC_64) => 32,
        _ => return Ok(Thin::Foreign),
    };
    let count = le32(slice, 16).ok_or(MALFORMED)?;
    let table_size = le32(slice, 20).ok_or(MALFORMED)? as usize;
    let mut table = within(slice, header, table_size).ok_or(MALFORMED)?;
    let mut signature = None;
    for _ in 0..count {
        let size = le32(table, 4).ok_or(MALFORMED)? as usize;
        if size < LOAD_COMMAND_SIZE {
            return Err(MALFORMED);
        }
        let command = table.get(..size).ok_or(MALFORMED)?;
        table = &table[size..];
        if le32(command, 0) != Some(LC_CODE_SIGNATURE) {
            continue;
        }
        if signature.is_some() || command.len() < LINKEDIT_DATA_COMMAND_SIZE {
            return Err(MALFORMED);
        }
        let offset = le32(command, 8).ok_or(MALFORMED)? as usize;
        let length = le32(command, 12).ok_or(MALFORMED)? as usize;
        signature = Some(within(slice, offset, length).ok_or(MALFORMED)?);
    }
    Ok(signature.map_or(Thin::Unsigned, Thin::Signed))
}

/// The code directory hashes of an embedded signature. The SuperBlob must fit the bytes its load
/// command names, its index must fit the SuperBlob's declared length, and every blob it indexes,
/// code directories included, must lie after the index and inside that length.
fn signature_hashes(signature: &[u8]) -> Result<Vec<CdHash>, &'static str> {
    if be32(signature, 0) != Some(CSMAGIC_EMBEDDED_SIGNATURE) {
        return Err(MALFORMED);
    }
    let length = be32(signature, 4).ok_or(MALFORMED)? as usize;
    let super_blob = within(signature, 0, length).ok_or(MALFORMED)?;
    let count = be32(super_blob, 8).ok_or(MALFORMED)? as usize;
    let index_end = count
        .checked_mul(BLOB_INDEX_SIZE)
        .and_then(|size| size.checked_add(SUPER_BLOB_HEADER))
        .filter(|end| *end <= super_blob.len())
        .ok_or(MALFORMED)?;
    let alternates = CSSLOT_ALTERNATE_CODEDIRECTORIES
        ..CSSLOT_ALTERNATE_CODEDIRECTORIES + CSSLOT_ALTERNATE_CODEDIRECTORY_MAX;
    let mut hashes = Vec::new();
    for entry in super_blob[SUPER_BLOB_HEADER..index_end].chunks_exact(BLOB_INDEX_SIZE) {
        let slot = be32(entry, 0).ok_or(MALFORMED)?;
        let offset = be32(entry, 4).ok_or(MALFORMED)? as usize;
        if offset < index_end {
            return Err(MALFORMED);
        }
        let blob = inner_blob(super_blob, offset).ok_or(MALFORMED)?;
        if slot == CSSLOT_CODEDIRECTORY || alternates.contains(&slot) {
            hashes.extend(code_directory_hash(blob)?);
        }
    }
    Ok(hashes)
}

/// The blob at `offset` in `super_blob`, by its own declared length, if it lies wholly inside.
fn inner_blob(super_blob: &[u8], offset: usize) -> Option<&[u8]> {
    let length = be32(super_blob, offset.checked_add(4)?)? as usize;
    if length < BLOB_HEADER {
        return None;
    }
    within(super_blob, offset, length)
}

/// The hash of one code directory, bounded already by its declared length, as the kernel reports
/// it: SHA-1, SHA-256 or SHA-384, cut to `CDHASH_LEN`. A hash type the kernel does not use for a
/// code directory hash gives none.
fn code_directory_hash(directory: &[u8]) -> Result<Option<CdHash>, &'static str> {
    if be32(directory, 0) != Some(CSMAGIC_CODEDIRECTORY) || directory.len() < CODE_DIRECTORY_HEADER
    {
        return Err(MALFORMED);
    }
    let digest = match directory[CODE_DIRECTORY_HASH_TYPE] {
        CS_HASHTYPE_SHA1 => sha1(directory).ok_or(MALFORMED)?.to_vec(),
        CS_HASHTYPE_SHA256 | CS_HASHTYPE_SHA256_TRUNCATED => Sha256::digest(directory).to_vec(),
        CS_HASHTYPE_SHA384 => Sha384::digest(directory).to_vec(),
        _ => return Ok(None),
    };
    Ok(digest[..CDHASH_LEN].try_into().ok())
}

/// The SHA-1 digest of `bytes`, from the system's CommonCrypto.
fn sha1(bytes: &[u8]) -> Option<[u8; 20]> {
    let length = u32::try_from(bytes.len()).ok()?;
    let mut digest = [0u8; 20];
    // SAFETY: CC_SHA1 reads `length` bytes from `bytes` and writes 20 bytes into `digest`.
    unsafe { CC_SHA1(bytes.as_ptr().cast(), length, digest.as_mut_ptr()) };
    Some(digest)
}

/// Lets a test look at each process the launching thread is about to verify, before any check.
#[cfg(test)]
pub(in crate::app_handoff) mod verifying {
    use std::cell::RefCell;

    type Hook = Box<dyn Fn(u32)>;

    thread_local! {
        static HOOK: RefCell<Option<Hook>> = const { RefCell::new(None) };
    }

    /// Calls `hook` with the process id each time this thread begins to verify a started process.
    pub(in crate::app_handoff) fn on_verify(hook: impl Fn(u32) + 'static) {
        HOOK.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
    }

    pub(super) fn verifying(pid: u32) {
        HOOK.with(|slot| {
            if let Some(hook) = &*slot.borrow() {
                hook(pid);
            }
        });
    }
}

/// Whether process `pid` is stopped, as a process started suspended is until it is resumed.
#[cfg(test)]
pub(in crate::app_handoff) fn stopped(pid: u32) -> bool {
    // SAFETY: all-zero bytes are a valid value of this plain C struct.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = size_of::<libc::proc_bsdinfo>() as c_int;
    // SAFETY: the kernel writes at most `size` bytes into `info`.
    let written = unsafe {
        libc::proc_pidinfo(
            pid as c_int,
            libc::PROC_PIDTBSDINFO,
            0,
            (&mut info as *mut libc::proc_bsdinfo).cast(),
            size,
        )
    };
    written == size && info.pbi_status == libc::SSTOP
}

/// Retypes the index entries of every alternate code directory of the thin signed program in
/// `bytes` to a slot nothing reads, so only its primary code directory counts. Returns how many.
#[cfg(all(test, target_arch = "x86_64"))]
pub(in crate::app_handoff) fn hide_alternate_code_directories(bytes: &mut [u8]) -> usize {
    let entries: Vec<usize> = {
        let view: &[u8] = bytes;
        let Ok(Thin::Signed(signature)) = thin(view) else {
            panic!("not a thin signed Mach-O program");
        };
        let start = signature.as_ptr() as usize - view.as_ptr() as usize;
        let count = be32(signature, 8).expect("a SuperBlob") as usize;
        (0..count)
            .map(|index| start + SUPER_BLOB_HEADER + index * BLOB_INDEX_SIZE)
            .filter(|at| {
                be32(view, *at).is_some_and(|slot| {
                    (CSSLOT_ALTERNATE_CODEDIRECTORIES
                        ..CSSLOT_ALTERNATE_CODEDIRECTORIES + CSSLOT_ALTERNATE_CODEDIRECTORY_MAX)
                        .contains(&slot)
                })
            })
            .collect()
    };
    for at in &entries {
        bytes[*at..*at + 4].copy_from_slice(&0x7fffu32.to_be_bytes());
    }
    entries.len()
}

/// The code directory hashes `bytes` carry, for a test.
#[cfg(test)]
pub(in crate::app_handoff) fn hashes_of(
    bytes: &[u8],
) -> Result<Vec<[u8; CDHASH_LEN]>, &'static str> {
    code_directory_hashes(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_later_region_query_ends_the_list_only_with_einval() {
        let end = || io::Error::from_raw_os_error(libc::EINVAL);
        let gone = || io::Error::from_raw_os_error(libc::ESRCH);
        // The first query failing always means the process could not be inspected.
        assert!(matches!(
            failed_region_query(0, 0, end()),
            Unconfirmed::Unavailable(_)
        ));
        // A later EINVAL is the end of the mapped files: another file is running.
        assert!(matches!(
            failed_region_query(3, 0, end()),
            Unconfirmed::Mismatch(OTHER_FILE)
        ));
        // A later OS error is not.
        let Unconfirmed::Unavailable(error) = failed_region_query(3, -1, gone()) else {
            panic!("an OS error after the first region must be unavailable");
        };
        assert_eq!(error.raw_os_error(), Some(libc::ESRCH));
        // A short record without an OS error after the first region keeps the old meaning.
        assert!(matches!(
            failed_region_query(3, 8, io::Error::from_raw_os_error(0)),
            Unconfirmed::Mismatch(OTHER_FILE)
        ));
    }

    #[test]
    fn a_file_a_process_does_not_map_ends_the_region_list_as_a_mismatch() {
        let stamp = Stamp {
            dev: u64::MAX,
            ino: u64::MAX,
            size: 0,
            nlink: 0,
            modified: (0, 0),
            changed: (0, 0),
        };
        // This test process maps files, and none is the stamped one.
        let result = maps_file(std::process::id() as libc::pid_t, &stamp);
        assert!(matches!(result, Err(Unconfirmed::Mismatch(OTHER_FILE))));
    }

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
        // The universal binary magic followed by a class file version names no architecture table.
        assert_eq!(
            code_directory_hashes(&[0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x41]),
            Err(NOT_NATIVE)
        );
        // A truncated universal header names a slice it does not hold.
        assert_eq!(
            code_directory_hashes(&[0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 1]),
            Err(MALFORMED)
        );
        // A 64-bit Mach-O header with no load commands carries no signature.
        assert_eq!(code_directory_hashes(&program(&[], &[])), Err(UNSIGNED));
    }

    /// The SHA-1 digest comes from the system: the FIPS 180 test vector.
    #[test]
    fn sha1_matches_the_standard_test_vector() {
        let digest = sha1(b"abc").unwrap();
        assert_eq!(
            digest
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>(),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
    }

    /// A code directory of `length` bytes with hash type `hash_type`.
    fn code_directory(hash_type: u8, length: usize) -> Vec<u8> {
        let mut directory = vec![0u8; length];
        directory[..4].copy_from_slice(&CSMAGIC_CODEDIRECTORY.to_be_bytes());
        directory[4..8].copy_from_slice(&(length as u32).to_be_bytes());
        directory[8..12].copy_from_slice(&0x20400u32.to_be_bytes());
        directory[CODE_DIRECTORY_HASH_TYPE] = hash_type;
        directory
    }

    /// An embedded signature holding `blobs` as (slot, blob), in order after the index.
    fn super_blob(blobs: &[(u32, Vec<u8>)]) -> Vec<u8> {
        let index_end = SUPER_BLOB_HEADER + blobs.len() * BLOB_INDEX_SIZE;
        let length = index_end + blobs.iter().map(|(_, blob)| blob.len()).sum::<usize>();
        let mut bytes = CSMAGIC_EMBEDDED_SIGNATURE.to_be_bytes().to_vec();
        bytes.extend_from_slice(&(length as u32).to_be_bytes());
        bytes.extend_from_slice(&(blobs.len() as u32).to_be_bytes());
        let mut offset = index_end;
        for (slot, blob) in blobs {
            bytes.extend_from_slice(&slot.to_be_bytes());
            bytes.extend_from_slice(&(offset as u32).to_be_bytes());
            offset += blob.len();
        }
        for (_, blob) in blobs {
            bytes.extend_from_slice(blob);
        }
        bytes
    }

    /// A load command `command` of `size` bytes, `fields` after its command and size.
    fn load_command(command: u32, size: u32, fields: &[u32]) -> Vec<u8> {
        let mut bytes = command.to_le_bytes().to_vec();
        bytes.extend_from_slice(&size.to_le_bytes());
        for field in fields {
            bytes.extend_from_slice(&field.to_le_bytes());
        }
        bytes.resize(bytes.len().max(size as usize), 0);
        bytes
    }

    /// A 64-bit Mach-O program with `commands`, then `tail`, with the header counting every
    /// command and the table sized to hold them all.
    fn program(commands: &[Vec<u8>], tail: &[u8]) -> Vec<u8> {
        program_with(commands, commands.len() as u32, tail)
    }

    fn program_with(commands: &[Vec<u8>], count: u32, tail: &[u8]) -> Vec<u8> {
        let table: Vec<u8> = commands.concat();
        let mut bytes = Vec::new();
        for field in [
            MH_MAGIC_64,
            0x0100_0007,
            3,
            2,
            count,
            table.len() as u32,
            0,
            0,
        ] {
            bytes.extend_from_slice(&field.to_le_bytes());
        }
        bytes.extend_from_slice(&table);
        bytes.extend_from_slice(tail);
        bytes
    }

    /// The offset where `program` places its tail, for `commands` of `table` bytes in all.
    fn tail_offset(table: usize) -> u32 {
        (32 + table) as u32
    }

    /// A program signed with `signature`, placed right after its one `LC_CODE_SIGNATURE`.
    fn signed(signature: &[u8]) -> Vec<u8> {
        let command = load_command(
            LC_CODE_SIGNATURE,
            16,
            &[tail_offset(16), signature.len() as u32],
        );
        program(&[command], signature)
    }

    fn truncated(hash: &[u8]) -> CdHash {
        hash[..CDHASH_LEN].try_into().unwrap()
    }

    #[test]
    fn every_supported_code_directory_hash_type_counts() {
        let sha1_directory = code_directory(CS_HASHTYPE_SHA1, 60);
        let sha256_directory = code_directory(CS_HASHTYPE_SHA256, 70);
        let sha384_directory = code_directory(CS_HASHTYPE_SHA384, 80);
        let unknown = code_directory(9, 50);
        let bytes = signed(&super_blob(&[
            (CSSLOT_CODEDIRECTORY, sha1_directory.clone()),
            (2, vec![0xfa, 0xde, 0x0c, 0x01, 0, 0, 0, 12, 0, 0, 0, 0]),
            (0x1000, sha256_directory.clone()),
            (0x1001, sha384_directory.clone()),
            (0x1002, unknown),
        ]));
        assert_eq!(
            code_directory_hashes(&bytes),
            Ok(vec![
                sha1(&sha1_directory).unwrap(),
                truncated(&Sha256::digest(&sha256_directory)),
                truncated(&Sha384::digest(&sha384_directory)),
            ])
        );
        // Only a code directory of a hash type the kernel does not use: nothing to check against.
        assert_eq!(
            code_directory_hashes(&signed(&super_blob(&[(
                CSSLOT_CODEDIRECTORY,
                code_directory(9, 50)
            )]))),
            Err(UNSIGNED)
        );
    }

    /// Padding after the SuperBlob, inside the bytes its load command names, is allowed.
    #[test]
    fn a_signature_shorter_than_its_load_command_reaches_is_read_by_its_own_length() {
        let directory = code_directory(CS_HASHTYPE_SHA256, 64);
        let mut signature = super_blob(&[(CSSLOT_CODEDIRECTORY, directory.clone())]);
        signature.extend_from_slice(&[0; 32]);
        assert_eq!(
            code_directory_hashes(&signed(&signature)),
            Ok(vec![truncated(&Sha256::digest(&directory))])
        );
    }

    #[test]
    fn malformed_load_command_tables_are_refused() {
        let signature =
            super_blob(&[(CSSLOT_CODEDIRECTORY, code_directory(CS_HASHTYPE_SHA256, 64))]);
        let code_signature = |size: u32, offset: u32, length: u32| {
            load_command(LC_CODE_SIGNATURE, size, &[offset, length])
        };
        let cases: [(&str, Vec<u8>); 8] = [
            (
                "a command smaller than a load command",
                program(&[load_command(0x19, 4, &[])], &[]),
            ),
            (
                "a command running past the table",
                table_size(program_with(&[load_command(0x19, 16, &[])], 1, &[]), 8),
            ),
            (
                "fewer commands in the table than the header counts",
                program_with(&[load_command(0x19, 16, &[])], 2, &[]),
            ),
            (
                "a table past the end of the file",
                table_size(program(&[], &[]), 64),
            ),
            (
                "an LC_CODE_SIGNATURE smaller than its own fields",
                program(
                    &[code_signature(8, 0, 0), load_command(0x19, 8, &[])],
                    &signature,
                ),
            ),
            (
                "two LC_CODE_SIGNATURE commands",
                program(
                    &[
                        code_signature(16, tail_offset(32), signature.len() as u32),
                        code_signature(16, tail_offset(32), signature.len() as u32),
                    ],
                    &signature,
                ),
            ),
            (
                "a signature past the end of the file",
                program(
                    &[code_signature(
                        16,
                        tail_offset(16),
                        signature.len() as u32 + 1,
                    )],
                    &signature,
                ),
            ),
            (
                "a signature offset past the end of the file",
                program(&[code_signature(16, u32::MAX, 16)], &signature),
            ),
        ];
        for (case, bytes) in cases {
            assert_eq!(code_directory_hashes(&bytes), Err(MALFORMED), "{case}");
        }
    }

    #[test]
    fn malformed_signatures_are_refused() {
        let directory = code_directory(CS_HASHTYPE_SHA256, 64);
        let valid = super_blob(&[(CSSLOT_CODEDIRECTORY, directory.clone())]);
        let with = |change: &dyn Fn(&mut Vec<u8>)| {
            let mut signature = valid.clone();
            change(&mut signature);
            signed(&signature)
        };
        let set = |bytes: &mut Vec<u8>, at: usize, value: u32| {
            bytes[at..at + 4].copy_from_slice(&value.to_be_bytes());
        };
        let length = valid.len() as u32;
        let cases: [(&str, Vec<u8>); 9] = [
            (
                "not an embedded signature",
                with(&|bytes| set(bytes, 0, 0xfade_0c01)),
            ),
            (
                "a SuperBlob longer than its bytes",
                with(&|bytes| set(bytes, 4, length + 1)),
            ),
            (
                "a SuperBlob too short for its header",
                with(&|bytes| set(bytes, 4, 8)),
            ),
            (
                "an index past the SuperBlob's length",
                with(&|bytes| set(bytes, 8, 10)),
            ),
            (
                "a blob offset inside the index",
                with(&|bytes| set(bytes, 16, 12)),
            ),
            (
                "a blob offset past the SuperBlob's length",
                with(&|bytes| set(bytes, 16, length)),
            ),
            (
                "a code directory past the SuperBlob's length",
                with(&|bytes| set(bytes, 24, 65)),
            ),
            (
                "a code directory past the SuperBlob's declared length, inside the signature",
                with(&|bytes| {
                    bytes.extend_from_slice(&[0; 8]);
                    set(bytes, 24, 72);
                }),
            ),
            (
                "a code directory slot holding another blob",
                with(&|bytes| set(bytes, 20, 0xfade_0c01)),
            ),
        ];
        for (case, bytes) in cases {
            assert_eq!(code_directory_hashes(&bytes), Err(MALFORMED), "{case}");
        }
        let short = signed(&super_blob(&[(
            CSSLOT_CODEDIRECTORY,
            code_directory(CS_HASHTYPE_SHA256, CODE_DIRECTORY_HEADER - 1),
        )]));
        assert_eq!(
            code_directory_hashes(&short),
            Err(MALFORMED),
            "a code directory shorter than its header"
        );
        assert_eq!(
            code_directory_hashes(&signed(&valid)),
            Ok(vec![truncated(&Sha256::digest(&directory))])
        );
    }

    /// One malformed slice refuses the whole universal binary, whatever its other slices hold.
    #[test]
    fn a_universal_binary_with_one_malformed_slice_is_refused() {
        let good = signed(&super_blob(&[(
            CSSLOT_CODEDIRECTORY,
            code_directory(CS_HASHTYPE_SHA256, 64),
        )]));
        let bad = program_with(&[], 1, &[]);
        let universal = |slices: &[&[u8]]| {
            let mut bytes = FAT_MAGIC.to_be_bytes().to_vec();
            bytes.extend_from_slice(&(slices.len() as u32).to_be_bytes());
            let mut offset = 8 + 20 * slices.len();
            for slice in slices {
                for field in [7, 3, offset as u32, slice.len() as u32, 0] {
                    bytes.extend_from_slice(&field.to_be_bytes());
                }
                offset += slice.len();
            }
            for slice in slices {
                bytes.extend_from_slice(slice);
            }
            bytes
        };
        assert!(code_directory_hashes(&universal(&[&good])).is_ok());
        assert_eq!(
            code_directory_hashes(&universal(&[&good, &bad])),
            Err(MALFORMED)
        );
        let mut past_end = universal(&[&good]);
        past_end.truncate(past_end.len() - 1);
        assert_eq!(code_directory_hashes(&past_end), Err(MALFORMED));
    }

    /// `program` with its header's command table size set to `size`.
    fn table_size(mut program: Vec<u8>, size: u32) -> Vec<u8> {
        program[20..24].copy_from_slice(&size.to_le_bytes());
        program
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

    /// Kills and reaps a test's child however the test ends.
    struct Reaped(Child);

    impl Drop for Reaped {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// The kernel reports, for a process running `/usr/bin/true` (a signed universal binary on
    /// current macOS), one of the code directory hashes its bytes carry.
    #[test]
    fn the_running_slice_of_a_universal_binary_has_one_of_its_code_directory_hashes() {
        let bytes = std::fs::read("/usr/bin/true").unwrap();
        let hashes = code_directory_hashes(&bytes).unwrap();
        assert!(!hashes.is_empty());
        let mut command = Command::new(Path::new("/usr/bin/true"), &[], Path::new("/"), vec![]);
        let mut child = Reaped(command.spawn().unwrap());
        let running = running_code_directory_hash(child.0.pid);
        child.0.kill().unwrap();
        let status = child.0.wait().unwrap();
        assert_eq!(status.signal(), Some(libc::SIGKILL));
        assert!(hashes.contains(&running.unwrap()));
    }

    /// The kernel will not show this user another user's process (here launchd, process 1): its
    /// verification is unavailable, with the system's reason, rather than a mismatch.
    #[test]
    fn a_process_the_kernel_will_not_show_cannot_be_verified() {
        // SAFETY: geteuid has no preconditions.
        if unsafe { libc::geteuid() } == 0 {
            // The superuser may inspect every process.
            return;
        }
        let bytes = std::fs::read("/usr/bin/true").unwrap();
        let digest = format!("{:x}", Sha256::digest(&bytes));
        let Ok(expected) = Expected::read(File::open("/usr/bin/true").unwrap(), &digest) else {
            panic!("/usr/bin/true could not be read");
        };
        // Only inspected: never signalled or waited for.
        let launchd = Child {
            pid: 1,
            status: None,
            stdout: None,
            stderr: None,
        };
        let unconfirmed = expected
            .confirm(&launchd, &[OsString::from("/sbin/launchd")])
            .unwrap_err();
        let Unconfirmed::Unavailable(error) = &unconfirmed else {
            panic!("{unconfirmed}");
        };
        assert!(error.raw_os_error().is_some(), "{error}");
        assert!(unconfirmed.to_string().contains(&error.to_string()));
    }

    /// Both ends of a companion pipe are close-on-exec and above the standard descriptors, and a
    /// process start outside this module holds off pipe creation while it runs.
    #[test]
    fn pipe_ends_are_private_and_process_starts_hold_off_pipe_creation() {
        let (read, write) = pipe().unwrap();
        for end in [&read, &write] {
            assert!(end.as_raw_fd() > 2);
            // SAFETY: reads the descriptor flags of a descriptor this test owns.
            let flags = unsafe { libc::fcntl(end.as_raw_fd(), libc::F_GETFD) };
            assert_eq!(flags & libc::FD_CLOEXEC, libc::FD_CLOEXEC);
        }
        outside_pipe_creation(|| {
            assert!(matches!(
                PIPE_CREATION.try_write(),
                Err(std::sync::TryLockError::WouldBlock)
            ));
        });
    }
}
