"""Write local manifest drafts from the final Windows release bytes. Never publishes."""
import argparse
import hashlib
import json
import re
from pathlib import Path

def render(version, source, target):
    if not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version):
        raise ValueError("Use the three-part release version.")
    base = "https://github.com/orcaonmars/orbit-desktop"
    def artifact(name):
        path = source / name
        if path.is_symlink() or not path.is_file() or not path.stat().st_size:
            raise ValueError("Missing final package: " + name)
        with path.open("rb") as data:
            digest = hashlib.sha256()
            for part in iter(lambda: data.read(1024 * 1024), b""):
                digest.update(part)
        return base + "/releases/download/v" + version + "/" + name, digest.hexdigest()
    setup, setup_hash = artifact(f"Pagoda-Setup-{version}-x64.exe")
    archive, zip_hash = artifact(f"Pagoda-Portable-{version}-x64.zip")
    target.mkdir(parents=True, exist_ok=False)
    identifier = "Orcaonmars.PagodaDesktop"
    common = dict(PackageIdentifier=identifier, PackageVersion=version, ManifestVersion="1.6.0")
    desktop = "Chat with your models and run tasks in separate project copies."
    def save(name, obj):
        (target / name).write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (target / "winget").mkdir()
    # JSON is a YAML 1.2 subset and keeps every version and hash explicitly quoted.
    save("winget/" + identifier + ".yaml", dict(common, ManifestType="version", DefaultLocale="en-US"))
    save("winget/" + identifier + ".locale.en-US.yaml", dict(common, ManifestType="defaultLocale",
        PackageLocale="en-US", PackageName="Pagoda Desktop", Publisher="Orcaonmars", License="AGPL-3.0-only",
        PackageUrl=base, ShortDescription=desktop))
    save("winget/" + identifier + ".installer.yaml", dict(common, ManifestType="installer", InstallerType="exe",
        Scope="user", InstallerSwitches={"Silent": "/S", "SilentWithProgress": "/S"},
        Installers=[dict(Architecture="x64", InstallerUrl=setup, InstallerSha256=setup_hash.upper())],
        AppsAndFeaturesEntries=[dict(DisplayName="Pagoda Desktop", Publisher="Orcaonmars", ProductCode="Pagoda")]))
    save("orbit-desktop.json", dict(version=version, description=desktop, homepage=base, license="AGPL-3.0-only",
        architecture={"64bit": dict(url=archive, hash=zip_hash)}, shortcuts=[["Pagoda.exe", "Pagoda Desktop"]]))

if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("version")
    cli.add_argument("package_directory", type=Path)
    cli.add_argument("new_output_directory", type=Path)
    args = cli.parse_args()
    render(args.version, args.package_directory, args.new_output_directory)
