"""
Run this in your backend folder (where keypoints/*.npy live) to see how many
instances you actually have per word:

    python audit_keypoints.py

It will print a word -> instance count table, sorted by count descending,
so you can see which of your target words already have multiple real
examples (great for DTW k-NN) vs only one (single-template matching only).
"""
import glob
from pathlib import Path
from collections import defaultdict
import numpy as np

KEYPOINTS_DIR = Path("keypoints")

counts = defaultdict(int)
frame_lens = defaultdict(list)

for f in sorted(glob.glob(str(KEYPOINTS_DIR / "*.npy"))):
    stem = Path(f).stem
    if "__" not in stem:
        continue
    label = stem.split("__", 1)[1]
    counts[label] += 1
    try:
        arr = np.load(f)
        frame_lens[label].append(arr.shape[0])
    except Exception as e:
        print(f"  could not read {f}: {e}")

print(f"\nTotal files: {sum(counts.values())}")
print(f"Unique words: {len(counts)}\n")

print(f"{'word':<20} {'instances':<10} {'frame range'}")
for word, c in sorted(counts.items(), key=lambda kv: -kv[1]):
    lens = frame_lens[word]
    print(f"{word:<20} {c:<10} {min(lens)}-{max(lens)}")

multi = sum(1 for c in counts.values() if c > 1)
print(f"\nWords with 2+ instances: {multi} / {len(counts)}")