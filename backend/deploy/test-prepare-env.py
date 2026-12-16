#!/usr/bin/env python3
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('prepare_env', Path(__file__).with_name('prepare-env.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class EnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.source = Path(self.tmp.name) / '.env'
        self.dest = Path(self.tmp.name) / 'prepared.env'
        self.content = (Path(__file__).parent.parent / '.env.example').read_text().replace('LLM_API_KEY=', 'LLM_API_KEY=test.private-key')

    def test_private_systemd_environment(self):
        self.source.write_text(self.content)
        module.prepare(self.source, self.dest)
        self.assertEqual(os.stat(self.dest).st_mode & 0o777, 0o600)
        self.assertIn('LLM_API_KEY=test.private-key\n', self.dest.read_text())

    def test_reject_unsafe_or_incomplete_environment(self):
        for content in (
            self.content.replace('LLM_API_KEY=test.private-key', 'LLM_API_KEY='),
            self.content + '\nPATH=/tmp\n',
            self.content + '\nLLM_API_KEY=duplicate\n',
            self.content.replace('test.private-key', '$(touch /tmp/unsafe)'),
            self.content.replace('REMOTE_CATALOG_URL=', 'REMOTE_CATALOG_URL=https://other.test'),
            self.content.replace('AGENT_MAX_CONCURRENT=1', 'AGENT_MAX_CONCURRENT=0'),
        ):
            with self.subTest():
                self.source.write_text(content)
                with self.assertRaises(ValueError):
                    module.prepare(self.source, self.dest)
                self.assertFalse(self.dest.exists())


if __name__ == '__main__':
    unittest.main()
