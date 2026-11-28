#!/usr/bin/env python3
"""Plot observed browser samples directly from the preserved JSON dataset."""

from pathlib import Path
import json
import os

os.environ.setdefault('MPLCONFIGDIR', '/tmp/quantx-matplotlib-cache')
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.getenv('QUANTX_BROWSER_BENCHMARK_JSON', str(ROOT / 'docs' / 'benchmarks' / 'quantx-live-browser-benchmark.json')))
OUTPUT = Path(os.getenv('QUANTX_BROWSER_BENCHMARK_FIGURE', str(ROOT / 'docs' / 'benchmarks' / 'quantx-live-browser-latency.png')))

data = json.loads(DATA.read_text())
series = [
    ('Message delivery', data['messageDelivery']['statistics']),
    ('Vault unlock', data['vaultUnlock']['statistics']),
]
colors = ['#1769aa', '#e87522']
fig, ax = plt.subplots(figsize=(8.2, 5.0), constrained_layout=True)

for idx, (label, stats) in enumerate(series):
    samples = stats['samplesMs']
    jitter = [((i - (len(samples) - 1) / 2) * 0.075) for i in range(len(samples))]
    ax.scatter(
        [idx + offset for offset in jitter], samples, s=55, color=colors[idx], alpha=0.8,
        edgecolor='white', linewidth=0.7,
        label='Observed samples' if idx == 0 else None,
    )
    ax.scatter([idx], [stats['medianMs']], marker='_', s=600, linewidth=3, color='#333333', zorder=4,
               label='Median' if idx == 0 else None)
    ax.scatter([idx], [stats['meanMs']], marker='D', s=65, color=colors[idx], edgecolor='black',
               linewidth=0.5, zorder=5, label='Mean' if idx == 0 else None)
    ax.annotate(
        f"n={stats['sampleCount']}  mean={stats['meanMs']:.1f} ms\np95={stats['p95Ms']:.1f} ms",
        (idx, max(samples) * 1.12), ha='center', va='bottom', fontsize=9,
    )

ax.set_yscale('log')
ax.set_ylim(300, 3000)
ax.set_xlim(-0.35, 1.35)
ax.set_xticks(
    [0, 1],
    [f"Message delivery\n(n={series[0][1]['sampleCount']})",
     f"Vault unlock\n(n={series[1][1]['sampleCount']})"],
)
ax.set_ylabel('Elapsed time (ms, logarithmic scale)')
ax.set_title('QuantX browser workflow latency\nSingle local run; individual observed samples')
ax.grid(axis='y', which='both', alpha=0.25)
ax.legend(frameon=False, ncol=3, loc='upper center')
fig.text(
    0.5, -0.035,
    'Delivery includes backend persistence, polling, verification, decryption, and rendering. '
    'Nearest-rank p95 equals the maximum at these small n.',
    ha='center', fontsize=8,
)
fig.savefig(OUTPUT, dpi=220, bbox_inches='tight')
plt.close(fig)
print(OUTPUT)
