# Data Model: Aikido Parry Mini-Game

Everything here lives in memory in one browser tab, for one player. Nothing is sent to a server
or stored in a database. The only things kept between visits are the preferences at the end.

Times are in milliseconds of simulation time. Positions are in world units on a fixed
960 × 540 stage that is scaled to fit the screen.

## GameSession

One player's game (spec: Game session).

| Field | Type | Notes |
|---|---|---|
| phase | enum | See state machine below |
| time | number | Simulation time since the game started, in ms. Stops while paused |
| seed | number | Seeds the random generator, so tests can replay a game exactly |
| easyMode | boolean | Fixed when the game starts |
| waveIndex | number | 0 to 4 (5 waves) |
| player | Player | |
| enemies | Enemy[] | Enemies currently on the stage |
| pendingSpawns | Spawn[] | Enemies of the current wave still to appear |
| stats | Stats | |
| events | GameEvent[] | Things that happened during the last step, for sound, effects and announcements |

**State machine (`phase`)**

```text
ready ──start──▶ entering ──▶ waveIntro ──(2 s)──▶ fighting ──wave cleared──▶ waveIntro (next wave)
                                                    │                 └──last wave cleared──▶ leaving ──▶ won
                                         └──player health 0──▶ lost
fighting/waveIntro ──pause──▶ paused ──resume──▶ (phase before pausing)
won / lost ──play again──▶ ready (new session, new seed)
```

- `entering`: the entrance. The player walks in from x -40 to x 100 at 200 per second, bows
  for 1000 ms (`action: 'bowing'`), then walks to the middle (x 480). Movement keys are
  remembered but don't move the player; parry and strike are ignored. Ends with
  `fightStarted`. (Until waves exist, `entering` leads straight to `fighting`.)
- `leaving` (with waves, US2): after the last wave the player bows again, the UI closes the
  dojo doors, then the phase becomes `won` and the results show.
- `paused` remembers the phase it came from. Simulation time doesn't advance while paused.
- Input is ignored in `waveIntro`, `paused`, `won` and `lost`, except pause/resume keys.

## Player

| Field | Type | Notes |
|---|---|---|
| x, y | number | Feet position on the floor area |
| facing | -1 or 1 | Left or right |
| health | number | Starts at 20. A punch takes 1 to 2, a hurricane kick 3 to 6, double from behind (critical). At 0 the game is over (`lost`) |
| action | enum | `idle`, `moving`, `striking`, `throwing`, `stumbling`, `hit`, `blocking`, and during the entrance `entering`, `bowing` |
| actionEndsAt | number | When the current action finishes |
| stumbleUntil | number | Set by a missed parry: `press + 500` (FR-006) |
| parryReadyAt | number | Parry presses before this time are ignored: `press + window` after every press (FR-006) |
| strikeReadyAt | number | Strike presses before this time are ignored: `press + 800` (FR-007a) |
| guard | object or null | While the parry key is held: `{ since, parried, blocked }`. `parried` is true if the press was a parry; `blocked` becomes true when it blocks a hit (FR-006a) |

Rules:
- Movement stays inside the floor band (FR-001).
- During `throwing` the player can't be hit (the throw lasts 500 ms, as long as the thrown
  enemy's flight).
- Hold to block (FR-006a): a parry press that isn't a parry (and isn't late) starts a guard and
  doesn't stumble yet; the player stands still in `blocking`. A hit that lands while the key is
  still held is blocked: no damage, no points (event `blocked`). Letting go before any hit was
  blocked, while an attack is on its way (an enemy on the player's line in `windingUp`,
  `dashWindUp` or `spinning`), counts as a miss: `stumbleUntil = release + 500` (event
  `missedParry(early)`). With no attack on its way, letting go just lowers the guard. A late
  press (an attack in reach landed in the last window) stumbles at once, as before.
- `hit` lasts 300 ms, after which the player can act again.

## Enemy

| Field | Type | Notes |
|---|---|---|
| id | number | Unique within the session |
| kind | enum | `npcMale` or `npcFemale` (same moves) |
| plan | enum or null | The next attack it is going for, `punch` or `kick`, chosen when it starts approaching (chance by difficulty) |
| x, y | number | |

| health | number | Starts at 4. A strike removes 1. Defeated at 0 (FR-008) |
| action | enum | See state machine below |
| actionStartedAt | number | |
| lineY | number or null | While dashing: the line (y) fixed when the dash started (FR-001b) |
| attackLandsAt | number or null | Set while winding up; the parry window ends here |
| fromX, toX | number | Start and end of a throw or push-back. A normal throw ends right beside the player on the far side; a critical throw ends 70 to 140 units from the player on the far side |
| nextAttackNotBefore | number | The enemy can't start a wind-up before this time. Set by a strike to `strike time + random(400..600)` from the seeded generator (FR-007) |
| delayUsed | boolean | True once a strike has delayed this enemy; cleared when it next attacks, so it can't be held off forever |
| special | boolean | True for the hurricane kick (3 to 6 damage) |
| comboArmed | boolean | True after the player strikes this enemy; a successful parry of its next attack is a perfect parry (FR-007b). Cleared when that attack resolves |

