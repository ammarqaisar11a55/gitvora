//! End-to-end tests of the git service layer against temporary repositories.
//! A local bare repository stands in for the remote, so no network is needed.

use std::path::{Path, PathBuf};
use std::sync::Once;

use gitvora_lib::error::ErrorKind;
use gitvora_lib::git::diff::{self, DiffFileStatus, DiffLineKind, DiffOptions, WorkingSide};
use gitvora_lib::git::ops::{self, CommitRequest, DiscardItem};
use gitvora_lib::git::remote::{self, ForceMode, PullStrategy};
use gitvora_lib::git::repo::{self, OperationKind};
use gitvora_lib::git::status::{self, ChangeKind};
use gitvora_lib::git::{branch, log, stash, tag, worktree, Git, RunOptions};
use tempfile::TempDir;

static INIT: Once = Once::new();

/// Isolate tests from the developer's own git configuration.
fn setup() -> Git {
    INIT.call_once(|| {
        let dir = std::env::temp_dir().join("gitvora-test-home");
        std::fs::create_dir_all(&dir).unwrap();
        let cfg = dir.join("gitconfig");
        std::fs::write(
            &cfg,
            "[user]\n\tname = Test User\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[advice]\n\tdetachedHead = false\n",
        )
        .unwrap();
        std::env::set_var("GIT_CONFIG_GLOBAL", &cfg);
        std::env::set_var("GIT_CONFIG_NOSYSTEM", "1");
        std::env::remove_var("SNAP_REAL_HOME");
    });
    Git::discover().expect("git must be installed to run integration tests")
}

fn write(dir: &Path, name: &str, content: &str) {
    let p = dir.join(name);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(p, content).unwrap();
}

async fn commit_all(git: &Git, dir: &Path, msg: &str) -> String {
    ops::stage_all(git, dir).await.unwrap();
    ops::commit(
        git,
        dir,
        &CommitRequest { summary: msg.into(), description: None, amend: false, allow_empty: false, no_verify: false },
    )
    .await
    .unwrap()
}

async fn new_repo(git: &Git) -> (TempDir, PathBuf) {
    let tmp = TempDir::new().unwrap();
    let dir = repo::create(
        git,
        repo::InitOptions {
            parent: tmp.path(),
            name: "project",
            default_branch: Some("main"),
            description: Some("A test project"),
            readme: true,
            gitignore: Some("Node"),
            license: Some("MIT"),
            author: Some("Test User"),
        },
    )
    .await
    .unwrap();
    (tmp, dir)
}

#[tokio::test]
async fn create_repository_with_starter_files() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    assert!(dir.join("README.md").exists());
    assert!(dir.join(".gitignore").exists());
    assert!(std::fs::read_to_string(dir.join("LICENSE")).unwrap().contains("MIT License"));
    let top = repo::discover(&git, &dir.join(".")).await.unwrap();
    assert_eq!(top.canonicalize().unwrap(), dir.canonicalize().unwrap());
    let commits = log::log(&git, &dir, None, 0, 10, None, None).await.unwrap();
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].summary, "Initial commit");
    let st = status::status(&git, &dir).await.unwrap();
    assert_eq!(st.branch.as_deref(), Some("main"));
    assert!(st.files.is_empty());
}

#[tokio::test]
async fn discover_rejects_non_repositories() {
    let git = setup();
    let tmp = TempDir::new().unwrap();
    let err = repo::discover(&git, tmp.path()).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::NotRepository);
}

