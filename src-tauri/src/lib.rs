//! Gitvora — a Git desktop client for Linux.

// Test fixtures use NUL-separated literals such as "\0100".
#![cfg_attr(test, allow(clippy::octal_escapes))]

pub mod commands;
pub mod error;
pub mod filesystem;
pub mod git;
pub mod github;
pub mod providers;
pub mod security;
pub mod settings;

use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

use commands::AppState;
use settings::SettingsStore;

pub fn run() {
    let log_level = if cfg!(debug_assertions) { log::LevelFilter::Debug } else { log::LevelFilter::Info };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log_level)
                .level_for("reqwest", log::LevelFilter::Warn)
                .level_for("hyper_util", log::LevelFilter::Warn)
                .max_file_size(2 * 1024 * 1024)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(3))
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: Some("gitvora".into()) }),
                ])
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let store = SettingsStore::load(config_dir.join("state.json"));
            let native_title_bar = store.get().preferences.native_title_bar;
            app.manage(AppState::new(store));
            // Credential trampoline: git / ssh prompts are answered by this app.
            app.manage(std::sync::Arc::new(commands::trampoline::PromptHub::default()));
            match security::trampoline::Trampoline::start(commands::trampoline::handler(app.handle().clone())) {
                Ok(t) => {
                    let _ = app.state::<AppState>().trampoline.set(t);
                }
                Err(e) => log::error!("Could not start the credential trampoline: {e}"),
            }
            if let Some(w) = app.get_webview_window("main") {
                if native_title_bar {
                    let _ = w.set_decorations(true);
                }
            }
            log::info!("Gitvora {} starting", env!("CARGO_PKG_VERSION"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // app
            commands::app::app_bootstrap,
            commands::app::save_preferences,
            commands::app::set_last_tab,
            commands::app::complete_onboarding,
            // repositories
            commands::repository::repo_add,
            commands::repository::repo_remove,
            commands::repository::repo_select,
            commands::repository::repo_set_group,
            commands::repository::repo_create,
            commands::repository::repo_init_existing,
            commands::repository::repo_clone,
            commands::repository::repo_cancel_operation,
            commands::repository::repo_scan,
            commands::repository::repo_info,
            commands::repository::repo_read_gitignore,
            commands::repository::repo_write_gitignore,
            // git
            commands::git::git_status,
            commands::git::git_working_diff,
            commands::git::git_commit_diff,
            commands::git::git_range_diff,
            commands::git::git_blob_preview,
            commands::git::git_stage,
            commands::git::git_unstage,
            commands::git::git_stage_all,
            commands::git::git_unstage_all,
            commands::git::git_discard,
            commands::git::git_ignore,
            commands::git::git_commit,
            commands::git::git_undo_commit,
            commands::git::git_identity,
            commands::git::git_log,
            commands::git::git_commit_files,
            commands::git::git_range_files,
            commands::git::git_rev_list,
            commands::git::git_ahead_behind,
            commands::git::git_branches,
            commands::git::git_branch_create,
            commands::git::git_checkout,
            commands::git::git_checkout_commit,
            commands::git::git_branch_rename,
            commands::git::git_branch_delete,
            commands::git::git_delete_remote_branch,
            commands::git::git_set_upstream,
            commands::git::git_merge,
            commands::git::git_sequencer,
            commands::git::git_revert,
            commands::git::git_cherry_pick,
            commands::git::git_reset,
            commands::git::git_mark_resolved,
            commands::git::git_checkout_conflict_side,
            commands::git::git_open_mergetool,
            commands::git::git_remotes,
            commands::git::git_remote_add,
            commands::git::git_remote_set_url,
            commands::git::git_remote_remove,
            commands::git::git_remote_rename,
            commands::git::git_fetch,
            commands::git::git_pull,
            commands::git::git_push,
            commands::git::git_stash_list,
            commands::git::git_stash_push,
            commands::git::git_stash_apply,
            commands::git::git_stash_drop,
            commands::git::git_stash_files,
            commands::git::git_stash_diff,
            commands::git::git_tags,
            commands::git::git_tag_create,
            commands::git::git_tag_delete,
            commands::git::git_tag_push,
            commands::git::git_tag_delete_remote,
            commands::git::git_worktrees,
            commands::git::git_worktree_add,
            commands::git::git_worktree_remove,
            commands::git::git_worktree_prune,
            commands::git::git_submodule_update,
            commands::git::git_config_global,
            commands::git::git_config_set,
            commands::git::git_config_list,
            commands::git::git_apply_lines,
            commands::git::git_rebase_onto,
            commands::git::git_rebase_interactive,
            // credentials
            commands::trampoline::trampoline_respond,
            commands::trampoline::saved_credentials,
            commands::trampoline::remove_saved_credential,
            // github
            commands::github::github_device_start,
            commands::github::github_device_complete,
            commands::github::github_sign_in_token,
            commands::github::github_sign_out,
            commands::github::github_check_accounts,
            commands::github::github_repositories,
            commands::github::github_organizations,
            commands::github::github_publish,
            commands::github::github_repository,
            commands::github::github_pull_requests,
            commands::github::github_create_pull_request,
            // system
            commands::system::detect_editors,
            commands::system::open_in_editor,
            commands::system::open_folder,
            commands::system::reveal_file,
            commands::system::open_file,
            commands::system::open_external_url,
            commands::system::path_exists,
            commands::system::default_clone_dir,
            commands::system::diagnostics,
            commands::system::read_log,
            commands::system::open_log_folder,
            commands::system::clear_cache,
            commands::system::check_for_updates,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gitvora");
}
