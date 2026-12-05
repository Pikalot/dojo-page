# Aikido Parry: character sprites

`male.png` and `female.png` come from the hand-made sheet `frontend/assets-src/sprites/players-24-poses.png`,
converted by `frontend/scripts/import-player-sprites.py` (it also lists which pose is used for each frame).
`npc-male.png` and `npc-female.png` come from `frontend/assets-src/sprites/npc-16-poses.png` (top row
male, bottom row female, both with the full move set), converted by
`frontend/scripts/import-npc-sprites.py`.
For the art direction and the full list of moves to draw, see [DESIGN-BRIEF.md](DESIGN-BRIEF.md).
An artist can replace them with hand-drawn sprites. As long as the rules below are kept, the
game picks up the new art with no code changes.

All characters are original designs for this project. Please keep them original (no characters,
costumes or sprites from other games) and keep them suitable for children aged 10 and up: no
weapons, no blood.

## Files

| File | Character |
|---|---|
| `male.png` | The player: male aikidoka (white gi, dark hakama) |
| `female.png` | The player: female aikidoka (white gi, dark hakama, ponytail) |
| `npc-male.png` | Enemy: male, in gi and a black hakama (recoloured by the import). Punch and hurricane kick |
| `npc-female.png` | Enemy: female, in gi and a black hakama. The same moves as the male enemy |
| `sprites.json` | Frame size, feet point, scale and the list of frame names per sheet |

## Frame rules

- **Size**: every frame is **320 × 312 pixels**. Frames sit side by side in one row, in the order
  listed in `sprites.json` (frame 0 at x = 0, frame 1 at x = 320, and so on).
- **Feet point**: the point between the character's feet, on the floor, is at **(144, 296)** in
  every frame. The game places this point on the character's position.
- **Facing**: draw every frame **facing right**. The game mirrors frames when a character faces
  left. (One exception: `spinBehind` is part of the spin and is drawn as it should look.)
- **Scale**: 1 pixel = 3 game units. A standing character is about 45 pixels tall.
- **Background**: transparent. PNG, no smoothing; the game scales it up with crisp pixels.
- **Not in the frames**: health pips, glows and smoke. (There is no "!" warning: the wind-up pose is the warning.) The game draws
  those itself.

## Frames

### `male.png` and `female.png` (12 frames each, same order)

| Frame | When it shows |
|---|---|
| `stand` | Standing in a guard, fists at chest height |
| `walk1`, `walk2` | Walking (alternate every 150 ms) |
| `bow` | Bowing (rei) at the start of a game, and at a win |
| `strike` | The strike (J key) |
| `block` | Holding the parry key: open hands raised in front of the face |
| `grab` | Throw, part 1: catching the attacker's punch |
| `lead` | Throw, part 2: leading them up and off balance |
| `turn` | Throw, part 3: turning under (shown mirrored: facing the far side) |
| `follow` | Throw, part 4: bringing them down on the far side (shown mirrored) |
| `stumble` | After a mistimed parry |
| `hit` | Just been hit |

### `npc-male.png` and `npc-female.png` (20 frames each, same order)

| Frame | When it shows |
|---|---|
| `stand` | Standing, fists up |
| `walk1`, `walk2` | Walking |
| `windup` | Pulling the fist back before a punch (the punch's wind-up) |
| `punch` | The punch (its action and impact) |
| `pushed` | Pushed back by a strike |
| `caught` | Caught by the aikidoka at the start of a throw |
| `air1` to `air4` | Being thrown: rising, upside down over the aikidoka, coming down, about to land |
| `lying` | Lying on the floor, defeated (fades into smoke) |
| `crouch` | Crouching before the hurricane kick (its wind-up) |
| `hop` | Jumping into the kick (end of the wind-up) |
| `spinFront`, `spinToward`, `spinBehind`, `spinAway` | The spin (the kick's action), looped every 60 ms while it flies in |
| `lands` | Skidding after the kick, or after a miss |
| `kickHit` | The kick arriving (its impact) |

## Replacing the placeholders

1. Draw the frames in the order above and save each sheet with the same file name.
2. If a sheet gains or loses frames, update its `frames` list in `sprites.json`, keeping the
   names used above. A frame the game asks for but can't find is drawn as a plain block, so a
   missing frame is easy to spot.
3. Run the game (`npm run dev`, then `http://localhost:5173/game/`) and the tests (`npm test`).
   The renderer tests check that every frame the game uses exists in `sprites.json`.
4. Don't run `scripts/draw-game-sprites.py` any more: it is the old placeholder generator and
   would overwrite these sheets (and write the old walker/dasher sheets).