#[tokio::test]
async fn detects_all_change_kinds_and_stages() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "keep.txt", "one\ntwo\nthree\n");
    write(&dir, "remove.txt", "bye\n");
    write(&dir, "move-me.txt", "some content that is long enough to be detected as a rename\n");
    commit_all(&git, &dir, "add files").await;

    write(&dir, "keep.txt", "one\n2\nthree\n");
    std::fs::remove_file(dir.join("remove.txt")).unwrap();
    std::fs::rename(dir.join("move-me.txt"), dir.join("moved.txt")).unwrap();
    write(&dir, "new dir/brand new.txt", "fresh\n");
    // Stage the rename so git can pair it up.
    ops::stage(&git, &dir, &["move-me.txt".into(), "moved.txt".into()]).await.unwrap();

    let st = status::status(&git, &dir).await.unwrap();
    let find = |p: &str| st.files.iter().find(|f| f.path == p).unwrap_or_else(|| panic!("missing {p}: {:?}", st.files));
    assert_eq!(find("keep.txt").kind, ChangeKind::Modified);
    assert!(find("keep.txt").unstaged && !find("keep.txt").staged);
    assert_eq!(find("remove.txt").kind, ChangeKind::Deleted);
    assert_eq!(find("new dir/brand new.txt").kind, ChangeKind::Untracked);
    let moved = find("moved.txt");
    assert_eq!(moved.kind, ChangeKind::Renamed);
    assert_eq!(moved.old_path.as_deref(), Some("move-me.txt"));
    assert!(moved.staged);

    // Stage then unstage a single file.
    ops::stage(&git, &dir, &["keep.txt".into()]).await.unwrap();
    let st = status::status(&git, &dir).await.unwrap();
    assert!(st.files.iter().find(|f| f.path == "keep.txt").unwrap().staged);
    ops::unstage(&git, &dir, &["keep.txt".into()]).await.unwrap();
    let st = status::status(&git, &dir).await.unwrap();
    assert!(!st.files.iter().find(|f| f.path == "keep.txt").unwrap().staged);

    ops::stage_all(&git, &dir).await.unwrap();
    assert!(status::status(&git, &dir).await.unwrap().files.iter().all(|f| f.staged && !f.unstaged));
    ops::unstage_all(&git, &dir).await.unwrap();
    assert!(status::status(&git, &dir).await.unwrap().files.iter().all(|f| !f.staged));
}

#[tokio::test]
async fn working_and_commit_diffs_are_accurate() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "a.txt", "alpha\nbeta\ngamma\n");
    commit_all(&git, &dir, "add a").await;
    write(&dir, "a.txt", "alpha\nBETA\ngamma\ndelta\n");

    let d = diff::working_file_diff(&git, &dir, "a.txt", None, WorkingSide::Unstaged, DiffOptions::default()).await.unwrap();
    assert_eq!((d.additions, d.deletions), (2, 1));
    let kinds: Vec<_> = d.hunks[0].lines.iter().map(|l| l.kind).collect();
    assert_eq!(
        kinds,
        vec![DiffLineKind::Context, DiffLineKind::Delete, DiffLineKind::Add, DiffLineKind::Context, DiffLineKind::Add]
    );
    assert_eq!(d.hunks[0].lines[4].new_line, Some(4));

    // Nothing staged yet.
    let staged = diff::working_file_diff(&git, &dir, "a.txt", None, WorkingSide::Staged, DiffOptions::default()).await.unwrap();
    assert!(staged.hunks.is_empty());

    write(&dir, "untracked.txt", "x\ny\n");
    let u =
        diff::working_file_diff(&git, &dir, "untracked.txt", None, WorkingSide::Untracked, DiffOptions::default()).await.unwrap();
    assert_eq!(u.status, DiffFileStatus::Added);
    assert_eq!(u.additions, 2);

    let sha = commit_all(&git, &dir, "change a").await;
    let files = log::commit_files(&git, &dir, &sha).await.unwrap();
    let a = files.iter().find(|f| f.path == "a.txt").unwrap();
    assert_eq!((a.additions, a.deletions), (Some(2), Some(1)));
    assert!(files.iter().any(|f| f.path == "untracked.txt" && f.status == "A"));
    let cd = diff::commit_file_diff(&git, &dir, &sha, "a.txt", None, DiffOptions::default()).await.unwrap();
    assert_eq!((cd.additions, cd.deletions), (2, 1));

    // Root commit diff works too.
    let commits = log::log(&git, &dir, None, 0, 10, None, None).await.unwrap();
    let root = commits.last().unwrap();
    let rd = diff::commit_file_diff(&git, &dir, &root.sha, "README.md", None, DiffOptions::default()).await.unwrap();
    assert_eq!(rd.status, DiffFileStatus::Added);
}

#[tokio::test]
async fn binary_files_are_flagged() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    std::fs::write(dir.join("img.bin"), [0u8, 159, 146, 150, 0, 1, 2]).unwrap();
    let d = diff::working_file_diff(&git, &dir, "img.bin", None, WorkingSide::Untracked, DiffOptions::default()).await.unwrap();
    assert!(d.binary);
}

