//! Reading file contents at a revision (used for image previews).

use std::path::Path;

use base64::Engine;
use serde::Serialize;

use super::runner::{Git, RunOptions};
use super::validate;
use crate::error::{AppError, AppResult};

/// Images larger than this are not previewed.
const MAX_PREVIEW_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlobPreview {
    pub mime: String,
    pub size: u64,
    /// Base64 data, or `None` when the file is too large or missing.
    pub data: Option<String>,
}

pub fn image_mime(path: &str) -> Option<&'static str> {
    let ext = path.rsplit('.').next()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return None,
    })
}

/// `source` is `worktree`, `index`, or a revision.
pub async fn preview(git: &Git, repo: &Path, source: &str, path: &str) -> AppResult<BlobPreview> {
    validate::relative_path(path)?;
    let mime = image_mime(path).ok_or_else(|| AppError::invalid("Preview is only available for images."))?;
    let bytes = match source {
        "worktree" => {
            let p = repo.join(path);
            let meta = match std::fs::metadata(&p) {
                Ok(m) => m,
                Err(_) => return Ok(BlobPreview { mime: mime.into(), size: 0, data: None }),
            };
            if meta.len() > MAX_PREVIEW_BYTES {
                return Ok(BlobPreview { mime: mime.into(), size: meta.len(), data: None });
            }
            std::fs::read(p)?
        }
        other => {
            let spec = if other == "index" {
                format!(":{path}")
            } else {
                validate::revision(other)?;
                format!("{other}:{path}")
            };
            let size_out =
                git.run_with(repo, &["cat-file", "-s", &spec], RunOptions { ok_codes: vec![128], ..Default::default() }).await?;
            if size_out.code != 0 {
                return Ok(BlobPreview { mime: mime.into(), size: 0, data: None });
            }
            let size: u64 = size_out.stdout_str().trim().parse().unwrap_or(0);
            if size > MAX_PREVIEW_BYTES {
                return Ok(BlobPreview { mime: mime.into(), size, data: None });
            }
            git.run(repo, &["cat-file", "blob", &spec]).await?.stdout
        }
    };
    Ok(BlobPreview {
        mime: mime.into(),
        size: bytes.len() as u64,
        data: Some(base64::engine::general_purpose::STANDARD.encode(&bytes)),
    })
}
