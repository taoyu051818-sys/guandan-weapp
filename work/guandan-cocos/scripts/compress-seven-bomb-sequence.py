#!/usr/bin/env python3
"""Prepare a mobile RGBA8 atlas from the supplied RGBA8 seven-bomb sequence.

Resolution conversion is lossy. Cropping, duplicate reuse and PNG
encoding are exact against the resampled reference, verified for every frame.
Requires Pillow; imports only this repository's reviewed rectangle packer.
"""
import argparse
import hashlib
import importlib.util
import json
import struct
from pathlib import Path

from PIL import Image, ImageChops

spec = importlib.util.spec_from_file_location('atlas_packer', Path(__file__).with_name('compress-authored-effects.py'))
packer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packer)
sha = lambda data: hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--size', type=int, default=512)
    args = parser.parse_args()
    assert 256 <= args.size <= 1024
    files = sorted(args.source.glob('*.png'))
    assert len(files) == 29
    args.out.mkdir(parents=True, exist_ok=False)
    frames, items, sources = [], {}, []
    for index, path in enumerate(files):
        assert int(path.stem.rsplit('_F', 1)[1]) == index
        data = path.read_bytes()
        assert struct.unpack('>IIBB', data[16:26]) == (1280, 720, 8, 6)
        # RGBA resize uses associated-alpha
        # filtering internally, preserving the glow against light/dark tables.
        image = Image.open(path).convert('RGBA').resize((args.size, args.size*9//16), Image.Resampling.LANCZOS)
        box = image.getchannel('A').getbbox()
        if box:
            l, t, r, b = box
            box = (max(0,l-2), max(0,t-2), min(args.size,r+2), min(args.size*9//16,b+2))
        else:
            box = (0, 0, 1, 1)
        crop = image.crop(box)
        key = sha(str(crop.size).encode()+crop.tobytes())
        items[key] = crop
        frames.append((image, box, key))
        sources.append({'frame':index, 'name':path.name, 'bytes':len(data), 'sha256':sha(data)})
    candidates = []
    for side in (512, 1024, 2048):
        if any(max(im.size)+4 > side for im in items.values()): continue
        placed = packer.pack(items, side)
        bounds = {}
        for page, x, y, w, h in placed.values():
            old = bounds.get(page,(0,0)); bounds[page] = (max(old[0],x+w+2),max(old[1],y+h+2))
        sizes = {p:(packer.power_of_two(w),packer.power_of_two(h)) for p,(w,h) in bounds.items()}
        candidates.append((sum(w*h for w,h in sizes.values()),len(sizes),side,placed,sizes))
    _,_,_,placements,sizes = min(candidates,key=lambda c:c[:3])
    atlases = {p:Image.new('RGBA',size) for p,size in sizes.items()}
    for key,(page,x,y,w,h) in placements.items(): atlases[page].paste(items[key],(x,y))
    pages = []
    for page, atlas in sorted(atlases.items()):
        path = args.out/f'seven-bomb-sheet-{page}.png'
        atlas.save(path,optimize=True,compress_level=9)
        pages.append({'file':path.name,'size':list(atlas.size),'bytes':path.stat().st_size,'sha256':sha(path.read_bytes())})
    frame_map = []
    for index,(reference,box,key) in enumerate(frames):
        page,x,y,w,h = placements[key];l,t,_,_ = box
        restored = Image.new('RGBA',reference.size)
        restored.paste(atlases[page].crop((x,y,x+w,y+h)),(l,t))
        assert ImageChops.difference(reference.getchannel('A'),restored.getchannel('A')).getbbox() is None
        diff = ImageChops.difference(reference,restored).convert('RGB')
        visible = reference.getchannel('A').point(lambda a:255 if a else 0)
        masked = Image.new('RGB',reference.size);masked.paste(diff,mask=visible)
        assert masked.getbbox() is None
        frame_map.append({'frame':index,'page':page,'rect':[x,y,w,h],'trimOffset':[l,t],
                          'originalSize':[args.size,args.size*9//16],
                          'offset':[l+w/2-args.size/2,args.size*9/32-t-h/2],
                          'referenceRgbaSha256':sha(reference.tobytes())})
    assert not frames[-1][0].getchannel('A').getbbox()
    report = {'method':'mobile associated-alpha downsample; exact atlas encoding before palette compression',
              'losslessToOriginal':False,'sourceSize':[1280,720],'runtimeSize':[args.size,args.size*9//16],
              'fps':30,'frames':29,'durationMs':29/30*1000,'uniqueAtlasCells':len(items),
              'sourcePngBytes':sum(r['bytes'] for r in sources),'atlasPngBytes':sum(p['bytes'] for p in pages),
              'decodedAtlasBytes':sum(w*h*4 for w,h in sizes.values()),'pages':pages,
              'verification':'all 29 frames: exact alpha and visible RGBA versus mobile resampled reference',
              'sources':sources,'frameMap':frame_map}
    (args.out/'compression.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({k:v for k,v in report.items() if k not in ('frameMap','sources')},ensure_ascii=False))


if __name__ == '__main__': main()
