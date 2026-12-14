use super::{
    arming::ApprovedBuild,
    command_line::{Pipeline, Values},
    temp_files::{self, TempFiles},
    wire::{Diagnostic, RunCode, StepResult, INPUT_BYTES, STDERR_BYTES, STDERR_TAIL_BYTES},
    workspace,
};
#[cfg(unix)]
use crate::local_engine::platform;
use serde_json::Value;
#[cfg(target_os = "macos")]
use spawn_verify::Command as Spawn;
#[cfg(not(target_os = "macos"))]
use std::process::Command as Spawn;
use std::{
    borrow::Cow,
    ffi::OsString,
    fs::File,
    io::{self, Read},
    ops::Range,
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Path, PathBuf},
    process::ExitStatus,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc, Mutex, MutexGuard, PoisonError, Weak,
    },
    thread,
    time::{Duration, Instant},
};

#[cfg(target_os = "macos")]
#[path = "spawn_verify.rs"]
pub(super) mod spawn_verify;

/// A started companion process. macOS starts it suspended (`spawn_verify`).
#[cfg(target_os = "macos")]
pub(super) use spawn_verify::Child;
#[cfg(not(target_os = "macos"))]
pub(super) use std::process::Child;

#[derive(Debug)]
pub(super) struct Failure {
    pub code: RunCode,
    pub message: String,
    pub diagnostic: Option<Box<Diagnostic>>,
}

impl Failure {
    pub(super) fn new(code: RunCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            diagnostic: None,
        }
    }

    fn step(
        mut self,
        id: &str,
        (exit, json): (Option<i32>, Option<Value>),
        stderr: &[u8],
        roots: &RunRoots,
    ) -> Self {
        self.diagnostic = Some(Box::new(Diagnostic {
            step: id.into(),
            exit_code: exit,
            json,
            stderr_tail: stderr_tail(stderr, roots),
        }));
        self
    }
}

/// The end of a step's stderr as the plugin receives it: at most `STDERR_TAIL_BYTES`, trimmed,
/// with private folders replaced (`RunRoots::redact`) across the whole stream before the cut, so a
/// folder is never split by it.
pub(super) fn stderr_tail(stderr: &[u8], roots: &RunRoots) -> Option<String> {
    let text = String::from_utf8_lossy(stderr);
    let text = roots.redact(&text);
    let mut start = text.len().saturating_sub(STDERR_TAIL_BYTES);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    let tail = text[start..].trim();
    (!tail.is_empty()).then(|| tail.to_owned())
}

pub(super) struct Completed {
    pub steps: Vec<StepResult>,
    pub output: Option<Output>,
}

pub(super) enum Output {
    Temporary(PathBuf),
    Workspace(workspace::Output),
}

#[derive(Clone, Copy)]
pub(super) struct RunFiles<'a> {
    pub temp: &'a TempFiles,
    pub workspace: Option<&'a Path>,
}

pub(super) trait Stop: Sync {
    fn stopped(&self) -> bool;
}

impl Stop for AtomicBool {
    fn stopped(&self) -> bool {
        self.load(Ordering::Acquire)
    }
}

pub(super) struct InvocationLimit<'a> {
    quitting: &'a AtomicBool,
    cancelled: Option<tokio::sync::watch::Receiver<bool>>,
    pub deadline: Instant,
}

impl<'a> InvocationLimit<'a> {
    pub(super) fn new(
        quitting: &'a AtomicBool,
        arm: &super::arming::Arm,
        deadline: Instant,
    ) -> Self {
        Self {
            quitting,
            cancelled: arm.is_assistant().then(|| arm.cancellation()),
            deadline: if arm.is_assistant() {
                deadline.min(arm.deadline())
            } else {
                deadline
            },
        }
    }
}

impl Stop for InvocationLimit<'_> {
    fn stopped(&self) -> bool {
        self.quitting.load(Ordering::Acquire)
            || self.cancelled.as_ref().is_some_and(|end| *end.borrow())
    }
}

// These are the shared plugin tool result limits (PluginRequestLimits).
const RESULT_BYTES: usize = 8 * 1024 * 1024;
const RESULT_NODES: usize = 250_000;
const RESULT_LIMIT: &str =
    "The combined companion reports exceed the 8 MiB or 250,000 JSON node response limit.";

#[derive(Clone, Copy, Default)]
pub(super) struct ReportBudget {
    bytes: usize,
    nodes: usize,
}

impl ReportBudget {
    pub(super) fn charge(
        &mut self,
        fragment: &impl serde::Serialize,
        extra_bytes: usize,
    ) -> Result<(), Failure> {
        fn nodes(value: &Value) -> usize {
            1 + match value {
                Value::Object(values) => values.values().map(nodes).sum::<usize>(),
                Value::Array(values) => values.iter().map(nodes).sum(),
                _ => 0,
            }
        }
        let value = serde_json::to_value(fragment).expect("serializable companion report");
        self.bytes += sdk_json_bytes(&value) + extra_bytes;
        self.nodes += nodes(&value);
        self.check()
    }

    pub(super) fn check(&self) -> Result<(), Failure> {
        if self.bytes > RESULT_BYTES || self.nodes > RESULT_NODES {
            Err(Failure::new(RunCode::BadOutput, RESULT_LIMIT))
        } else {
            Ok(())
        }
    }
}

pub(super) const PIPELINE_LIMIT: Duration = Duration::from_secs(600);

/// Run every declared step once. `deadline` is at most `PIPELINE_LIMIT` from the start; a retry
/// sequence passes an earlier one when its own total bound ends first.
pub(super) fn run(
    pipeline: &Pipeline,
    build: &ApprovedBuild,
    files: RunFiles<'_>,
    start_step: impl FnMut(&[OsString], &Path, bool, Instant) -> Result<ChildProcess, Failure>,
    stopped: &dyn Stop,
    deadline: Instant,
) -> Result<Completed, Failure> {
    let values = Values {
        combination: &build.combination,
        parameters: build.options.parameters.as_ref(),
    };
    let mut budget = ReportBudget::default();
    budget.charge(
        &super::wire::RunResult::Done {
            steps: Vec::new(),
            opened: false,
            sequence: build
                .retry
                .as_ref()
                .map(|_| super::wire::Sequence::after(1)),
        },
        0,
    )?;
    let mut steps = Vec::new();
    let output = execute_steps(
        pipeline,
        values,
        files,
        start_step,
        stopped,
        deadline,
        (&mut steps, 0..pipeline.steps.len(), &mut budget),
    )?;
    Ok(Completed { steps, output })
}

/// Runs an independent segment so a candidate batch can share its preflight. A failed segment
/// still reports the steps that completed before the failure.
pub(super) fn run_range(
    pipeline: &Pipeline,
    values: Values<'_>,
    files: RunFiles<'_>,
    start_step: impl FnMut(&[OsString], &Path, bool, Instant) -> Result<ChildProcess, Failure>,
    stopped: &dyn Stop,
    deadline: Instant,
    (range, budget): (Range<usize>, &mut ReportBudget),
) -> Result<Completed, (Vec<StepResult>, Failure)> {
    let mut results = Vec::new();
    let output = execute_steps(
        pipeline,
        values,
        files,
        start_step,
        stopped,
        deadline,
        (&mut results, range, budget),
    );
    match output {
        Ok(output) => Ok(Completed {
            steps: results,
            output,
        }),
        Err(failure) => Err((results, failure)),
    }
}

fn execute_steps(
    pipeline: &Pipeline,
    values: Values<'_>,
    files: RunFiles<'_>,
    mut start_step: impl FnMut(&[OsString], &Path, bool, Instant) -> Result<ChildProcess, Failure>,
    stopped: &dyn Stop,
    deadline: Instant,
    (results, range, budget): (&mut Vec<StepResult>, Range<usize>, &mut ReportBudget),
) -> Result<Option<Output>, Failure> {
    let mut previous = None;
    let mut final_output = None;
    let mut selected_output = None;
    let deadline = deadline.min(Instant::now() + PIPELINE_LIMIT);
    // Refuse before any launch when the home and temporary folders cannot all be named.
    let host = RunRoots::host()?;
    // The handoff folder was pinned at creation. Pin the attempt workspace for this segment.
    let workspace_pin = files
        .workspace
        .map(PinnedFolder::capture)
        .transpose()
        .map_err(|_| {
            Failure::new(
                RunCode::WriteFailed,
                "Could not verify the companion run folder.",
            )
        })?;
    let folders: Vec<_> = std::iter::once((files.temp.root.as_path(), &files.temp.pin))
        .chain(files.workspace.zip(workspace_pin.as_ref()))
        .collect();
    let verify_folders = || {
        folders.iter().try_for_each(|(path, pin)| {
            pin.verify(path).map(drop).map_err(|_| {
                Failure::new(
                    RunCode::WriteFailed,
                    "The companion run folder changed before the step could launch.",
                )
            })
        })
    };
    for index in range {
        let step = &pipeline.steps[index];
        let temp = files.temp;
        let rendered = pipeline
            .render_with(
                step,
                values,
                &temp.root,
                &temp.stem,
                previous.as_deref(),
                files.workspace,
            )
            .map_err(|error| Failure::new(RunCode::BadParam, error))?;
        // Check the pinned folders before probing previous and declared outputs by pathname.
        verify_folders()?;
        if rendered.reads_previous
            && previous
                .as_deref()
                .is_none_or(|path| !verified_output(&temp.root, path))
        {
            return Err(Failure::new(RunCode::BadOutput, "The preceding companion step did not create a regular output file in the handoff folder."));
        }
        if rendered.output.as_ref().is_some_and(|path| {
            !path
                .symlink_metadata()
                .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
        }) {
            return Err(Failure::new(
                RunCode::BadOutput,
                "The declared companion output file already exists.",
            ));
        }
        if step.uses_workspace() && !files.workspace.is_some_and(workspace::is_current) {
            return Err(Failure::new(
                RunCode::WriteFailed,
                "The companion workspace changed before the step could run.",
            ));
        }
        check_launch_time(deadline, stopped)?;
        verify_folders()?;
        let mut child = start_step(&rendered.args, &temp.root, index == 0, deadline)?;
        let step_deadline =
            deadline.min(Instant::now() + Duration::from_secs(step.timeout_seconds));
        let captured = child
            .capture_until(step_deadline, stopped, |child, _| child.try_wait())
            .map_err(|error| {
                let (code, message) = match error {
                    CaptureError::Timeout => {
                        (RunCode::Timeout, "exceeded its time limit or was stopped")
                    }
                    CaptureError::Limit => (
                        RunCode::BadOutput,
                        "exceeded the 1 MiB stdout or 256 KiB stderr limit",
                    ),
                    CaptureError::Io => (
                        RunCode::BadOutput,
                        "could not be supervised or its output could not be read",
                    ),
                };
                Failure::new(code, format!("Companion step \"{}\" {message}.", step.id)).step(
                    &step.id,
                    (None, None),
                    &[],
                    &host,
                )
            })?;
        let roots = RunRoots::read(&folders)?;
        let open = pipeline.open.as_ref().filter(|open| open.step == step.id);
        let parsed = parse_output_in(
            &captured.stdout,
            open.map(|open| open.json_field.as_str()),
            &roots,
        );
        if !captured.status.success() {
            return Err(Failure::new(
                RunCode::ExitNonzero,
                format!("Companion step \"{}\" exited unsuccessfully.", step.id),
            )
            .step(
                &step.id,
                (captured.status.code(), parsed.map(|(json, _)| json)),
                &captured.stderr,
                &roots,
            ));
        }
        let (json, reported_path) = parsed.ok_or_else(|| {
            Failure::new(
                RunCode::BadOutput,
                format!(
                    "Companion step \"{}\" did not return one bounded JSON value.",
                    step.id
                ),
            )
            .step(
                &step.id,
                (captured.status.code(), None),
                &captured.stderr,
                &roots,
            )
        })?;
        if index == 0
            && !json
                .get("version")
                .and_then(Value::as_str)
                .is_some_and(|version| {
                    pipeline
                        .tested_versions
                        .iter()
                        .any(|tested| tested == version)
                })
        {
            let message = version_untested_message(json.get("version"), &pipeline.tested_versions);
            return Err(Failure::new(RunCode::VersionUntested, message).step(
                &step.id,
                (captured.status.code(), Some(json)),
                &captured.stderr,
                &roots,
            ));
        }
        // Check the reply against the SDK's limits before capturing or reporting any output file,
        // so a reply the plugin would refuse never opens a file. An exceeded budget stays exceeded,
        // so a candidate batch sharing it stops; a fitting step is charged once it is kept.
        let report = StepResult {
            id: step.id.clone(),
            json,
        };
        let mut charged = *budget;
        if let Err(limit) = charged.charge(&report, usize::from(!results.is_empty())) {
            *budget = charged;
            return Err(limit);
        }
        if let Some(open) = open {
            let result = reported_path
                .as_deref()
                .filter(|path| !path.is_empty())
                .ok_or("must contain a nonempty file path string")
                .and_then(|path| {
                    workspace::Output::capture(
                        files.workspace.ok_or("requires a companion workspace")?,
                        Path::new(path),
                        open.extension,
                    )
                });
            selected_output = Some(Output::Workspace(result.map_err(|reason| {
                Failure::new(
                    RunCode::BadOutput,
                    format!(
                        "Companion step \"{}\" JSON field \"{}\" {reason}.",
                        step.id, open.json_field
                    ),
                )
            })?));
        }
        previous = rendered.output;
        if let Some(path) = &previous {
            if !verified_output(&temp.root, path) {
                return Err(Failure::new(
                    RunCode::BadOutput,
                    format!(
                        "Companion step \"{}\" did not create its declared regular output file.",
                        step.id
                    ),
                ));
            }
            final_output = Some(Output::Temporary(path.clone()));
        }
        *budget = charged;
        results.push(report);
    }
    Ok(if pipeline.open.is_some() {
        selected_output
    } else {
        final_output
    })
}

pub(super) const PIPELINE_ENDED: &str = "The companion pipeline ended before its next step.";

pub(super) fn check_launch_time(deadline: Instant, stopped: &dyn Stop) -> Result<(), Failure> {
    if Instant::now() >= deadline || stopped.stopped() {
        return Err(Failure::new(RunCode::Timeout, PIPELINE_ENDED));
    }
    Ok(())
}

