fn main() {
    let mut attributes = tauri_build::Attributes::new();
    if cfg!(feature = "elevated-app") {
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        attributes = attributes.windows_attributes(
            tauri_build::WindowsAttributes::new()
                .app_manifest(include_str!("windows-app-manifest.xml")),
        );
    }
    tauri_build::try_build(attributes).expect("Tauri 资源构建失败");
}