#[tokio::test]
async fn commit_validation_amend_and_undo() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    let empty = ops::commit(
        &git,
        &dir,
        &CommitRequest { summary: "   ".into(), description: None, amend: false, allow_empty: false, no_verify: false },
    )
    .await;
    assert_eq!(empty.unwrap_err().kind, ErrorKind::InvalidInput);

    let nothing = ops::commit(
        &git,
        &dir,
        &CommitRequest { summary: "nothing".into(), description: None, amend: false, allow_empty: false, no_verify: false },
    )
    .await;
    assert_eq!(nothing.unwrap_err().kind, ErrorKind::NothingToCommit);

    write(&dir, "f.txt", "1\n");
    ops::stage_all(&git, &dir).await.unwrap();
    ops::commit(
        &git,
        &dir,
        &CommitRequest {
            summary: "Add f".into(),
            description: Some("Body text".into()),
            amend: false,
            allow_empty: false,
            no_verify: false,
        },
    )
    .await
    .unwrap();
    let c = &log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0];
    assert_eq!(c.summary, "Add f");
    assert_eq!(c.body, "Body text");

    ops::commit(
        &git,
        &dir,
        &CommitRequest { summary: "Add f (amended)".into(), description: None, amend: true, allow_empty: true, no_verify: false },
    )
    .await
    .unwrap();
    let commits = log::log(&git, &dir, None, 0, 10, None, None).await.unwrap();
    assert_eq!(commits.len(), 2);
    assert_eq!(commits[0].summary, "Add f (amended)");

    ops::undo_last_commit(&git, &dir).await.unwrap();
    let st = status::status(&git, &dir).await.unwrap();
    assert!(st.files.iter().any(|f| f.path == "f.txt" && f.staged));
    assert_eq!(log::log(&git, &dir, None, 0, 10, None, None).await.unwrap().len(), 1);
}

#[tokio::test]
async fn discard_restores_committed_state() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "tracked.txt", "original\n");
    commit_all(&git, &dir, "tracked").await;
    write(&dir, "tracked.txt", "changed\n");
    write(&dir, "new.txt", "new\n");
    write(&dir, "staged-new.txt", "staged\n");
    ops::stage(&git, &dir, &["staged-new.txt".into()]).await.unwrap();

    let items = vec![
        DiscardItem { path: "tracked.txt".into(), old_path: None, kind: "modified".into() },
        DiscardItem { path: "new.txt".into(), old_path: None, kind: "untracked".into() },
        DiscardItem { path: "staged-new.txt".into(), old_path: None, kind: "added".into() },
    ];
    ops::discard(&git, &dir, &items, true).await.unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("tracked.txt")).unwrap(), "original\n");
    assert!(!dir.join("new.txt").exists());
    assert!(!dir.join("staged-new.txt").exists());
    assert!(status::status(&git, &dir).await.unwrap().files.is_empty());

    // Path traversal is rejected before touching anything.
    let bad = vec![DiscardItem { path: "../outside".into(), old_path: None, kind: "untracked".into() }];
    assert_eq!(ops::discard(&git, &dir, &bad, true).await.unwrap_err().kind, ErrorKind::InvalidInput);
}

#[tokio::test]
async fn branch_lifecycle() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    branch::create(&git, &dir, "feature/one", None, true).await.unwrap();
    assert_eq!(status::status(&git, &dir).await.unwrap().branch.as_deref(), Some("feature/one"));
    write(&dir, "feature.txt", "f\n");
    let feature_sha = commit_all(&git, &dir, "feature work").await;

    branch::checkout(&git, &dir, "main", false).await.unwrap();
    assert!(!dir.join("feature.txt").exists());

    // Branch from a previous commit.
    let root = log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0].sha.clone();
    branch::create(&git, &dir, "from-root", Some(&root), false).await.unwrap();

    let list = branch::list(&git, &dir).await.unwrap();
    assert!(list.iter().any(|b| b.name == "main" && b.is_current));
    assert!(list.iter().any(|b| b.name == "feature/one" && b.sha == feature_sha));
    assert!(list.iter().any(|b| b.name == "from-root"));

    branch::rename(&git, &dir, "from-root", "renamed").await.unwrap();
    assert!(branch::list(&git, &dir).await.unwrap().iter().any(|b| b.name == "renamed"));

    // Unmerged branch requires force.
    let err = branch::delete(&git, &dir, "feature/one", false).await.unwrap_err();
    assert!(err.message.contains("not fully merged"));
    branch::delete(&git, &dir, "feature/one", true).await.unwrap();
    branch::delete(&git, &dir, "renamed", false).await.unwrap();

    // Invalid names are rejected before reaching git.
    assert_eq!(branch::create(&git, &dir, "-bad", None, false).await.unwrap_err().kind, ErrorKind::InvalidInput);
    assert_eq!(branch::create(&git, &dir, "has space", None, false).await.unwrap_err().kind, ErrorKind::InvalidInput);
}

