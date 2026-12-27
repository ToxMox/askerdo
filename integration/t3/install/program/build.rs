//! What Windows shows about the file, and that it never asks for an administrator.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=ASKERDO_VERSION");
    // Its libraries come from System32 only. A file beside it in Downloads is never loaded.
    println!("cargo:rustc-link-arg-bins=/DEPENDENTLOADFLAG:0x800");
    let version = std::env::var("ASKERDO_VERSION").expect("ASKERDO_VERSION");
    let mut parts = version.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    let number = (0..4).fold(0, |all, _| all << 16 | parts.next().unwrap_or(0));
    let mut res = winresource::WindowsResource::new();
    res.set_icon("../../../../assets/app.ico");
    res.set("FileDescription", "AskerDo for T3 Code");
    res.set("ProductName", "AskerDo");
    res.set("CompanyName", "AskerDo");
    res.set("LegalCopyright", "MIT licensed");
    res.set("InternalName", "askerdo-for-t3");
    res.set("OriginalFilename", "AskerDo-for-T3.exe");
    res.set("FileVersion", &version);
    res.set("ProductVersion", &version);
    res.set_version_info(winresource::VersionInfo::FILEVERSION, number);
    res.set_version_info(winresource::VersionInfo::PRODUCTVERSION, number);
    res.set_manifest(
        r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
<requestedExecutionLevel level="asInvoker" uiAccess="false"/>
</requestedPrivileges></security></trustInfo>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application>
<supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
</application></compatibility>
</assembly>"#,
    );
    if let Err(e) = res.compile() {
        panic!("could not compile the version resource: {e}");
    }
}
