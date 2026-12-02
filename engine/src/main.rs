//! One JSON request on stdin, one JSON result on stdout. No network, no file access.

use std::io::{Read, Write};

/// Requests are small; anything larger is refused before parsing.
const MAX_REQUEST_BYTES: u64 = 64 * 1024;

fn main() {
    let mut input = String::new();
    let read = std::io::stdin()
        .take(MAX_REQUEST_BYTES + 1)
        .read_to_string(&mut input);
    let (code, output) = match read {
        Err(_) => (
            2,
            axiomrivet_engine::error_json("request is not UTF-8 text"),
        ),
        Ok(n) if n as u64 > MAX_REQUEST_BYTES => {
            (2, axiomrivet_engine::error_json("request too large"))
        }
        Ok(_) => match axiomrivet_engine::run_json(&input) {
            Ok(result) => (0, result),
            Err(message) => (2, axiomrivet_engine::error_json(&message)),
        },
    };
    let mut stdout = std::io::stdout().lock();
    let _ = writeln!(stdout, "{output}");
    std::process::exit(code);
}