#[tokio::test]
async fn switching_branches_protects_uncommitted_changes() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "shared.txt", "base\n");
    commit_all(&git, &dir, "base").await;
    branch::create(&git, &dir, "other", None, true).await.unwrap();
    write(&dir, "shared.txt", "other\n");
    commit_all(&git, &dir, "other change").await;
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    write(&dir, "shared.txt", "local edit\n");
    let err = branch::checkout(&git, &dir, "other", false).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::LocalChangesOverwritten);
    // The local edit is untouched.
    assert_eq!(std::fs::read_to_string(dir.join("shared.txt")).unwrap(), "local edit\n");

    // Stash, switch, come back, restore.
    stash::push(&git, &dir, Some("my edit"), &[]).await.unwrap();
    branch::checkout(&git, &dir, "other", false).await.unwrap();
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    let stashes = stash::list(&git, &dir).await.unwrap();
    assert_eq!(stashes.len(), 1);
    assert_eq!(stashes[0].branch.as_deref(), Some("main"));
    let files = stash::files(&git, &dir, 0).await.unwrap();
    assert!(files.iter().any(|f| f.path == "shared.txt"));
    let d = stash::file_diff(&git, &dir, 0, "shared.txt").await.unwrap();
    assert_eq!(d.additions, 1);
    stash::apply(&git, &dir, 0, true).await.unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("shared.txt")).unwrap(), "local edit\n");
    assert!(stash::list(&git, &dir).await.unwrap().is_empty());
}

#[tokio::test]
async fn stash_includes_untracked_and_drop() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "u.txt", "u\n");
    stash::push(&git, &dir, None, &[]).await.unwrap();
    assert!(!dir.join("u.txt").exists());
    assert!(stash::files(&git, &dir, 0).await.unwrap().iter().any(|f| f.path == "u.txt"));
    stash::drop(&git, &dir, 0).await.unwrap();
    assert!(stash::list(&git, &dir).await.unwrap().is_empty());
    assert_eq!(stash::push(&git, &dir, None, &[]).await.unwrap_err().kind, ErrorKind::InvalidInput);
}

async fn bare_remote(git: &Git) -> (TempDir, PathBuf) {
    let tmp = TempDir::new().unwrap();
    let bare = tmp.path().join("remote.git");
    git.run(tmp.path(), &["init", "--bare", "--initial-branch", "main", bare.to_str().unwrap()]).await.unwrap();
    (tmp, bare)
}

