"""Turns the hand-made player sprite sheet into the game's male.png and female.png.

    python3 scripts/import-player-sprites.py

Source: assets-src/sprites/players-24-poses.png, two rows of 12 poses (male on top, female
below) on a light checkered background. For each pose this script:

1. Removes the background, starting from the edges of the sheet. The characters' dark outline
   stops it, so the white gi and shoes stay.
2. Shrinks the pose a little to the game's size (the same scale for every pose), keeping its
   own colours and smooth edges. The game draws these sheets with smoothing (`smooth` in
   sprites.json), so they stay sharp on large and high-resolution screens.
3. Places it in a 320 x 312 frame with the feet on the game's feet point (see sprites/README.md).

POSES maps each game frame to a pose on the sheet. Requires Pillow.

The male walk2 pose on the sheet shows the inner arm twice (a second hand and sleeve in front of
the fist), so the male walk2 frame is rebuilt from the female walk2 body, which is clean, with the
male's own head on it (see male_walk2_from_female).
"""
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'assets-src' / 'sprites' / 'players-24-poses.png'
OUT = ROOT / 'src' / 'game' / 'render' / 'sprites'

FW, FH = 320, 312
ORIGIN_X, ORIGIN_Y = 144, 296   # feet point; shoe soles sit 8 px below it
FIGURE_HEIGHT = 232             # height of the standing pose, in sheet pixels (174 stage units)

# Game frame -> (pose index on the sheet, counting from 0, left to right; mirror it?)
POSES = {
    'stand': (0, False),
    'walk1': (7, False),
    'walk2': (8, False),
    'bow': (9, False),
    'strike': (1, False),
    'block': (4, False),
    'grab': (3, False),
    'lead': (2, False),
    'turn': (5, False),
    'follow': (6, True),     # drawn facing left on the sheet; the game expects facing right
    'stumble': (10, False),
    'hit': (11, False),
}
ROWS = {'male': 0, 'female': 1}


def is_background(p):
    r, g, b, a = p
    return a < 40 or (min(r, g, b) > 200 and max(r, g, b) - min(r, g, b) < 28)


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
        if seen[i] or not is_background(px[x, y]):
            continue
        seen[i] = 1
        px[x, y] = (0, 0, 0, 0)
        if x > 0: queue.append((x - 1, y))
        if x < w - 1: queue.append((x + 1, y))
        if y > 0: queue.append((x, y - 1))
        if y < h - 1: queue.append((x, y + 1))
    return img


def runs(flags, min_gap):
    """(start, end) spans of True values, merging gaps shorter than min_gap."""
    spans, start, last = [], None, None
    for i, on in enumerate(flags):
        if on:
            if start is not None and i - last > min_gap:
                spans.append((start, last))
                start = None
            if start is None:
                start = i
            last = i
    if start is not None:
        spans.append((start, last))
    return spans


def find_figures(img):
    """Each pose's (bounding box, mask), row by row. Poses are found as separate shapes rather
    than by columns, because a ponytail can reach into the space of the pose beside it; the mask
    keeps only the pose's own pixels, so a neighbour's hair never ends up in its frame."""
    w, h = img.size
    alpha = img.split()[3].load()
    label = [0] * (w * h)
    parts = []                       # [count, left, top, right, bottom]
    for sy in range(h):
        for sx in range(w):
            if not alpha[sx, sy] or label[sy * w + sx]:
                continue
            n = len(parts) + 1
            box = [0, sx, sy, sx, sy]
            stack = [(sx, sy)]
            label[sy * w + sx] = n
            while stack:
                x, y = stack.pop()
                box[0] += 1
                box[1] = min(box[1], x); box[2] = min(box[2], y)
                box[3] = max(box[3], x); box[4] = max(box[4], y)
                for nx in (x - 1, x, x + 1):
                    for ny in (y - 1, y, y + 1):
                        if 0 <= nx < w and 0 <= ny < h and alpha[nx, ny] and not label[ny * w + nx]:
                            label[ny * w + nx] = n
                            stack.append((nx, ny))
            box.append({n})               # the shapes that make up this pose
            parts.append(box)
    big = [b for b in parts if b[0] >= 3000]
    small = [b for b in parts if 30 <= b[0] < 3000]
    # Loose bits (motion lines, a stray strand) join the pose whose box is nearest.
    for b in small:
        cx, cy = (b[1] + b[3]) / 2, (b[2] + b[4]) / 2
        near = min(big, key=lambda f: max(f[1] - cx, 0, cx - f[3]) + max(f[2] - cy, 0, cy - f[4]))
        if max(near[1] - cx, 0, cx - near[3]) + max(near[2] - cy, 0, cy - near[4]) < 25:
            near[1] = min(near[1], b[1]); near[2] = min(near[2], b[2])
            near[3] = max(near[3], b[3]); near[4] = max(near[4], b[4])
            near[5] |= b[5]
    mid = h / 2
    rows = [[b for b in big if (b[2] + b[4]) / 2 < mid], [b for b in big if (b[2] + b[4]) / 2 >= mid]]
    def figure(b):
        left, top, right, bottom = b[1], b[2], b[3] + 1, b[4] + 1
        mask = Image.new('L', (right - left, bottom - top))
        mp = mask.load()
        for y in range(top, bottom):
            for x in range(left, right):
                if label[y * w + x] in b[5]:
                    mp[x - left, y - top] = 255
        return (left, top, right, bottom), mask

    return [[figure(b) for b in sorted(row, key=lambda b: b[1])] for row in rows]


