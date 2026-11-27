// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // When git / ssh start us as askpass or credential helper, relay the
    // request to the running app and exit before starting any UI.
    if gitvora_lib::security::trampoline::handle_if_trampoline() {
        return;
    }
    gitvora_lib::run()
}
