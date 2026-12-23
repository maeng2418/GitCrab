//! git commands that talk to a remote: they give up on a dead connection and can be cancelled.

use crate::git::{self, GitError, GitResult};
use crate::t;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Somebody is waiting: only a connection on which nothing at all arrives for a minute is dropped.
/// Not a higher rate: while a server works on a large push or clone it sends a few bytes every
/// 5 seconds to say so, and that must not count as stalled.
const PATIENT: [&str; 4] = ["-c", "http.lowSpeedLimit=1", "-c", "http.lowSpeedTime=60"];
/// Nobody is waiting for the auto-fetch, and the next round retries.
const IMPATIENT: [&str; 4] = ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=20"];
/// ssh asks a silent server for a sign of life every 15 s and gives up after four unanswered ones.
const SSH_KEEPALIVE: &str = "-o ServerAliveInterval=15 -o ServerAliveCountMax=4";

const POLL: Duration = Duration::from_millis(20);
/// How long a cancelled git may take to remove its lock and temporary files.
const GRACE: Duration = Duration::from_secs(3);

/// Running jobs the user can cancel, by the key the web view names them with.
static JOBS: Mutex<Option<HashMap<String, Arc<AtomicBool>>>> = Mutex::new(None);

fn with_jobs<T>(f: impl FnOnce(&mut HashMap<String, Arc<AtomicBool>>) -> T) -> T {
    f(JOBS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new))
}

/// The key of a clone into `parent`; it has no repository to be named by yet.
pub fn clone_key(parent: &str) -> String {
    format!("clone:{parent}")
}

/// Asks the job under `key` to stop. False when there is none (any more).
pub fn cancel(key: &str) -> bool {
    with_jobs(|jobs| jobs.get(key).map(|flag| flag.store(true, Ordering::Relaxed))).is_some()
}

/// One user action that talks to a remote, possibly through several git commands. Cancelling it
/// stops the command that is running and refuses the ones that would follow.
pub struct Job {
    /// None for a background job: it must not take the key of an action the user can cancel.
    key: Option<String>,
    cancelled: Arc<AtomicBool>,
}

impl Job {
    pub fn start(key: impl Into<String>) -> Self {
        let (key, cancelled) = (key.into(), Arc::new(AtomicBool::new(false)));
        with_jobs(|jobs| jobs.insert(key.clone(), cancelled.clone()));
        Job { key: Some(key), cancelled }
    }

    pub fn background() -> Self {
        Job { key: None, cancelled: Arc::new(AtomicBool::new(false)) }
    }

    pub fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    /// Runs git like `git::run`, with the timeouts for a stalled connection.
    pub fn run(&self, repo: &Path, args: &[&str]) -> GitResult<String> {
        let mut cmd = git::base_command(repo);
        cmd.args(if self.key.is_some() { PATIENT } else { IMPATIENT });
        if let Some(ssh) = ssh_command(repo) {
            cmd.env("GIT_SSH_COMMAND", ssh);
        }
        cmd.args(args);
        let out = self.output(cmd)?;
        git::check_output(args, out).map(|b| String::from_utf8_lossy(&b).into_owned())
    }

    /// Waits for `cmd`; once the job is cancelled, ends it with everything it started.
    fn output(&self, mut cmd: Command) -> GitResult<Output> {
        let stopped = || GitError(t!("git.command.error.cancelled"));
        if self.cancelled() {
            return Err(stopped());
        }
        // Its own process group: git leaves the transfer to children (ssh, git-remote-https).
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let mut child =
            cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| GitError(t!("git.command.error.spawn", error = e)))?;
        // Read on threads, so a full pipe never blocks git while this one watches for a cancel.
        let stdout = read_all(child.stdout.take());
        let stderr = read_all(child.stderr.take());
        let mut asked: Option<Instant> = None;
        let mut forced = false;
        let status = loop {
            if let Some(status) = child.try_wait().map_err(|e| GitError(t!("git.command.error.wait", error = e)))? {
                break status;
            }
            match asked {
                None if self.cancelled() => {
                    end(&mut child, false);
                    asked = Some(Instant::now());
                }
                Some(at) if !forced && at.elapsed() > GRACE => {
                    end(&mut child, true);
                    forced = true;
                }
                _ => {}
            }
            std::thread::sleep(POLL);
        };
        // Finished before the signal reached it: then the work is done and is reported as such.
        if asked.is_some() && !status.success() {
            // The output is not waited for: something git started may still hold the pipes.
            return Err(stopped());
        }
        Ok(Output { status, stdout: stdout.join().unwrap_or_default(), stderr: stderr.join().unwrap_or_default() })
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if let Some(key) = &self.key {
            with_jobs(|jobs| {
                // A later job may have taken the key over.
                if jobs.get(key).is_some_and(|flag| Arc::ptr_eq(flag, &self.cancelled)) {
                    jobs.remove(key);
                }
            });
        }
    }
}

fn read_all(pipe: Option<impl Read + Send + 'static>) -> std::thread::JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut out);
        }
        out
    })
}

/// Signals the whole process group. `child` has not been waited for yet, so its id is still its own.
fn end(child: &mut Child, force: bool) {
    #[cfg(unix)]
    let _ = Command::new("/bin/kill").args([if force { "-KILL" } else { "-TERM" }, "--", &format!("-{}", child.id())]).stderr(Stdio::null()).status();
    #[cfg(not(unix))]
    {
        let _ = force;
        let _ = child.kill();
    }
}

