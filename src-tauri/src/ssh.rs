//! SSH key generation and public key lookup for Preferences > SSH.

use crate::git::{GitError, GitResult};
use crate::t;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// One key pair found on disk (Preferences > SSH).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SshKey {
    pub private_path: String,
    pub public_path: String,
    /// Contents of the `.pub` file; safe to show and copy.
    pub public_key: String,
    /// Named by an `IdentityFile` line in `~/.ssh/config`.
    pub in_config: bool,
}

/// `IdentityFile` paths from an ssh config, with `~` expanded against `home`.
fn identity_files(config: &str, home: &Path) -> Vec<PathBuf> {
    config
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            let (key, value) = line.split_once(|c: char| c.is_whitespace() || c == '=')?;
            if !key.eq_ignore_ascii_case("IdentityFile") {
                return None;
            }
            let value = value.trim_start_matches(|c: char| c.is_whitespace() || c == '=').trim().trim_matches('"');
            Some(match value.strip_prefix("~/") {
                Some(rest) => home.join(rest),
                None => PathBuf::from(value),
            })
        })
        .collect()
}

/// Key pairs in `<home>/.ssh` plus those named in its config. Only pairs with a readable `.pub` are listed.
pub fn list_keys(home: &Path) -> Vec<SshKey> {
    let dir = home.join(".ssh");
    let configured = fs::read_to_string(dir.join("config")).map(|c| identity_files(&c, home)).unwrap_or_default();
    let mut privates: Vec<PathBuf> = fs::read_dir(&dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.extension().is_some_and(|x| x == "pub"))
                .map(|p| p.with_extension(""))
                .collect()
        })
        .unwrap_or_default();
    privates.extend(configured.iter().cloned());
    privates.sort();
    privates.dedup();
    privates
        .into_iter()
        .filter(|p| p.is_file())
        .filter_map(|p| {
            let public_key = read_public_key(&p).ok()?;
            Some(SshKey {
                in_config: configured.contains(&p),
                public_path: public_path(&p).display().to_string(),
                private_path: p.display().to_string(),
                public_key,
            })
        })
        .collect()
}

fn public_path(private: &Path) -> std::path::PathBuf {
    let mut p = private.as_os_str().to_owned();
    p.push(".pub");
    p.into()
}

/// Contents of `<private>.pub`.
pub fn read_public_key(private: &Path) -> GitResult<String> {
    let pubkey = public_path(private);
    fs::read_to_string(&pubkey)
        .map(|s| s.trim().to_string())
        .map_err(|_| GitError(t!("ssh.publicKey.error.notFound", path = pubkey.display())))
}

/// A private folder holding the script `ssh-keygen` runs to ask for the passphrase. The script
/// prints an environment variable, so the passphrase is neither on disk nor in an argument list.
/// The folder is removed on drop, also when generating fails.
#[cfg(unix)]
struct Askpass(PathBuf);

#[cfg(unix)]
impl Askpass {
    const VAR: &'static str = "GITCRAB_PASSPHRASE";

