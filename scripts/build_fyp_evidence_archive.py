#!/usr/bin/env python3
"""Build a standalone, curated QuantX FYP evidence bundle without local secrets."""

from __future__ import annotations

import hashlib
import io
import json
import subprocess
import tarfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'FYP_EVIDENCE' / 'quantx-fyp-evidence.tar.gz'
MANIFEST_PATH = ROOT / 'FYP_EVIDENCE' / 'EVIDENCE_MANIFEST.json'
SOURCES = (
    'README.md', 'CHANGELOG.md',
    'docs/ARCHITECTURE.md', 'docs/CRYPTOGRAPHIC_PROTOCOL.md',
    'docs/CRYPTOGRAPHIC_TEST_VECTORS.md', 'docs/KEY_MANAGEMENT.md',
    'docs/SECURITY_REMEDIATION.md', 'docs/THREAT_MODEL.md',
    'docs/ENDPOINT_AUTHORIZATION.md', 'docs/PROJECT_DATA_FLOW.md',
    'docs/SDK_INTEGRATION.md', 'docs/TESTING.md',
    'docs/FYP_IMPLEMENTATION_UPDATE.md', 'docs/INSTALLATION.md',
    'docs/REPOSITORY_CLEANUP.md',
    'FYP_EVIDENCE/README.md', 'FYP_EVIDENCE/TEST_RESULTS.md',
    'FYP_EVIDENCE/SCAN_RESULTS.md', 'FYP_EVIDENCE/SECURITY_REMEDIATION_MATRIX.md',
    'FYP_EVIDENCE/IMPLEMENTATION_CHANGES.md', 'FYP_EVIDENCE/LIMITATIONS.md',
    'FYP_EVIDENCE/SETUP_AND_REPRODUCTION.md', 'FYP_EVIDENCE/phase2-live-result.json',
    'FYP_EVIDENCE/sdk/independent-install-execution.txt',
    'sdk/quantx-pqc/README.md', 'sdk/quantx-pqc/CHANGELOG.md',
    'sdk/artifacts/SHA256SUMS.txt',
)
DIRS = ('FYP_EVIDENCE/screenshots', 'FYP_EVIDENCE/diagrams',
        'docs/benchmarks', 'sdk/quantx-pqc/examples')


def main() -> None:
    files = [ROOT / name for name in SOURCES]
    for directory in DIRS:
        files.extend(path for path in (ROOT / directory).rglob('*') if path.is_file())
    files.extend((ROOT / 'sdk' / 'artifacts' / f'quantx-pqc-sdk-{version}.tgz')
                 for version in ('0.2.0', '0.2.1'))
    files = sorted(set(files))
    for path in files:
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(ROOT):
            raise ValueError(f'Invalid evidence path: {path}')
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    manifest = {
        'schemaVersion': 1,
        'sourceCommit': commit,
        'note': 'Current working-tree documents may include uncommitted changes; archive file hashes are authoritative.',
        'files': {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
                  for path in files},
    }
    data = (json.dumps(manifest, indent=2, sort_keys=True) + '\n').encode()
    MANIFEST_PATH.write_bytes(data)
    with tarfile.open(OUTPUT, 'w:gz') as archive:
        for path in files:
            archive.add(path, arcname=str(path.relative_to(ROOT)), recursive=False)
        info = tarfile.TarInfo('EVIDENCE_MANIFEST.json')
        info.size = len(data)
        info.mode = 0o644
        archive.addfile(info, io.BytesIO(data))
    print(OUTPUT)
    print(f'{len(files)} evidence files; SHA-256: {hashlib.sha256(OUTPUT.read_bytes()).hexdigest()}')


if __name__ == '__main__':
    main()
