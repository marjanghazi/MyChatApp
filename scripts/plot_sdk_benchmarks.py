#!/usr/bin/env python3
"""Render an overview from the raw QuantX SDK benchmark JSON samples."""
import json
import os
from pathlib import Path

os.environ.setdefault('MPLCONFIGDIR', '/tmp/quantx-matplotlib-cache')
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.getenv('QUANTX_SDK_BENCHMARK_JSON', str(ROOT / 'docs' / 'benchmarks' / 'quantx-sdk-benchmark.json')))
OUTPUT = Path(os.getenv('QUANTX_SDK_BENCHMARK_FIGURE', str(ROOT / 'docs' / 'benchmarks' / 'quantx-sdk-benchmark.png')))

dataset = json.loads(DATA.read_text(encoding='utf-8'))
measurements = dataset['measurements']
BROWSER_DATA = ROOT / 'docs' / 'benchmarks' / 'quantx-live-browser-benchmark.json'
browser_dataset = json.loads(BROWSER_DATA.read_text(encoding='utf-8'))

fixed_names = [
    'ML-KEM-768 key generation',
    'ML-KEM-768 encapsulation',
    'ML-KEM-768 decapsulation',
    'ML-DSA-65 key generation',
    'ML-DSA-65 signing',
    'ML-DSA-65 verification',
    'HKDF-SHA256 derivation',
    'Full SDK message encryption 32 B',
    'Full SDK message decryption 32 B',
]
fixed = [next(row for row in measurements if row['name'] == name) for name in fixed_names]

fig, (ax1, ax2, ax3) = plt.subplots(1, 3, figsize=(20, 7), gridspec_kw={'width_ratios': [1.25, 1, 1.05]})
fig.suptitle('QuantX PQC SDK 0.2.0 — measured operation latency', fontsize=15, fontweight='semibold')

x = np.arange(len(fixed))
medians = np.array([row['medianMs'] for row in fixed])
p95 = np.array([row['p95Ms'] for row in fixed])
ax1.bar(x, medians, color='#2563a6', width=0.72, label='Median')
ax1.errorbar(x, medians, yerr=np.vstack([np.zeros(len(x)), np.maximum(0, p95 - medians)]),
             fmt='none', ecolor='#e37a27', capsize=3, linewidth=1.4, label='P95 upper bound')
short_names = [
    'ML-KEM\nkeygen', 'ML-KEM\nencap.', 'ML-KEM\ndecap.',
    'ML-DSA\nkeygen', 'ML-DSA\nsign', 'ML-DSA\nverify',
    'HKDF\nSHA-256', 'SDK encrypt\n32 B', 'SDK decrypt\n32 B',
]
ax1.set_xticks(x, short_names, fontsize=8)
ax1.set_ylabel('Latency (ms, log scale)')
ax1.set_yscale('log')
ax1.grid(axis='y', which='both', alpha=0.22)
ax1.legend(frameon=False, fontsize=8)
ax1.set_title('Cryptographic and complete envelope operations')

payload_sizes = [1024, 65536, 1048576]
series = [
    ('AES-GCM encrypt', 'AES-256-GCM encryption'),
    ('AES-GCM decrypt', 'AES-256-GCM decryption'),
    ('Attachment encrypt', 'Encrypted attachment encryption'),
    ('Attachment decrypt', 'Encrypted attachment decryption'),
]
for label, prefix in series:
    rows = [next(row for row in measurements if row['name'] == f'{prefix} {size} B') for size in payload_sizes]
    ax2.plot(payload_sizes, [row['medianMs'] for row in rows], marker='o', linewidth=1.8, label=label)
    ax2.scatter(payload_sizes, [row['p95Ms'] for row in rows], marker='x', s=34)
ax2.set_xscale('log', base=2)
ax2.set_yscale('log')
ax2.set_xticks(payload_sizes, ['1 KiB', '64 KiB', '1 MiB'])
ax2.set_xlabel('Payload size')
ax2.set_ylabel('Latency (ms, log scale)')
ax2.grid(which='both', alpha=0.22)
ax2.legend(loc='upper left', frameon=False, fontsize=7.5)
ax2.set_title('Encryption/decryption by payload size')

application_metrics = [
    ('SDK encrypt 32 B', next(row for row in measurements if row['name'] == 'Full SDK message encryption 32 B')),
    ('SDK decrypt 32 B', next(row for row in measurements if row['name'] == 'Full SDK message decryption 32 B')),
    ('Browser delivery', browser_dataset['messageDelivery']['statistics']),
    ('Vault unlock', browser_dataset['vaultUnlock']['statistics']),
]
x3 = np.arange(len(application_metrics))
medians3 = np.array([item[1]['medianMs'] for item in application_metrics])
p953 = np.array([item[1]['p95Ms'] for item in application_metrics])
ax3.bar(x3, medians3, color=['#2563a6', '#2563a6', '#2b8a65', '#9b59b6'], width=0.68)
ax3.errorbar(x3, medians3, yerr=np.vstack([np.zeros(len(x3)), np.maximum(0, p953 - medians3)]),
             fmt='none', ecolor='#e37a27', capsize=3, linewidth=1.4, label='P95 upper bound')
ax3.set_xticks(x3, [f'{name}\n(n={stats.get("sampleCount", stats.get("iterations"))})'
                    for name, stats in application_metrics], fontsize=8)
ax3.set_ylabel('Latency (ms, log scale)')
ax3.set_yscale('log')
ax3.grid(axis='y', which='both', alpha=0.22)
ax3.legend(frameon=False, fontsize=8)
tarball_kib = dataset['environment'].get('sdkTarballBytes')
bundle_kib = dataset['environment'].get('frontendGzipBundleBytes')
ax3.set_title(f'Complete app operations\nSDK tarball {tarball_kib / 1024:.1f} KiB · JS gzip {bundle_kib / 1024:.1f} KiB', fontsize=10)

env = dataset['environment']
fig.text(0.01, 0.01,
         f"Node {env['node']} · {env['platform']} · {env['cpuModel']} · {env['logicalCpuCount']} logical CPUs · "
         f"Noble PQ {env['noblePostQuantum']} · Hashes {env['nobleHashes']} · p95 uses nearest rank; crosses mark p95",
         fontsize=7.5, color='#444444')
fig.tight_layout(rect=(0, 0.045, 1, 0.94))
fig.savefig(OUTPUT, dpi=220, bbox_inches='tight')
print(OUTPUT)
