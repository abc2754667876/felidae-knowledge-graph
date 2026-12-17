#!/usr/bin/env python3
"""Exercise the remote deployment transaction in a temporary local filesystem.

All service/network/privilege commands are replaced; no SSH or live server work.
"""
import ipaddress
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


REPO = Path(__file__).resolve().parents[2]


class PublicFilesTests(unittest.TestCase):
    def test_no_public_ipv4_in_deployment_docs_or_reports(self):
        paths = subprocess.check_output([
            'git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard',
            '--', '*.md', '*.env*.example', 'deploy/',
            'backend/deploy/', 'fronted/deploy/', 'data-pipeline/reports/',
        ], cwd=REPO).decode().split('\0')
        for path in filter(None, paths):
            for literal in re.findall(rb'(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])',
                                      (REPO / path).read_bytes()):
                try:
                    address = ipaddress.IPv4Address(literal.decode())
                except ValueError:
                    continue
                self.assertFalse(address.is_global, f'{path} 包含公网 IPv4 地址')


class DeploymentConfigTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        for directory in ('deploy', 'backend/deploy', 'fronted/deploy'):
            shutil.copytree(REPO / directory, self.root / directory,
                            ignore=shutil.ignore_patterns('.env*', '__pycache__'))
        self.config = self.root / '.env.deploy'
        self.env = dict(PATH=str(self.root) + os.pathsep + os.environ['PATH'])
        for name in ('git', 'go', 'npm', 'ssh', 'scp', 'rsync'):
            self.stub(name, 'exit 99')

    def stub(self, name, body):
        path = self.root / name
        path.write_text('#!/bin/sh\n' + body + '\n')
        path.chmod(0o755)

    def deploy(self, component, **env):
        return subprocess.run(['bash', f'{component}/deploy/deploy.sh'], cwd=self.root,
                              env={**self.env, **env}, capture_output=True, text=True, timeout=10)

    def test_missing_or_unsafe_target_stops_before_build(self):
        for component in ('fronted', 'backend'):
            for target in ('', '-oProxyCommand=bad', '$(touch marker)'):
                self.config.write_text(f'DEPLOY_TARGET={target}\n')
                result = self.deploy(component)
                self.assertEqual(result.returncode, 1)
                self.assertIn('DEPLOY_TARGET', result.stderr)
                self.assertFalse((self.root / 'marker').exists())

    def test_frontend_uses_environment_without_config_file(self):
        self.stub('git', 'echo abc123')
        self.stub('npm', 'mkdir -p dist/assets && echo ok > dist/index.html')
        self.stub('ssh', 'test "$5" = web-host')
        self.stub('rsync', 'exit 0')
        result = self.deploy('fronted', DEPLOY_TARGET='web-host', DEPLOY_WEB_DOMAIN='www.example.com')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_domain_stops_before_build(self):
        for domain in ('', 'https://www.example.com', "www.example.com'"):
            result = self.deploy('fronted', DEPLOY_TARGET='web-host', DEPLOY_WEB_DOMAIN=domain)
            self.assertEqual(result.returncode, 1)
            self.assertIn('DEPLOY_WEB_DOMAIN', result.stderr)

    def test_backend_renders_domains_and_honors_environment(self):
        self.config.write_text('DEPLOY_TARGET=local\nDEPLOY_API_DOMAIN=api.example.com\n'
                               'DEPLOY_WEB_DOMAIN=www.example.com\nDEPLOY_WEB_ALIAS=alt.example.com')
        sample = (REPO / 'backend/.env.example').read_text()
        (self.root / 'backend/.env').write_text(sample.replace('LLM_API_KEY=', 'LLM_API_KEY=test', 1))
        self.stub('git', 'echo abc123')
        self.stub('go', 'exit 0')
        self.stub('ssh', 'test "$5" = ci-host')
        self.stub('scp', 'for arg do case "$arg" in *.conf) cp "$arg" . ;; esac; done')
        for alias in ('', 'alt.example.com'):
            result = self.deploy('backend', DEPLOY_TARGET='ci-host', DEPLOY_WEB_ALIAS=alias)
            self.assertEqual(result.returncode, 0, result.stderr)
            api = (self.root / 'nginx-felidae-api.conf').read_text()
            web = (self.root / 'nginx-felidae.conf').read_text()
            self.assertIn('server_name api.example.com;', api)
            names = ('www.example.com ' + alias).strip()
            self.assertIn(f'server_name {names};', web)
            self.assertIn('/live/www.example.com/fullchain.pem', web)
            self.assertIn('https://$host$request_uri', web)
            self.assertNotIn('__', api + web)


class DeploymentTests(unittest.TestCase):
    def run_transaction(self, fail_agent=False, fail_nginx=False):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            base = root / 'opt/felidae-backend'
            new = base / 'releases/new'
            old = base / 'releases/old'
            unit = root / 'etc/systemd/system/felidae-backend.service'
            api = root / 'etc/nginx/sites-available/api.example.com'
            web = root / 'etc/nginx/sites-available/www.example.com'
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
            result = subprocess.run(['bash', '-s', '--', 'new', 'api.example.com',
                                     'www.example.com', 'alias.example.com'], input=remote, text=True,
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
