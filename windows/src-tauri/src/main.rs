// Koro runs without a console window: Koro is the whole UI.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    peika_lib::run()
}
