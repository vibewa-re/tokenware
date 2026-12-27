//! Settings, in the file push.mjs uses. Sharing it matters for `device`: usage is
//! stored per device, so a second id would count this machine twice.

use std::{
    fs,
    io::ErrorKind,
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

use serde::{Deserialize, Serialize};
use url::{Host, Url};

#[derive(Default, Serialize, Deserialize)]
pub struct Config {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// Whether the tray icon is a plain T. Only the app uses this.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub monochrome: bool,
}

fn path() -> Result<PathBuf, String> {
    let home = std::env::home_dir().ok_or("Can't find your home folder")?;
    Ok(home.join(".config").join("tokenware.json"))
}

impl Config {
    /// An unreadable file is an error, not a fresh start, because that would make a new device id.
    pub fn load() -> Result<Self, String> {
        let path = path()?;
        let error =
            |error: &dyn std::fmt::Display| format!("Can't read {}: {error}", path.display());
        match fs::read(&path) {
            Ok(text) => serde_json::from_slice(&text).map_err(|e| error(&e)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(error(&e)),
        }
    }

    /// Changes the saved settings, one change at a time, and returns them.
    pub fn update(change: impl FnOnce(&mut Self)) -> Result<Self, String> {
        static ONE: Mutex<()> = Mutex::new(());
        let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
        let mut config = Self::load()?;
        change(&mut config);
        config.save()?;
        Ok(config)
    }

    fn save(&self) -> Result<(), String> {
        let path = path()?;
        let write = || {
            fs::create_dir_all(path.parent().unwrap())?;
            let mut options = fs::OpenOptions::new();
            options.write(true).create(true).truncate(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            serde_json::to_writer_pretty(options.open(&path)?, self).map_err(std::io::Error::from)
        };
        write().map_err(|error| format!("Can't write {}: {error}", path.display()))
    }
}

/// Checks a typed endpoint and returns it without a trailing slash.
pub fn parse_endpoint(text: &str) -> Result<String, String> {
    let text = text.trim();
    let text = if text.contains("://") {
        text.to_owned()
    } else {
        format!("https://{text}")
    };
    let mut url = Url::parse(&text).map_err(|_| "Enter the endpoint as a web address")?;
    let local = match url.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    };
    // The token goes with every push, so it must not cross a network unencrypted.
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("The endpoint must start with https://".into());
    }
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

#[cfg(test)]
mod tests {
    use super::{Config, parse_endpoint};

    #[test]
    fn accepts_and_tidies_endpoints() {
        for (typed, endpoint) in [
            ("https://tokens.example.com", "https://tokens.example.com"),
            (" tokens.example.com/ ", "https://tokens.example.com"),
            (
                "https://example.com/tokens/?range=7d#top",
                "https://example.com/tokens",
            ),
            ("http://localhost:8787", "http://localhost:8787"),
            ("http://127.0.0.1:8787/", "http://127.0.0.1:8787"),
            ("http://[::1]:8787", "http://[::1]:8787"),
        ] {
            assert_eq!(parse_endpoint(typed).as_deref(), Ok(endpoint), "{typed}");
        }
    }

    #[test]
    fn refuses_endpoints_that_would_expose_the_token() {
        for typed in [
            "",
            "http://tokens.example.com",
            "http://localhost.example.com",
            "ftp://example.com",
            "not a url",
        ] {
            assert!(parse_endpoint(typed).is_err(), "{typed}");
        }
    }

    #[test]
    fn reads_files_without_a_monochrome_setting_and_leaves_it_out_when_off() {
        let file = r#"{"url":"https://tokens.example.com","device":"1"}"#;
        let mut config: Config = serde_json::from_str(file).unwrap();
        assert!(!config.monochrome);
        assert_eq!(serde_json::to_string(&config).unwrap(), file);

        config.monochrome = true;
        let saved = serde_json::to_string(&config).unwrap();
        assert!(serde_json::from_str::<Config>(&saved).unwrap().monochrome);
    }
}
