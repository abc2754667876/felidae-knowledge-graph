#!/usr/bin/env python3
"""Exercise the remote deployment transaction in a temporary local filesystem.

All service/network/privilege commands are replaced; no SSH or live server work.
"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class DeploymentTests(unittest.TestCase):
    def run_transaction(self, fail_agent=False, fail_nginx=False):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            base = root / 'opt/felidae-backend'
            new = base / 'releases/new'
            old = base / 'releases/old'
            unit = root / 'etc/systemd/system/felidae-backend.service'
            api = root / 'etc/nginx/sites-available/felidae-api.zhuanzhugk.com'
            web = root / 'etc/nginx/sites-available/felidae.zhuanzhugk.com'
            for file in (unit, api, web):
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('previous:' + file.name)
            enabled = root / 'etc/nginx/sites-enabled'
            enabled.mkdir()
            for file in (api, web):
                (enabled / file.name).symlink_to(file)
            auth = root / 'opt/neo4j/neo4j_auth.txt'
            auth.parent.mkdir(parents=True)
            auth.write_text('test/credential')
            old.mkdir(parents=True)
            (old / '.env').write_text('previous-environment')
            (base / 'current').symlink_to(old)
            new.mkdir()
            for name in ('server', '.env', 'run-server.sh', 'felidae-backend.service',
                         'test-agent.py', 'nginx-felidae-api.conf', 'nginx-felidae.conf'):
                (new / name).write_text('new:' + name)
            binary = root / 'bin'
            binary.mkdir()

            def stub(name, body):
                path = binary / name
                path.write_text('#!/bin/sh\n' + body + '\n')
                path.chmod(0o755)

            for name in ('systemctl', 'id', 'chown', 'flock'):
                stub(name, 'exit 0')
            stub('nginx', 'exit ' + ('1' if fail_nginx else '0'))
            stub('curl', '''printf '%s\\n' '{"status":"ready","taxonomyVersion":"MDD-2.5"}' ''')
            stub('python3', 'case "$*" in *--status-only) exit 0 ;; esac\nexit ' + ('1' if fail_agent else '0'))
            # Linux mv -T semantics on both macOS and Linux hosts.
            move = binary / 'mv'
            move.write_text(f'#!{sys.executable}\nimport os, sys\nos.replace(sys.argv[-2], sys.argv[-1])\n')
            move.chmod(0o755)
            deploy = Path(__file__).with_name('deploy.sh').read_text()
            remote = deploy.split("<<'REMOTE'\n", 1)[1].rsplit('\nREMOTE', 1)[0]
            remote = remote.replace('/opt/felidae-backend', str(base))
            remote = remote.replace('/etc/systemd/system/', str(root / 'etc/systemd/system') + '/')
            remote = remote.replace('/etc/nginx/', str(root / 'etc/nginx') + '/')
            remote = remote.replace('/opt/neo4j/', str(root / 'opt/neo4j') + '/')
            environment = dict(os.environ, PATH=str(binary) + os.pathsep + os.environ['PATH'])
            result = subprocess.run(['bash', '-s', '--', 'new'], input=remote, text=True,
                                    env=environment, capture_output=True, timeout=10)
            failed = fail_agent or fail_nginx
            self.assertEqual(result.returncode == 0, not failed, result.stderr)
            self.assertEqual((base / 'current').resolve(), old if failed else new)
            self.assertEqual((base / 'current/.env').read_text(), 'previous-environment' if failed else 'new:.env')
            for destination, source in ((unit, 'felidae-backend.service'),
                                        (api, 'nginx-felidae-api.conf'), (web, 'nginx-felidae.conf')):
                self.assertEqual(destination.read_text(), 'previous:' + destination.name if failed else 'new:' + source)

    def test_success_activates_environment_and_configs(self):
        self.run_transaction()

    def test_model_failure_restores_entire_release(self):
        self.run_transaction(fail_agent=True)

    def test_nginx_failure_restores_entire_release(self):
        self.run_transaction(fail_nginx=True)


if __name__ == '__main__':
    unittest.main()