**State machine (`action`)**

```text
approaching ──lined up (|dy| <= 20) and in range──▶ windingUp (punch) ──attackLandsAt──▶ attacking ──▶ recovering ──▶ approaching
approaching ──(plan kick, lined up, 250 to 450 away)──▶ dashWindUp (500 ms crouch) ──▶ spinning
spinning (whirlwind kick: airborne, travels along its line at 300 per second to a spot beside
          where the player stood; attackLandsAt = when it gets there) ──lands──▶ resolve the hit
          (player off its line: misses, skids 150 units ──▶ recovering 600 ms)
windingUp / spinning ──parried──▶ thrown ──lands──▶ defeated ──(400 ms smoke)──▶ removed
any enemy touched by a thrown enemy ──▶ defeated (by thrownInto)
approaching ──struck──▶ pushedBack ──(300 ms)──▶ approaching   (health 0 after the strike ──▶ defeated)
windingUp ──struck, delayUsed false──▶ pushedBack (wind-up cancelled, delay set)
windingUp ──struck, delayUsed true──▶ stays windingUp, pushed back 60 units, attackLandsAt unchanged
  (a strike sets nextAttackNotBefore and delayUsed only when delayUsed is false;
   every strike sets comboArmed)
```

- `windingUp` (the punch) lasts 700 ms (wind-up 450, action 150, impact 100). There is no warning cue
  (FR-003): the wind-up pose is the tell, and the technique's sound plays as its action starts.
  For the whirlwind kick the wind-up is `dashWindUp` (the crouch) and the hop, and the
  parry window ends at `attackLandsAt`, the landing.
- `attacking`: if the player wasn't parrying successfully, they lose 1 to 2 health (punch) or
  3 to 6 (hurricane kick, the **special move**), doubled when the hit lands on their back; an
  enemy attacking without
  dashing does the normal 10. When the attack resolves (hit or parried), `delayUsed`,
  `comboArmed` and `special` are cleared. A strike that cancels the wind-up also clears
  `special`.
- Struck enemies in other actions (`dashing`, `attacking`, `recovering`, `thrown`, `down`) are
  not affected by a strike.
- Enemies have 4 health points. A strike removes 1; a successful parry defeats the enemy at
  once whatever its health (FR-008). An enemy whose health reaches 0 from strikes is defeated
  (fewer points than a throw). An enemy hit by a thrown body is defeated too.
- Approaching enemies move toward the player's x and also step toward the player's y. They only
  start a wind-up when lined up (`|dy| <= 20`).
- Dodging: when an attack lands, it hits only if `|dy| <= 20` at that moment; otherwise it
  misses (event `dodged`) and the enemy goes to `recovering` (FR-001a).
- `thrown` enemies fly away from the player and become `defeated` when they land. Any other
  enemy they touch on the way (within the chain radius and the line tolerance) is `defeated`
  at once, by `thrownInto`, worth 100 points like a throw. (The `down` action is no longer used.)
- `defeated` enemies play a smoke effect for 400 ms and are then removed. Score goes up.

## Distances (tuning)

Starting values in stage units (the stage is 960 × 540), to be adjusted in play-testing. All
live in `tuning.js`.

| Value | Units | Used for |
|---|---|---|
| Player reach (parry and strike) | 90 across, and within the line tolerance | "within reach" |
| Line tolerance (depth) | 20 up or down | Attacks, parries, strikes, dashes and knock-downs connect only within this (FR-001a) |
| Kick overshoot | 150 | How far an enemy skids after its hurricane kick misses |
| Enemy attack range | 80 | An enemy going for a punch starts its wind-up at this distance or closer |
| Kick range | 250 to 450 (waits at 330) | An enemy going for a kick keeps to this band and crouches inside it |
| Walk speed: player / enemy | 220 / 120 per second | Movement |
| Whirlwind kick speed | 300 per second | Travel while spinning (slow enough to react to) |
| Stand-off | 70 | Enemies stop this far from the player; the kick lands here |
| Strike push-back | 60 | `pushedBack`, and the push on a delayed wind-up |
| Throw landing: normal / critical | 45 / 70 to 140 from the player, on the far side | Where a thrown enemy lands (critical: seeded random in the range, 3 to 6 feet) |
| Chain knock-down radius | 40 across, and within the line tolerance | A thrown enemy touching another on its way |

