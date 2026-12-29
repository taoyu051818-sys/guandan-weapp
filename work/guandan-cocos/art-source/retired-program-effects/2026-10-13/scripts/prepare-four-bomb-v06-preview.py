#!/usr/bin/env python3
"""Reconstruct an explicitly approximate Cocos preview from the supplied AE evidence.

Never runs delivery scripts. HD pixels come from the original PNGs; geometry,
lifetimes and frame samples come from native_validation.json. Pillow's font,
blur and interpolation are NOT an AE renderer. Keep that distinction in output.
"""
import argparse
import hashlib
import importlib.util
import io
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.dont_write_bytecode = True
S = 2
SIZE = 512
ORIGIN = (384, 18)  # Reference card centre (640,274), not fixed screen coordinates.


def descendants(props):
    for prop in props:
        if prop.get('enabled') is False or prop['matchName'] == 'ADBE Layer Styles':
            continue
        yield prop
        yield from descendants(prop.get('children', []))


def prop(props, name, default=None):
    return next((p for p in descendants(props) if p['matchName'] == name), {'value': default, 'keys': []})


def mix(a, b, t):
    if isinstance(a, list): return [mix(x, y, t) for x, y in zip(a, b)]
    if isinstance(a, dict): return {k: mix(a[k], b[k], t) for k in a}
    if isinstance(a, bool): return a
    return a + (b-a)*t


def sample(p, frame):
    keys = p.get('keys', [])
    if not keys: return p.get('value')
    time = frame/30
    if time <= keys[0]['t']: return keys[0]['v']
    for left, right in zip(keys, keys[1:]):
        if time <= right['t']:
            return mix(left['v'], right['v'], (time-left['t'])/(right['t']-left['t']))
    return keys[-1]['v']


def value(props, name, frame, default=None):
    return sample(prop(props, name, default), frame)


def rgba(color, opacity=100):
    return tuple(round(v*255) for v in color[:3]) + (round(255*opacity/100),)


def path_points(shape):
    verts = shape['vertices']; points = []
    for i, start in enumerate(verts):
        j = (i+1) % len(verts)
        c1 = [start[k]+shape['outTangents'][i][k] for k in range(2)]
        end = verts[j]; c2 = [end[k]+shape['inTangents'][j][k] for k in range(2)]
        for step in range(12):
            t = step/12
            points.append([(1-t)**3*start[k]+3*(1-t)**2*t*c1[k]+3*(1-t)*t*t*c2[k]+t**3*end[k] for k in range(2)])
    return points


