//! Opt-in check of the macOS companion launch path against an installed companion executable.
//!
//! Run with `CHEMDRAFT_REAL_COMPANION` set to the path of the companion inside its app bundle
//! (`<bundle>.app/Contents/MacOS/xtal`) and `--ignored`. The test reads the bundle as a consent
//! does, then starts the companion through the production launch path: hash, suspended start,
//! verification of the process, resume. It checks that the process ran and exited.

#![cfg(target_os = "macos")]

use super::*;

const GUARD: Duration = Duration::from_secs(60);

#[test]
#[ignore = "needs CHEMDRAFT_REAL_COMPANION to name an installed companion executable"]
fn a_real_companion_passes_verification_and_runs() {
    let companion = PathBuf::from(std::env::var_os("CHEMDRAFT_REAL_COMPANION").expect(
        "set CHEMDRAFT_REAL_COMPANION to the companion inside its installed app bundle \
         (<bundle>.app/Contents/MacOS/xtal), then run this test with --ignored",
    ));
    // <bundle>.app/Contents/MacOS/<tool>
    let bundle = companion
        .ancestors()
        .nth(3)
        .unwrap_or_else(|| panic!("{} is not inside an app bundle", companion.display()));
    let pipeline = pipeline();
    let target = App::read(Platform::Mac, bundle, Some(&pipeline))
        .unwrap_or_else(|error| panic!("step 'read app and hash companion' failed: {error:?}"));
    assert_eq!(
        target.tool().map(Path::to_path_buf),
        companion.canonicalize().ok(),
        "the pipeline's companion is not the executable named by CHEMDRAFT_REAL_COMPANION"
    );
    let work = TestDir::new();
    let mut last = String::new();
    for flag in ["--version", "--help"] {
        let args = vec![OsString::from(flag)];
        let started = target
            .with_verified_launch(Platform::Mac, Some(&pipeline), |current| {
                let program = current.tool_for_spawn().map_err(|error| {
                    format!("step 'hash again for start' failed: {}", error.message())
                })?;
                runner::ChildProcess::spawn_before(
                    program,
                    &args,
                    &work.0,
                    Instant::now() + GUARD,
                    &AtomicBool::new(false),
                )
                .map_err(|failure| {
                    format!(
                        "step 'suspended start, verification or resume' failed: {:?}: {}",
                        failure.code, failure.message
                    )
                })
            })
            .unwrap_or_else(|error| {
                panic!(
                    "step 'verify app before launch' failed: {}",
                    error.message()
                )
            });
        let mut child = started.unwrap_or_else(|message| panic!("{message}"));
        let output = child
            .capture(GUARD, &AtomicBool::new(false))
            .unwrap_or_else(|error| panic!("step 'run and capture' failed: {error:?}"));
        let stdout = String::from_utf8_lossy(&output.stdout);
        let first_line = stdout.lines().next().unwrap_or("");
        eprintln!(
            "real companion {flag}: status {}, first stdout line {first_line:?}",
            output.status
        );
        if output.status.success() {
            return;
        }
        last = format!("{flag} exited with {}", output.status);
    }
    panic!("verification passed and the process ran, but it did not exit successfully: {last}");
}
