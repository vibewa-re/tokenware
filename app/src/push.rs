//! Reads usage from the bundled toktrack and sends it. Does the same as push.mjs.

use std::{env, process::Command, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// toktrack's output, keeping only what's sent.
#[derive(Serialize, Deserialize)]
struct Day {
    date: String,
    models: Map<String, Value>,
}

const FIELDS: [&str; 7] = [
    "count",
    "input_tokens",
    "output_tokens",
    "reasoning_tokens",
    "cache_read_tokens",
    "cache_creation_tokens",
    "cost_usd",
];

/// Pushes this machine's whole history and returns how many days that was.
pub fn push(endpoint: &str, token: &str, device: &str) -> Result<u64, String> {
    let days = read_usage()?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        // Following one would turn the push into a GET.
        .max_redirects(0)
        .build()
        .into();
    let mut response = agent
        .post(format!("{endpoint}/api/usage"))
        .header("Authorization", format!("Bearer {token}"))
        .send_json(json!({ "device": device, "days": days }))
        .map_err(|error| match error {
            ureq::Error::Io(error) => format!("Can't reach {endpoint}: {}", error.kind()),
            error => format!("Can't reach {endpoint}: {error}"),
        })?;

    let status = response.status();
    let body: Option<Value> = response.body_mut().read_json().ok();
    let field = |name| body.as_ref().and_then(|body| body.get(name));
    if status == 401 {
        return Err("The endpoint doesn't recognise that token".into());
    }
    if let Some(days) = field("days").and_then(Value::as_u64) {
        return Ok(days);
    }
    match field("error").and_then(Value::as_str) {
        Some(error) => Err(format!("The endpoint answered: {error}")),
        None => Err(format!(
            "{endpoint} isn't a Tokenware server (status {})",
            status.as_u16()
        )),
    }
}

/// Local usage only: machines toktrack reads over SSH push their own.
fn read_usage() -> Result<Vec<Day>, String> {
    let toktrack = env::current_exe()
        .map_err(|error| error.to_string())?
        .with_file_name(format!("tokenware-toktrack{}", env::consts::EXE_SUFFIX));
    let mut command = Command::new(toktrack);
    command.args(["daily", "--json", "--local-only"]);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::os::windows::process::CommandExt::creation_flags(&mut command, CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("Can't run toktrack: {error}"))?;
    if !output.status.success() {
        let log = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "toktrack failed: {}",
            log.trim().lines().last().unwrap_or("no reason given")
        ));
    }
    let mut days: Vec<Day> = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("Can't read toktrack's output: {error}"))?;
    for usage in days.iter_mut().flat_map(|day| day.models.values_mut()) {
        if let Value::Object(usage) = usage {
            usage.retain(|field, _| FIELDS.contains(&field.as_str()));
        }
    }
    Ok(days)
}
