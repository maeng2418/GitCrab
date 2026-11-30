//! SSH key generation and public key lookup for Preferences > SSH.

use crate::git::{GitError, GitResult};
use std::fs;
use std::path::Path;
use std::process::Command;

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
        .map_err(|_| GitError(format!("공개키 파일을 찾을 수 없습니다: {}", pubkey.display())))
}

/// Runs `ssh-keygen` and returns the new public key. Never overwrites existing files.
pub fn generate(private: &Path, kind: &str, comment: &str, passphrase: &str) -> GitResult<String> {
    let kind_args: &[&str] = match kind {
        "ed25519" => &["-t", "ed25519"],
        "rsa" => &["-t", "rsa", "-b", "4096"],
        other => return Err(GitError(format!("지원하지 않는 키 종류입니다: {other}"))),
    };
    if private.exists() || public_path(private).exists() {
        return Err(GitError(format!("이미 같은 이름의 키가 있습니다: {}", private.display())));
    }
    if let Some(dir) = private.parent() {
        fs::create_dir_all(dir).map_err(|e| GitError(format!("폴더를 만들 수 없습니다: {e}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if dir.file_name().is_some_and(|n| n == ".ssh") {
                let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
            }
        }
    }
    let out = Command::new("ssh-keygen")
        .args(kind_args)
        .args(["-q", "-C", comment, "-N", passphrase, "-f"])
        .arg(private)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| GitError(format!("ssh-keygen을 실행할 수 없습니다: {e}")))?;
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
}
