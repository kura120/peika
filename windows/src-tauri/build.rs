fn main() {
    // The app's own icon is put in the program here: a new one has to build it again.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
