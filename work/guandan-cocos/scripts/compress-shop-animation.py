#!/usr/bin/env python3
"""Build a transparent, 90-frame shop icon runtime atlas; requires Pillow."""
import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

from PIL import Image, __version__ as pillow_version

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('sequence_compressor', Path(__file__).with_name('compress-authored-effects.py'))
packer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packer)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--group', default='shop')
    parser.add_argument('--source-dir', default='PNG')
    parser.add_argument('--first-frame', type=int, default=0)
    args = parser.parse_args()
    originals = packer.sequences(args.zip, lambda n: (n.startswith(args.source_dir + '/') or '/' + args.source_dir + '/' in n) and n.endswith('.png'), 90, args.first_frame, (512, 512))
    frames = [(name, data, image.convert('RGBa').resize((256, 256), Image.Resampling.LANCZOS).convert('RGBA'))
              for name, data, image in originals]
    # Atlas packing is lossless relative to these UI-resolution reference frames.
    report = packer.compress_group(args.group, {'shop': frames}, args.out)
    poster = args.out / args.group / 'poster.png'
    frames[0][2].save(poster, optimize=True, compress_level=9)
    report.update(sourceArchive=args.zip.name, sourceArchiveSha256=hashlib.sha256(args.zip.read_bytes()).hexdigest(), sourceSize=[512, 512], runtimeSize=[256, 256],
                  fps=30, durationSeconds=3, loop=True,
                  resizing='premultiplied-alpha Lanczos 512 to 256; spatially lossy, all 90 timeline frames retained',
                  pillowVersion=pillow_version,
                  originalDecodedRgbaBytes=90 * 512 * 512 * 4,
                  posterBytes=poster.stat().st_size,
                  posterSha256=hashlib.sha256(poster.read_bytes()).hexdigest(),
                  verification='all 90 atlas frames have exact alpha and visible RGBA versus the 256px resampled reference')
    report['runtimeBytes'] += report['posterBytes']
    report['savedPercent'] = round((1 - report['runtimeBytes'] / report['originalPngBytes']) * 100, 2)
    (args.out / 'shop-compression-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({k: v for k, v in report.items() if k != 'sources'}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