pub(super) fn verified_output(directory: &Path, path: &Path) -> bool {
    directory
        .canonicalize()
        .is_ok_and(|canonical| canonical == directory)
        && path
            .strip_prefix(directory)
            .ok()
            .is_some_and(|relative| temp_files::plain_path(directory, relative, false).is_ok())
}

/// The executable a companion step starts. On macOS a start outside the tests always carries what
/// its process must be confirmed to run before it runs (`spawn_verify::Expected`); Windows keeps
/// the hashed file's handles open, denying writes and replacement, until the process has started.
pub(super) struct Program<'a> {
    path: &'a Path,
    #[cfg(target_os = "macos")]
    check: Check,
}

#[cfg(target_os = "macos")]
enum Check {
    Confirm(spawn_verify::Expected),
    /// A test fixture started by its path alone.
    #[cfg(test)]
    Unchecked,
}

impl<'a> Program<'a> {
    #[cfg(target_os = "macos")]
    pub(super) fn confirmed(path: &'a Path, expected: spawn_verify::Expected) -> Self {
        Self {
            path,
            check: Check::Confirm(expected),
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub(super) fn held(path: &'a Path) -> Self {
        Self { path }
    }

    /// Refuses, before anything starts, a program no started process could be confirmed to run.
    #[cfg(target_os = "macos")]
    fn startable(&self) -> Result<(), Failure> {
        match &self.check {
            Check::Confirm(expected) => expected
                .startable()
                .map_err(|reason| Failure::new(RunCode::ToolMissing, reason)),
            #[cfg(test)]
            Check::Unchecked => Ok(()),
        }
    }
}

#[cfg(test)]
impl<'a, P: AsRef<Path> + ?Sized> From<&'a P> for Program<'a> {
    fn from(path: &'a P) -> Self {
        Self {
            path: path.as_ref(),
            #[cfg(target_os = "macos")]
            check: Check::Unchecked,
        }
    }
}

#[cfg(test)]
impl PartialEq for Program<'_> {
    fn eq(&self, other: &Self) -> bool {
        self.path == other.path
    }
}

#[cfg(test)]
impl PartialEq<PathBuf> for Program<'_> {
    fn eq(&self, other: &PathBuf) -> bool {
        self.path == other
    }
}

#[cfg(test)]
impl std::fmt::Debug for Program<'_> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_tuple("Program").field(&self.path).finish()
    }
}

const START_FAILED: &str = "ChemDraft could not start the declared companion executable.";

/// The error of a start whose step ended (its time ran out, or it was stopped) while its process
/// was still suspended, so the process was stopped instead of resumed.
#[derive(Debug)]
struct StepEnded;

impl std::fmt::Display for StepEnded {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(PIPELINE_ENDED)
    }
}

impl std::error::Error for StepEnded {}

/// Orders the quit flag against the resume of a suspended companion process. Setting the flag
/// (`set_quit`) and the last liveness check before a resume, together with the resume itself
/// (`ChildProcess::start`), each run under this gate. So a quit set before that check always keeps
/// the process from being resumed (it is killed instead), and a quit set after it lands once the
/// process runs, where closing the process registry ends it.
///
/// Lock order: this gate is the innermost lock. Its holder takes no other lock except what reading
/// a step's liveness takes, and holds it only for the flag store, or for the liveness check and the
/// resume: never across hashing, verification or waiting. A start takes it while it holds the
/// process registry, consent store and launch locks; `set_quit` takes it holding none of them.
static QUIT_GATE: Mutex<()> = Mutex::new(());

fn quit_gate() -> MutexGuard<'static, ()> {
    QUIT_GATE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Sets the quit flag `quitting`, ordered against every resume of a suspended companion process.
pub(super) fn set_quit(quitting: &AtomicBool) {
    let _gate = quit_gate();
    quitting.store(true, Ordering::Release);
}

/// The last check before a suspended process is resumed: its step must still be live.
fn still_live(live: &dyn Fn() -> bool) -> io::Result<()> {
    if live() {
        Ok(())
    } else {
        Err(io::Error::other(StepEnded))
    }
}

/// The failure for a start that did not run its process.
fn start_failure(error: io::Error) -> Failure {
    if error.get_ref().is_some_and(|inner| inner.is::<StepEnded>()) {
        return Failure::new(RunCode::Timeout, PIPELINE_ENDED);
    }
    verification_failure(&error).unwrap_or_else(|| Failure::new(RunCode::ToolMissing, START_FAILED))
}

