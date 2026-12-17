//! Test bridge: reads `{"id","method","args"}` lines on stdin, calls git_rpc, and writes
//! `{"id","ok"}` or `{"id","err"}` lines. tests/rust/git.ts drives it.

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

#[tokio::main]
async fn main() {
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    tokio::spawn(async move {
        let mut out = tokio::io::stdout();
        while let Some(line) = rx.recv().await {
            let _ = out.write_all(line.as_bytes()).await;
            let _ = out.write_all(b"\n").await;
            let _ = out.flush().await;
        }
    });
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(req) = serde_json::from_str::<Value>(&line) else { continue };
        // test-only: environment the TS side changed since this process started
        if let Some(env) = req["env"].as_object() {
            for (k, v) in env {
                match v.as_str() {
                    Some(v) => std::env::set_var(k, v),
                    None => std::env::remove_var(k),
                }
            }
        }
        let tx = tx.clone();
        tokio::spawn(async move {
            let id = req["id"].clone();
            let method = req["method"].as_str().unwrap_or("").to_string();
            let args = req["args"].as_array().cloned().unwrap_or_default();
            let reply = match squidgit_lib::git_rpc::call(&method, &args).await {
                Some(Ok(v)) => json!({ "id": id, "ok": v }),
                Some(Err(e)) => json!({ "id": id, "err": e }),
                None => json!({ "id": id, "err": format!("unknown method {method}") }),
            };
            let _ = tx.send(reply.to_string());
        });
    }
}