def shape_layer(layer, frame, parent_offset=(0, 0), observed=None, parent_alpha=100):
    props = layer['props']
    transform = prop(props, 'ADBE Transform Group')['children']
    pos = observed['position'] if observed else value(transform, 'ADBE Position', frame, [0, 0])
    scale = observed['scale'] if observed else value(transform, 'ADBE Scale', frame, [100, 100])
    angle = observed['rotation'] if observed else value(transform, 'ADBE Rotate Z', frame, 0)
    opacity = observed['opacity'] if observed else value(transform, 'ADBE Opacity', frame, 100)
    opacity = max(0, min(100, opacity*parent_alpha/100))
    image = Image.new('RGBA', (SIZE*S, SIZE*S))
    if opacity == 0 or (observed and not observed['active']): return image
    points = prop(props, 'ADBE Vector Shape').get('value')
    if points is not None: points = path_points(value(props, 'ADBE Vector Shape', frame))
    else:
        size = value(props, 'ADBE Vector Ellipse Size', frame, [0, 0])
        points = [[math.cos(i*math.tau/100)*size[0]/2, math.sin(i*math.tau/100)*size[1]/2] for i in range(100)]
    a = math.radians(angle)
    def convert(p):
        x, y = p[0]*scale[0]/100, p[1]*scale[1]/100
        return ((pos[0]+parent_offset[0]-ORIGIN[0]+x*math.cos(a)-y*math.sin(a))*S,
                (pos[1]+parent_offset[1]-ORIGIN[1]+x*math.sin(a)+y*math.cos(a))*S)
    points = [convert(p) for p in points]
    draw = ImageDraw.Draw(image)
    fill = value(props, 'ADBE Vector Fill Color', frame)
    if fill is not None:
        draw.polygon(points, fill=rgba(fill, opacity*value(props, 'ADBE Vector Fill Opacity', frame, 100)/100))
    stroke = value(props, 'ADBE Vector Stroke Color', frame)
    if stroke is not None:
        width = value(props, 'ADBE Vector Stroke Width', frame, 1)*sum(scale[:2])/200
        draw.line(points+[points[0]], fill=rgba(stroke, opacity), width=max(1, round(width*S)), joint='curve')
    blur = value(props, 'ADBE Gaussian Blur 2-0001', frame, 0)*sum(scale[:2])/200
    if blur:
        # AE's Gaussian Blur is not Pillow's sigma; this is a preview approximation.
        alpha = image.getchannel('A').filter(ImageFilter.GaussianBlur(blur*S/2))
        image = Image.new('RGBA', image.size, rgba(fill or stroke or [1, 1, 1])); image.putalpha(alpha)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--font', required=True, type=Path)
    args = parser.parse_args(); args.out.mkdir(parents=True, exist_ok=True)
    native_path = args.delivery/'checks/native_validation.json'
    native = json.loads(native_path.read_text())
    assert len(native['frames']) == 34 and native['fps'] == 30 and native['smokeCount'] == native['moteCount'] == 6
    comps = {c['name']: c['layers'] for c in native['compStructure']}
    master = {l['name']: l for l in comps['BOMB_I_V06_MASTER']}
    observed = {l['name']: l['frames'] for l in native['newEffects']}
    # Native title lettering in the delivery uses this installed macOS font.
    font = ImageFont.truetype(str(args.font), 120*S, index=11)
    assert font.getname() == ('PingFang SC', 'Semibold')
    title = Image.new('RGBA', (384*S, 192*S))
    ImageDraw.Draw(title).text((192.73667*S, 138.659912*S), '四炸', font=font, anchor='ms',
                              fill='#FFE99A', stroke_width=7*S, stroke_fill='#B96D49')
    # Horizontal font scale and 14-degree forward lean, then original inner scale.
    skew = math.tan(math.radians(14))
    title = title.transform(title.size, Image.Transform.AFFINE,
                            (1/.94, skew, -192*S*(1/.94-1)-skew*96*S, 0, 1, 0), Image.Resampling.BICUBIC)
    shadow = Image.new('RGBA', title.size, '#8C4B32')
    shadow.putalpha(title.getchannel('A').filter(ImageFilter.GaussianBlur(1.5*S)).point(lambda a: round(a*.25)))
    shadow.alpha_composite(title); title = shadow.resize((132*S, 60*S), Image.Resampling.LANCZOS)
    title.save(args.out/'title-reconstruction.png')
    sequence = []; selected = {}
    for frame in native['frames']:
        f = frame['f']; image = Image.new('RGBA', (SIZE*S, SIZE*S))
        # Preserve AE back-to-front ordering; independent smoke/motes never inherit exit opacity.
        for comp_name, anchor in [('08_AFTERGLOW', (100, 100)), ('06_IMPACT_RING', (200, 200))]:
            for layer in reversed(comps[comp_name]):
                image.alpha_composite(shape_layer(layer, f, (630-anchor[0], 297-anchor[1]), parent_alpha=frame['exitOpacity']))
        for i in range(6, 0, -1):
            name = f'SMOKE_{i:02d}'
            image.alpha_composite(shape_layer(master[name], f, observed=observed[name][f]))
        if frame['HDActive']:
            path = args.delivery/'assets/hd_explosion_60fps'/f"TUTU_BOMB_EXPLOSION_HD_{frame['HDFrame']:04d}.png"
            data = path.read_bytes(); selected[path.name] = data
            hd = Image.open(io.BytesIO(data)).convert('RGBA').resize((315*S, 315*S), Image.Resampling.LANCZOS)
            hd.putalpha(hd.getchannel('A').point(lambda a: round(a*frame['HDOpacity']/100)))
            image.alpha_composite(hd, (round((630-785*.21-ORIGIN[0])*S), round((297-1070*.21-ORIGIN[1])*S)))
        for comp_name, anchor in [('07_EXTRA_SPARKS', (210, 210)), ('04_IMPACT_FLASH', (100, 100))]:
            for layer in reversed(comps[comp_name]):
                image.alpha_composite(shape_layer(layer, f, (630-anchor[0], 297-anchor[1]), parent_alpha=frame['exitOpacity']))
        for i in range(6, 0, -1):
            state = observed[f'LIGHT_MOTE_{i:02d}'][f]
            if not state['active']: continue
            for layer in reversed(comps[f'MOTE_{i:02d}']):
                tr = prop(layer['props'], 'ADBE Transform Group')['children']
                center = value(tr, 'ADBE Position', f, [24, 24])
                obs = dict(state, position=[state['position'][0]+(center[0]-24)*state['scale'][0]/100,
                                            state['position'][1]+(center[1]-24)*state['scale'][1]/100],
                           opacity=state['opacity']*value(tr, 'ADBE Opacity', f, 100)/100)
                image.alpha_composite(shape_layer(layer, f, observed=obs))
        if frame['titleOpacity']:
            t = title.resize((round(title.width*frame['titleScale'][0]/100), round(title.height*frame['titleScale'][1]/100)), Image.Resampling.LANCZOS)
            t.putalpha(t.getchannel('A').point(lambda a: round(a*frame['titleOpacity']/100)))
            image.alpha_composite(t, (round((629.5-ORIGIN[0])*S-t.width/2), round((297-ORIGIN[1])*S-t.height/2)))
        if f in (0, 33): image = Image.new('RGBA', image.size)
        image = image.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
        path = args.out/f'preview_{f:04d}.png'; image.save(path, optimize=True)
        sequence.append((path.name, path.read_bytes(), image))
    spec = importlib.util.spec_from_file_location('packer', Path(__file__).with_name('compress-authored-effects.py'))
    packer = importlib.util.module_from_spec(spec); spec.loader.exec_module(packer)
    result = packer.compress_group('four-bomb-v06', {'four-bomb-v06': sequence}, args.out)
    report = {'status': 'programmatic-preview-not-AE-pixel-equivalent', 'fps': 30, 'frames': 34,
              'deliveryEvidenceSha256': hashlib.sha256(native_path.read_bytes()).hexdigest(),
              'referenceImpact': [630, 297], 'referenceCardCentre': [640, 274], 'canvasOrigin': list(ORIGIN),
              'differences': ['font rasterization/shadow', 'Gaussian blur kernel', 'unsampled shape-key interpolation and motion blur', 'HD resampling at authored 21% display size'],
              'sourceHdAllBytes': sum(p.stat().st_size for p in (args.delivery/'assets/hd_explosion_60fps').glob('*.png')),
              'sourceHdUsedBytes': sum(map(len, selected.values())),
              'sourceHdUsedFrames': [{'file': name, 'sha256': hashlib.sha256(data).hexdigest()} for name, data in selected.items()],
              'groups': [result]}
    (args.out/'compression-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='sources'}, ensure_ascii=False))


if __name__ == '__main__': main()