/// The failure for a process stopped because it was not confirmed to run the checked executable.
/// A process the system did not let be inspected was never compared with the executable, so its
/// failure says verification was unavailable, with the system's reason, not that the app changed.
#[cfg(target_os = "macos")]
fn verification_failure(error: &io::Error) -> Option<Failure> {
    Some(match spawn_verify::refusal(error)? {
        spawn_verify::Unconfirmed::Mismatch(reason) => Failure::new(RunCode::AppChanged, *reason),
        unavailable @ spawn_verify::Unconfirmed::Unavailable(_) => {
            Failure::new(RunCode::ToolMissing, unavailable.to_string())
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn verification_failure(_: &io::Error) -> Option<Failure> {
    None
}

#[cfg(target_os = "macos")]
fn isolated_command(program: &Path, args: &[OsString], cwd: &Path) -> Spawn {
    let keys = ["HOME", "TMPDIR", "LANG"];
    let env = std::iter::once(("PATH".into(), "/usr/bin:/bin:/usr/sbin:/sbin".into()))
        .chain(
            keys.iter()
                .filter_map(|key| std::env::var_os(key).map(|value| ((*key).into(), value))),
        )
        .collect();
    Spawn::new(program, args, cwd, env)
}

#[cfg(not(target_os = "macos"))]
fn isolated_command(program: &Path, args: &[OsString], cwd: &Path) -> Spawn {
    use std::process::Stdio;
    let mut command = Spawn::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::{
            CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW, CREATE_SUSPENDED,
        };
        let keys = ["SystemRoot", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA"];
        // The system drive need not be C:. Build a fixed system-only PATH from SystemRoot.
        if let Some(root) = std::env::var_os("SystemRoot") {
            let root = PathBuf::from(root);
            if let Ok(path) = std::env::join_paths([root.join("System32"), root]) {
                command.env("PATH", path);
            }
        }
        command.envs(
            keys.iter()
                .filter_map(|key| std::env::var_os(key).map(|value| (*key, value))),
        );
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW | CREATE_SUSPENDED);
    }
    #[cfg(not(windows))]
    {
        let keys = ["HOME", "TMPDIR", "LANG"];
        command.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin");
        command.envs(
            keys.iter()
                .filter_map(|key| std::env::var_os(key).map(|value| (*key, value))),
        );
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command
}

/// Capture and quit share the child handle. The lock keeps a Unix group id reserved
/// until the final group sweep and reap, so quit cannot signal a recycled pid.
struct ProcessTree {
    child: Child,
    reaped: Option<ExitStatus>,
    #[cfg(windows)]
    job: super::windows_process::WindowsJob,
}

impl ProcessTree {
    fn kill(&mut self) {
        if self.reaped.is_some() {
            return;
        }
        #[cfg(unix)]
        platform::kill_process_tree(self.child.id());
        #[cfg(windows)]
        self.job.terminate();
        let _ = self.child.kill();
    }

    fn poll(
        &mut self,
        poll: impl FnOnce(&mut Child) -> io::Result<Option<ExitStatus>>,
    ) -> io::Result<Option<ExitStatus>> {
        if self.reaped.is_some() {
            return Ok(self.reaped);
        }
        #[cfg(unix)]
        if !platform::sweep_exited_process_group(self.child.id(), false)? {
            return Ok(None);
        }
        self.reaped = poll(&mut self.child)?;
        #[cfg(windows)]
        if self.reaped.is_some() {
            self.job.terminate();
        }
        Ok(self.reaped)
    }
}

pub(super) struct ChildProcess {
    tree: Arc<Mutex<ProcessTree>>,
}

impl Drop for ChildProcess {
    fn drop(&mut self) {
        if self.tree.lock().unwrap().reaped.is_none() {
            self.terminate();
        }
    }
}

#[derive(Default)]
pub(super) struct LiveProcesses {
    trees: Mutex<Vec<Weak<Mutex<ProcessTree>>>>,
    closed: AtomicBool,
}

impl LiveProcesses {
    // Register in the same critical section as spawn. The Windows force-exit watchdog can
    // close this registry independently of arms, menus, consent I/O or the event loop.
    pub(super) fn start(
        &self,
        spawn: impl FnOnce() -> Result<ChildProcess, Failure>,
    ) -> Result<ChildProcess, Failure> {
        let mut trees = self.trees.lock().unwrap();
        if self.closed.load(Ordering::Relaxed) {
            return Err(Failure::new(RunCode::Timeout, "ChemDraft is quitting."));
        }
        let process = spawn()?;
        trees.retain(|tree| tree.strong_count() > 0);
        trees.push(Arc::downgrade(&process.tree));
        Ok(process)
    }

    pub(super) fn close(&self) {
        let trees = {
            let trees = self.trees.lock().unwrap();
            self.closed.store(true, Ordering::Relaxed);
            trees.iter().filter_map(Weak::upgrade).collect()
        };
        terminate_trees(trees);
    }
}

fn terminate_trees(mut trees: Vec<Arc<Mutex<ProcessTree>>>) {
    let deadline = Instant::now() + Duration::from_secs(2);
    for tree in &trees {
        tree.lock().unwrap().kill();
    }
    while !trees.is_empty() {
        trees.retain(|tree| !matches!(tree.lock().unwrap().poll(Child::try_wait), Ok(Some(_))));
        if Instant::now() >= deadline || trees.is_empty() {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum CaptureError {
    Timeout,
    Limit,
    Io,
}

#[derive(Debug)]
pub(super) struct Captured {
    pub status: ExitStatus,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

struct CaptureLimits<'a> {
    deadline: Instant,
    stopped: &'a dyn Stop,
    exceeded: AtomicBool,
    /// How many of the two pipe readers have returned, whatever their result.
    drained: AtomicUsize,
}

impl CaptureLimits<'_> {
    fn check(&self) -> Result<(), CaptureError> {
        if self.exceeded.load(Ordering::Acquire) {
            Err(CaptureError::Limit)
        } else if self.stopped.stopped() || Instant::now() >= self.deadline {
            Err(CaptureError::Timeout)
        } else {
            Ok(())
        }
    }

    /// Counts a pipe reader that has returned, and passes its result on.
    fn drained<T>(&self, output: T) -> T {
        self.drained.fetch_add(1, Ordering::AcqRel);
        output
    }

    fn pause(&self) {
        thread::sleep(
            self.deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(10)),
        );
    }
}

impl ChildProcess {
    pub(super) fn spawn_before<'a>(
        program: impl Into<Program<'a>>,
        args: &[OsString],
        cwd: &Path,
        deadline: Instant,
        stopped: &dyn Stop,
    ) -> Result<Self, Failure> {
        let program = program.into();
        #[cfg(target_os = "macos")]
        program.startable()?;
        let command = isolated_command(program.path, args, cwd);
        check_launch_time(deadline, stopped)?;
        Self::spawn_program(command, program, &|| {
            check_launch_time(deadline, stopped).is_ok()
        })
        .map_err(start_failure)
    }

    #[cfg(test)]
    pub(super) fn spawn(program: &Path, args: &[OsString], cwd: &Path) -> io::Result<Self> {
        Self::spawn_program(
            isolated_command(program, args, cwd),
            program.into(),
            &|| true,
        )
    }

    /// Starts `command`, built for `program`. On macOS its process runs only once confirmed to
    /// run the program's checked bytes. `live` tells whether the step may still start: it is
    /// checked last before a suspended process is resumed.
    #[cfg(target_os = "macos")]
    fn spawn_program(
        command: Spawn,
        program: Program<'_>,
        live: &dyn Fn() -> bool,
    ) -> io::Result<Self> {
        let argv = command.argv().to_vec();
        let (child, ()) = Self::start(
            command,
            |child| {
                match &program.check {
                    Check::Confirm(expected) => expected
                        .confirm(child, &argv)
                        .map_err(spawn_verify::refused)?,
                    #[cfg(test)]
                    Check::Unchecked => {}
                }
                Ok(())
            },
            live,
            Box::new(Child::try_wait),
        )?;
        Ok(Self {
            tree: Arc::new(Mutex::new(ProcessTree {
                child,
                reaped: None,
            })),
        })
    }

    #[cfg(not(target_os = "macos"))]
    fn spawn_program(command: Spawn, _: Program<'_>, live: &dyn Fn() -> bool) -> io::Result<Self> {
        // A job that attached to a child that then did not resume is dropped in `start`, and
        // closing it ends the child.
        #[cfg(windows)]
        let (child, job) = Self::start(
            command,
            super::windows_process::WindowsJob::attach,
            live,
            Box::new(Child::try_wait),
        )?;
        // Elsewhere the process already runs; a step that ended meanwhile still stops it here.
        #[cfg(not(windows))]
        let (child, ()) = Self::start(command, |_| Ok(()), live, Box::new(Child::try_wait))?;
        Ok(Self {
            tree: Arc::new(Mutex::new(ProcessTree {
                child,
                reaped: None,
                #[cfg(windows)]
                job,
            })),
        })
    }

    #[cfg(test)]
    pub(super) fn start_isolated<S>(
        program: &Path,
        args: &[OsString],
        cwd: &Path,
        setup: impl FnOnce(&Child) -> io::Result<S>,
        live: &dyn Fn() -> bool,
        poll: ExitPoll,
    ) -> io::Result<(Child, S)> {
        Self::start(isolated_command(program, args, cwd), setup, live, poll)
    }

    /// Starts `command`, then runs `setup`, which must succeed before the child may run: on Windows
    /// the child is created suspended, and `setup` attaches its job; on macOS the child is created
    /// suspended too, and `setup` confirms what it runs. Once `setup` has passed, `live` is checked
    /// last, right before the child is resumed, under the quit gate (`QUIT_GATE`), so a quit set
    /// before that check keeps the child from running. Elsewhere the child already runs, and
    /// `live` still ends it if its step ended.
    ///
    /// This runs in the click's launch gate, under the consent store lock (and the stage lock on a
    /// first launch). The reaper that will own the child if its start fails is established before
    /// the child exists; without one, nothing starts. When `setup`, the liveness check or the resume
    /// fails, or `setup` panics,
    /// the child is asked to end here and handed to the reaper, which waits for it outside every
    /// lock until it is reaped (`poll` tells it whether the child has ended). The child is never
    /// resumed, and the error is returned as it is.
    fn start<S>(
        mut command: Spawn,
        setup: impl FnOnce(&Child) -> io::Result<S>,
        live: &dyn Fn() -> bool,
        poll: ExitPoll,
    ) -> io::Result<(Child, S)> {
        let reaper = Reaper::establish()?;
        let started = Unstarted {
            orphan: Some(Orphan::new(command.spawn()?, poll)),
            reaper,
        };
        let ready = setup(started.child())?;
        #[cfg(test)]
        resuming::before_resume();
        {
            let _gate = quit_gate();
            still_live(live)?;
            resume(started.child())?;
        }
        Ok((started.release(), ready))
    }

    #[cfg(test)]
    pub(super) fn capture(
        &mut self,
        timeout: Duration,
        stopped: &dyn Stop,
    ) -> Result<Captured, CaptureError> {
        self.capture_polling(timeout, stopped, |child, _| child.try_wait())
    }

    /// `capture`, with `poll` in place of `Child::try_wait` for seeing the child's exit, so a
    /// test can order a stop against it. `poll` is also told whether both pipe readers have
    /// returned, so a test can hold the exit back until they have.
    #[cfg(test)]
    pub(super) fn capture_polling(
        &mut self,
        timeout: Duration,
        stopped: &dyn Stop,
        poll: impl FnMut(&mut Child, bool) -> io::Result<Option<ExitStatus>>,
    ) -> Result<Captured, CaptureError> {
        self.capture_until(Instant::now() + timeout, stopped, poll)
    }

    fn capture_until(
        &mut self,
        deadline: Instant,
        stopped: &dyn Stop,
        poll: impl FnMut(&mut Child, bool) -> io::Result<Option<ExitStatus>>,
    ) -> Result<Captured, CaptureError> {
        let (stdout, stderr) = {
            let mut tree = self.tree.lock().unwrap();
            (
                tree.child.stdout.take().expect("piped companion stdout"),
                tree.child.stderr.take().expect("piped companion stderr"),
            )
        };
        let limits = CaptureLimits {
            deadline,
            stopped,
            exceeded: AtomicBool::new(false),
            drained: AtomicUsize::new(0),
        };
        #[cfg(unix)]
        if nonblocking_pipe(&stdout)
            .and_then(|()| nonblocking_pipe(&stderr))
            .is_err()
        {
            self.terminate();
            return Err(CaptureError::Io);
        }
        thread::scope(|scope| {
            let stdout = scope.spawn(|| limits.drained(drain(stdout, INPUT_BYTES, &limits)));
            let stderr = scope.spawn(|| limits.drained(drain(stderr, STDERR_BYTES, &limits)));
            let status = self.wait(&limits, poll);
            let stdout = stdout.join();
            let stderr = stderr.join();
            let status = status?;
            let stdout = stdout.map_err(|_| CaptureError::Io)??;
            let stderr = stderr.map_err(|_| CaptureError::Io)??;
            limits.check()?;
            Ok(Captured {
                status,
                stdout,
                stderr,
            })
        })
    }

    fn wait(
        &mut self,
        limits: &CaptureLimits<'_>,
        mut poll: impl FnMut(&mut Child, bool) -> io::Result<Option<ExitStatus>>,
    ) -> Result<ExitStatus, CaptureError> {
        loop {
            if let Err(error) = limits.check() {
                self.terminate();
                return Err(error);
            }
            let status = self
                .tree
                .lock()
                .unwrap()
                .poll(|child| poll(child, limits.drained.load(Ordering::Acquire) == 2));
            match status {
                Ok(Some(status)) => {
                    // A stop set after the check above wins over an exit seen only now, so a
                    // quit can never be reported as the step finishing normally.
                    limits.check()?;
                    return Ok(status);
                }
                Ok(None) => limits.pause(),
                Err(_) => {
                    self.terminate();
                    return Err(CaptureError::Io);
                }
            }
        }
    }

    fn terminate(&mut self) {
        terminate_trees(vec![self.tree.clone()]);
    }
}

/// Reports, without waiting, whether a child whose setup failed has ended: `Child::try_wait`, or a
/// stand-in in tests.
pub(super) type ExitPoll = Box<dyn FnMut(&mut Child) -> io::Result<Option<ExitStatus>> + Send>;

/// A started child that may not run yet. Dropped before `release` (its setup or resume failed, or
/// panicked), it asks the child to end and hands it to the reaper.
struct Unstarted {
    orphan: Option<Orphan>,
    reaper: Reaper,
}

impl Unstarted {
    fn child(&self) -> &Child {
        &self
            .orphan
            .as_ref()
            .expect("a child not yet released")
            .child
    }

    /// The child, now allowed to run and owned by the caller.
    fn release(mut self) -> Child {
        self.orphan.take().expect("a child not yet released").child
    }
}

impl Drop for Unstarted {
    fn drop(&mut self) {
        if let Some(mut orphan) = self.orphan.take() {
            // Asking for the end does not wait for it; the reaper does.
            let _ = orphan.child.kill();
            self.reaper.adopt(orphan);
        }
    }
}

/// A child whose start failed, kept until it is reaped.
struct Orphan {
    child: Child,
    poll: ExitPoll,
    since: Instant,
}

impl Orphan {
    fn new(child: Child, poll: ExitPoll) -> Self {
        Self {
            child,
            poll,
            since: Instant::now(),
        }
    }

    /// Whether the child has been reaped. While it has not, its end is asked for again. A poll
    /// that fails keeps the child for the next look, unless it says the child no longer exists to
    /// be waited for; one that panics is replaced by `Child::try_wait`.
    fn reaped(&mut self) -> bool {
        let Self { child, poll, .. } = self;
        match catch_unwind(AssertUnwindSafe(|| poll(child))) {
            Ok(Ok(Some(_status))) => {
                #[cfg(test)]
                reaped::report(child.id(), _status);
                true
            }
            Ok(Ok(None)) => {
                let _ = child.kill();
                false
            }
            Ok(Err(error)) => no_child(&error),
            Err(_) => {
                *poll = Box::new(Child::try_wait);
                false
            }
        }
    }
}

/// Whether a wait failed because the child no longer exists to be waited for.
#[cfg(unix)]
fn no_child(error: &io::Error) -> bool {
    error.raw_os_error() == Some(libc::ECHILD)
}

#[cfg(not(unix))]
fn no_child(_: &io::Error) -> bool {
    false
}

/// How long the reaper pauses between looks at children that have not ended: briefly while one
/// was killed within `REAP_PATIENCE`, then once a second.
const REAP_PAUSE: Duration = Duration::from_millis(10);
const REAP_PATIENCE: Duration = Duration::from_secs(30);
const REAP_SLOW_PAUSE: Duration = Duration::from_secs(1);

/// Owns every child whose start failed, from before the child exists until it is reaped: one
/// thread, started by the first start that needs it, waits for each child handed to it, asking
/// again for its end while it has not ended. It lets go of a child only once it is reaped.
#[derive(Clone)]
struct Reaper(mpsc::Sender<Orphan>);

static REAPER: Mutex<Option<Reaper>> = Mutex::new(None);

impl Reaper {
    /// The reaper, started if it is not running yet.
    fn establish() -> io::Result<Self> {
        let mut current = REAPER.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(reaper) = &*current {
            return Ok(reaper.clone());
        }
        let (sender, orphans) = mpsc::channel();
        thread::Builder::new()
            .name("companion-reaper".into())
            .spawn(move || reap_orphans(orphans))?;
        Ok(current.insert(Self(sender)).clone())
    }

    /// Hands `orphan`, already asked to end, to the reaper thread. That thread never ends while
    /// a reaper can still send to it; should it have ended all the same, the child is reaped here,
    /// and the next start establishes a new reaper.
    fn adopt(&self, orphan: Orphan) {
        if let Err(mpsc::SendError(mut orphan)) = self.0.send(orphan) {
            *REAPER.lock().unwrap_or_else(PoisonError::into_inner) = None;
            while !orphan.reaped() {
                thread::sleep(REAP_PAUSE);
            }
        }
    }
}

/// The reaper thread: waits for every orphan until it is reaped. It returns only when no orphan
/// is left and none can arrive.
fn reap_orphans(orphans: mpsc::Receiver<Orphan>) {
    let mut waiting: Vec<Orphan> = Vec::new();
    loop {
        if waiting.is_empty() {
            match orphans.recv() {
                Ok(orphan) => waiting.push(orphan),
                Err(_) => return,
            }
        }
        waiting.extend(orphans.try_iter());
        waiting.retain_mut(|orphan| !orphan.reaped());
        let Some(newest) = waiting.iter().map(|orphan| orphan.since).max() else {
            continue;
        };
        let pause = if newest.elapsed() < REAP_PATIENCE {
            REAP_PAUSE
        } else {
            REAP_SLOW_PAUSE
        };
        // Pauses, or looks again at once when another orphan arrives.
        match orphans.recv_timeout(pause) {
            Ok(orphan) => waiting.push(orphan),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => thread::sleep(pause),
        }
    }
}

/// Lets a suspended child run.
#[cfg(target_os = "macos")]
fn resume(child: &Child) -> io::Result<()> {
    child.resume()
}

#[cfg(windows)]
fn resume(child: &Child) -> io::Result<()> {
    super::windows_process::resume_windows_child(child)
}

/// Elsewhere a child is not created suspended: it already runs.
#[cfg(not(any(target_os = "macos", windows)))]
fn resume(_: &Child) -> io::Result<()> {
    Ok(())
}

/// Lets a test act on the starting thread after a start's setup has passed, right before the
/// quit gate is taken for the last liveness check and the resume.
#[cfg(test)]
pub(super) mod resuming {
    use std::cell::RefCell;

    type Hook = Box<dyn Fn()>;

    thread_local! {
        static HOOK: RefCell<Option<Hook>> = const { RefCell::new(None) };
    }

    /// Calls `hook` each time this thread is about to resume a started process.
    pub(in crate::app_handoff) fn on_resume(hook: impl Fn() + 'static) {
        HOOK.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
    }

    /// Removes this thread's hook.
    pub(in crate::app_handoff) fn clear() {
        HOOK.with(|slot| *slot.borrow_mut() = None);
    }

    pub(super) fn before_resume() {
        HOOK.with(|slot| {
            if let Some(hook) = &*slot.borrow() {
                hook();
            }
        });
    }
}

/// Lets a test see each child the reaper reaps: its process id and its exit status.
#[cfg(test)]
pub(super) mod reaped {
    use std::{
        process::ExitStatus,
        sync::{mpsc, Mutex, PoisonError},
    };

    static WATCHERS: Mutex<Vec<mpsc::Sender<(u32, ExitStatus)>>> = Mutex::new(Vec::new());

    /// Reports every child the reaper reaps from now on.
    pub(in crate::app_handoff) fn watch() -> mpsc::Receiver<(u32, ExitStatus)> {
        let (sender, receiver) = mpsc::channel();
        WATCHERS
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(sender);
        receiver
    }

    pub(super) fn report(pid: u32, status: ExitStatus) {
        WATCHERS
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|watcher| watcher.send((pid, status)).is_ok());
    }
}

#[cfg(unix)]
fn nonblocking_pipe(pipe: &impl std::os::fd::AsRawFd) -> io::Result<()> {
    let fd = pipe.as_raw_fd();
    // Change only the parent's read end. A descendant can outlive the process group and
    // keep the write end open, so the reader needs to be able to stop without waiting for EOF.
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags == -1 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn drain(
    mut reader: impl Read,
    cap: usize,
    limits: &CaptureLimits<'_>,
) -> Result<Vec<u8>, CaptureError> {
    let mut output = Vec::new();
    let mut buffer = [0; 8192];
    loop {
        #[cfg(unix)]
        limits.check()?;
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            #[cfg(unix)]
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                limits.pause();
                continue;
            }
            Err(_) => return Err(CaptureError::Io),
        };
        let available = cap - output.len();
        output.extend_from_slice(&buffer[..read.min(available)]);
        if read > available {
            limits.exceeded.store(true, Ordering::Release);
        }
    }
    Ok(output)
}

/// `parse_output_in` with the home and temporary folders alone.
#[cfg(test)]
pub(super) fn parse_output(
    bytes: &[u8],
    path_field: Option<&str>,
) -> Option<(Value, Option<String>)> {
    parse_output_in(bytes, path_field, &RunRoots::host().unwrap())
}

/// Parses one step report, takes the declared output path out of it, replaces private folders in
/// every other string (`RunRoots::redact`), refuses a key naming one, and checks the result
/// against the SDK's step report limit.
pub(super) fn parse_output_in(
    bytes: &[u8],
    path_field: Option<&str>,
    roots: &RunRoots,
) -> Option<(Value, Option<String>)> {
    if bytes.len() > INPUT_BYTES {
        return None;
    }
    let mut value: Value = serde_json::from_slice(bytes).ok()?;
    let mut path = None;
    if let Some(Value::String(text)) = path_field.and_then(|field| value.get_mut(field)) {
        path = Some(std::mem::replace(text, REDACTED_PATH.into()));
    }
    let mut nodes = 0;
    (redact(&mut value, 0, &mut nodes, roots) && sdk_json_bytes(&value) <= INPUT_BYTES)
        .then_some((value, path))
}

/// The UTF-8 length of `JSON.stringify` of `value` as the plugin receives it. The SDK bounds a
/// report this way (plugin-api `requestPayload.ts`, `boundedRequestJson`), so the host counts the
/// same bytes: numbers in JavaScript's shortest form (`1e20` is `100000000000000000000`, `1.0` is
/// `1`), strings with the escapes both serializers use. The shared fixture
/// `companion-report-bytes.json` runs in both test suites.
pub(super) fn sdk_json_bytes(value: &Value) -> usize {
    match value {
        Value::Null | Value::Bool(true) => 4,
        Value::Bool(false) => 5,
        Value::Number(number) => js_number_bytes(number.as_f64().unwrap_or(f64::NAN)),
        Value::String(text) => json_string_bytes(text),
        Value::Array(values) => {
            2 + values.len().saturating_sub(1) + values.iter().map(sdk_json_bytes).sum::<usize>()
        }
        Value::Object(entries) => {
            2 + entries.len().saturating_sub(1)
                + entries
                    .iter()
                    .map(|(key, value)| json_string_bytes(key) + 1 + sdk_json_bytes(value))
                    .sum::<usize>()
        }
    }
}

/// What the preflight refusal says the companion reported.
fn version_untested_message(reported: Option<&Value>, tested: &[String]) -> String {
    let tested = tested.join(", ");
    match reported {
        None => format!(
            "The installed companion did not report its version. Tested versions: {tested}."
        ),
        Some(Value::String(version)) if version_grammar(version) => format!(
            "The installed companion reported version \"{version}\", which is not a tested version. Tested versions: {tested}."
        ),
        Some(_) => format!(
            "The installed companion reported a version ChemDraft cannot read. Tested versions: {tested}."
        ),
    }
}

/// The grammar the manifest requires of a `testedVersions` entry.
fn version_grammar(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 80
        && version
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+' | b'_'))
}

fn json_string_bytes(text: &str) -> usize {
    2 + text
        .chars()
        .map(|character| match character {
            '"' | '\\' | '\u{8}' | '\u{c}' | '\n' | '\r' | '\t' => 2,
            '\0'..='\u{1f}' => 6,
            _ => character.len_utf8(),
        })
        .sum::<usize>()
}

/// The length of ECMAScript `Number::toString` for `number`. Rust prints the same shortest
/// round-trip digits; only their layout differs.
fn js_number_bytes(number: f64) -> usize {
    if !number.is_finite() {
        // JSON.stringify writes null.
        return 4;
    }
    if number == 0.0 {
        // Including -0, which JSON.stringify writes as 0.
        return 1;
    }
    let text = format!("{:e}", number.abs());
    let (mantissa, exponent) = text.split_once('e').expect("exponential notation");
    let digits = mantissa.bytes().filter(u8::is_ascii_digit).count() as i64;
    // The decimal point sits after `point` digits: value = 0.digits × 10^point.
    let point = exponent.parse::<i64>().expect("decimal exponent") + 1;
    let length = if digits <= point && point <= 21 {
        point
    } else if 0 < point && point <= 21 {
        digits + 1
    } else if -6 < point && point <= 0 {
        2 - point + digits
    } else {
        let exponent = (point - 1).unsigned_abs().to_string().len() as i64;
        digits + i64::from(digits > 1) + 2 + exponent
    };
    usize::from(number < 0.0) + length as usize
}

fn redact(value: &mut Value, depth: usize, nodes: &mut usize, roots: &RunRoots) -> bool {
    *nodes += 1;
    if depth > 32 || *nodes > RESULT_NODES {
        return false;
    }
    match value {
        Value::String(text) => {
            if let Cow::Owned(redacted) = roots.redact(text) {
                *text = redacted;
            }
            true
        }
        Value::Object(entries) => {
            entries.len() <= 1024
                && entries.iter_mut().all(|(key, value)| {
                    !matches!(key.as_str(), "__proto__" | "constructor" | "prototype")
                        && !roots.names_root(key)
                        && redact(value, depth + 1, nodes, roots)
                })
        }
        Value::Array(entries) => entries
            .iter_mut()
            .all(|value| redact(value, depth + 1, nodes, roots)),
        _ => true,
    }
}

/// What a private folder in companion report text, and the declared output path, become before
/// ChemDraft returns the report.
pub(super) const REDACTED_PATH: &str = "[local path removed]";

/// Keep the original handle live so a removed folder's identity cannot be recycled mid-run.
pub(super) struct PinnedFolder {
    original: File,
    pub(super) identity: (u64, u64),
}

impl PinnedFolder {
    pub(super) fn capture(path: &Path) -> io::Result<Self> {
        let file = open_directory(path, false)?;
        Ok(Self {
            identity: directory_identity(&file)?,
            original: file,
        })
    }

    pub(super) fn metadata(&self) -> io::Result<std::fs::Metadata> {
        self.original.metadata()
    }

    pub(super) fn verify(&self, path: &Path) -> io::Result<File> {
        let file = open_directory(path, true)?;
        if directory_identity(&file)? != self.identity {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(file)
    }
}

#[cfg(unix)]
fn directory_identity(file: &File) -> io::Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let metadata = file.metadata()?;
    Ok((metadata.dev(), metadata.ino()))
}

#[cfg(windows)]
fn directory_identity(file: &File) -> io::Result<(u64, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // The directory handle is live, and info is writable for the whole call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((
        info.dwVolumeSerialNumber.into(),
        (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
    ))
}

#[cfg(unix)]
fn open_directory(path: &Path, _verifying: bool) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
}