#[tokio::test]
async fn push_fetch_pull_and_rejections() {
    let git = setup();
    let (_r, bare) = bare_remote(&git).await;
    let (_a, a) = new_repo(&git).await;
    let url = bare.to_str().unwrap();
    remote::add(&git, &a, "origin", url).await.unwrap();
    assert_eq!(remote::list(&git, &a).await.unwrap()[0].fetch_url, url);

    // Publish branch with upstream.
    remote::push(&git, &a, "origin", "main", true, ForceMode::None, RunOptions::default()).await.unwrap();
    let st = status::status(&git, &a).await.unwrap();
    assert_eq!(st.upstream.as_deref(), Some("origin/main"));
    assert_eq!((st.ahead, st.behind), (0, 0));

    // Clone a second working copy.
    let tmp_b = TempDir::new().unwrap();
    let b = tmp_b.path().join("b");
    repo::clone(&git, url, &b, None, RunOptions::default()).await.unwrap();
    assert!(b.join("README.md").exists());

    // B pushes a change.
    write(&b, "from-b.txt", "b\n");
    commit_all(&git, &b, "from b").await;
    remote::push(&git, &b, "origin", "main", false, ForceMode::None, RunOptions::default()).await.unwrap();

    // A commits locally: now diverged; push is rejected.
    write(&a, "from-a.txt", "a\n");
    commit_all(&git, &a, "from a").await;
    let err = remote::push(&git, &a, "origin", "main", false, ForceMode::None, RunOptions::default()).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::NonFastForward);

    // Fetch shows incoming / outgoing commits.
    remote::fetch(&git, &a, Some("origin"), RunOptions::default()).await.unwrap();
    let st = status::status(&git, &a).await.unwrap();
    assert_eq!((st.ahead, st.behind), (1, 1));
    let incoming = log::rev_list(&git, &a, "origin/main", "HEAD", 100).await.unwrap();
    assert_eq!(incoming.len(), 1);
    let outgoing = log::rev_list(&git, &a, "HEAD", "origin/main", 100).await.unwrap();
    assert_eq!(outgoing.len(), 1);

    // Pull with explicit fast-forward-only fails as divergent; merge strategy succeeds.
    let err = remote::pull(&git, &a, "origin", None, PullStrategy::FastForwardOnly, RunOptions::default()).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::Divergent);
    remote::pull(&git, &a, "origin", None, PullStrategy::Merge, RunOptions::default()).await.unwrap();
    assert!(a.join("from-b.txt").exists());
    remote::push(&git, &a, "origin", "main", false, ForceMode::None, RunOptions::default()).await.unwrap();

    // Force-with-lease is refused when our view of the remote is stale.
    write(&b, "b2.txt", "b2\n");
    commit_all(&git, &b, "b2").await;
    git.run(&b, &["reset", "--hard", "HEAD~1"]).await.unwrap();
    write(&b, "b3.txt", "b3\n");
    commit_all(&git, &b, "b3").await;
    // b's origin/main is stale (doesn't contain a's merge): lease must fail.
    let err = remote::push(&git, &b, "origin", "main", false, ForceMode::WithLease, RunOptions::default()).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::NonFastForward);
}

#[tokio::test]
async fn clone_reports_progress_and_can_be_cancelled() {
    use std::sync::{Arc, Mutex};
    let git = setup();
    let (_r, bare) = bare_remote(&git).await;
    let (_a, a) = new_repo(&git).await;
    remote::add(&git, &a, "origin", bare.to_str().unwrap()).await.unwrap();
    remote::push(&git, &a, "origin", "main", true, ForceMode::None, RunOptions::default()).await.unwrap();

    let lines = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink_lines = lines.clone();
    let tmp = TempDir::new().unwrap();
    let dest = tmp.path().join("clone");
    let url = format!("file://{}", bare.display());
    repo::clone(
        &git,
        &url,
        &dest,
        None,
        RunOptions {
            on_stderr: Some(Arc::new(move |l: &str| sink_lines.lock().unwrap().push(l.to_string()))),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(lines.lock().unwrap().iter().any(|l| l.contains("Cloning into")));

    // Cancelling before the process finishes yields a Cancelled error.
    let (tx, rx) = tokio::sync::oneshot::channel();
    tx.send(()).unwrap();
    let dest2 = tmp.path().join("clone2");
    let err = repo::clone(&git, &url, &dest2, None, RunOptions { cancel: Some(rx), ..Default::default() }).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::Cancelled);

    // Refuses to clone into a non-empty folder.
    let err = repo::clone(&git, &url, &dest, None, RunOptions::default()).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::InvalidInput);
}

#[tokio::test]
async fn merge_conflicts_detection_and_resolution() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "c.txt", "base\n");
    commit_all(&git, &dir, "base").await;
    branch::create(&git, &dir, "theirs", None, true).await.unwrap();
    write(&dir, "c.txt", "theirs\n");
    commit_all(&git, &dir, "theirs").await;
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    write(&dir, "c.txt", "ours\n");
    commit_all(&git, &dir, "ours").await;

    let err = ops::merge(&git, &dir, "theirs", false, false).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::Conflict);
    let op = repo::operation_state(&git, &dir).await.unwrap();
    assert_eq!(op.kind, OperationKind::Merge);
    assert_eq!(op.merge_head_name.as_deref(), Some("theirs"));
    let st = status::status(&git, &dir).await.unwrap();
    let c = st.files.iter().find(|f| f.path == "c.txt").unwrap();
    assert_eq!(c.kind, ChangeKind::Conflicted);
    assert_eq!(c.conflict.as_deref(), Some("UU"));

    // Conflict markers prevent marking as resolved.
    assert_eq!(ops::mark_resolved(&git, &dir, &["c.txt".into()]).await.unwrap_err().kind, ErrorKind::Conflict);
    ops::checkout_conflict_side(&git, &dir, "c.txt", "theirs").await.unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("c.txt")).unwrap(), "theirs\n");
    ops::sequencer(&git, &dir, OperationKind::Merge, ops::SequencerAction::Continue).await.unwrap();
    assert_eq!(repo::operation_state(&git, &dir).await.unwrap().kind, OperationKind::None);
    let head = &log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0];
    assert_eq!(head.parents.len(), 2);
}