/// `GIT_SSH_COMMAND` for a remote command: what git would run anyway, plus the keepalive options.
fn ssh_command(repo: &Path) -> Option<String> {
    let set = |v: String| Some(v).filter(|v| !v.trim().is_empty());
    let chosen = git::pinned_ssh_command()
        .or_else(|| std::env::var("GIT_SSH_COMMAND").ok().and_then(set))
        .or_else(|| git::run(repo, &["config", "--get", "core.sshCommand"]).ok().map(|v| v.trim().to_string()).and_then(set));
    match chosen {
        Some(command) => with_keepalive(&command),
        // A program named by GIT_SSH takes no extra options here; leave it to git.
        None if std::env::var_os("GIT_SSH").is_some_and(|v| !v.is_empty()) => None,
        None => with_keepalive("ssh"),
    }
}

/// Appends the keepalive options to a command that runs OpenSSH. ssh keeps the first value given
/// for an option, so the user's own come first and win. Anything else (plink, a wrapper script)
/// may not know the options and is left as it is.
fn with_keepalive(command: &str) -> Option<String> {
    let program = command.split_whitespace().next()?.trim_matches(['"', '\'']);
    (program.rsplit('/').next() == Some("ssh")).then(|| format!("{} {SSH_KEEPALIVE}", command.trim_end()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keepalive_is_added_to_openssh_only() {
        assert_eq!(with_keepalive("ssh").unwrap(), format!("ssh {SSH_KEEPALIVE}"));
        assert_eq!(with_keepalive("/usr/bin/ssh -i '/k y' ").unwrap(), format!("/usr/bin/ssh -i '/k y' {SSH_KEEPALIVE}"));
        for other in ["plink -batch", "/opt/bin/ssh-wrapper", "TERM=x ssh", ""] {
            assert!(with_keepalive(other).is_none(), "{other}");
        }
    }

    #[test]
    fn a_repository_ssh_command_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        git::run(dir.path(), &["init", "-q"]).unwrap();
        git::run(dir.path(), &["config", "core.sshCommand", "ssh -F /my/config"]).unwrap();
        // Unless the machine running the tests sets its own.
        if std::env::var_os("GIT_SSH_COMMAND").is_none() {
            assert_eq!(ssh_command(dir.path()).unwrap(), format!("ssh -F /my/config {SSH_KEEPALIVE}"));
        }
    }

    #[cfg(unix)]
    fn alive(pid: &str) -> bool {
        Command::new("/bin/kill").args(["-0", pid]).stderr(Stdio::null()).status().unwrap().success()
    }

    /// Starts `script`, which writes its child's pid to the file given as $1, and cancels it.
    #[cfg(unix)]
    fn cancel_script(key: &str, script: &str) -> (Duration, String) {
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("pid");
        let job = Job::start(key);
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script, "sh"]).arg(&pid_file);
        let (took, err) = std::thread::scope(|s| {
            let running = s.spawn(|| job.output(cmd).map(|_| ()).unwrap_err().0);
            let start = Instant::now();
            while !std::fs::read_to_string(&pid_file).is_ok_and(|p| p.ends_with('\n')) {
                assert!(start.elapsed() < Duration::from_secs(10), "the script did not start");
                std::thread::sleep(POLL);
            }
            let start = Instant::now();
            assert!(cancel(key));
            let err = running.join().unwrap();
            (start.elapsed(), err)
        });
        assert_eq!(err, t!("git.command.error.cancelled"));
        // A command that would follow in the same action does not start.
        assert!(job.output(Command::new("true")).is_err());
        drop(job);
        assert!(!cancel(key));
        (took, std::fs::read_to_string(&pid_file).unwrap().trim().to_string())
    }

    #[cfg(unix)]
    #[test]
    fn cancel_ends_the_command_and_its_children() {
        let (took, child) = cancel_script("test:term", "sleep 60 & echo $! > \"$1\"; wait");
        assert!(took < Duration::from_secs(2), "{took:?}");
        std::thread::sleep(Duration::from_millis(200));
        assert!(!alive(&child));
    }

    #[cfg(unix)]
    #[test]
    fn a_command_that_ignores_the_request_is_killed() {
        let (took, child) = cancel_script("test:kill", "trap '' TERM; sleep 60 & echo $! > \"$1\"; while :; do sleep 1; done");
        assert!(took >= GRACE && took < GRACE + Duration::from_secs(3), "{took:?}");
        std::thread::sleep(Duration::from_millis(200));
        assert!(!alive(&child));
    }

    #[test]
    fn output_larger_than_a_pipe_is_read_whole() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "head -c 300000 /dev/zero; head -c 300000 /dev/zero >&2"]);
        let out = Job::background().output(cmd).unwrap();
        assert_eq!((out.stdout.len(), out.stderr.len()), (300_000, 300_000));
    }

    #[test]
    fn an_older_job_leaves_a_newer_one_registered() {
        let old = Job::start("test:same");
        let new = Job::start("test:same");
        drop(old);
        assert!(cancel("test:same") && new.cancelled());
    }
}