#[cfg(windows)]
fn open_directory(path: &Path, verifying: bool) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
    };
    let mut options = File::options();
    options
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
    if verifying {
        // Keep the verified folder in place while checking this step's report and output.
        options.share_mode(FILE_SHARE_READ);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_dir() || temp_files::reparse(&metadata) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

/// The folders whose location the plugin never receives: the user's home folder, the system
/// temporary folder, and this run's own folders. Report text keeps whatever follows such a folder
/// and has the folder itself replaced with `REDACTED_PATH` (`RunRoots::redact`).
pub(super) struct RunRoots {
    // Retain the verified handles through report and output processing for this step.
    _verified: Vec<File>,
    roots: Vec<Root>,
}

impl RunRoots {
    /// The home and temporary folders alone, for text produced before the run folders are read.
    /// Refused when the host could not read every spelling of those folders.
    pub(super) fn host() -> Result<Self, Failure> {
        Ok(Self::with_roots(Vec::new(), host_roots()?))
    }

    fn read(pinned: &[(&Path, &PinnedFolder)]) -> Result<Self, Failure> {
        let verified = pinned
            .iter()
            .map(|(path, pin)| pin.verify(path))
            .collect::<io::Result<_>>()
            .map_err(|_| {
                Failure::new(
                    RunCode::BadOutput,
                    "The companion run folder changed before its report could be checked.",
                )
            })?;
        let mut roots = host_roots()?;
        for &(path, _) in pinned {
            let groups = folder_groups(path, Missing::Refuse, Path::canonicalize, short_name)
                .map_err(|error| {
                    Failure::new(
                        RunCode::BadOutput,
                        match error {
                            RouteError::Resolve => "Could not resolve the companion run folder.",
                            RouteError::Short => {
                                "Could not verify the companion run folder's short path."
                            }
                        },
                    )
                })?;
            roots.extend(groups);
        }
        Ok(Self::with_roots(verified, roots))
    }

    /// `folders` holds one list per folder spelling group: the spellings in a group name the same
    /// folders component by component, so each folder name may take any of its spellings.
    fn with_roots(verified: Vec<File>, folders: impl IntoIterator<Item = Vec<String>>) -> Self {
        let mut roots: Vec<Root> = Vec::new();
        for spellings in folders {
            let mut group: Vec<Root> = Vec::new();
            for spelling in &spellings {
                let Some(root) = Root::parse(spelling) else {
                    continue;
                };
                match group.iter_mut().find(|known| known.aligns_with(&root)) {
                    Some(known) => known.add_names(root),
                    None => group.push(root),
                }
            }
            for root in group {
                if !roots.contains(&root) {
                    roots.push(root);
                }
            }
        }
        Self {
            _verified: verified,
            roots,
        }
    }

    /// Exactly the given folders, without the host's home and temporary folders.
    #[cfg(test)]
    pub(super) fn local(roots: &[&str]) -> Self {
        Self::with_roots(
            Vec::new(),
            roots.iter().map(|root| vec![(*root).to_owned()]),
        )
    }

    /// Exactly the given folders, each given as the spellings of its names (long and short).
    #[cfg(test)]
    pub(super) fn aliased(folders: &[&[&str]]) -> Self {
        Self::with_roots(Vec::new(), test_groups(folders))
    }

    /// `text` with each occurrence of a private folder replaced by `REDACTED_PATH`. The text is
    /// read two ways: as written, and with percent-encoded characters decoded once (`%2F` is `/`,
    /// `%252F` is `%2F`). A span is an occurrence when, read either way, it spells the folder,
    /// whose names are compared as written. The original, still encoded, text is replaced. An
    /// occurrence counts when, read the same way as its match, it starts the text or follows a
    /// character other than a letter or digit, and ends the text or is followed by a separator or
    /// a delimiter (`ends_name`: whitespace, a quote, a control character or one of
    /// `,;:=<>|)]}?#&`), so a folder name followed by any other character, such as `+`, `@` or
    /// `~`, names a different folder; a drive root such as `D:\` counts only when a separator
    /// follows the drive.
    /// Matching ignores case, reads `/` and `\` alike, and lets a run of separators stand for one,
    /// so `C:\\Users\\x` is still `C:\Users\x`. At one position the longest folder wins. Each
    /// reading is scanned once, every position (inside an earlier match too) compared once with
    /// each folder; the matches of both readings, in original byte offsets, are merged where they
    /// overlap or touch, and each merged span is replaced once.
    pub(super) fn redact<'a>(&self, text: &'a str) -> Cow<'a, str> {
        if self.roots.is_empty() {
            return Cow::Borrowed(text);
        }
        let literal = units(text, false);
        let decoded = units(text, true);
        let literal_len = literal.len();
        let literal = self.spans(text, &literal);
        // Without a percent escape the decoded reading is the literal one.
        let decoded = if decoded.len() != literal_len {
            self.spans(text, &decoded)
        } else {
            Vec::new()
        };
        // Both lists are in order; take the earlier start of the two each time.
        let (mut literal, mut decoded) = (
            literal.into_iter().peekable(),
            decoded.into_iter().peekable(),
        );
        let spans = std::iter::from_fn(|| match (literal.peek(), decoded.peek()) {
            (Some(a), Some(b)) if b < a => decoded.next(),
            (Some(_), _) => literal.next(),
            _ => decoded.next(),
        });
        let mut redacted = String::new();
        let mut copied = 0;
        let mut merged: Option<(usize, usize)> = None;
        // Spans that overlap or touch are replaced once, as one.
        for (at, end) in spans {
            match &mut merged {
                Some((_, last)) if at <= *last => *last = (*last).max(end),
                _ => {
                    if let Some((from, to)) = merged.replace((at, end)) {
                        redacted.push_str(&text[copied..from]);
                        redacted.push_str(REDACTED_PATH);
                        copied = to;
                    }
                }
            }
        }
        let Some((from, to)) = merged else {
            return Cow::Borrowed(text);
        };
        redacted.push_str(&text[copied..from]);
        redacted.push_str(REDACTED_PATH);
        copied = to;
        redacted.push_str(&text[copied..]);
        Cow::Owned(redacted)
    }

    /// The byte spans of `text` where one reading of it, `units`, spells a private folder, in
    /// order of their starts. Every position is tried, inside an earlier match too, so a later
    /// match that extends an earlier one is found; spans of one reading may overlap, and `redact`
    /// merges them.
    fn spans(&self, text: &str, units: &[Unit]) -> Vec<(usize, usize)> {
        let offset = |index: usize| units.get(index).map_or(text.len(), |unit| unit.offset);
        let mut spans = Vec::new();
        for index in 0..units.len() {
            step();
            if let Some(end) = self.end(units, index) {
                spans.push((units[index].offset, offset(end)));
            }
        }
        spans
    }

    /// The unit end of the longest folder starting at unit `at` of one reading of the text, or
    /// `None`. A folder starts only at the start or after a unit other than a letter or digit.
    fn end(&self, units: &[Unit], at: usize) -> Option<usize> {
        let standalone = at
            .checked_sub(1)
            .is_none_or(|previous| !units[previous].character.is_alphanumeric());
        if !standalone {
            return None;
        }
        self.roots
            .iter()
            .filter_map(|root| root.end(units, at))
            .max()
    }

    /// Whether `text` names a private folder anywhere (`redact` would change it).
    fn names_root(&self, text: &str) -> bool {
        matches!(self.redact(text), Cow::Owned(_))
    }
}

/// How an absolute folder path starts.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Start {
    /// `/`, followed directly by the first folder name.
    Posix,
    /// A drive such as `c:`.
    Drive,
    /// A share `//server/share`.
    Share,
}

/// One private folder as report text may spell it, folded (`fold`).
#[derive(Debug, PartialEq)]
struct Root {
    start: Start,
    /// The start as written and with the Windows verbatim prefix (`//?/`, `//?/unc/`). Leading
    /// separators match one separator each, so in `file:///x` the folder `/x` starts at the last
    /// slash; a later separator matches a run of them.
    starts: Vec<Vec<char>>,
    /// Each folder name after the start, with every known spelling of it (Windows: the long and
    /// the short 8.3 name), as written: a percent escape in a name is never decoded. Names are
    /// joined by runs of separators.
    names: Vec<Vec<Vec<char>>>,
}