#[tokio::test]
async fn merge_abort_restores_state() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "c.txt", "base\n");
    commit_all(&git, &dir, "base").await;
    branch::create(&git, &dir, "x", None, true).await.unwrap();
    write(&dir, "c.txt", "x\n");
    commit_all(&git, &dir, "x").await;
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    write(&dir, "c.txt", "main\n");
    commit_all(&git, &dir, "main").await;
    assert!(ops::merge(&git, &dir, "x", false, false).await.is_err());
    ops::sequencer(&git, &dir, OperationKind::Merge, ops::SequencerAction::Abort).await.unwrap();
    assert!(status::status(&git, &dir).await.unwrap().files.is_empty());
    assert_eq!(std::fs::read_to_string(dir.join("c.txt")).unwrap(), "main\n");
}

#[tokio::test]
async fn revert_cherry_pick_and_detached_checkout() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    branch::create(&git, &dir, "side", None, true).await.unwrap();
    write(&dir, "pick.txt", "pick me\n");
    let pick = commit_all(&git, &dir, "pickable").await;
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    ops::cherry_pick(&git, &dir, std::slice::from_ref(&pick)).await.unwrap();
    assert!(dir.join("pick.txt").exists());

    let head = log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0].sha.clone();
    ops::revert(&git, &dir, &head).await.unwrap();
    assert!(!dir.join("pick.txt").exists());
    assert!(log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0].summary.starts_with("Revert"));

    branch::checkout_detached(&git, &dir, &pick).await.unwrap();
    assert!(status::status(&git, &dir).await.unwrap().branch.is_none());
}

#[tokio::test]
async fn tags_and_worktrees() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    tag::create(&git, &dir, "v1.0.0", "HEAD", Some("First release")).await.unwrap();
    tag::create(&git, &dir, "light", "HEAD", None).await.unwrap();
    let tags = tag::list(&git, &dir).await.unwrap();
    let head = log::log(&git, &dir, None, 0, 1, None, None).await.unwrap()[0].sha.clone();
    let v1 = tags.iter().find(|t| t.name == "v1.0.0").unwrap();
    assert!(v1.annotated);
    assert_eq!(v1.target, head);
    assert_eq!(tags.iter().find(|t| t.name == "light").unwrap().target, head);
    tag::delete(&git, &dir, "light").await.unwrap();
    assert_eq!(tag::list(&git, &dir).await.unwrap().len(), 1);

    let wt_parent = TempDir::new().unwrap();
    let wt = wt_parent.path().join("wt");
    worktree::add(&git, &dir, wt.to_str().unwrap(), None, Some("wt-branch"), None).await.unwrap();
    let list = worktree::list(&git, &dir).await.unwrap();
    assert_eq!(list.len(), 2);
    assert!(list.iter().any(|w| w.branch.as_deref() == Some("wt-branch")));
    worktree::remove(&git, &dir, wt.to_str().unwrap(), false).await.unwrap();
    assert_eq!(worktree::list(&git, &dir).await.unwrap().len(), 1);
}

#[tokio::test]
async fn history_pagination_and_search() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    for i in 0..15 {
        write(&dir, "n.txt", &format!("{i}\n"));
        commit_all(&git, &dir, &format!("change number {i}")).await;
    }
    let page1 = log::log(&git, &dir, None, 0, 10, None, None).await.unwrap();
    let page2 = log::log(&git, &dir, None, 10, 10, None, None).await.unwrap();
    assert_eq!(page1.len(), 10);
    assert_eq!(page2.len(), 6);
    assert_eq!(page1[0].summary, "change number 14");
    let found = log::log(&git, &dir, None, 0, 50, None, Some("NUMBER 7")).await.unwrap();
    assert_eq!(found.len(), 1);
    let by_path = log::log(&git, &dir, None, 0, 50, Some("README.md"), None).await.unwrap();
    assert_eq!(by_path.len(), 1);
}

