//! Git integration built on the official git CLI.
//!
//! Each submodule wraps a family of git commands and parses their
//! machine-readable output into serializable structures for the frontend.

pub mod blob;
pub mod branch;
pub mod config;
pub mod diff;
pub mod log;
pub mod ops;
pub mod patch;
pub mod progress;
pub mod rebase;
pub mod remote;
pub mod repo;
pub mod runner;
pub mod stash;
pub mod status;
pub mod tag;
pub mod templates;
pub mod validate;
pub mod worktree;

pub use runner::{Git, Operations, RunOptions};
