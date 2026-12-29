#!/usr/bin/env python3
"""Verify delivered palette pages reconstruct every audited B75 frame. Requires Pillow."""
import hashlib
import json
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]
assets = root / 'assets/game-assets/effects/seven-bomb-v3-b75'
report = json.loads((root / 'art-source/seven-bomb-v3-b75/compression.json').read_text())
frame_map = json.loads((assets / 'seven-bomb-frame-map.json').read_text())
sha = lambda data: hashlib.sha256(data).hexdigest()
pages = {}
for page in report['pages']:
    data = (assets / page['file']).read_bytes()
    assert len(data) == page['bytes'] and sha(data) == page['sha256']
    image = Image.open(assets / page['file']).convert('RGBA')
    assert list(image.size) == page['size']
    pages[page['file']] = image
assert len(report['frameMap']) == len(frame_map['frames']) == 29
assert frame_map['sequences']['seven-bomb-v3-b75.sequence'] == [f'F{i:02}' for i in range(29)]
for row in report['frameMap']:
    frame = frame_map['frames'][f"F{row['frame']:02}"]
    page = frame_map['pages'][row['page']]
    assert frame['page'] == page['id']
    assert frame['rect'] == row['rect']
    assert frame['originalSize'] == row['originalSize'] == [512, 288]
    x, y, width, height = frame['rect']
    # Recover full canvas placement from actual Cocos SpriteFrame offsets.
    ox, oy = frame['offset']
    left, top = 256 + ox - width/2, 144 - oy - height/2
    assert [left, top] == row['trimOffset'][:2]
    restored = Image.new('RGBA', (512, 288))
    restored.paste(pages[page['file']].crop((x, y, x+width, y+height)), (int(left), int(top)))
    assert sha(restored.tobytes()) == report['quantizationVerification']['frames'][row['frame']]['runtimeRgbaSha256']
    if row['frame'] == 28:
        assert restored.getchannel('A').getextrema() == (0, 0)
print('PASS: all 29 actual runtime frame maps reconstruct audited pixels; F28 strictly transparent')