#[tokio::test]
async fn unborn_repository_behaves() {
    let git = setup();
    let tmp = TempDir::new().unwrap();
    repo::init_existing(&git, tmp.path(), Some("main")).await.unwrap();
    assert!(log::log(&git, tmp.path(), None, 0, 10, None, None).await.unwrap().is_empty());
    write(tmp.path(), "a.txt", "a\n");
    ops::stage(&git, tmp.path(), &["a.txt".into()]).await.unwrap();
    ops::unstage(&git, tmp.path(), &["a.txt".into()]).await.unwrap();
    let st = status::status(&git, tmp.path()).await.unwrap();
    assert!(st.head_oid.is_none());
    assert_eq!(st.files[0].kind, ChangeKind::Untracked);
}

// ------------------------------------------------------------------ partial staging

fn line_request(
    diff: &gitvora_lib::git::diff::FileDiff,
    path: &str,
    kind: &str,
    action: gitvora_lib::git::patch::LineAction,
    pick: impl Fn(&str, &str) -> bool,
) -> gitvora_lib::git::patch::LineSelectionRequest {
    use gitvora_lib::git::diff::DiffLineKind;
    let mut lines = Vec::new();
    for (hi, h) in diff.hunks.iter().enumerate() {
        for (li, l) in h.lines.iter().enumerate() {
            let k = match l.kind {
                DiffLineKind::Add => "+",
                DiffLineKind::Delete => "-",
                _ => continue,
            };
            if pick(k, &l.content) {
                lines.push((hi, li));
            }
        }
    }
    gitvora_lib::git::patch::LineSelectionRequest {
        path: path.into(),
        old_path: None,
        kind: kind.into(),
        action,
        hunk_headers: diff.hunks.iter().map(|h| h.header.clone()).collect(),
        lines,
        ignore_whitespace: false,
    }
}

#[tokio::test]
async fn stages_unstages_and_discards_individual_lines() {
    use gitvora_lib::git::patch::{apply_selection, LineAction};
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "f.txt", "one\ntwo\nthree\nfour\nfive\n");
    commit_all(&git, &dir, "base").await;
    write(&dir, "f.txt", "one\nTWO\nthree\nfour\nFIVE\nsix\n");

    // Stage only the change to line 2.
    let d = diff::working_file_diff(&git, &dir, "f.txt", None, WorkingSide::Unstaged, DiffOptions::default()).await.unwrap();
    let req = line_request(&d, "f.txt", "modified", LineAction::Stage, |_, c| c == "two" || c == "TWO");
    apply_selection(&git, &dir, &req).await.unwrap();
    let staged = git.run_text(&dir, &["diff", "--cached", "--", "f.txt"]).await.unwrap();
    assert!(staged.contains("-two") && staged.contains("+TWO"), "{staged}");
    assert!(!staged.contains("FIVE") && !staged.contains("six"), "{staged}");

    // Unstage it again.
    let sd = diff::working_file_diff(&git, &dir, "f.txt", None, WorkingSide::Staged, DiffOptions::default()).await.unwrap();
    let req = line_request(&sd, "f.txt", "modified", LineAction::Unstage, |_, _| true);
    apply_selection(&git, &dir, &req).await.unwrap();
    assert!(git.run_text(&dir, &["diff", "--cached"]).await.unwrap().trim().is_empty());

    // Discard just the added "six" line from the working tree.
    let d = diff::working_file_diff(&git, &dir, "f.txt", None, WorkingSide::Unstaged, DiffOptions::default()).await.unwrap();
    let req = line_request(&d, "f.txt", "modified", LineAction::Discard, |k, c| k == "+" && c == "six");
    apply_selection(&git, &dir, &req).await.unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("f.txt")).unwrap(), "one\nTWO\nthree\nfour\nFIVE\n");

    // A stale selection is rejected.
    let mut stale = line_request(&d, "f.txt", "modified", LineAction::Stage, |_, _| true);
    stale.hunk_headers = vec!["@@ -1 +1 @@".into()];
    assert_eq!(apply_selection(&git, &dir, &stale).await.unwrap_err().kind, ErrorKind::InvalidInput);
}

