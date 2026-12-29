#!/usr/bin/env python3
"""Lossless re-encoding of reviewed delivery assets; never executes delivery tools.

Requires Pillow and zopfli. Output is separate from the input, and every PNG is
decoded and compared byte-for-byte in RGBA before it can enter the game.
"""
import argparse
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path

from PIL import Image
from zopfli.png import optimize

PACKAGES = {
    'triple-with-pair-v2': 'TRIPLE_WITH_PAIR_CENTERFLOW_PROGRAM_DELIVERY',
    'straight-v2': 'STRAIGHT_V02_PROGRAM_DELIVERY',
    'straight-flush-v2': 'STRAIGHT_FLUSH_V33_PROGRAM_DELIVERY',
    'four-bomb-v2': 'FOUR_BOMB_V09_PROGRAM_DELIVERY',
    'plate-v2': 'PLATE_V2_PROGRAM_DELIVERY',
    'tube-v2': 'TUBE_CENTERFLOW_PROGRAM_DELIVERY',
}


def compress(job):
    source, output = job
    before = source.read_bytes()
    if source.suffix == '.png':
        candidate = optimize(before, lossy_transparent=False, lossy_8bit=False,
                             num_iterations=5, num_iterations_large=3)
        after = candidate if len(candidate) < len(before) else before
        a = Image.open(io.BytesIO(before)).convert('RGBA')
        b = Image.open(io.BytesIO(after)).convert('RGBA')
        assert a.size == b.size and a.tobytes() == b.tobytes(), source
        verification = 'exact-decoded-RGBA'
    elif source.suffix == '.json':
        parsed = json.loads(before)
        after = json.dumps(parsed, ensure_ascii=False, separators=(',', ':')).encode()+b'\n'
        assert json.loads(after) == parsed
        verification = 'identical-JSON-values'
    else:
        after = before
        verification = 'unchanged'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(after)
    return {'file': output.name, 'before': len(before), 'after': len(after),
            'sourceSha256': hashlib.sha256(before).hexdigest(),
            'sha256': hashlib.sha256(after).hexdigest(), 'verification': verification}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--deliveries', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--groups', nargs='+', choices=PACKAGES, default=list(PACKAGES))
    args = parser.parse_args()
    groups = []
    for group in args.groups:
        package = PACKAGES[group]
        source = args.deliveries/package/'assets'/group
        jobs = [(p, args.out/group/p.name) for p in sorted(source.iterdir()) if p.is_file()]
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            files = list(pool.map(compress, jobs))
        resources = [r for r in files if not r['file'].endswith('.meta')]
        report = {'group': group, 'sourcePackage': package, 'before': sum(r['before'] for r in resources),
                  'after': sum(r['after'] for r in resources), 'files': files}
        groups.append(report)
        print(json.dumps({k: v for k, v in report.items() if k != 'files'}), flush=True)
    report = {'method': 'lossless-PNG-and-JSON-minification', 'groups': groups,
              'before': sum(g['before'] for g in groups), 'after': sum(g['after'] for g in groups)}
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out/'compression.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')


if __name__ == '__main__':
    main()