## Parry judgment

Every attack has four phases (FR-004): **wind-up** until `actionStartsAt`, **action** until
`impactStartsAt`, **impact** until `attackLandsAt` (the contact, when the hit lands), then
follow-through. A punch: wind-up 450 ms, action 150 ms, impact
100 ms; easy mode doubles action and impact. The whirlwind kick: the crouch and a 120 ms hop
are the wind-up, the spin is the action, the 100 ms landing is the impact.

A press at time `p`:

| Condition | Result |
|---|---|
| `p < parryReadyAt`, `p < stumbleUntil`, or the player is throwing | **Ignored** (no cooldown restarted) |
| An enemy within reach, **that the player faces**, is in its action (`actionStartsAt <= p < impactStartsAt`) | **Perfect parry**: critical throw |
| ... is in its impact (`impactStartsAt <= p <= attackLandsAt`) | **Parry**: throw, dropped right beside the player |
| An attack within reach made contact in the last 250 ms (500 easy) | **Late**: `stumbleUntil = p + 500` |
| Otherwise (wind-up, or nothing coming) | **Guard**: hold to block (see Player rules) |

- Every press that isn't ignored sets `parryReadyAt = p + 250` (500 in easy mode) (FR-006).
- A strike + parry combo (`comboArmed`) is perfect in the impact too (FR-007b).
- When several enemies qualify, the one whose contact comes soonest is thrown; if tied, the
  nearest. The others can still hit.
- Facing (FR-006b): a block also needs the attacker in front. With their back to the attacker,
  the player is hit whatever they hold.

## Strike judgment

A strike press at time `s`:

| Condition | Result |
|---|---|
| `s < strikeReadyAt` | **Ignored** |
| Otherwise | `strikeReadyAt = s + 800`. The nearest enemy within reach (90 units) that is `approaching` or `windingUp` is pushed back (see enemy rules). If none is in reach, the strike still plays and the cooldown still starts |

## Difficulty, waves and spawning

The fight builds up as enemies are defeated (`progress` = defeated / 30, capped at 1):

| | Start (progress 0) | Full (progress 1) |
|---|---|---|
| Chance an enemy goes for a hurricane kick | 10% | 60% |
| Enemies on screen at once | 2 | 7 |
| Gap between new enemies | 2000 ms | 900 ms |

- **Never more than 7 enemies on screen**, whatever the progress (FR-016a).
- Each new enemy is male or female at random (seeded) and enters from the left or right edge.
- The 5 waves (US2) will follow the same curve; their exact enemy counts are tuning values
  kept in `tuning.js`, adjusted in play testing toward the 3 to 5 minute target (SC-003).

## Stats and GameResult

| Field | Type | Notes |
|---|---|---|
| throws | number | Successful parries (each defeats an enemy) |
| perfectParries | number | Perfect parries: presses in the middle half of the window, plus strike + parry combos |
| combos | number | Strike + parry combos (also counted in perfectParries) |
| enemiesDefeated | number | By throws, by strikes, and by being hit by a thrown enemy |
| dodges | number | Attacks avoided by moving off the line (not shown on results; for tuning) |

| score | number | 100 per throw, +50 per perfect parry (critical throw), 100 per other enemy defeated by a thrown one, 50 per enemy defeated by strikes, 0 for dodges |
| outcome | `won` or `lost` | Only on the result |
| wavesCleared | number | Only on the result |

Discarded when the player leaves or presses "Play again" (FR-019).

## GameEvent

Emitted by the engine each step so the UI can react without reading engine internals.

`waveStarted(n)`, `parried(enemyId, { perfect, combo })`,
`missedParry(early | late)`, `struck(enemyId | null, { delayed })`, `playerHit(amount, special)`,
`attack(enemyId, move: 'punch' | 'kick')` (an attack's action starts; plays its sound), `dodged(enemyId)`, `blocked(enemyId)`, `dashStarted(enemyId)`, `overshoot(enemyId)`, `enemyDefeated(enemyId, by: 'throw' | 'strikes' | 'thrownInto')`,
`fightStarted`, `gameWon`, `gameLost`.

## Preferences (stored on the device)

| Key | Values | Purpose |
|---|---|---|
| `dojo.game.seenHelp` | `"1"` | Skip the automatic How to play screen after the first time |
| `dojo.game.easy` | `"1"` or missing | Easy mode |
| `dojo.game.sound` | `"1"` or missing | Sound on, set only by the sound button or switch (FR-024) |
| `dojo.game.character` | `"male"` or `"female"` | The chosen aikidoka (FR-019a); male when missing |

The language comes from the site's existing `dojo.language` key. All reads and writes are
guarded, and the game works the same when storage is unavailable.
