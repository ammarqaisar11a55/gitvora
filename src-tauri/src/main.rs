// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // When git invokes us as GIT_ASKPASS, answer and exit before starting any UI.
    if gitvora_lib::security::askpass::handle_if_askpass() {
        return;
    }
    gitvora_lib::run()
}
