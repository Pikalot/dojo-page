"""Turns the hand-made enemy sheet into the game's npc-male.png and npc-female.png.

    python3 scripts/import-npc-sprites.py                 # gi and a black hakama (the default)
    python3 scripts/import-npc-sprites.py --pants hakama  # as drawn: the navy hakama
    python3 scripts/import-npc-sprites.py --pants white   # hakama recoloured to white gi trousers
    python3 scripts/import-npc-sprites.py --out DIR       # write somewhere else, e.g. to compare
    python3 scripts/import-npc-sprites.py --flip away     # the old throw: lands head away from the player

Source: assets-src/sprites/npc-16-poses.png, two rows of 16 poses on a white background. The top
row is the male enemy and the bottom row the female enemy; both have the full move set (punch
and hurricane kick), so both sheets get all 20 game frames. For each pose this script:

1. Removes the background, starting from the edges; the dark outline protects the white gi.
2. Drops what the game draws itself: the "!!" warning marks above the head and the smoke cloud.
   Dizzy stars, motion swirls and dust stay.
3. Scales every pose by the same amount, so a standing enemy is as tall as a standing player.
4. Places it in a 320 x 312 frame with the feet on the game's feet point.

STAND-INS until the artist redraws them (see POSES): `walk1` and `walk2` are the player's walk
frames with the enemy's head on them (the sheet's two walk poses have the same leg forward and
still hands), so run import-player-sprites.py first; `caught` reuses the punch pose (arm out, as
when the wrist is taken); `air1` to `air4` rotate the punch pose through the throw, so the held
arm keeps reaching out instead of curling into a ball; `pushed` reuses the second alert pose;
`spinBehind` mirrors `spinFront`; `kickHit` reuses the straight kick. The female row's lying pose has the male's hair in the source.

Requires Pillow.
"""
import argparse
import json
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'assets-src' / 'sprites' / 'npc-16-poses.png'
OUT = ROOT / 'src' / 'game' / 'render' / 'sprites'

FW, FH = 320, 312
ORIGIN_X, ORIGIN_Y = 144, 296
FIGURE_HEIGHT = 232        # standing height in sheet pixels, the same as the male player

# Pose numbers on the sheet, counting from 0, left to right.
STAND, WALK1, WALK2, PUNCH, ALERT1, ALERT2, TUCK, BALL, LYING, KNEEL, CROUCH, HOP, SPIN1, SPIN2, KICK, LANDS = range(16)

