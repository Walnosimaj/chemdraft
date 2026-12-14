// This standalone test fixture is compiled with the host's rustc by tests.rs.
use std::{
    env, fs,
    io::{self, Read, Write},
    path::PathBuf,
    process::{self, Command, Stdio},
    thread,
    time::Duration,
};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    // A test holds this process while it runs: it connects to the address in `hold`, names its
    // step, and goes on only once the test closes the connection.
    if let Ok(address) = fs::read_to_string("hold") {
        fs::remove_file("hold").unwrap();
        let mut test = std::net::TcpStream::connect(address.trim()).unwrap();
        writeln!(test, "{}", args[0]).unwrap();
        let mut rest = Vec::new();
        let _ = test.read_to_end(&mut rest);
    }
    match args[0].as_str() {
        "capabilities" => {
            #[cfg(windows)]
            {
                #[link(name = "kernel32")]
                extern "system" {
                    fn GetConsoleWindow() -> *mut std::ffi::c_void;
                }
                assert!(
                    unsafe { GetConsoleWindow() }.is_null(),
                    "companion must not have a console"
                );
            }
            let mut input = Vec::new();
            io::stdin().read_to_end(&mut input).unwrap();
            assert!(input.is_empty(), "stdin must be null");
            assert!(env::vars_os().all(|(name, _)| {
                let key = name.to_string_lossy().to_ascii_uppercase();
                !["XTAL_", "PYTHON", "DYLD_", "LD_"]
                    .iter()
                    .any(|prefix| key.starts_with(prefix))
            }));
            let version = if fs::exists("untested").unwrap() {
                "2.0.0"
            } else {
                "1.1.1"
            };
            println!("{{\"version\":\"{version}\"}}");
        }
        "run" => {
            let arg = |key: &str| args.iter().find_map(|arg| arg.strip_prefix(key)).unwrap();
            let input = std::path::Path::new(arg("bb_dir=")).join(format!("{}.xyz", arg("edges=")));
            let text = fs::read_to_string(input).unwrap();
            assert!(text.contains("C 0 0 0"));
            let output = &args[args.iter().position(|arg| arg == "-o").unwrap() + 1];
            match arg("repeat=") {
                "exit" => {
                    eprintln!("Invalid bonding at /tmp/private-app-folder");
                    println!("{{\"ok\":false,\"summary\":\"Build failed because a joint could not bond.\"}}");
                    process::exit(2);
                }
                "bad-json" => {
                    println!("broken");
                    return;
                }
                "no-file" => {}
                _ => fs::write(output, "stub cif").unwrap(),
            }
            // A retry test variant moves the second atom along x to choose the reported value:
            // x = 1 reports 6.000, and each 0.001 further reports one less.
            let twist = text
                .lines()
                .nth(3)
                .and_then(|line| line.split_whitespace().nth(1)?.parse::<f64>().ok())
                .map_or_else(
                    || "6.000".into(),
                    |x| format!("{:.3}", (1.006 - x) * 1000.0),
                );
            println!("{{\"ok\":true,\"tables\":[{{\"rows\":[{{\"label\":\"Joint twist left\",\"value\":\"{twist}\"}}]}}]}}");
        }
        "inspect" => {
            assert_eq!(fs::read_to_string(&args[1]).unwrap(), "stub cif");
            println!("{{\"formula\":\"CX\",\"n_atoms\":2}}");
        }
        "workspace-output" => {
            let workspace = std::path::Path::new(args[1].strip_prefix("workspace=").unwrap());
            assert_eq!(workspace.as_os_str(), std::ffi::OsStr::new(&args[2]));
            let unique = env::current_dir().unwrap().file_name().unwrap().to_owned();
            let directory = workspace.join("Filed results").join(unique);
            fs::create_dir_all(&directory).unwrap();
            let path = match args[3].as_str() {
                "bad-json" => {
                    println!("broken");
                    return;
                }
                "missing-field" => {
                    println!("{{\"ok\":true}}");
                    return;
                }
                "outside" => env::current_dir().unwrap().join("demo.cif"),
                "wrong-extension" => directory.join("demo.txt"),
                "no-file" => directory.join("missing.cif"),
                "stale" | "shared" => workspace.join("shared.cif"),
                "directory" => {
                    let path = directory.join("directory.cif");
                    fs::create_dir(&path).unwrap();
                    path
                }
                _ => directory.join("demo.CIF"),
            };
            if !matches!(args[3].as_str(), "no-file" | "directory" | "stale") {
                let text = if args[3] == "shared" {
                    match args.get(5) {
                        Some(stem) => fs::read_to_string(format!("{stem}.xyz")).unwrap(),
                        None => args[4].clone(),
                    }
                } else {
                    String::from("filed result")
                };
                fs::write(&path, text).unwrap();
            }
            fs::write(PathBuf::from(&args[4]), "stub cif").unwrap();
            let path = path
                .to_str()
                .unwrap()
                .replace('\\', "\\\\")
                .replace('"', "\\\"");
            println!("{{\"filed\":\"{path}\"}}");
        }
        "write-tree" => {
            if let Some(directory) = args.get(1) {
                env::set_current_dir(directory).unwrap();
            }
            let _child = Command::new(env::current_exe().unwrap())
                .arg("writing-descendant")
                .spawn()
                .unwrap();
            write_ticks("parent");
        }
        "writing-descendant" => write_ticks("descendant"),
        // Leaves a file in its working folder, so a test can tell whether it ran at all.
        "mark" => fs::write("marked", "").unwrap(),
        // Prints the signals this process starts with blocked, so a test can compare starts.
        #[cfg(unix)]
        "signal-mask" => {
            extern "C" {
                fn pthread_sigmask(how: i32, set: *const u8, old: *mut u8) -> i32;
            }
            // Room for any platform's sigset_t. With no new set, `how` is ignored.
            let mut mask = [0u8; 128];
            assert_eq!(
                unsafe { pthread_sigmask(0, std::ptr::null(), mask.as_mut_ptr()) },
                0
            );
            let hex: String = mask.iter().map(|byte| format!("{byte:02x}")).collect();
            println!("{hex}");
        }
        "report-bytes" => println!("\"{}\"", "x".repeat(950_000)),
        "report-nodes" => println!("[{}0]", "0,".repeat(125_000)),
        "pipes" => {
            let stderr = thread::spawn(move || {
                io::stderr()
                    .write_all(&vec![b'x'; args[1].parse().unwrap()])
                    .unwrap();
            });
            io::stdout().write_all(&vec![b'y'; 256 * 1024]).unwrap();
            stderr.join().unwrap();
        }
        "stdout" => io::stdout()
            .write_all(&vec![b'x'; 1024 * 1024 + 1])
            .unwrap(),
        // Runs until it is killed.
        "linger" => loop {
            thread::park();
        },
        "tree" => {
            let child = Command::new(env::current_exe().unwrap())
                .arg("descendant")
                .stdin(Stdio::null())
                .spawn()
                .unwrap();
            fs::write("child-pid", child.id().to_string()).unwrap();
            thread::sleep(Duration::from_secs(60));
        }
        "descendant" => {
            fs::write("child-ready", "").unwrap();
            thread::sleep(Duration::from_secs(4));
            fs::write("child-survived", "").unwrap();
        }
        #[cfg(unix)]
        "detached-tree" => {
            use std::os::unix::process::CommandExt;
            let mut command = Command::new(env::current_exe().unwrap());
            command.arg("detached-descendant");
            unsafe {
                command.pre_exec(|| {
                    extern "C" {
                        fn setsid() -> std::ffi::c_int;
                    }
                    if setsid() == -1 {
                        return Err(io::Error::last_os_error());
                    }
                    Ok(())
                });
            }
            let _child = command.spawn().unwrap();
            while !fs::exists("child-ready").unwrap() {
                thread::sleep(Duration::from_millis(10));
            }
        }
        #[cfg(unix)]
        "detached-descendant" => {
            fs::write("child-ready", "").unwrap();
            thread::sleep(Duration::from_secs(4));
        }
        _ => panic!("unexpected arguments {args:?}"),
    }
}

fn write_ticks(name: &str) {
    let mut log = fs::File::create(format!("{name}.ticks")).unwrap();
    writeln!(log, "{}", process::id()).unwrap();
    for _ in 0..1000 {
        log.write_all(b".").unwrap();
        thread::sleep(Duration::from_millis(10));
    }
}