impl Root {
    /// The absolute folder `root`, or `None` for a relative folder, a drive-relative path such as
    /// `C:` or `C:x`, and `/` itself.
    fn parse(root: &str) -> Option<Self> {
        let path: String = root
            .chars()
            .map(|character| if character == '\\' { '/' } else { character })
            .collect();
        let names = |rest: &str| -> Vec<String> {
            rest.split('/')
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect()
        };
        let share = |rest: &str| -> Option<(Start, String, Vec<String>)> {
            let mut names = names(rest);
            if names.len() < 2 {
                return None;
            }
            let rest = names.split_off(2);
            Some((Start::Share, format!("//{}/{}", names[0], names[1]), rest))
        };
        let drive = |rest: &str| -> Option<(Start, String, Vec<String>)> {
            (rest.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
                && rest.get(1..3) == Some(":/"))
            .then(|| (Start::Drive, rest[..2].to_owned(), names(&rest[3..])))
        };
        let (start, written, names) = if path
            .get(..8)
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case("//?/unc/"))
        {
            share(&path[8..])?
        } else if let Some(rest) = path.strip_prefix("//?/") {
            drive(rest)?
        } else if let Some(rest) = path.strip_prefix("//") {
            share(rest)?
        } else if let Some(parsed) = drive(&path) {
            parsed
        } else {
            // `/` itself is not a folder to remove.
            let names = names(path.strip_prefix('/')?);
            if names.is_empty() {
                return None;
            }
            (Start::Posix, "/".to_owned(), names)
        };
        let written: Vec<char> = written.chars().map(fold).collect();
        let verbatim: Vec<char> = match start {
            Start::Posix => Vec::new(),
            Start::Drive => "//?/".chars().chain(written.iter().copied()).collect(),
            Start::Share => "//?/unc"
                .chars()
                .chain(written[1..].iter().copied())
                .collect(),
        };
        let mut root = Self {
            start,
            starts: vec![written],
            names: vec![Vec::new(); names.len()],
        };
        if !verbatim.is_empty() {
            root.starts.push(verbatim);
        }
        for (spellings, name) in root.names.iter_mut().zip(&names) {
            add_spelling(spellings, name);
        }
        Some(root)
    }

    /// Whether `other` is a spelling of the same folders: the same start and as many names.
    fn aligns_with(&self, other: &Self) -> bool {
        self.start == other.start
            && self.starts[0] == other.starts[0]
            && self.names.len() == other.names.len()
    }

    fn add_names(&mut self, other: Self) {
        for (spellings, more) in self.names.iter_mut().zip(other.names) {
            for spelling in more {
                if !spellings.contains(&spelling) {
                    spellings.push(spelling);
                }
            }
        }
    }

    /// The unit end of this folder where it starts at unit `at` (whose previous unit the caller
    /// has checked), or `None`. Folder names are matched one after another, keeping the set of
    /// positions the spellings of a name can reach, so the work is bounded by the spellings'
    /// total length plus the separators they take in.
    fn end(&self, units: &[Unit], at: usize) -> Option<usize> {
        let mut best = None;
        for start in &self.starts {
            let Some(after) = start_end(start, units, at) else {
                continue;
            };
            if self.names.is_empty() {
                let ends = match self.start {
                    Start::Drive => units.get(after).is_some_and(|unit| unit.character == '/'),
                    Start::Posix | Start::Share => folder_ends(units, after),
                };
                if ends {
                    best = best.max(Some(after));
                }
                continue;
            }
            let mut reached = vec![after];
            for (index, spellings) in self.names.iter().enumerate() {
                let separated = index > 0 || self.start != Start::Posix;
                let mut next = Vec::new();
                for &position in &reached {
                    let position = if separated {
                        match separators_end(units, position) {
                            Some(position) => position,
                            None => continue,
                        }
                    } else {
                        position
                    };
                    for spelling in spellings {
                        if let Some(end) = name_end(spelling, units, position) {
                            if !next.contains(&end) {
                                next.push(end);
                            }
                        }
                    }
                }
                reached = next;
            }
            best = best.max(
                reached
                    .into_iter()
                    .filter(|&end| folder_ends(units, end))
                    .max(),
            );
        }
        best
    }
}

/// A folder name spelling as written, folded.
fn add_spelling(spellings: &mut Vec<Vec<char>>, name: &str) {
    let written: Vec<char> = name.chars().map(fold).collect();
    if !spellings.contains(&written) {
        spellings.push(written);
    }
}

/// One character of report text as matching reads it: folded, and in the decoded reading decoded
/// when percent-encoded.
struct Unit {
    /// Where the character, or its encoding, starts in the text.
    offset: usize,
    character: char,
}

/// `text` one character at a time. When `decode` is set, a percent-encoded UTF-8 character
/// (`%2F`, `%c3%a9`) reads as the character it encodes, once: the result is not decoded again. A
/// `%` that does not start a valid encoding is itself.
fn units(text: &str, decode: bool) -> Vec<Unit> {
    let mut units = Vec::with_capacity(text.len());
    let mut offset = 0;
    while let Some(next) = text[offset..].chars().next() {
        let (character, length) = decode
            .then(|| percent_decoded(text.as_bytes(), offset))
            .flatten()
            .unwrap_or((next, next.len_utf8()));
        units.push(Unit {
            offset,
            character: fold(character),
        });
        offset += length;
    }
    units
}

/// The character percent-encoded at byte `at` and the length of its encoding.
fn percent_decoded(bytes: &[u8], at: usize) -> Option<(char, usize)> {
    let byte = |index: usize| -> Option<u8> {
        let at = at + 3 * index;
        match bytes.get(at..at + 3)? {
            [b'%', high, low] => Some((hex_value(*high)? << 4) | hex_value(*low)?),
            _ => None,
        }
    };
    let first = byte(0)?;
    let length = match first {
        0x00..=0x7f => 1,
        0xc2..=0xdf => 2,
        0xe0..=0xef => 3,
        0xf0..=0xf4 => 4,
        _ => return None,
    };
    let mut encoded = [first, 0, 0, 0];
    for (index, slot) in encoded.iter_mut().enumerate().take(length).skip(1) {
        *slot = byte(index)?;
    }
    let character = std::str::from_utf8(&encoded[..length])
        .ok()?
        .chars()
        .next()?;
    Some((character, 3 * length))
}

fn hex_value(digit: u8) -> Option<u8> {
    char::from(digit)
        .to_digit(16)
        .and_then(|value| u8::try_from(value).ok())
}

/// The unit end of a folder start at unit `at`, or `None`.
fn start_end(start: &[char], units: &[Unit], at: usize) -> Option<usize> {
    let leading = start.iter().take_while(|&&c| c == '/').count();
    let mut position = at;
    for (index, &expected) in start.iter().enumerate() {
        step();
        if units.get(position)?.character != expected {
            return None;
        }
        position += 1;
        if expected == '/' && index >= leading {
            position = separators_end(units, position).unwrap_or(position);
        }
    }
    Some(position)
}

/// The unit end of the run of separators at unit `at`, or `None` when there is none.
fn separators_end(units: &[Unit], at: usize) -> Option<usize> {
    let mut position = at;
    while units.get(position).is_some_and(|unit| {
        step();
        unit.character == '/'
    }) {
        position += 1;
    }
    (position > at).then_some(position)
}

/// The unit end of the folder name `spelling` at unit `at`, or `None`.
fn name_end(spelling: &[char], units: &[Unit], at: usize) -> Option<usize> {
    for (index, &expected) in spelling.iter().enumerate() {
        step();
        if units.get(at + index)?.character != expected {
            return None;
        }
    }
    Some(at + spelling.len())
}

/// Whether a folder may end before unit `at`: the text ends, or a separator or a delimiter
/// (`ends_name`) follows. Any other character continues the folder name.
fn folder_ends(units: &[Unit], at: usize) -> bool {
    units
        .get(at)
        .is_none_or(|unit| is_separator(unit.character) || ends_name(unit.character))
}

#[cfg(test)]
thread_local! {
    static REDACTION_STEPS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// Counts one comparison made by redaction (tests read the count).
#[cfg(test)]
fn step() {
    REDACTION_STEPS.with(|steps| steps.set(steps.get() + 1));
}

#[cfg(not(test))]
#[inline(always)]
fn step() {}

/// The comparisons redaction makes on this thread while `run` runs.
#[cfg(test)]
pub(super) fn redaction_steps(run: impl FnOnce()) -> u64 {
    let before = REDACTION_STEPS.with(std::cell::Cell::get);
    run();
    REDACTION_STEPS.with(std::cell::Cell::get) - before
}

#[cfg(windows)]
fn short_path(path: &Path) -> io::Result<PathBuf> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

    let wide: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    // The first call sizes the buffer. The second returns the length without its NUL.
    let size = unsafe { GetShortPathNameW(wide.as_ptr(), std::ptr::null_mut(), 0) };
    if size == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut buf = vec![0; size as usize];
    let len = unsafe { GetShortPathNameW(wide.as_ptr(), buf.as_mut_ptr(), size) };
    if len == 0 {
        return Err(io::Error::last_os_error());
    }
    if len >= size {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(OsString::from_wide(&buf[..len as usize]).into())
}

/// The folder's short (8.3) path on Windows, or `None` when it has none: a volume without 8.3
/// names gives back the path as given.
#[cfg(windows)]
fn short_name(path: &Path) -> io::Result<Option<String>> {
    let short = short_path(path)?;
    Ok((short.as_os_str() != path.as_os_str()).then(|| short.to_string_lossy().into_owned()))
}

/// Other systems have no short paths.
#[cfg(not(windows))]
fn short_name(_path: &Path) -> io::Result<Option<String>> {
    Ok(None)
}

/// What a folder lookup does with a folder that does not exist.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Missing {
    /// Leave out the spelling the lookup would have given; the others still count.
    Skip,
    /// Fail as for any other error.
    Refuse,
}

impl Missing {
    fn skips(self, error: &io::Error) -> bool {
        self == Self::Skip && error.kind() == io::ErrorKind::NotFound
    }
}

/// Which lookup of a folder's spellings failed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RouteError {
    /// Resolving the folder's canonical route.
    Resolve,
    /// Reading a route's short (8.3) spelling.
    Short,
}

/// The routes to a folder: as given and as `resolve` (canonicalize) gives it.
fn folder_routes(
    path: &Path,
    missing: Missing,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
) -> io::Result<Vec<PathBuf>> {
    let mut routes = vec![path.to_path_buf()];
    match resolve(path) {
        Ok(route) => routes.push(route),
        Err(error) if missing.skips(&error) => {}
        Err(error) => return Err(error),
    }
    Ok(routes)
}

/// One spelling group (`with_roots`) per route: the route and its short spelling, if `short`
/// gives one (Windows), so each folder name on a route may take its long or short name. Routes
/// stay apart: names from different routes are never combined. `Ok(None)` from `short` means the
/// route has no short spelling; an error fails the folder.
fn route_groups(
    routes: &[PathBuf],
    missing: Missing,
    short: impl Fn(&Path) -> io::Result<Option<String>>,
) -> io::Result<Vec<Vec<String>>> {
    routes
        .iter()
        .map(|route| {
            let mut group = vec![route.to_string_lossy().into_owned()];
            match short(route) {
                Ok(spelling) => group.extend(spelling),
                Err(error) if missing.skips(&error) => {}
                Err(error) => return Err(error),
            }
            Ok(group)
        })
        .collect()
}

/// Every spelling group of the folder `path`: its routes (`folder_routes`) and their short
/// spellings (`route_groups`).
fn folder_groups(
    path: &Path,
    missing: Missing,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    short: impl Fn(&Path) -> io::Result<Option<String>>,
) -> Result<Vec<Vec<String>>, RouteError> {
    let routes = folder_routes(path, missing, resolve).map_err(|_| RouteError::Resolve)?;
    route_groups(&routes, missing, short).map_err(|_| RouteError::Short)
}

/// The spelling groups of the home and temporary folders. A folder that does not exist keeps its
/// spelling as given; any other failed lookup fails them all.
fn host_groups(
    folders: impl IntoIterator<Item = PathBuf>,
    resolve: impl Fn(&Path) -> io::Result<PathBuf>,
    short: impl Fn(&Path) -> io::Result<Option<String>>,
) -> Result<Vec<Vec<String>>, RouteError> {
    let mut groups = Vec::new();
    for folder in folders {
        groups.extend(folder_groups(&folder, Missing::Skip, &resolve, &short)?);
    }
    Ok(groups)
}

/// The home and temporary folders, as named by the host, plus their canonical and (Windows) short
/// spellings.
static HOST_ROOTS: Mutex<Option<Vec<Vec<String>>>> = Mutex::new(None);

/// The cached folders, or the result of `discover`, cached only when it succeeds: a failed lookup
/// refuses this run and is tried again on the next.
fn cached_host_roots(
    cache: &Mutex<Option<Vec<Vec<String>>>>,
    discover: impl FnOnce() -> Result<Vec<Vec<String>>, RouteError>,
) -> Result<Vec<Vec<String>>, RouteError> {
    let mut cache = cache.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(roots) = cache.as_ref() {
        return Ok(roots.clone());
    }
    let roots = discover()?;
    *cache = Some(roots.clone());
    Ok(roots)
}

fn discover_host_roots() -> Result<Vec<Vec<String>>, RouteError> {
    cached_host_roots(&HOST_ROOTS, || {
        host_groups(
            std::env::home_dir()
                .into_iter()
                .chain(Some(std::env::temp_dir())),
            Path::canonicalize,
            short_name,
        )
    })
}

#[cfg(test)]
fn test_groups(folders: &[&[&str]]) -> Vec<Vec<String>> {
    folders
        .iter()
        .map(|spellings| spellings.iter().map(|root| (*root).to_owned()).collect())
        .collect()
}

#[cfg(test)]
type HostRoots = Result<Vec<Vec<String>>, RouteError>;

#[cfg(test)]
thread_local! {
    static TEST_HOST_ROOTS: std::cell::RefCell<Option<HostRoots>> =
        const { std::cell::RefCell::new(None) };
}

/// Stands in for the home and temporary folders on this thread until dropped.
#[cfg(test)]
pub(super) struct TestHostRoots(Option<HostRoots>);

#[cfg(test)]
impl TestHostRoots {
    pub(super) fn set(roots: &[&str]) -> Self {
        let roots: Vec<&[&str]> = roots.iter().map(std::slice::from_ref).collect();
        Self::aliased(&roots)
    }

    /// Each folder given as the spellings of its names (long and short).
    pub(super) fn aliased(folders: &[&[&str]]) -> Self {
        Self::replace(Ok(test_groups(folders)))
    }

    /// The host's lookup of those folders failing as `error` does.
    fn failing(error: RouteError) -> Self {
        Self::replace(Err(error))
    }

    fn replace(roots: HostRoots) -> Self {
        Self(TEST_HOST_ROOTS.with(|current| current.replace(Some(roots))))
    }
}

#[cfg(test)]
impl Drop for TestHostRoots {
    fn drop(&mut self) {
        TEST_HOST_ROOTS.with(|current| current.replace(self.0.take()));
    }
}

/// The home and temporary folders' spelling groups, or the failure refusing the run when the host
/// could not read them all.
fn host_roots() -> Result<Vec<Vec<String>>, Failure> {
    #[cfg(test)]
    let roots = TEST_HOST_ROOTS
        .with(|current| current.borrow().clone())
        .unwrap_or_else(discover_host_roots);
    #[cfg(not(test))]
    let roots = discover_host_roots();
    roots.map_err(|error| {
        Failure::new(
            RunCode::BadOutput,
            match error {
                RouteError::Resolve => "Could not resolve the home or temporary folder.",
                RouteError::Short => "Could not verify the home or temporary folder's short path.",
            },
        )
    })
}

