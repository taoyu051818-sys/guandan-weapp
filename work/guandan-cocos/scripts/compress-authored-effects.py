#!/usr/bin/env python3
"""Pack user-supplied PNG sequences losslessly; requires Pillow, never executes ZIP content."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageChops

PADDING = 2
MAX_SIDE = 2048


def decoded(name):
    try:
        return name.encode('cp437').decode('utf8')
    except UnicodeError:
        return name


def digest(data):
    return hashlib.sha256(data).hexdigest()


def sequences(archive, selector, count, first, size):
    with ZipFile(archive) as z:
        selected = sorted((decoded(i.filename), i) for i in z.infolist()
                          if selector(decoded(i.filename)) and not i.filename.startswith('__MACOSX/'))
        assert len(selected) == count, (archive, len(selected), count)
        frames = []
        for index, (name, info) in enumerate(selected):
            assert int(Path(name).stem.rsplit('_', 1)[1]) == first + index
            data = z.read(info)
            image = Image.open(io.BytesIO(data)).convert('RGBA')
            assert image.size == size, (name, image.size)
            frames.append((name, data, image))
        return frames


def pack(items, side):
    pages = []
    placements = {}
    for key, image in sorted(items.items(), key=lambda item: (-item[1].height, -item[1].width, item[0])):
        w, h = image.width + PADDING * 2, image.height + PADDING * 2
        assert max(w, h) <= side
        choices = [(min(fw-w, fh-h), fw*fh-w*h, p, i, x, y)
                   for p, page in enumerate(pages) for i, (x, y, fw, fh) in enumerate(page)
                   if w <= fw and h <= fh]
        if not choices:
            pages.append([(0, 0, side, side)])
            choices = [(0, 0, len(pages)-1, 0, 0, 0)]
        _, _, p, _, x, y = min(choices)
        split = []
        for fx, fy, fw, fh in pages[p]:
            if x >= fx+fw or x+w <= fx or y >= fy+fh or y+h <= fy:
                split.append((fx, fy, fw, fh))
                continue
            if x > fx: split.append((fx, fy, x-fx, fh))
            if x+w < fx+fw: split.append((x+w, fy, fx+fw-x-w, fh))
            if y > fy: split.append((fx, fy, fw, y-fy))
            if y+h < fy+fh: split.append((fx, y+h, fw, fy+fh-y-h))
        pages[p] = [a for i, a in enumerate(split) if not any(
            i != j and b[0] <= a[0] and b[1] <= a[1] and b[0]+b[2] >= a[0]+a[2]
            and b[1]+b[3] >= a[1]+a[3] and (a != b or j < i) for j, b in enumerate(split))]
        placements[key] = (p, x+PADDING, y+PADDING, image.width, image.height)
    return placements


def power_of_two(value):
    return 2 ** math.ceil(math.log2(max(16, value)))


def compress_group(group, source_sequences, out):
    items, entries, sources = {}, {}, []
    original_bytes = original_pixels = frame_count = 0
    for seq_id, frames in source_sequences.items():
        width, height = frames[0][2].size
        references = []
        for name, data, image in frames:
            original_bytes += len(data); original_pixels += width*height; frame_count += 1
            sources.append({'path': name, 'sha256': digest(data), 'bytes': len(data)})
            box = image.getchannel('A').getbbox()
            if box is None:
                references.append(None)
                continue
            # Retain two transparent texels at the edge for bilinear filtering.
            x, y, r, b = box
            box = (max(0, x-2), max(0, y-2), min(width, r+2), min(height, b+2))
            crop = image.crop(box)
            key = digest(str(crop.size).encode()+crop.tobytes())
            items[key] = crop
            references.append({'cell': key, 'sourceRect': [box[0], box[1], crop.width, crop.height]})
        entries[seq_id] = {'width': width, 'height': height, 'fps': 30, 'frames': references}

    candidates = []
    for side in (512, 1024, MAX_SIDE):
        if any(max(im.size)+PADDING*2 > side for im in items.values()): continue
        placements = pack(items, side)
        bounds = {}
        for p, x, y, w, h in placements.values():
            old = bounds.get(p, (0, 0))
            bounds[p] = (max(old[0], x+w+PADDING), max(old[1], y+h+PADDING))
        sizes = {p: (power_of_two(w), power_of_two(h)) for p, (w, h) in bounds.items()}
        candidates.append((sum(w*h for w, h in sizes.values()), len(sizes), side, placements, sizes))
    _, _, _, placements, sizes = min(candidates, key=lambda item: item[:3])
    output = out/group; output.mkdir(parents=True, exist_ok=True)
    atlases = {p: Image.new('RGBA', size) for p, size in sizes.items()}
    for key, (p, x, y, _, _) in placements.items():
        atlases[p].paste(items[key], (x, y))
    pages, png_bytes = [], 0
    for p, atlas in sorted(atlases.items()):
        file = output/f'atlas-{p}.png'
        atlas.save(file, optimize=True, compress_level=9)
        png_bytes += file.stat().st_size
        pages.append({'path': f'effects/authored-v1/{group}/atlas-{p}/texture',
                      'width': atlas.width, 'height': atlas.height, 'sha256': digest(file.read_bytes())})
    for seq in entries.values():
        for frame in seq['frames']:
            if frame is not None:
                p, x, y, w, h = placements[frame.pop('cell')]
                frame.update(page=p, rect=[x, y, w, h])
    manifest = {'version': 1, 'alpha': 'straight', 'pages': pages, 'sequences': entries}
    manifest_file = output/'sequence.json'
    manifest_file.write_text(json.dumps(manifest, separators=(',', ':'))+'\n')

    # Reconstruct every original timeline frame. Alpha and every visible RGBA
    # pixel must be exact; only RGB hidden behind alpha=0 may be discarded.
    for seq_id, frames in source_sequences.items():
        for index, (_, _, original) in enumerate(frames):
            restored = Image.new('RGBA', original.size)
            frame = entries[seq_id]['frames'][index]
            if frame:
                p = frame['page']; x, y, w, h = frame['rect']; sx, sy, _, _ = frame['sourceRect']
                restored.paste(atlases[p].crop((x, y, x+w, y+h)), (sx, sy))
            assert ImageChops.difference(original.getchannel('A'), restored.getchannel('A')).getbbox() is None
            difference = ImageChops.difference(original, restored)
            difference.putalpha(255)
            masked = Image.new('RGBA', original.size)
            masked.paste(difference, mask=original.getchannel('A').point(lambda a: 255 if a else 0))
            assert masked.convert('RGB').getbbox() is None, (seq_id, index)

    runtime_bytes = png_bytes + manifest_file.stat().st_size
    return {'group': group, 'frames': frame_count, 'uniqueVisibleFrames': len(items),
            'originalPngBytes': original_bytes, 'atlasPngBytes': png_bytes, 'runtimeBytes': runtime_bytes,
            'savedPercent': round((1-runtime_bytes/original_bytes)*100, 2),
            'originalDecodedRgbaBytes': original_pixels*4,
            'atlasDecodedRgbaBytes': sum(w*h*4 for w, h in sizes.values()),
            'pages': [list(size) for _, size in sorted(sizes.items())],
            'verification': 'all timeline frames: exact alpha and visible RGBA pixels', 'sources': sources}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('triple', 'tap', 'plate', 'straight'): parser.add_argument('--'+name+'-zip', type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    old_inputs = (args.triple_zip, args.tap_zip, args.plate_zip)
    if any(old_inputs) and not all(old_inputs): parser.error('Provide triple, tap and plate archives together')
    if not any(old_inputs) and not args.straight_zip: parser.error('Provide an animation archive')
    groups = []
    if all(old_inputs):
        triple = sequences(args.triple_zip, lambda n: '/png_sequence/' in n and n.endswith('.png'), 36, 0, (512, 256))
        plate = sequences(args.plate_zip, lambda n: '/01_Runtime_Alpha_PNG/' in n and n.endswith('.png'), 30, 0, (960, 576))
        taps = {}
        for index, name in enumerate(('spade', 'heart', 'club', 'diamond', 'fa', 'fu', 'ji', 'cai'), 1):
            key = f'tap_{index:02d}_{name}'
            taps[key] = sequences(args.tap_zip, lambda n, key=key: '/PNG_Sequence/' in n and Path(n).name.startswith(key+'_') and n.endswith('.png'), 13, 1, (512, 512))
        groups.extend([('triple-with-pair', {'triple-with-pair': triple}), ('plate', {'plate': plate}), ('tap', taps)])
    if args.straight_zip:
        straight = sequences(args.straight_zip, lambda n: '/01_正式透明PNG序列/' in n and Path(n).name.startswith('straight_v02_') and n.endswith('.png'), 30, 0, (512, 256))
        groups.append(('straight', {'straight': straight}))
    report = {'compression': 'lossless RGBA crop + duplicate reuse + PNG optimization; original timing/canvas retained',
              'groups': [compress_group(group, seqs, args.out) for group, seqs in groups]}
    report['originalPngBytes'] = sum(g['originalPngBytes'] for g in report['groups'])
    report['runtimeBytes'] = sum(g['runtimeBytes'] for g in report['groups'])
    report['savedPercent'] = round((1-report['runtimeBytes']/report['originalPngBytes'])*100, 2)
    (args.out/'compression-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({**report, 'groups': [{k:v for k,v in g.items() if k != 'sources'} for g in report['groups']]}, ensure_ascii=False, indent=2))


if __name__ == '__main__': main()