    fn create() -> std::io::Result<Self> {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!("gitcrab-askpass-{}-{nanos}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        // Fails when the name is taken, so a folder prepared by someone else is never used.
        fs::DirBuilder::new().mode(0o700).create(&dir)?;
        let askpass = Askpass(dir);
        let mut script = fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(askpass.script())?;
        std::io::Write::write_all(&mut script, format!("#!/bin/sh\nprintf '%s\\n' \"${}\"\n", Self::VAR).as_bytes())?;
        Ok(askpass)
    }

    fn script(&self) -> PathBuf {
        self.0.join("askpass")
    }
}

#[cfg(unix)]
impl Drop for Askpass {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Runs `ssh-keygen` and returns the new public key. Never overwrites existing files.
pub fn generate(private: &Path, kind: &str, comment: &str, passphrase: &str) -> GitResult<String> {
    let kind_args: &[&str] = match kind {
        "ed25519" => &["-t", "ed25519"],
        "rsa" => &["-t", "rsa", "-b", "4096"],
        other => return Err(GitError(t!("ssh.key.error.unsupportedType", kind = other))),
    };
    if private.exists() || public_path(private).exists() {
        return Err(GitError(t!("ssh.key.error.exists", path = private.display())));
    }
    if let Some(dir) = private.parent() {
        fs::create_dir_all(dir).map_err(|e| GitError(t!("ssh.folder.error.create", error = e)))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if dir.file_name().is_some_and(|n| n == ".ssh") {
                let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
            }
        }
    }
    let mut cmd = crate::shell_env::command("ssh-keygen");
    cmd.args(kind_args).args(["-q", "-C", comment, "-f"]).arg(private).stdin(std::process::Stdio::null());
    // Lives until ssh-keygen is done.
    #[cfg(unix)]
    let _askpass = if passphrase.is_empty() {
        cmd.args(["-N", ""]);
        None
    } else {
        // ssh-keygen keeps only the first line of the answer: the key would get another passphrase.
        if passphrase.contains(['\n', '\r', '\0']) {
            return Err(GitError(t!("ssh.passphrase.error.multiline")));
        }
        let askpass = Askpass::create().map_err(|e| GitError(t!("ssh.keygen.error.spawn", error = e)))?;
        cmd.env("SSH_ASKPASS", askpass.script())
            .env("SSH_ASKPASS_REQUIRE", "force")
            // OpenSSH before 8.4 has no SSH_ASKPASS_REQUIRE and asks only when DISPLAY is set.
            .env("DISPLAY", ":0")
            .env(Askpass::VAR, passphrase);
        Some(askpass)
    };
    // The helper is a shell script; the app is not shipped for other platforms yet.
    #[cfg(not(unix))]
    cmd.args(["-N", passphrase]);
    let out = cmd.output().map_err(|e| GitError(t!("ssh.keygen.error.spawn", error = e)))?;
    if !out.status.success() {
        return Err(GitError(String::from_utf8_lossy(&out.stderr).trim().to_string()));
    }
    read_public_key(private)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_ed25519_key_and_refuses_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let key = dir.path().join(".ssh/id_test");
        let pubkey = generate(&key, "ed25519", "me@example.com", "").unwrap();
        assert!(pubkey.starts_with("ssh-ed25519 "));
        assert!(pubkey.ends_with("me@example.com"));
        assert_eq!(read_public_key(&key).unwrap(), pubkey);
        assert!(generate(&key, "ed25519", "x", "").unwrap_err().0.contains("이미"));
        assert!(generate(&dir.path().join("k2"), "dsa", "x", "").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn passphrase_protects_the_key_exactly_as_typed() {
        let dir = tempfile::tempdir().unwrap();
        let opens = |key: &Path, passphrase: &str| {
            let out = std::process::Command::new("ssh-keygen").args(["-y", "-P", passphrase, "-f"]).arg(key).stdin(std::process::Stdio::null()).output().unwrap();
            out.status.success()
        };
        for (i, passphrase) in ["correct horse", " -N $HOME `id` \"q\" 'q' \\n %s ", "비밀 문구"].iter().enumerate() {
            let key = dir.path().join(format!("k{i}"));
            generate(&key, "ed25519", "me", passphrase).unwrap();
            assert!(opens(&key, passphrase), "{passphrase}");
            assert!(!opens(&key, "wrong"));
            assert!(!opens(&key, ""));
        }
        let plain = dir.path().join("plain");
        generate(&plain, "ed25519", "me", "").unwrap();
        assert!(opens(&plain, ""));
        assert!(generate(&dir.path().join("multi"), "ed25519", "me", "one\ntwo").is_err());
        assert!(!dir.path().join("multi").exists());
    }

    #[cfg(unix)]
    #[test]
    fn askpass_folder_is_private_and_removed_on_drop() {
        use std::os::unix::fs::PermissionsExt;
        let askpass = Askpass::create().unwrap();
        let (dir, script) = (askpass.0.clone(), askpass.script());
        for p in [&dir, &script] {
            assert_eq!(fs::metadata(p).unwrap().permissions().mode() & 0o777, 0o700);
        }
        drop(askpass);
        assert!(!dir.exists());
    }

    #[test]
    fn lists_key_pairs_and_marks_configured_ones() {
        let home = tempfile::tempdir().unwrap();
        let ssh = home.path().join(".ssh");
        fs::create_dir_all(&ssh).unwrap();
        for name in ["id_work", "id_home"] {
            fs::write(ssh.join(name), "private").unwrap();
            fs::write(ssh.join(format!("{name}.pub")), format!("ssh-ed25519 AAAA {name}\n")).unwrap();
        }
        // A .pub without its private half and a config-only key without a .pub are both skipped.
        fs::write(ssh.join("orphan.pub"), "ssh-ed25519 AAAA orphan").unwrap();
        fs::write(ssh.join("config"), "Host github.com\n  IdentityFile ~/.ssh/id_work\n  identityfile=~/.ssh/missing\n").unwrap();

        let keys = list_keys(home.path());
        let names: Vec<_> = keys.iter().map(|k| (k.private_path.rsplit('/').next().unwrap(), k.in_config)).collect();
        assert_eq!(names, [("id_home", false), ("id_work", true)]);
        assert_eq!(keys[1].public_key, "ssh-ed25519 AAAA id_work");
        assert!(keys[1].public_path.ends_with("/.ssh/id_work.pub"));
    }
}
