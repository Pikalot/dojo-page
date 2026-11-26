"""Turns the hand-made enemy sheet into the game's walker.png and dasher.png.

    python3 scripts/import-npc-sprites.py                 # as drawn: gi and hakama
    python3 scripts/import-npc-sprites.py --pants white   # hakama recoloured to white gi trousers
    python3 scripts/import-npc-sprites.py --out DIR       # write somewhere else, e.g. to compare

Source: assets-src/sprites/npc-16-poses.png, two rows of 16 poses on a white background. The top
row (male) becomes the walker and the bottom row (female) the dasher. For each pose this script:

1. Removes the background, starting from the edges; the dark outline protects the white gi.
2. Drops what the game draws itself: the "!!" warning marks above the head and the smoke cloud.
   Dizzy stars, motion swirls and dust stay.
3. Scales every pose by the same amount, so a standing enemy is as tall as a standing player.
4. Places it in a 320 x 312 frame with the feet on the game's feet point.

STAND-INS until the artist redraws them (see POSES): `caught` reuses the punch pose (arm out, as
when the wrist is taken); `air1` to `air4` rotate the punch pose through the throw, so the held
arm keeps reaching out instead of curling into a ball; `pushed` reuses the second alert pose;
`spinBehind` mirrors `spinFront`; `kickHit` reuses the straight kick. The female row's lying pose has the male's hair in the source.

Requires Pillow.
"""
import argparse
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'assets-src' / 'sprites' / 'npc-16-poses.png'
OUT = ROOT / 'src' / 'game' / 'render' / 'sprites'

FW, FH = 320, 312
ORIGIN_X, ORIGIN_Y = 144, 296
FIGURE_HEIGHT = 232        # standing height in sheet pixels, the same as the male player

# Pose numbers on the sheet, counting from 0, left to right.
STAND, WALK1, WALK2, PUNCH, ALERT1, ALERT2, TUCK, BALL, LYING, KNEEL, CROUCH, HOP, SPIN1, SPIN2, KICK, LANDS = range(16)

# Game frame -> (pose, how to use it). The walker uses the first 12; the dasher all 20.
POSES = {
    'stand': (STAND, None),
    'walk1': (WALK1, None),
    'walk2': (WALK2, None),
    'windup': (ALERT1, None),
    'punch': (PUNCH, None),
    'pushed': (ALERT2, None),
    'caught': (PUNCH, None),
    'air1': (PUNCH, ('rotate', 50)),
    'air2': (PUNCH, ('rotate', 180)),
    'air3': (PUNCH, ('rotate', 250)),
    'air4': (PUNCH, ('rotate', 290)),
    'lying': (LYING, None),
    'crouch': (CROUCH, None),
    'hop': (HOP, None),
    # The spin uses the straight kick (support leg down, kicking leg level: 90 degrees) for the
    # front and back views. The game lifts all spin frames off the floor.
    'spinFront': (KICK, None),
    'spinToward': (SPIN1, None),
    'spinBehind': (KICK, ('mirror',)),
    'spinAway': (SPIN2, None),
    'lands': (LANDS, None),
    # The moment the kick lands: the same straight kick, lifted by the game to head height.
    'kickHit': (KICK, None),
}
SHEETS = {'walker': (0, list(POSES)[:12]), 'dasher': (1, list(POSES))}


