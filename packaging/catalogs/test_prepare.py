"""Exercise both manifests on invented bytes, never on a network or a public catalog."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from prepare import render

class Catalogs(TestCase):
    def test_drafts(self):
        with TemporaryDirectory() as raw:
            root = Path(raw)
            out = root / "drafts"
            with self.assertRaises(ValueError):
                render("../0.3.0", root, out)
            with self.assertRaises(ValueError):
                render("0.3.0", root, out)
            self.assertFalse(out.exists())
            setup = b"synthetic final installer"
            (root / "Pagoda-Setup-0.3.0-x64.exe").write_bytes(setup)
            (root / "Pagoda-Portable-0.3.0-x64.zip").write_bytes(b"synthetic zip")
            render("0.3.0", root, out)
            docs = {json.loads(p.read_text())["ManifestType"]: json.loads(p.read_text()) for p in (out / "winget").glob("*.yaml")}
            self.assertEqual(set(docs), {"version", "installer", "defaultLocale"})
            inst = docs["installer"]
            self.assertEqual(inst["InstallerSwitches"]["Silent"], "/S")
            self.assertEqual(inst["Installers"][0]["InstallerSha256"], hashlib.sha256(setup).hexdigest().upper())
            scoop = json.loads((out / "orbit-desktop.json").read_text())
            self.assertEqual(scoop["architecture"]["64bit"]["hash"], hashlib.sha256(b"synthetic zip").hexdigest())
            self.assertTrue(scoop["architecture"]["64bit"]["url"].endswith("/v0.3.0/Pagoda-Portable-0.3.0-x64.zip"))
            self.assertEqual(scoop["shortcuts"][0][0], "Pagoda.exe")
            with self.assertRaises(FileExistsError):
                render("0.3.0", root, out)

if __name__ == "__main__":
    main()