# Game frame -> (pose, how to use it). Both enemies use all of them.
POSES = {
    'stand': (STAND, None),
    'walk1': (WALK1, None),
    # The sheet's two walk poses have the same leg forward and still hands, so both walk
    # frames are rebuilt from the player's walk frames with this enemy's head (see
    # walking_like_player).
    'walk2': (WALK1, None),
    'windup': (ALERT1, None),
    'punch': (PUNCH, None),
    'pushed': (ALERT2, None),
    'caught': (PUNCH, None),
    # Angles for --flip away (the old throw: head back, under, landing head away from the
    # player). The default, --flip toward, turns the other way (the angles negated): the body
    # flips over the held wrist and lands head toward the player.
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
# Sheet name -> (row on the source sheet, frames). Game kind npcMale uses npc-male.png, and so on.
SHEETS = {'npc-male': (0, list(POSES)), 'npc-female': (1, list(POSES))}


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


def black_hakama(img):
    """Recolours the navy hakama to black, keeping its shading and folds, so the enemies are
    easy to tell from the players (who keep the navy hakama as drawn)."""
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a and b > r + 12 and b > g + 6 and max(r, g, b) < 150:
                t = min(1.0, max(0.0, ((r + g + b) / 3 - 18) / 40))
                lo, hi = (14, 14, 18), (66, 66, 74)
                px[x, y] = tuple(round(lo[i] + (hi[i] - lo[i]) * t) for i in range(3)) + (a,)
    return img


def feet_centre(sprite):
    w, h = sprite.size
    alpha = sprite.split()[3].load()
    xs = [x for y in range(h - max(1, h // 5), h) for x in range(w) if alpha[x, y] >= 128]
    return (min(xs) + max(xs)) / 2 if xs else w / 2


# Walking: the sheet's two walk poses have the same leg forward and the hands still, so the
# enemies walk exactly like the players instead. Each enemy walk frame is the player's walk frame
# (body, swinging hands, stepping legs) with the enemy's own head on top (cut at the neck), moved
# to follow the player's head (its bob and lean). The hakama is recoloured afterwards.
PLAYER_BODY = {'npc-male': 'male', 'npc-female': 'female'}
NECK = {'npc-male': 165, 'npc-female': 172}   # frame rows: above is head, below is body


def player_frame(sheet_key, frame):
    """A frame from a player sheet already in the game (written by import-player-sprites.py)."""
    meta = json.loads((OUT / 'sprites.json').read_text())
    entry = meta['characters'][sheet_key]
    sheet = Image.open(OUT / entry['image']).convert('RGBA')
    i = entry['frames'].index(frame)
    return sheet.crop((i * FW, 0, (i + 1) * FW, FH))


def head_marks(img, neck):
    """The top of the head and the front of the face (furthest-forward opaque pixel above the
    neck, facing right). The front ignores a ponytail, which hangs behind."""
    alpha = img.getchannel('A').load()
    rows = [y for y in range(neck) if any(alpha[x, y] > 128 for x in range(FW))]
    top = rows[0]
    face = range(top + (neck - top) // 3, neck)          # below the hair line
    front = max(x for y in face for x in range(FW) if alpha[x, y] > 128)
    return top, front


def walking_like_player(own_head_frame, name, frame):
    """The player's walk frame with this enemy's head on it."""
    neck = NECK[name]
    body_name = name
    # The male player's walk2 shows the inner arm twice (a second hand and sleeve in front of the
    # fist). The female's walk2 is clean, so the male enemy's walk2 is drawn on her body instead.
    if name == 'npc-male' and frame == 'walk2':
        body_name = 'npc-female'
    body_neck = NECK[body_name]
    body = player_frame(PLAYER_BODY[body_name], frame)
    head = own_head_frame.crop((0, 0, FW, neck))
    _, body_front = head_marks(body, body_neck)
    _, head_front = head_marks(own_head_frame, neck)
    dx = body_front - head_front
    if body_name == name:
        # Follow the player's head: the same bob as the player's walk1 -> this frame.
        body_top, _ = head_marks(body, neck)
        ref_top, _ = head_marks(player_frame(PLAYER_BODY[name], 'walk1'), neck)
        dy = body_top - ref_top
    else:
        # Seat the head on the other body's neck.
        dy = body_neck - neck
    out = Image.new('RGBA', (FW, FH))
    out.alpha_composite(body.crop((0, neck + dy, FW, FH)), (0, neck + dy))
    out.alpha_composite(head, (dx, dy))
    return out


# The thrown frames: where the held wrist ends up in each, written to throw-points.json so the
# game can pin it to the player's grip (draw.js, THROW_STYLE 'pinned').
WRIST_FRAMES = ('caught', 'air1', 'air2', 'air3', 'air4')
GAME_KEYS = {'npc-male': 'npcMale', 'npc-female': 'npcFemale'}


def fist_marker(pose):
    """A mask the size of the punch pose with a dot on the fist (the furthest-forward opaque
    pixels, facing right). It goes through the same resize, rotation and placing as the pose,
    so the dot shows where the wrist lands in the frame."""
    alpha = pose.getchannel('A').load()
    cols = [x for x in range(pose.width) if any(alpha[x, y] > 128 for y in range(pose.height))]
    front = cols[-1]
    pts = [(x, y) for x in range(front - 24, front + 1) for y in range(pose.height) if alpha[x, y] > 128]
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    marker = Image.new('L', pose.size)
    ImageDraw.Draw(marker).ellipse((cx - 6, cy - 6, cx + 6, cy + 6), fill=255)
    return marker


def centroid(mask):
    px = mask.load()
    total = sx = sy = 0
    for y in range(mask.height):
        for x in range(mask.width):
            v = px[x, y]
            if v:
                total += v
                sx += v * x
                sy += v * y
    return [round(sx / total), round(sy / total)]


def main():
    ap = argparse.ArgumentParser()
    # Enemies wear a black hakama by default; the players keep the navy one (FR: told apart).
    ap.add_argument('--pants', choices=('black', 'hakama', 'white'), default='black')
    ap.add_argument('--out', type=Path, default=OUT)
    # Must match THROW_FLIP in src/game/render/draw.js.
    ap.add_argument('--flip', choices=('toward', 'away'), default='toward')
    args = ap.parse_args()

    sheet = remove_background(Image.open(SOURCE).convert('RGBA'))
    rows = find_poses(sheet)
    scale = FIGURE_HEIGHT / rows[0][STAND].height
    args.out.mkdir(parents=True, exist_ok=True)

    wrists = {}
    for name, (row, frames) in SHEETS.items():
        out = Image.new('RGBA', (FW * len(frames), FH))
        for slot, frame in enumerate(frames):
            pose_no, how = POSES[frame]
            pose = rows[row][pose_no].copy()
            if args.pants == 'white':
                pose = white_trousers(pose)
            marker = fist_marker(pose) if frame in WRIST_FRAMES else None
            size = (round(pose.width * scale), round(pose.height * scale))
            pose = pose.convert('RGBa').resize(size, Image.Resampling.LANCZOS).convert('RGBA')
            if marker:
                marker = marker.resize(size, Image.Resampling.BILINEAR)
            if how and how[0] == 'mirror':
                pose = pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            if how and how[0] == 'rotate':
                # Thrown: turn the whole body around its middle, held arm leading. The game moves
                # the frame along the throw's arc, so it's centred on the body, not the feet.
                angle = how[1] if args.flip == 'away' else -how[1]
                pose = pose.convert('RGBa').rotate(angle, resample=Image.Resampling.BICUBIC, expand=True).convert('RGBA')
                box = pose.getbbox()
                pose = pose.crop(box)
                if marker:
                    marker = marker.rotate(angle, resample=Image.Resampling.BILINEAR, expand=True).crop(box)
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
            if marker:
                placed = Image.new('L', (FW, FH))
                placed.paste(marker, (x, y))
                # [wrist x, wrist y, lowest opaque row]: the game keeps that row above the floor.
                wrists.setdefault(GAME_KEYS[name], {})[frame] = centroid(placed) + [cell.getbbox()[3] - 1]
            if frame == 'walk1':
                own_head = cell          # the enemy's own walk pose, for its head
            if frame in ('walk1', 'walk2'):
                cell = walking_like_player(own_head, name, frame)
            if args.pants == 'black':
                # Last, so the walking legs taken from the player frames turn black too.
                cell = black_hakama(cell)
            out.alpha_composite(cell, (slot * FW, 0))
        out.save(args.out / f'{name}.png', optimize=True)
    print(f'wrote npc-male.png and npc-female.png ({args.pants}) to', args.out, f'(scale {scale:.3f})')

    # The enemies' wrist points; the players' grip points in the same file are measured by hand
    # and kept as they are.
    points_file = args.out / 'throw-points.json'
    points = json.loads(points_file.read_text()) if points_file.exists() else {}
    points.update(wrists)
    points_file.write_text(json.dumps(points, indent=2) + '\n')
    print('wrote the wrist points to', points_file)


main()
