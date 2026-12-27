//! Gives the Windows exe its icon, version and manifest.

use std::{env, path::Path};

use rune_update::win_install::resources::{Resources, embed};

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let version = env::var("CARGO_PKG_VERSION").unwrap();
    let resources = Resources::new(
        Path::new("icons/icon.ico"),
        Path::new("app.manifest"),
        "tokenware.exe",
        &version,
    )
    .names("Tokenware", "Tokenware", "Tokenware");
    embed(&resources).unwrap();
}