def feet_centre(sprite):
    """Middle of the lowest fifth of the figure, where the feet are."""
    w, h = sprite.size
    alpha = sprite.split()[3].load()
    xs = [x for y in range(h - max(1, h // 5), h) for x in range(w) if alpha[x, y] >= 128]
    return (min(xs) + max(xs)) / 2 if xs else w / 2


# Frame rows: above is the head, below is the body (the female's neck sits a little lower).
NECK = {'male': 165, 'female': 172}


def head_marks(img, neck):
    """The top of the head and the front of the face (furthest-forward opaque pixel above the
    neck, facing right). The front ignores a ponytail, which hangs behind."""
    alpha = img.getchannel('A').load()
    rows = [y for y in range(neck) if any(alpha[x, y] > 128 for x in range(FW))]
    top = rows[0]
    face = range(top + (neck - top) // 3, neck)
    front = max(x for y in face for x in range(FW) if alpha[x, y] > 128)
    return top, front


def male_walk2_from_female(male_walk1, female_walk2):
    """The female's walk2 body with the male's head (from his walk1) seated on its neck."""
    _, body_front = head_marks(female_walk2, NECK['female'])
    _, head_front = head_marks(male_walk1, NECK['male'])
    dx = body_front - head_front
    dy = NECK['female'] - NECK['male']
    out = Image.new('RGBA', (FW, FH))
    out.alpha_composite(female_walk2.crop((0, NECK['female'], FW, FH)), (0, NECK['female']))
    out.alpha_composite(male_walk1.crop((0, 0, FW, NECK['male'])), (dx, dy))
    return out


def main():
    sheet = remove_background(Image.open(SOURCE).convert('RGBA'))
    figures = find_figures(sheet)
    counts = [len(row) for row in figures]
    if counts != [12, 12]:
        raise SystemExit(f'expected two rows of 12 poses, found {counts}')

    stand_box = figures[0][0][0]
    stand_h = stand_box[3] - stand_box[1]
    scale = FIGURE_HEIGHT / stand_h

    shrunk = {}
    for key, row in ROWS.items():
        for i, (box, mask) in enumerate(figures[row]):
            crop = Image.new('RGBA', mask.size)
            crop.paste(sheet.crop(box), mask=mask)
            size = (max(1, round(crop.width * scale)), max(1, round(crop.height * scale)))
            # Resize with premultiplied alpha, so edges don't pick up a dark or light fringe.
            shrunk[key, i] = crop.convert('RGBa').resize(size, Image.Resampling.LANCZOS).convert('RGBA')

    cells = {}
    for key in ROWS:
        for frame, (pose, mirror) in POSES.items():
            small = shrunk[key, pose]
            if mirror:
                small = small.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            x = round(ORIGIN_X - feet_centre(small))
            y = ORIGIN_Y + 9 - small.height
            x = min(max(x, 0), FW - small.width)
            if small.width > FW or y < 0:
                raise SystemExit(f'{key} {frame}: pose does not fit in an {FW} x {FH} frame')
            frame_img = Image.new('RGBA', (FW, FH))
            frame_img.alpha_composite(small, (x, y))
            cells[key, frame] = frame_img

    cells['male', 'walk2'] = male_walk2_from_female(cells['male', 'walk1'], cells['female', 'walk2'])

    for key in ROWS:
        out = Image.new('RGBA', (FW * len(POSES), FH))
        for slot, frame in enumerate(POSES):
            out.alpha_composite(cells[key, frame], (slot * FW, 0))
        out.save(OUT / f'{key}.png', optimize=True)
    print('wrote male.png and female.png to', OUT, f'(scale {scale:.3f})')


main()