def remove_background(img):
    w, h = img.size
    px = img.load()
    seen = bytearray(w * h)
    queue = deque()
    for x in range(w):
        queue.extend(((x, 0), (x, h - 1)))
    for y in range(h):
        queue.extend(((0, y), (w - 1, y)))
    while queue:
        x, y = queue.popleft()
        i = y * w + x
        if seen[i]:
            continue
        r, g, b, a = px[x, y]
        if not (min(r, g, b) > 200 and max(r, g, b) - min(r, g, b) < 28):
            continue
        seen[i] = 1
        px[x, y] = (0, 0, 0, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                queue.append((nx, ny))
    return img


def shapes(img):
    """Every separate shape: (label grid, [area, left, top, right, bottom, r, g, b, label])."""
    w, h = img.size
    px = img.load()
    label = [0] * (w * h)
    parts = []
    for sy in range(h):
        for sx in range(w):
            if not px[sx, sy][3] or label[sy * w + sx]:
                continue
            n = len(parts) + 1
            c = [0, sx, sy, sx, sy, 0, 0, 0, n]
            stack = [(sx, sy)]
            label[sy * w + sx] = n
            while stack:
                x, y = stack.pop()
                r, g, b, _ = px[x, y]
                c[0] += 1; c[5] += r; c[6] += g; c[7] += b
                c[1] = min(c[1], x); c[2] = min(c[2], y); c[3] = max(c[3], x); c[4] = max(c[4], y)
                for nx in (x - 1, x, x + 1):
                    for ny in (y - 1, y, y + 1):
                        if 0 <= nx < w and 0 <= ny < h and px[nx, ny][3] and not label[ny * w + nx]:
                            label[ny * w + nx] = n
                            stack.append((nx, ny))
            parts.append(c)
    return label, parts


def colour(c):
    return c[5] / c[0], c[6] / c[0], c[7] / c[0]


def is_smoke(c):
    r, g, b = colour(c)
    return c[0] > 1000 and max(r, g, b) - min(r, g, b) < 12 and 95 <= (r + g + b) / 3 <= 150


def is_yellow(c):
    r, g, b = colour(c)
    return r > b + 50 and g > b + 50


def find_poses(img):
    w, h = img.size
    label, parts = shapes(img)
    figures = [dict(box=c[1:5], labels={c[8]}) for c in parts if c[0] >= 8000]
    for c in parts:
        if c[0] >= 8000 or c[0] < 40 or is_smoke(c):
            continue
        left, top, right, bottom = c[1:5]
        cx, cy = (left + right) / 2, (top + bottom) / 2

        def gap(f):
            fl, ft, fr, fb = f['box']
            return max(fl - cx, 0, cx - fr) + max(ft - cy, 0, cy - fb)

        near = min(figures, key=gap)
        if gap(near) >= 25:
            continue
        if not is_yellow(c) and top < near['box'][1] - 10:
            continue        # "!!" marks above the head: the game draws its own warning
        fl, ft, fr, fb = near['box']
        near['box'] = [min(fl, left), min(ft, top), max(fr, right), max(fb, bottom)]
        near['labels'].add(c[8])
    rows = [sorted((f for f in figures if (f['box'][1] + f['box'][3]) / 2 < h / 2), key=lambda f: f['box'][0]),
            sorted((f for f in figures if (f['box'][1] + f['box'][3]) / 2 >= h / 2), key=lambda f: f['box'][0])]
    counts = [len(r) for r in rows]
    if counts != [16, 16]:
        raise SystemExit(f'expected two rows of 16 poses, found {counts}')

    out = []
    for row in rows:
        cut = []
        for f in row:
            left, top, right, bottom = f['box']
            crop = img.crop((left, top, right + 1, bottom + 1))
            mask = Image.new('L', crop.size)
            mp = mask.load()
            for y in range(top, bottom + 1):
                for x in range(left, right + 1):
                    if label[y * w + x] in f['labels']:
                        mp[x - left, y - top] = 255
            pose = Image.new('RGBA', crop.size)
            pose.paste(crop, mask=mask)
            cut.append(pose)
        out.append(cut)
    return out


def white_trousers(img):
    """Recolours the navy hakama to white gi trousers, keeping its shading and folds."""
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a and b > r + 12 and b > g + 6 and max(r, g, b) < 150:
                t = min(1.0, max(0.0, ((r + g + b) / 3 - 18) / 40))
                lo, hi = (178, 180, 190), (248, 248, 244)
                px[x, y] = tuple(round(lo[i] + (hi[i] - lo[i]) * t) for i in range(3)) + (a,)
    return img


def feet_centre(sprite):
    w, h = sprite.size
    alpha = sprite.split()[3].load()
    xs = [x for y in range(h - max(1, h // 5), h) for x in range(w) if alpha[x, y] >= 128]
    return (min(xs) + max(xs)) / 2 if xs else w / 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pants', choices=('hakama', 'white'), default='hakama')
    ap.add_argument('--out', type=Path, default=OUT)
    args = ap.parse_args()

    sheet = remove_background(Image.open(SOURCE).convert('RGBA'))
    rows = find_poses(sheet)
    scale = FIGURE_HEIGHT / rows[0][STAND].height
    args.out.mkdir(parents=True, exist_ok=True)

    for name, (row, frames) in SHEETS.items():
        out = Image.new('RGBA', (FW * len(frames), FH))
        for slot, frame in enumerate(frames):
            pose_no, how = POSES[frame]
            pose = rows[row][pose_no].copy()
            if args.pants == 'white':
                pose = white_trousers(pose)
            size = (round(pose.width * scale), round(pose.height * scale))
            pose = pose.convert('RGBa').resize(size, Image.Resampling.LANCZOS).convert('RGBA')
            if how and how[0] == 'mirror':
                pose = pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            if how and how[0] == 'rotate':
                # Thrown: turn the whole body around its middle, held arm leading. The game moves
                # the frame along the throw's arc, so it's centred on the body, not the feet.
                pose = pose.convert('RGBa').rotate(how[1], resample=Image.Resampling.BICUBIC, expand=True).convert('RGBA')
                pose = pose.crop(pose.getbbox())
                x = round(ORIGIN_X - pose.width / 2)
                y = round(ORIGIN_Y - FIGURE_HEIGHT * 0.45 - pose.height / 2)
            else:
                x = round(ORIGIN_X - feet_centre(pose))
                y = ORIGIN_Y + 9 - pose.height
            x = min(max(x, 0), FW - pose.width)
            y = max(y, 0)
            if pose.width > FW or pose.height > FH:
                raise SystemExit(f'{name} {frame}: pose does not fit in an {FW} x {FH} frame')
            cell = Image.new('RGBA', (FW, FH))
            cell.alpha_composite(pose, (x, y))
            out.alpha_composite(cell, (slot * FW, 0))
        out.save(args.out / f'{name}.png', optimize=True)
    print(f'wrote walker.png and dasher.png ({args.pants}) to', args.out, f'(scale {scale:.3f})')


main()