/// One character as folder matching compares it: lower case, with `\` read as `/`.
fn fold(character: char) -> char {
    if character == '\\' {
        return '/';
    }
    let mut lower = character.to_lowercase();
    match (lower.next(), lower.next()) {
        (Some(lower), None) => lower,
        _ => character,
    }
}

fn is_separator(character: char) -> bool {
    matches!(character, '/' | '\\')
}

/// Whether `character` delimits a folder name in text: whitespace, a quote, a control character
/// or `,` `;` `:` `=` `<` `>` `|` `)` `]` `}` `?` `#` `&`. Every other character (letters,
/// digits, `-` `_` `.` `+` `@` `~` `%` `(` `!` `$` `[` `{` and the rest) can continue a folder
/// name, so `/Users/alice+backup` is not inside `/Users/alice`.
fn ends_name(character: char) -> bool {
    character.is_whitespace()
        || character.is_control()
        || matches!(
            character,
            '"' | '\''
                | '`'
                | ','
                | ';'
                | ':'
                | '='
                | '<'
                | '>'
                | '|'
                | ')'
                | ']'
                | '}'
                | '?'
                | '#'
                | '&'
        )
}

/// The SDK's request-time restriction on declared retry labels (API 0.1.29), the same rule as
/// plugin-api `companionPathLike`. It covers every label report redaction could rewrite: a
/// backslash, `file:`, a percent-encoded separator (`%2F`, `%5C`), or a `/` at the start, after
/// a percent escape, or after a character other than a letter or digit.
pub(super) fn path_like(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    // Keep crystallography strings such as P2(1)/c and ordinary numeric fractions.
    text.contains('\\')
        || text.contains("file:")
        || lower.contains("%2f")
        || lower.contains("%5c")
        || text.char_indices().any(|(index, ch)| {
            ch == '/'
                && (after_percent_escape(&text[..index])
                    || text[..index].chars().next_back().is_none_or(|previous| {
                        // Parenthesized screw axes can precede a glide plane or mirror planes.
                        let screw_axis = previous == ')'
                            && text[..index - 1].rsplit_once('(').is_some_and(
                                |(axis, subscript)| {
                                    axis.ends_with(|c: char| c.is_ascii_digit())
                                        && !subscript.is_empty()
                                        && subscript.bytes().all(|c| c.is_ascii_digit())
                                },
                            );
                        !previous.is_alphanumeric() && !screw_axis
                    }))
        })
}

