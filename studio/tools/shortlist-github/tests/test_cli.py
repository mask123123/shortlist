"""Black-box CLI tests use a throwaway HOME and a PATH containing only a fake gh."""
import hashlib
import os
import pty
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SRC = Path(__file__).resolve().parents[1]


class CliTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        gh = self.root / "gh"
        gh.write_text("#!" + sys.executable + "\n" + (SRC / "tests/gh_stub.py").read_text())
        gh.chmod(0o700)
        self.env = dict(PATH=tmp.name, HOME=tmp.name, PYTHONDONTWRITEBYTECODE="1",
                        GH_DEBUG="api", GH_HOST="invalid", GH_TOKEN="dummy", GITHUB_TOKEN="dummy")

    def run_cli(self, action, *args, repo="ada/uni", answer=None, ok=True):
        cmd = [sys.executable, str(SRC / "shortlist_github.py"), action, "--repo", repo, *args]
        if action != "notes":
            cmd.extend(["--directory","backups"])
        if answer is None:
            result = subprocess.run(cmd, cwd=self.root, env=self.env, capture_output=True, stdin=subprocess.DEVNULL,
                                    timeout=60)
            code, text = result.returncode, (result.stdout+result.stderr).decode()
        else:
            master, slave = pty.openpty()
            try:
                with subprocess.Popen([*cmd,"--apply"], cwd=self.root, env=self.env, stdin=slave, stdout=slave,
                                      stderr=slave) as proc:
                    os.write(master,(answer+"\n").encode())
                    code = proc.wait(timeout=60)
                    text = os.read(master,8192).decode()
            finally:
                os.close(master)
                os.close(slave)
        self.assertEqual(code==0,ok,text)
        self.assertNotIn("dummy",text)
        return text

    def test_privacy_and_paths(self):
        for mode in ["other","public"]:
            (self.root / "mode").write_text(mode)
            self.run_cli("list",ok=False)
        self.run_cli("list",repo="someone/uni",ok=False)
        self.run_cli("list","--directory","../elsewhere",ok=False)
        self.run_cli("list","--directory",".github/workflows",ok=False)
        self.run_cli("notes","--file","secrets.py","--output","draft.md",ok=False)
        self.run_cli("notes","--file",".env","--output","draft.md",ok=False)
        source = self.root / "local.slbak"
        source.write_bytes(b"Plaintext does not belong here")
        self.run_cli("upload","--input",source.name,ok=False)
        self.assertFalse((self.root/"draft.md").exists())

    def test_encrypted_package_transport(self):
        source = self.root / "local.slbak"
        data = b"SLBAK001"+os.urandom(24)+(250).to_bytes(4,"big")+os.urandom(8*1024*1024+128)
        source.write_bytes(data)
        upload = ("upload","--input",source.name)
        self.assertIn("仅预览",self.run_cli(*upload))
        self.run_cli(*upload,"--apply",ok=False)
        self.run_cli(*upload,answer="no",ok=False)
        self.assertEqual(set((self.root/"calls").read_text().split()),{"GET"})
        self.run_cli(*upload,answer="upload ada/uni aaaaaaaaaaaa")
        version = self.run_cli("list").strip()
        self.assertTrue(version.endswith(hashlib.sha256(data).hexdigest()))
        self.run_cli(*upload,ok=False)
        self.assertEqual((self.root/"calls").read_text().count("PATCH"),1)
        output = self.root / "out.slbak"
        download = ("download","--version",version,"--output",output.name)
        self.run_cli(*download)
        self.assertFalse(output.exists())
        (self.root / "mode").write_text("tamper")
        self.run_cli(*download,answer="download ada/uni bbbbbbbbbbbb",ok=False)
        self.assertFalse(output.exists())
        (self.root / "mode").unlink()
        self.run_cli(*download,answer="download ada/uni bbbbbbbbbbbb")
        self.assertTrue(data == output.read_bytes())
        self.assertEqual(output.stat().st_mode & 0o777,0o600)
        self.run_cli(*download,ok=False)

    def test_notes_never_execute_sources(self):
        target = self.root/"notes.md"
        args = ("notes","--output",target.name,"--file","README.md","--file","lib.py",
                "--file","unsafe.py","--file","evil.py")
        self.run_cli(*args)
        self.assertFalse(target.exists())
        text = self.run_cli(*args,answer="notes ada/uni aaaaaaaaaaaa")
        doc = target.read_text()
        self.assertIn("建模",doc)
        self.assertIn("接口设计",doc)
        self.assertNotIn("可视化",doc)
        for word in ["password","redacted","contact@example","Architecture","train_model","NEVER_EXECUTE"]:
            self.assertNotIn(word,doc+text)
        self.assertFalse((self.root/"NEVER_EXECUTE").exists())
        self.assertEqual(set((self.root/"calls").read_text().split()),{"GET"})


if __name__ == "__main__":
    unittest.main()
