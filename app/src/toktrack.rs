//! Downloads toktrack from its GitHub releases and keeps it up to date.

use std::{
    env, fs,
    path::PathBuf,
    time::{Duration, Instant},
};

use serde::Deserialize;
use sha2::{Digest, Sha256};

const RELEASES: &str = "https://api.github.com/repos/mag123c/toktrack/releases?per_page=20";
/// The major version push.mjs asks for too. A new one could change the output.
const MAJOR: &str = "v2.";
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
const SIZE_LIMIT: u64 = 100 * 1024 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
}

/// Where the system keeps an app's local data.
pub fn folder(id: &str) -> PathBuf {
    // Without a home folder the settings can't be read either, so nothing is pushed.
    let home = env::home_dir().unwrap_or_default();
    let data = if cfg!(windows) {
        home.join("AppData/Local")
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        home.join(".local/share")
    };
    data.join(id)
}

pub struct Toktrack {
    folder: PathBuf,
    releases: &'static str,
    checked: Option<Instant>,
}

impl Toktrack {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            releases: RELEASES,
            checked: None,
        }
    }

    /// Where toktrack is, after updating it if that's due. A failed update is only
    /// an error when there's no earlier download to use.
    pub fn path(&mut self) -> Result<PathBuf, String> {
        let path = self
            .folder
            .join(format!("toktrack{}", env::consts::EXE_SUFFIX));
        let fresh = self.checked.is_some_and(|at| at.elapsed() < CHECK_EVERY);
        if fresh && path.exists() {
            return Ok(path);
        }
        match self.update(&path) {
            Ok(()) => self.checked = Some(Instant::now()),
            Err(error) if !path.exists() => {
                return Err(format!("Can't download toktrack: {error}"));
            }
            Err(_) => {}
        }
        Ok(path)
    }

    fn update(&self, path: &PathBuf) -> Result<(), String> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(5 * 60)))
            .build()
            .into();
        let get = |url: &str| agent.get(url).call().map_err(|error| error.to_string());

        let releases: Vec<Release> = get(self.releases)?
            .body_mut()
            .read_json()
            .map_err(|error| error.to_string())?;
        let release = releases
            .into_iter()
            .find(|release| !release.prerelease && release.tag_name.starts_with(MAJOR))
            .ok_or("there's no release this app can use")?;
        let name = asset_name();
        let asset = release
            .assets
            .into_iter()
            .find(|asset| asset.name == name)
            .ok_or_else(|| format!("{} has no {name}", release.tag_name))?;
        let digest = asset
            .digest
            .ok_or_else(|| format!("{name} has no checksum"))?;

        if fs::read(path).is_ok_and(|data| sha256(&data) == digest) {
            return Ok(());
        }
        let data = get(&asset.browser_download_url)?
            .body_mut()
            .with_config()
            .limit(SIZE_LIMIT)
            .read_to_vec()
            .map_err(|error| error.to_string())?;
        if sha256(&data) != digest {
            return Err(format!("{name} doesn't match its checksum"));
        }

        // Renamed into place, so a half-written file never gets run.
        let part = path.with_extension("part");
        let write = || {
            fs::create_dir_all(&self.folder)?;
            fs::write(&part, &data)?;
            #[cfg(unix)]
            fs::set_permissions(&part, std::os::unix::fs::PermissionsExt::from_mode(0o755))?;
            fs::rename(&part, path)
        };
        write().map_err(|error: std::io::Error| error.to_string())
    }
}

/// This platform's file in a release, like `toktrack-darwin-arm64`.
fn asset_name() -> String {
    let os = match env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        os => os,
    };
    let arch = match env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        arch => arch,
    };
    format!("toktrack-{os}-{arch}{}", env::consts::EXE_SUFFIX)
}

/// In the form GitHub gives digests.
fn sha256(data: &[u8]) -> String {
    let hex: String = Sha256::digest(data)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("sha256:{hex}")
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    fn folder() -> PathBuf {
        env::temp_dir().join(format!("tokenware-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn keeps_the_earlier_download_when_offline() {
        let mut toktrack = Toktrack {
            releases: "http://127.0.0.1:1",
            ..Toktrack::new(folder())
        };
        assert!(toktrack.path().is_err());

        fs::create_dir_all(&toktrack.folder).unwrap();
        let file = toktrack
            .folder
            .join(format!("toktrack{}", env::consts::EXE_SUFFIX));
        fs::write(&file, "earlier").unwrap();
        assert_eq!(toktrack.path(), Ok(file.clone()));
        assert_eq!(fs::read(&file).unwrap(), b"earlier");
        // Still due, so the next push tries again.
        assert!(toktrack.checked.is_none());
        fs::remove_dir_all(&toktrack.folder).unwrap();
    }

    #[test]
    #[ignore = "downloads toktrack from GitHub"]
    fn downloads_and_replaces_toktrack() {
        let mut toktrack = Toktrack::new(folder());
        let path = toktrack.path().unwrap();
        let version = Command::new(&path).arg("--version").output().unwrap();
        assert!(String::from_utf8_lossy(&version.stdout).contains("toktrack 2."));
        let latest = fs::read(&path).unwrap();

        // Left alone until a check is due, then replaced.
        fs::write(&path, "outdated").unwrap();
        toktrack.path().unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"outdated");
        toktrack.checked = None;
        toktrack.path().unwrap();
        assert!(fs::read(&path).unwrap() == latest);
        fs::remove_dir_all(&toktrack.folder).unwrap();
    }
}