#[tokio::test]
async fn stages_part_of_a_new_file() {
    use gitvora_lib::git::patch::{apply_selection, LineAction};
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    write(&dir, "new.txt", "a\nb\nc\n");
    let d = diff::working_file_diff(&git, &dir, "new.txt", None, WorkingSide::Untracked, DiffOptions::default()).await.unwrap();
    let req = line_request(&d, "new.txt", "untracked", LineAction::Stage, |_, c| c != "b");
    apply_selection(&git, &dir, &req).await.unwrap();
    assert_eq!(git.run_text(&dir, &["show", ":new.txt"]).await.unwrap(), "a\nc\n");
    assert_eq!(std::fs::read_to_string(dir.join("new.txt")).unwrap(), "a\nb\nc\n");
}

// ------------------------------------------------------------------ interactive rebase

#[tokio::test]
async fn interactive_rebase_squash_reword_reorder_drop() {
    use gitvora_lib::git::rebase::{interactive, TodoAction, TodoItem};
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    let mut shas = Vec::new();
    for name in ["a", "b", "c", "d"] {
        write(&dir, &format!("{name}.txt"), name);
        shas.push(commit_all(&git, &dir, &format!("add {name}")).await);
    }
    let it = |i: usize, action, msg: Option<&str>| TodoItem { sha: shas[i].clone(), action, message: msg.map(String::from) };
    // Oldest first: squash b into a with a new message, drop c, reword d, and move d before a.
    let items = vec![
        it(3, TodoAction::Reword, Some("Add d (reworded)")),
        it(0, TodoAction::Pick, Some("Add a and b")),
        it(1, TodoAction::Squash, None),
        it(2, TodoAction::Drop, None),
    ];
    interactive(&git, &dir, &items).await.unwrap();
    let log = log::log(&git, &dir, None, 0, 10, None, None).await.unwrap();
    let summaries: Vec<_> = log.iter().map(|c| c.summary.as_str()).collect();
    assert_eq!(summaries, vec!["Add a and b", "Add d (reworded)", "Initial commit"]);
    assert!(dir.join("a.txt").exists() && dir.join("b.txt").exists() && dir.join("d.txt").exists());
    assert!(!dir.join("c.txt").exists());

    // Dirty working trees are refused.
    write(&dir, "a.txt", "changed");
    let head = log[0].sha.clone();
    let err = interactive(&git, &dir, &[TodoItem { sha: head, action: TodoAction::Reword, message: Some("x".into()) }])
        .await
        .unwrap_err();
    assert_eq!(err.kind, ErrorKind::LocalChangesOverwritten);
}

#[tokio::test]
async fn rebase_onto_branch() {
    use gitvora_lib::git::rebase::rebase_onto;
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    branch::create(&git, &dir, "feature", None, true).await.unwrap();
    write(&dir, "feature.txt", "f");
    commit_all(&git, &dir, "feature work").await;
    branch::checkout(&git, &dir, "main", false).await.unwrap();
    write(&dir, "main.txt", "m");
    let main_head = commit_all(&git, &dir, "main work").await;
    branch::checkout(&git, &dir, "feature", false).await.unwrap();
    rebase_onto(&git, &dir, "main").await.unwrap();
    let log = log::log(&git, &dir, None, 0, 5, None, None).await.unwrap();
    assert_eq!(log[0].summary, "feature work");
    assert_eq!(log[0].parents, vec![main_head]);
}

#[tokio::test]
async fn commit_hook_failure_is_reported_and_can_be_bypassed() {
    let git = setup();
    let (_tmp, dir) = new_repo(&git).await;
    let hook = dir.join(".git/hooks/pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho 'lint failed' >&2\nexit 1\n").unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    write(&dir, "x.txt", "x\n");
    ops::stage_all(&git, &dir).await.unwrap();
    let req = CommitRequest { summary: "x".into(), description: None, amend: false, allow_empty: false, no_verify: false };
    let err = ops::commit(&git, &dir, &req).await.unwrap_err();
    assert_eq!(err.kind, ErrorKind::HookFailed);
    assert!(err.detail.unwrap_or_default().contains("lint failed"));
    ops::commit(&git, &dir, &CommitRequest { no_verify: true, ..req }).await.unwrap();
}