/// Whether `before` ends with a percent escape such as `%3A`.
fn after_percent_escape(before: &str) -> bool {
    matches!(
        before.as_bytes(),
        [.., b'%', high, low] if high.is_ascii_hexdigit() && low.is_ascii_hexdigit()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_handoff::{
        retry,
        temp_files::TestDirectory,
        wire::{Extension, Input, Retry, RetryCondition},
    };
    use serde_json::json;

    /// Setting the quit flag waits while a start holds the quit gate for its last liveness check
    /// and resume, so the flag never changes between the two.
    #[test]
    fn setting_the_quit_flag_waits_for_a_resume_in_progress() {
        let quitting = AtomicBool::new(false);
        thread::scope(|scope| {
            let gate = quit_gate();
            let setter = scope.spawn(|| set_quit(&quitting));
            thread::sleep(Duration::from_millis(100));
            assert!(
                !quitting.load(Ordering::Acquire),
                "the quit flag changed while the gate was held"
            );
            drop(gate);
            setter.join().unwrap();
        });
        assert!(quitting.load(Ordering::Acquire));
    }

    /// A start's error decides its failure: a step that ended before the resume is a timeout, a
    /// process that could not be inspected is reported as verification unavailable with the
    /// system's reason, and only a process found to run something else reports a changed app.
    #[test]
    fn start_errors_are_classified_by_what_stopped_the_process() {
        let ended = start_failure(still_live(&|| false).unwrap_err());
        assert_eq!(
            (ended.code, ended.message.as_str()),
            (RunCode::Timeout, PIPELINE_ENDED)
        );
        let other = start_failure(io::Error::other("no such file"));
        assert_eq!(
            (other.code, other.message.as_str()),
            (RunCode::ToolMissing, START_FAILED)
        );
        #[cfg(target_os = "macos")]
        {
            use spawn_verify::{refused, Unconfirmed, OTHER_CODE};
            let cause = io::Error::from_raw_os_error(libc::EPERM);
            let unavailable = start_failure(refused(Unconfirmed::Unavailable(
                io::Error::from_raw_os_error(libc::EPERM),
            )));
            assert_eq!(unavailable.code, RunCode::ToolMissing);
            assert!(
                unavailable
                    .message
                    .starts_with("Companion verification is unavailable")
                    && unavailable.message.contains(&cause.to_string()),
                "{}",
                unavailable.message
            );
            let changed = start_failure(refused(Unconfirmed::Mismatch(OTHER_CODE)));
            assert_eq!(
                (changed.code, changed.message.as_str()),
                (RunCode::AppChanged, OTHER_CODE)
            );
        }
    }

    fn fixture(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    fn path_fixture() -> Value {
        fixture(include_str!(
            "../../../../../packages/plugin-api/src/__fixtures__/companion-path-like.json"
        ))
    }

    /// The fixture's stand-in home, temporary and run folders.
    fn fixture_roots() -> RunRoots {
        let fixture = path_fixture();
        let roots: Vec<&str> = fixture["hostRoots"]["roots"]
            .as_array()
            .unwrap()
            .iter()
            .map(|root| root.as_str().unwrap())
            .collect();
        RunRoots::local(&roots)
    }

    fn report_roots(handoff: &Path, workspace: &Path) -> RunRoots {
        RunRoots::read(&[
            (handoff, &PinnedFolder::capture(handoff).unwrap()),
            (workspace, &PinnedFolder::capture(workspace).unwrap()),
        ])
        .unwrap()
    }

    fn colliding_report_roots(handoff: &Path, workspace: &Path) -> RunRoots {
        for (root, name) in [
            (handoff, "P2(1)"),
            (workspace, "Energy"),
            (handoff, "Signal"),
            (workspace, "results"),
        ] {
            std::fs::create_dir(root.join(name)).unwrap();
        }
        std::fs::write(workspace.join("Energy").join("atom"), []).unwrap();
        report_roots(handoff, workspace)
    }

    /// `text` as a report value, a report key and stderr: the value and stderr become `expected`,
    /// and the key is refused when `expected` differs from `text`.
    fn assert_report_text(text: &str, roots: &RunRoots, expected: &str) {
        let bytes = serde_json::to_vec(&json!({ "message": [text] })).unwrap();
        let (value, _) = parse_output_in(&bytes, None, roots).unwrap();
        assert_eq!(value["message"][0], expected, "{text}");

        let bytes = serde_json::to_vec(&json!({ "nested": { (text): 42 } })).unwrap();
        let report = parse_output_in(&bytes, None, roots);
        if text == expected {
            assert_eq!(report.unwrap().0["nested"][text], 42, "{text}");
        } else {
            assert!(report.is_none(), "accepted key {text}");
        }

        let failure = Failure::new(RunCode::ExitNonzero, "failed").step(
            "build",
            (Some(1), None),
            text.as_bytes(),
            roots,
        );
        assert_eq!(
            failure.diagnostic.unwrap().stderr_tail.as_deref(),
            Some(expected),
            "{text}"
        );
    }

    fn assert_kept(text: &str, roots: &RunRoots) {
        assert_report_text(text, roots, text);
    }

    fn assert_replaced_folder_refused(workspace: bool, replace: impl Fn(&Path, &Path)) {
        let _guard = crate::app_handoff::tests::companion_test_guard();
        let dir = TestDirectory::new();
        let temp = TempFiles::new(&dir.0, "org.test.runner").unwrap();
        let attempt = workspace.then(|| {
            let root = workspace::prepare(&dir.0, "org.test.runner", "build").unwrap();
            workspace::attempt(&root).unwrap()
        });
        let fixture = fixture(include_str!(
            "../../../../../packages/plugin-api/src/__fixtures__/companion-pipelines.json"
        ));
        let pipeline = serde_json::from_value(fixture["base"].clone()).unwrap();
        let failure = run_range(
            &pipeline,
            Values {
                combination: "default",
                parameters: None,
            },
            RunFiles {
                temp: &temp,
                workspace: attempt.as_deref(),
            },
            |_, cwd, _, _| {
                let root = attempt.as_deref().unwrap_or(cwd);
                let saved = root.with_file_name("saved");
                std::fs::rename(root, &saved).unwrap();
                replace(root, &saved);
                // A successful child with no report: folder verification must fail first.
                crate::app_handoff::tests::assert_companion_test_guard_held();
                ChildProcess::spawn(
                    &std::env::current_exe().unwrap(),
                    &["--list".into(), "--exact".into(), "no-such-test".into()],
                    &dir.0,
                )
                .map_err(|e| Failure::new(RunCode::BadOutput, e.to_string()))
            },
            &AtomicBool::new(false),
            Instant::now() + PIPELINE_LIMIT,
            (0..1, &mut ReportBudget::default()),
        )
        .err()
        .unwrap()
        .1;
        assert_eq!(failure.code, RunCode::BadOutput);
        assert_eq!(
            failure.message,
            "The companion run folder changed before its report could be checked."
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_run_folder_replaced_by_symlink_before_reading_report() {
        assert_replaced_folder_refused(false, |root, saved| {
            std::os::unix::fs::symlink(saved, root).unwrap()
        });
    }

    #[cfg(windows)]
    #[test]
    fn refuses_run_folder_replaced_by_junction_before_reading_report() {
        assert_replaced_folder_refused(false, |root, saved| {
            crate::local_engine::handoff_test_junction(saved, root).unwrap()
        });
    }

    #[test]
    fn refuses_attempt_workspace_replaced_by_another_directory() {
        assert_replaced_folder_refused(true, |root, _| {
            temp_files::private_dir(root, false).unwrap()
        });
    }

    #[test]
    fn refuses_a_replaced_folder_before_launching_either_step() {
        struct ReplaceAtLaunch<'a>(&'a Path);
        impl Stop for ReplaceAtLaunch<'_> {
            fn stopped(&self) -> bool {
                std::fs::rename(self.0, self.0.with_file_name("saved")).unwrap();
                temp_files::private_dir(self.0, false).unwrap();
                false
            }
        }
        let pipeline: Pipeline = serde_json::from_value(
            fixture(include_str!(
                "../../../../../packages/plugin-api/src/__fixtures__/companion-pipelines.json"
            ))["base"]
                .clone(),
        )
        .unwrap();
        // Exercise preflight and the later segment used by a candidate batch. Swap at the
        // launch-time cancellation check, after both folders have already been pinned.
        for index in 0..2 {
            for replace_workspace in [false, true] {
                let dir = TestDirectory::new();
                let temp = TempFiles::new(&dir.0, "org.test.runner").unwrap();
                let workspace = workspace::prepare(&dir.0, "org.test.runner", "build").unwrap();
                let attempt = workspace::attempt(&workspace).unwrap();
                let replace = ReplaceAtLaunch(if replace_workspace {
                    &attempt
                } else {
                    &temp.root
                });
                let (completed, failure) = run_range(
                    &pipeline,
                    Values {
                        combination: "default",
                        parameters: None,
                    },
                    RunFiles {
                        temp: &temp,
                        workspace: Some(&attempt),
                    },
                    |_, _, _, _| panic!("step {index} launched after folder replacement"),
                    &replace,
                    Instant::now() + PIPELINE_LIMIT,
                    (index..index + 1, &mut ReportBudget::default()),
                )
                .err()
                .unwrap();
                assert!(completed.is_empty());
                assert_eq!(failure.code, RunCode::WriteFailed);
                assert_eq!(
                    failure.message,
                    "The companion run folder changed before the step could launch."
                );
            }
        }
    }

    // The SDK and the host use the same request validation for declared labels.
    #[test]
    fn shared_path_fixture_refuses_the_same_labels_as_the_sdk() {
        let fixture = path_fixture();
        let roots = fixture_roots();
        let input = Input {
            extension: Extension::Xyz,
            text: "1\n\nC 0 0 0\n".into(),
        };
        for case in fixture["labels"].as_array().unwrap() {
            let text = case["text"].as_str().unwrap();
            let expected = case["pathLike"].as_bool().unwrap();
            assert_eq!(path_like(text), expected, "{text}");
            let retry = Retry {
                inputs: vec!["1\n\nC 0 0 0.05\n".into()],
                when: RetryCondition {
                    step: "build".into(),
                    label: text.into(),
                    not_equal: 0.0,
                },
            };
            assert_eq!(
                retry::check_request(&retry, Some(&input)).is_err(),
                expected,
                "label {text}"
            );
            // A label the SDK accepts reaches the report unchanged, so it can match its row.
            if !expected {
                assert_kept(text, &roots);
            }
        }
    }

    // The same cases, with the same stand-in folders, document the host rule in the shared fixture.
    #[test]
    fn shared_root_fixture_replaces_known_folders_and_keeps_the_rest() {
        let fixture = path_fixture();
        let roots = fixture_roots();
        for case in fixture["hostRoots"]["cases"].as_array().unwrap() {
            let text = case["text"].as_str().unwrap();
            let expected = case["redacted"].as_str().unwrap();
            assert_report_text(text, &roots, expected);
            // Whatever redaction rewrites, the SDK refuses as a retry label.
            assert!(text == expected || path_like(text), "{text}");
        }
    }

    #[test]
    fn report_values_keys_and_stderr_lose_the_home_folder_only() {
        let roots = RunRoots::local(&["/Users/alice", r"C:\Users\Alice B"]);
        for (text, expected) in [
            ("/Users/alice/x.cif", "[local path removed]/x.cif"),
            (
                "wrote /Users/alice/Lab (old)/result.cif",
                "wrote [local path removed]/Lab (old)/result.cif",
            ),
            ("Saved://Users/alice/x", "Saved:/[local path removed]/x"),
            (
                "file:///Users/alice/x.cif",
                "file://[local path removed]/x.cif",
            ),
            (
                "file:///C:/Users/Alice%20B/x.cif",
                "file:///[local path removed]/x.cif",
            ),
            (
                "see https://example.org/?input=C:/Users/Alice B/result.cif",
                "see https://example.org/?input=[local path removed]/result.cif",
            ),
            (r"C:\Users\Alice B", "[local path removed]"),
            ("/USERS/ALICE/X", "[local path removed]/X"),
        ] {
            assert_report_text(text, &roots, expected);
        }
        for text in [
            "https://example.org/?next=/dashboard",
            "https://example.org/profile:/dashboard",
            r"Angle \theta",
            "cache/Users/alice-quality",
            "/Users/alice-old/x",
            "P2(1)/c",
            "Signal/noise-ratio",
            "Width (/ right)",
            "results/missing.cif",
            "/",
        ] {
            assert_kept(text, &roots);
        }
    }

    #[test]
    fn relative_folders_drive_relative_paths_and_slash_are_not_folders() {
        for root in [
            "/",
            "",
            "C:",
            "C:x",
            "tmp",
            "./x",
            r"\\server",
            r"\\?\UNC\server",
        ] {
            assert!(Root::parse(root).is_none(), "{root}");
        }
        let roots = RunRoots::local(&["/", "C:", r"\\server"]);
        assert!(roots.roots.is_empty());
        assert_kept("/x C:\\y \\\\server\\share\\z", &roots);
        let share = Root::parse(r"\\server\share\Lab Data\").unwrap();
        assert_eq!(share.start, Start::Share);
        let text = |chars: &Vec<char>| chars.iter().collect::<String>();
        assert_eq!(
            share.starts.iter().map(text).collect::<Vec<_>>(),
            ["//server/share", "//?/unc/server/share"]
        );
        assert_eq!(share.names, [vec!["lab data".chars().collect::<Vec<_>>()]]);
        for root in [
            "C:\\",
            "C:/",
            r"\\?\C:\",
            r"\\server\share",
            r"\\?\UNC\server\share",
        ] {
            assert!(Root::parse(root).unwrap().names.is_empty(), "{root}");
        }
    }

    #[test]
    fn drive_and_share_roots_replace_the_paths_under_them() {
        let _host = TestHostRoots::set(&["D:\\", r"\\server\profiles"]);
        let roots = RunRoots::host().unwrap();
        for (text, expected) in [
            (r"D:\x\y.cif", r"[local path removed]\x\y.cif"),
            ("wrote d:/x", "wrote [local path removed]/x"),
            (r"\\?\D:\x", r"[local path removed]\x"),
            ("file:///D:/x.cif", "file:///[local path removed]/x.cif"),
            ("file:///D%3A/x.cif", "file:///[local path removed]/x.cif"),
            (
                r"\\server\profiles\alice\x",
                r"[local path removed]\alice\x",
            ),
            ("//SERVER/Profiles/x", "[local path removed]/x"),
            (r"\\server\profiles", "[local path removed]"),
            (r"\\?\UNC\server\profiles\x", r"[local path removed]\x"),
        ] {
            assert_report_text(text, &roots, expected);
        }
        for text in [
            "Phase D: done",
            "D:",
            "XD:/x",
            "C:/x",
            r"\\server\profiles-old\x",
            r"\\server\other\x",
            "//server/profilesx",
        ] {
            assert_kept(text, &roots);
        }
    }

    #[test]
    fn percent_encoded_text_is_matched_as_decoded() {
        let roots = RunRoots::local(&["/Users/alice", r"C:\Users\Alice B", "/tmp/a%20b"]);
        for (text, expected) in [
            (
                "https://example.org/?input=%2FUsers%2Falice%2Fx.cif",
                "https://example.org/?input=[local path removed]%2Fx.cif",
            ),
            ("%2fusers%2FALICE", "[local path removed]"),
            ("/Users/al%69ce/x", "[local path removed]/x"),
            ("%2FUsers/alice%2F", "[local path removed]%2F"),
            (
                "file:///C%3A%5CUsers%5CAlice%20B%5Cx.cif",
                "file:///[local path removed]%5Cx.cif",
            ),
            ("file:///c:/users/alice%20b", "file:///[local path removed]"),
            ("/tmp/a%20b/x", "[local path removed]/x"),
            ("file:///tmp/a%2520b/x", "file://[local path removed]/x"),
        ] {
            assert_report_text(text, &roots, expected);
        }
        for text in [
            "file:///Users/alice%2Dold/x.cif",
            "/Users/alice%2Eold",
            "x%2FUsers%2Falice",
            "%2FUsers%2Falicex",
            "50%2Fs",
            "100% /Users",
            "%E2%2FUsers%2Falice%",
        ] {
            assert_kept(text, &roots);
        }
    }

    #[test]
    fn folder_names_are_compared_as_written_against_text_read_both_ways() {
        // A percent escape in a folder name is part of the name.
        let roots = RunRoots::local(&["/tmp/report%2Fdata", "/Users/alice"]);
        for (text, expected) in [
            ("/tmp/report%2Fdata/x", "[local path removed]/x"),
            ("/TMP/report%2fdata", "[local path removed]"),
            (
                "file:///tmp/report%252Fdata/x",
                "file://[local path removed]/x",
            ),
            ("%2Ftmp%2Freport%252Fdata%2Fx", "[local path removed]%2Fx"),
        ] {
            assert_report_text(text, &roots, expected);
        }
        for text in [
            "/tmp/report/data/x",
            "/tmp/report%2Fdata%2Dold/x",
            "/tmp/report%2Fdatax",
            "/Users/alice%2Dold/x",
            "file:///Users/alice%2Dold/x.cif",
            "/Users/alice%zz",
        ] {
            assert_kept(text, &roots);
        }
        // An encoded name does not stand for its decoded spelling.
        let encoded = RunRoots::local(&["/tmp/a%20b"]);
        assert_report_text("/tmp/a%20b/x", &encoded, "[local path removed]/x");
        assert_kept("/tmp/a b/x", &encoded);
        // A plain name matches written and encoded.
        let plain = RunRoots::local(&["/tmp/a b"]);
        for (text, expected) in [
            ("/tmp/a b/x", "[local path removed]/x"),
            ("file:///tmp/a%20b/x", "file://[local path removed]/x"),
            ("%2Ftmp%2Fa%20b%2Fx", "[local path removed]%2Fx"),
        ] {
            assert_report_text(text, &plain, expected);
        }
        assert_kept("/tmp/a%2520b/x", &plain);
    }

    #[test]
    fn each_route_to_a_folder_keeps_its_own_names() {
        // `D:\Public\Temp` is a junction to `D:\Private\Cache`.
        let routes = [
            PathBuf::from(r"D:\Public\Temp"),
            PathBuf::from(r"D:\Private\Cache"),
        ];
        let short = |route: &Path| -> io::Result<Option<String>> {
            Ok(Some(
                route
                    .to_string_lossy()
                    .replace("Public", "PUBLIC~1")
                    .replace("Private", "PRIVAT~1")
                    .replace("Cache", "CACHE~1"),
            ))
        };
        let groups = route_groups(&routes, Missing::Refuse, short).unwrap();
        assert_eq!(
            groups,
            [
                vec![r"D:\Public\Temp".to_owned(), r"D:\PUBLIC~1\Temp".to_owned()],
                vec![
                    r"D:\Private\Cache".to_owned(),
                    r"D:\PRIVAT~1\CACHE~1".to_owned()
                ],
            ]
        );
        let roots = RunRoots::with_roots(Vec::new(), groups);
        for text in [
            r"D:\Public\Temp\x",
            r"D:\PUBLIC~1\Temp\x",
            r"D:\Private\Cache\x",
            r"D:\PRIVAT~1\Cache\x",
            r"D:\Private\CACHE~1\x",
        ] {
            assert_report_text(text, &roots, r"[local path removed]\x");
        }
        for text in [
            r"D:\Private\Temp\x",
            r"D:\PRIVAT~1\Temp\x",
            r"D:\Public\Cache\x",
            r"D:\PUBLIC~1\CACHE~1\x",
        ] {
            assert_kept(text, &roots);
        }
        // A route that fails to give its short spelling fails the whole folder.
        let failing = |_: &Path| -> io::Result<Option<String>> { Err(io::ErrorKind::Other.into()) };
        assert!(route_groups(&routes, Missing::Refuse, failing).is_err());
        // Without short spellings each route is a group of one.
        let plain = route_groups(&routes, Missing::Refuse, |_| Ok(None)).unwrap();
        assert_eq!(
            plain,
            [
                vec![r"D:\Public\Temp".to_owned()],
                vec![r"D:\Private\Cache".to_owned()]
            ]
        );
    }

    fn not_found<T>(_: &Path) -> io::Result<T> {
        Err(io::ErrorKind::NotFound.into())
    }

    fn denied<T>(_: &Path) -> io::Result<T> {
        Err(io::ErrorKind::PermissionDenied.into())
    }

    #[test]
    fn host_folder_lookups_fail_closed_unless_the_folder_does_not_exist() {
        let folders = || [PathBuf::from("/home/alice"), PathBuf::from("/tmp")];
        let resolve = |path: &Path| -> io::Result<PathBuf> {
            // Concatenate as text: `Path::join` would insert a backslash on Windows.
            Ok(PathBuf::from(format!("/private{}", path.display())))
        };
        let short = |path: &Path| -> io::Result<Option<String>> {
            Ok((path == Path::new("/home/alice")).then(|| "/HOME~1/ALICE~1".to_owned()))
        };
        assert_eq!(
            host_groups(folders(), resolve, short).unwrap(),
            [
                vec!["/home/alice".to_owned(), "/HOME~1/ALICE~1".to_owned()],
                vec!["/private/home/alice".to_owned()],
                vec!["/tmp".to_owned()],
                vec!["/private/tmp".to_owned()],
            ]
        );
        // A folder with no short spelling is a group of one; a missing folder keeps its spelling
        // as given and loses only the lookups that found nothing.
        assert_eq!(
            host_groups(folders(), not_found, |_| Ok(None)).unwrap(),
            [vec!["/home/alice".to_owned()], vec!["/tmp".to_owned()]]
        );
        assert_eq!(
            host_groups(folders(), resolve, not_found).unwrap(),
            [
                vec!["/home/alice".to_owned()],
                vec!["/private/home/alice".to_owned()],
                vec!["/tmp".to_owned()],
                vec!["/private/tmp".to_owned()],
            ]
        );
        // Any other failure refuses every folder.
        assert_eq!(
            host_groups(folders(), denied, short),
            Err(RouteError::Resolve)
        );
        assert_eq!(
            host_groups(folders(), resolve, denied),
            Err(RouteError::Short)
        );
        let short_fails_once = |path: &Path| -> io::Result<Option<String>> {
            if path == Path::new("/private/tmp") {
                Err(io::ErrorKind::Other.into())
            } else {
                Ok(None)
            }
        };
        assert_eq!(
            host_groups(folders(), resolve, short_fails_once),
            Err(RouteError::Short)
        );
        // The run's own folders exist, so even a missing one is refused.
        let path = Path::new("/tmp/run");
        assert_eq!(
            folder_groups(path, Missing::Refuse, not_found, |_| Ok(None)),
            Err(RouteError::Resolve)
        );
        assert_eq!(
            folder_groups(path, Missing::Refuse, resolve, not_found),
            Err(RouteError::Short)
        );
    }

    #[test]
    fn the_version_refusal_says_what_the_companion_reported() {
        let tested = ["1.1.1".to_owned()];
        let message =
            |reported: Option<Value>| version_untested_message(reported.as_ref(), &tested);
        assert_eq!(
            message(Some(Value::from("1.1.0"))),
            "The installed companion reported version \"1.1.0\", which is not a tested version. Tested versions: 1.1.1."
        );
        let missing = "The installed companion did not report its version. Tested versions: 1.1.1.";
        assert_eq!(message(None), missing);
        let unreadable =
            "The installed companion reported a version ChemDraft cannot read. Tested versions: 1.1.1.";
        for bad in [Value::from(7), Value::Null] {
            assert_eq!(message(Some(bad)), unreadable);
        }
        for bad in [
            format!("1.{}", "9".repeat(80)),
            "1.\u{7}2".to_owned(),
            "1 2".to_owned(),
            String::new(),
        ] {
            assert_eq!(message(Some(Value::from(bad))), unreadable);
        }
        for full in [
            format!("1.{}", "9".repeat(60)),
            format!("1.1.1{}", "0".repeat(50)),
        ] {
            let shown = message(Some(Value::from(full.clone())));
            assert!(shown.contains(&format!("\"{full}\"")), "{shown}");
        }
    }

    #[test]
    fn a_failed_host_folder_discovery_is_not_cached_but_a_success_is() {
        let cache = Mutex::new(None);
        let calls = std::cell::Cell::new(0);
        let discover = |result: Result<Vec<Vec<String>>, RouteError>| {
            cached_host_roots(&cache, || {
                calls.set(calls.get() + 1);
                result
            })
        };
        assert_eq!(discover(Err(RouteError::Resolve)), Err(RouteError::Resolve));
        let roots = test_groups(&[&["/home/a"]]);
        assert_eq!(discover(Ok(roots.clone())), Ok(roots.clone()));
        assert_eq!(calls.get(), 2);
        // Cached now: a later failing lookup is never consulted.
        assert_eq!(discover(Err(RouteError::Short)), Ok(roots));
        assert_eq!(calls.get(), 2);
    }

    #[test]
    fn a_failed_host_folder_lookup_refuses_the_run_before_any_launch() {
        let pipeline: Pipeline = serde_json::from_value(
            fixture(include_str!(
                "../../../../../packages/plugin-api/src/__fixtures__/companion-pipelines.json"
            ))["base"]
                .clone(),
        )
        .unwrap();
        for (error, message) in [
            (
                RouteError::Resolve,
                "Could not resolve the home or temporary folder.",
            ),
            (
                RouteError::Short,
                "Could not verify the home or temporary folder's short path.",
            ),
        ] {
            let _host = TestHostRoots::failing(error);
            let failure = RunRoots::host().err().unwrap();
            assert_eq!(
                (failure.code, failure.message.as_str()),
                (RunCode::BadOutput, message)
            );
            let dir = TestDirectory::new();
            let temp = TempFiles::new(&dir.0, "org.test.runner").unwrap();
            let failure = RunRoots::read(&[(temp.root.as_path(), &temp.pin)])
                .err()
                .unwrap();
            assert_eq!(failure.message, message);
            let (completed, failure) = run_range(
                &pipeline,
                Values {
                    combination: "default",
                    parameters: None,
                },
                RunFiles {
                    temp: &temp,
                    workspace: None,
                },
                |_, _, _, _| panic!("launched without the home and temporary folders"),
                &AtomicBool::new(false),
                Instant::now() + PIPELINE_LIMIT,
                (0..1, &mut ReportBudget::default()),
            )
            .err()
            .unwrap();
            assert!(completed.is_empty());
            assert_eq!(
                (failure.code, failure.message.as_str()),
                (RunCode::BadOutput, message)
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_missing_folder_has_no_short_spelling_to_read() {
        let dir = TestDirectory::new();
        let missing = dir.0.join("missing");
        let error = short_name(&missing).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        // A folder that exists gives its short spelling or none, never its own path back.
        if let Some(short) = short_name(&dir.0).unwrap() {
            assert_ne!(Path::new(&short), dir.0.as_path());
        }
    }

    #[test]
    fn a_folder_ends_only_at_a_separator_a_delimiter_or_the_end() {
        let roots = RunRoots::local(&["/Users/alice"]);
        for text in [
            "/Users/alice+backup/x",
            "/Users/alice@x/y",
            "/Users/alice~1/y",
            "/Users/alice%x/y",
            "/Users/alice(1)/y",
            "/Users/alice!/y",
            "/Users/alice$/y",
            "/Users/alice[1]/y",
            "/Users/alice{1}/y",
            "/Users/alice*/y",
            "/Users/alice^/y",
            "/Users/aliceé/y",
            "/Users/alice\u{4e00}/y",
        ] {
            assert_kept(text, &roots);
        }
        for (text, expected) in [
            ("/Users/alice/x", "[local path removed]/x"),
            ("/Users/alice\\x", "[local path removed]\\x"),
            ("/Users/alice)", "[local path removed])"),
            ("/Users/alice,", "[local path removed],"),
            ("/Users/alice", "[local path removed]"),
            ("\"/Users/alice\"", "\"[local path removed]\""),
            ("'/Users/alice'", "'[local path removed]'"),
            ("`/Users/alice`", "`[local path removed]`"),
            ("/Users/alice;x", "[local path removed];x"),
            ("/Users/alice:x", "[local path removed]:x"),
            ("x=/Users/alice=y", "x=[local path removed]=y"),
            ("</Users/alice>", "<[local path removed]>"),
            ("/Users/alice|x", "[local path removed]|x"),
            ("[/Users/alice]", "[[local path removed]]"),
            ("{/Users/alice}", "{[local path removed]}"),
            ("/Users/alice?x=1", "[local path removed]?x=1"),
            ("/Users/alice#x", "[local path removed]#x"),
            ("/Users/alice&x", "[local path removed]&x"),
            ("/Users/alice x", "[local path removed] x"),
            ("/Users/alice\tx", "[local path removed]\tx"),
            ("/Users/alice\nx", "[local path removed]\nx"),
            ("/Users/alice\u{7f}x", "[local path removed]\u{7f}x"),
            ("%2FUsers%2Falice%2B", "%2FUsers%2Falice%2B"),
            ("%2FUsers%2Falice%29", "[local path removed]%29"),
        ] {
            assert_report_text(text, &roots, expected);
        }
        // A registered short name still matches, and continues the same way as a long one.
        let aliased = RunRoots::aliased(&[&[r"C:\Users\Alice Smith", r"C:\Users\ALICES~1"]]);
        for (text, expected) in [
            (r"C:\Users\ALICES~1\x", r"[local path removed]\x"),
            (r"C:\Users\alices~1", "[local path removed]"),
            ("C:/Users/ALICES~1)", "[local path removed])"),
            (r"C:\Users\Alice Smith\x", r"[local path removed]\x"),
        ] {
            assert_report_text(text, &aliased, expected);
        }
        for text in [
            r"C:\Users\ALICES~1+old\x",
            r"C:\Users\ALICES~12\x",
            r"C:\Users\ALICES~2\x",
            r"C:\Users\Alice Smith~1\x",
        ] {
            assert_kept(text, &aliased);
        }
    }

    #[test]
    fn each_folder_name_may_take_its_long_or_short_spelling() {
        let folders: &[&[&str]] = &[&[
            r"D:\Lab Data\Run Folder",
            r"D:\LABDAT~1\RUNFOL~1",
            r"\\?\D:\Lab Data\Run Folder",
        ]];
        let roots = RunRoots::aliased(folders);
        assert_eq!(roots.roots.len(), 1);
        for (text, expected) in [
            (
                r"D:\LABDAT~1\Run Folder\out.cif",
                r"[local path removed]\out.cif",
            ),
            (
                r"d:/lab data/runfol~1/out.cif",
                "[local path removed]/out.cif",
            ),
            (r"D:\LABDAT~1\RUNFOL~1", "[local path removed]"),
            (r"D:\Lab Data\Run Folder", "[local path removed]"),
            (
                "file:///D:/Lab%20Data/RUNFOL~1/x",
                "file:///[local path removed]/x",
            ),
        ] {
            assert_report_text(text, &roots, expected);
        }
        for text in [
            r"D:\LABDAT~1\Other\x",
            r"D:\Lab Data\RUNFOL~2\x",
            r"D:\Run Folder\LABDAT~1",
        ] {
            assert_kept(text, &roots);
        }
        // The same spellings standing in for the temporary folder.
        let _host = TestHostRoots::aliased(folders);
        let report = json!({"message": r"saved D:\LABDAT~1\Run Folder\out.cif"}).to_string();
        let (value, _) = parse_output(report.as_bytes(), None).unwrap();
        assert_eq!(value["message"], r"saved [local path removed]\out.cif");
        // Without aliases the spellings stand apart.
        let separate = RunRoots::local(&[r"D:\Lab Data\Run Folder", r"D:\LABDAT~1\RUNFOL~1"]);
        assert_kept(r"D:\LABDAT~1\Run Folder\out.cif", &separate);
    }

    #[test]
    fn percent_encoded_separators_make_a_label_path_like() {
        for text in [
            "%2FUsers",
            "%2fUsers",
            "a%5Cb",
            "a%5cb",
            "C%3A/Users/alice",
            "x%41/y",
        ] {
            assert!(path_like(text), "{text}");
        }
        for text in ["10% yield", "a%2/b", "%2", "P2(1)/c"] {
            assert!(!path_like(text), "{text}");
        }
    }

    #[test]
    fn the_home_and_temporary_folders_come_from_the_host() {
        {
            let _roots = TestHostRoots::set(&["/Users/alice"]);
            let report = json!({"message": "/Users/alice/x.cif"}).to_string();
            let (value, _) = parse_output(report.as_bytes(), None).unwrap();
            assert_eq!(value["message"], "[local path removed]/x.cif");
        }
        let temp = std::env::temp_dir().join("x.cif");
        let text = format!("wrote {}", temp.display());
        let report = json!({ "message": text }).to_string();
        let (value, _) = parse_output(report.as_bytes(), None).unwrap();
        assert_eq!(
            value["message"],
            format!(
                "wrote [local path removed]{}x.cif",
                std::path::MAIN_SEPARATOR
            )
        );
    }

    #[test]
    fn relative_report_text_survives_even_when_the_folders_contain_matching_entries() {
        let handoff = TestDirectory::new();
        let workspace = TestDirectory::new();
        let roots = colliding_report_roots(&handoff.0, &workspace.0);
        for text in [
            "P2(1)/c",
            "P6(3)/mmc",
            "P2(1)/c at 1/2 occupancy",
            "Energy/atom",
            "Mean Energy/atom",
            "Signal/noise-ratio",
            "results/missing",
            "failed writing results/missing.cif",
            "(results/missing).",
            "wrote ./Energy/atom",
            "../results/missing",
            r"Energy\atom",
            r"C:results\missing",
            "file:relative",
            "https://example.org/results/output.cif",
            "Energy (eV)/atom",
            "a / b",
        ] {
            assert_kept(text, &roots);
        }
    }

    #[test]
    fn run_folders_are_replaced_and_what_follows_them_is_kept() {
        let handoff = TestDirectory::new();
        let workspace = TestDirectory::new();
        let parent = handoff.0.parent().unwrap().to_str().unwrap().to_owned();
        // The run folders sit inside the stand-in temporary folder; each is removed whole.
        let _host = TestHostRoots::set(&[&parent]);
        let roots = report_roots(&handoff.0, &workspace.0);
        for root in [&handoff.0, &workspace.0] {
            let name = root.file_name().unwrap().to_str().unwrap();
            for spelling in [
                root.display().to_string(),
                root.canonicalize().unwrap().display().to_string(),
                root.display().to_string().to_uppercase(),
            ] {
                for separator in ["/", "\\"] {
                    let spelling = spelling.replace(['/', '\\'], separator);
                    assert_report_text(
                        &format!("wrote {spelling}{separator}out.cif"),
                        &roots,
                        &format!("wrote [local path removed]{separator}out.cif"),
                    );
                }
            }
            // Glued to a word, the folder is part of that word.
            assert_kept(&format!("prefix{}", root.display()), &roots);
            assert_kept(name, &roots);
            assert_kept(&format!("{name}/out.cif"), &roots);
        }
        assert_report_text(
            &format!("{parent}/other/x"),
            &roots,
            "[local path removed]/other/x",
        );
    }

    #[cfg(windows)]
    #[test]
    fn short_run_folder_paths_are_replaced() {
        let handoff = TestDirectory::new();
        let workspace = TestDirectory::new();
        let _host = TestHostRoots::set(&[]);
        let roots = report_roots(&handoff.0, &workspace.0);
        for root in [&handoff.0, &workspace.0] {
            let short = short_path(root).unwrap();
            let short = short.to_str().unwrap();
            for (path, separator) in [(short.to_owned(), "\\"), (short.replace('\\', "/"), "/")] {
                assert_report_text(
                    &format!("saved {path}{separator}out.cif"),
                    &roots,
                    &format!("saved [local path removed]{separator}out.cif"),
                );
            }
        }
    }

    #[test]
    fn stderr_tail_is_cut_after_redaction() {
        let roots = RunRoots::local(&["/Users/alice"]);
        let mut stderr = "x".repeat(STDERR_TAIL_BYTES);
        stderr.push_str("\nsaved /Users/alice/x.cif\n");
        let tail = stderr_tail(stderr.as_bytes(), &roots).unwrap();
        assert!(tail.len() <= STDERR_TAIL_BYTES);
        assert!(tail.ends_with("saved [local path removed]/x.cif"), "{tail}");
        // A folder straddling the cut is still removed whole.
        let mut stderr = "y".repeat(10);
        stderr.push_str(" /Users/alice/");
        stderr.push_str(&"z".repeat(STDERR_TAIL_BYTES - 8));
        let tail = stderr_tail(stderr.as_bytes(), &roots).unwrap();
        assert!(!tail.contains("alice"), "{tail}");
        assert_eq!(stderr_tail(b"  \n", &roots), None);
    }
    #[test]
    fn each_declared_label_can_start_the_next_attempt_despite_folder_name_collisions() {
        let handoff = TestDirectory::new();
        let workspace = TestDirectory::new();
        let input = Input {
            extension: Extension::Xyz,
            text: "1\n\nC 0 0 0\n".into(),
        };
        let roots = colliding_report_roots(&handoff.0, &workspace.0);
        for label in [
            "Signal/noise-ratio",
            "P2(1)/c",
            "Energy/atom",
            "Mean Energy/atom",
            "results/missing",
        ] {
            let retry = Retry {
                inputs: vec!["1\n\nC 0 0 0.05\n".into()],
                when: RetryCondition {
                    step: "build".into(),
                    label: label.into(),
                    not_equal: 0.0,
                },
            };
            retry::check_request(&retry, Some(&input)).unwrap();
            let (attempts, result) = retry::run_sequence(
                2,
                |index| {
                    let report =
                        json!({"tables": [{"rows": [{"label": label, "value": 1 - index}]}]});
                    let (json, _) =
                        parse_output_in(&serde_json::to_vec(&report).unwrap(), None, &roots)
                            .unwrap();
                    (
                        true,
                        Ok::<_, ()>([StepResult {
                            id: "build".into(),
                            json,
                        }]),
                    )
                },
                |steps| retry::wants_retry(steps, &retry.when),
            );
            assert_eq!(attempts, 2, "{label}");
            assert_eq!(
                result.unwrap()[0].json["tables"][0]["rows"][0],
                json!({"label": label, "value": 0})
            );
        }
    }

    // The SDK runs the same fixture (plugin-api companionParity.test.ts): both count the bytes of
    // JSON.stringify of what the plugin receives, so a report one accepts the other accepts.
    #[test]
    fn shared_report_size_fixture_counts_bytes_as_the_sdk_does() {
        let fixture = fixture(include_str!(
            "../../../../../packages/plugin-api/src/__fixtures__/companion-report-bytes.json"
        ));
        assert_eq!(fixture["limit"].as_u64().unwrap() as usize, INPUT_BYTES);
        for case in fixture["values"].as_array().unwrap() {
            let text = case["json"].as_str().unwrap();
            let value: Value = serde_json::from_str(text).unwrap();
            assert_eq!(
                sdk_json_bytes(&value) as u64,
                case["bytes"].as_u64().unwrap(),
                "{text}"
            );
        }
        for case in fixture["boundary"].as_array().unwrap() {
            let element = case["element"].as_str().unwrap();
            let count = case["count"].as_u64().unwrap() as usize;
            let mut items = Vec::with_capacity(count + 1);
            if let Some(padding) = case.get("padding") {
                items.push(padding.to_string());
            }
            items.extend(std::iter::repeat_n(element.to_owned(), count));
            let text = format!("[{}]", items.join(","));
            let value: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(
                sdk_json_bytes(&value) as u64,
                case["bytes"].as_u64().unwrap()
            );
            assert_eq!(
                parse_output(text.as_bytes(), None).is_some(),
                case["accepted"].as_bool().unwrap(),
                "{element} x {count}"
            );
            // The combined budget counts the same bytes.
            let mut budget = ReportBudget::default();
            budget
                .charge(
                    &StepResult {
                        id: "build".into(),
                        json: value,
                    },
                    0,
                )
                .unwrap();
            assert!(budget.bytes >= case["bytes"].as_u64().unwrap() as usize);
        }
    }
}
