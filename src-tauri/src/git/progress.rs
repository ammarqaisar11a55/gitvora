//! Parsing of git's `--progress` output into an overall percentage.
//!
//! Git reports progress per phase ("Receiving objects:  42% (420/1000)") on
//! stderr, overwriting lines with carriage returns. We map each known phase to
//! a slice of the overall 0–100 range so the UI can show one progress bar.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressKind {
    Clone,
    Fetch,
    Pull,
    Push,
    Generic,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub op_id: String,
    /// Overall progress, 0–100. `None` while indeterminate.
    pub percent: Option<u8>,
    /// Human-readable description of the current phase.
    pub text: String,
}

/// A parsed progress line: `title` and the percentage within that phase.
#[derive(Debug, Clone, PartialEq)]
pub struct PhaseProgress {
    pub title: String,
    pub percent: Option<u8>,
}

/// Parse one stderr segment such as `remote: Counting objects:  50% (5/10)`.
pub fn parse_progress_line(line: &str) -> Option<PhaseProgress> {
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    let body = line.strip_prefix("remote:").map(str::trim).unwrap_or(line);
    let colon = body.find(':')?;
    let title = body[..colon].trim();
    if title.is_empty() || title.len() > 60 {
        return None;
    }
    let rest = &body[colon + 1..];
    let percent = rest.find('%').and_then(|pct_idx| {
        let digits: String =
            rest[..pct_idx].chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
        digits.parse::<u16>().ok().map(|v| v.min(100) as u8)
    });
    Some(PhaseProgress { title: title.to_string(), percent })
}

fn phase_range(kind: ProgressKind, title: &str) -> Option<(f32, f32)> {
    let t = title.to_ascii_lowercase();
    match kind {
        ProgressKind::Push => {
            if t.starts_with("enumerating objects") {
                Some((0.0, 5.0))
            } else if t.starts_with("counting objects") {
                Some((5.0, 10.0))
            } else if t.starts_with("delta compression") || t.starts_with("compressing objects") {
                Some((10.0, 30.0))
            } else if t.starts_with("writing objects") {
                Some((30.0, 90.0))
            } else if t.starts_with("resolving deltas") {
                Some((90.0, 100.0))
            } else {
                None
            }
        }
        _ => {
            if t.starts_with("enumerating objects") {
                Some((0.0, 2.0))
            } else if t.starts_with("counting objects") {
                Some((2.0, 5.0))
            } else if t.starts_with("compressing objects") {
                Some((5.0, 10.0))
            } else if t.starts_with("receiving objects") {
                Some((10.0, 75.0))
            } else if t.starts_with("resolving deltas") {
                Some((75.0, 90.0))
            } else if t.starts_with("updating files") || t.starts_with("checking out files") || t.starts_with("filtering content")
            {
                Some((90.0, 100.0))
            } else {
                None
            }
        }
    }
}

/// Tracks overall progress for a single git operation.
pub struct ProgressTracker {
    kind: ProgressKind,
    op_id: String,
    last_percent: Option<u8>,
}

impl ProgressTracker {
    pub fn new(kind: ProgressKind, op_id: impl Into<String>) -> Self {
        Self { kind, op_id: op_id.into(), last_percent: None }
    }

    /// Feed one stderr segment. Returns an event if it carries progress info.
    pub fn update(&mut self, line: &str) -> Option<ProgressEvent> {
        let parsed = parse_progress_line(line)?;
        if parsed.percent.is_none() && phase_range(self.kind, &parsed.title).is_none() {
            return None;
        }
        let text = match parsed.percent {
            Some(p) => format!("{} {}%", parsed.title, p),
            None => parsed.title.clone(),
        };
        let overall = match (phase_range(self.kind, &parsed.title), parsed.percent) {
            (Some((start, end)), Some(p)) => Some((start + (end - start) * (p as f32 / 100.0)).round().clamp(0.0, 100.0) as u8),
            (Some((start, _)), None) => Some(start as u8),
            _ => self.last_percent,
        };
        // Never move the bar backwards; git restarts sub-phases (e.g. submodules).
        let overall = match (overall, self.last_percent) {
            (Some(n), Some(prev)) if n < prev => Some(prev),
            (n, _) => n,
        };
        self.last_percent = overall;
        Some(ProgressEvent { op_id: self.op_id.clone(), percent: overall, text })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_receiving_objects() {
        let p = parse_progress_line("Receiving objects:  45% (450/1000), 1.20 MiB | 2.00 MiB/s").unwrap();
        assert_eq!(p.title, "Receiving objects");
        assert_eq!(p.percent, Some(45));
    }

    #[test]
    fn parses_remote_prefixed_lines() {
        let p = parse_progress_line("remote: Counting objects: 100% (10/10), done.").unwrap();
        assert_eq!(p.title, "Counting objects");
        assert_eq!(p.percent, Some(100));
    }

    #[test]
    fn lines_without_percent() {
        let p = parse_progress_line("remote: Enumerating objects: 12, done.").unwrap();
        assert_eq!(p.title, "Enumerating objects");
        assert_eq!(p.percent, None);
        assert!(parse_progress_line("Cloning into 'repo'...").is_none());
    }

    #[test]
    fn tracker_maps_phases_monotonically() {
        let mut t = ProgressTracker::new(ProgressKind::Clone, "op");
        assert_eq!(t.update("Receiving objects:  50% (1/2)").unwrap().percent, Some(43));
        assert_eq!(t.update("Resolving deltas: 100% (2/2)").unwrap().percent, Some(90));
        // A later phase reporting less should not move the bar backwards.
        assert_eq!(t.update("Receiving objects:  10% (1/10)").unwrap().percent, Some(90));
    }

    #[test]
    fn push_phases() {
        let mut t = ProgressTracker::new(ProgressKind::Push, "op");
        assert_eq!(t.update("Writing objects: 100% (3/3), 300 bytes").unwrap().percent, Some(90));
    }
}
