/**
 * Every gameplay number in one place (data-model.md). Adjust here during play-testing;
 * nothing else in the game hard-codes these values. Times in ms, distances in stage units.
 */
export const STEP_MS = 1000 / 60;

export const TUNING = Object.freeze({
  stage: Object.freeze({ width: 960, height: 540 }),
  // Where feet can stand: the floor band with depth (FR-001).
  floor: Object.freeze({ left: 40, right: 920, top: 300, bottom: 500 }),

  player: Object.freeze({
    // Small numbers to match the damage: a punch takes 1-2, a hurricane kick 3-6.
    health: 20,
    speed: 220, // per second
    throwMs: 500, // can't be hit while throwing (as long as the thrown enemy's flight)
    // After the throw: rising back to guard (zanshin). Looks only: the player can be hit, and
    // moving, striking or parrying ends it at once.
    settleMs: 150,
    hitMs: 300,
    strikeMs: 200,
  }),

  // Every attack has four phases: wind-up, action, impact, then follow-through (FR-004).
  // A press during the action is a perfect parry, during the impact a throw; contact (the hit)
  // comes at the end of the impact. A press during the wind-up only raises the guard.
  parry: Object.freeze({
    // Ignore the parry key for this long after every press (FR-006).
    cooldownMs: 250,
    easyCooldownMs: 500,
    stumbleMs: 500,
    // Easy mode makes the action and impact phases this many times longer.
    easyPhaseScale: 2,
  }),

  strike: Object.freeze({
    cooldownMs: 800,
    delayMinMs: 400,
    delayMaxMs: 600,
    damage: 1,
    pushBack: 60,
    pushedBackMs: 300,
  }),

  distance: Object.freeze({
    lineTolerance: 20, // up or down (FR-001a)
    reach: 90, // player's parry and strike reach, across
    attackRange: 80, // an enemy planning a punch winds up at this distance or closer
    standOff: 70, // enemies stop this far from the player; the whirlwind kick lands here
    // Walking round the player: this far off their line, and give up after this long.
    flankDetour: 70,
    flankMaxMs: 4000,
    // An enemy planning a hurricane kick stays back between these distances, then kicks.
    dashMin: 250,
    dashMax: 450,
    kickFrom: 330,
    overshoot: 150,
    chainRadius: 40,
    // Throws land on the far side of the player: a normal throw right beside them, a critical
    // (perfect) throw 70 to 140 units away (3 to 6 feet for a character about 130 units tall).
    throwBeside: 45,
    throwCriticalMin: 70,
    throwCriticalMax: 140,
  }),

  enemy: Object.freeze({
    health: 4,
    walkSpeed: 120,
    kickSpeed: 300, // the whirlwind kick travels slowly enough to react to
    // The punch: wind-up, action (the fist travelling), impact (arriving); contact at its end.
    punch: Object.freeze({ windUpMs: 150, actionMs: 100, impactMs: 100 }),
    // The whirlwind kick: the crouch (dashWindUpMs) and the hop are the wind-up, the spin is
    // the action, the landing is the impact; contact at the end of the landing.
    kick: Object.freeze({ hopMs: 120, impactMs: 100 }),
    dashWindUpMs: 500,
    attackMs: 200,
    // Rhythm breakers, rolled per attack (seeded), so attacks don't come on a fixed beat:
    // in range, an enemy hesitates this long before attacking; after an attack, it recovers
    // this long before coming in again.
    hesitateMinMs: 0,
    hesitateMaxMs: 800,
    recoverMinMs: 150,
    recoverMaxMs: 600,
    overshootRecoverMs: 600,
    // Damage to the player, rolled per hit (seeded). Both enemy types, male and female, have the
    // same moves. A hit that lands on the player's back is critical: double damage.
    damage: Object.freeze({
      punch: Object.freeze({ min: 1, max: 2 }),
      kick: Object.freeze({ min: 3, max: 6 }),
    }),
    criticalMultiplier: 2,
    thrownFlightMs: 500,
    // A defeated enemy lies still this long, then fades into smoke over smokeMs.
    downMs: 1000,
    smokeMs: 400,
  }),

  // Entrance at the start: walk in from off the left edge, bow at the edge of the mat,
  // then step into the middle of the dojo. Enemies start only after this.
  intro: Object.freeze({ startX: -40, bowX: 100, centerX: 480, walkSpeed: 200, bowMs: 1000 }),

  // How the fight builds up. Progress goes from 0 to 1 as enemies are defeated; with it the
  // chance that an enemy plans a hurricane kick instead of a punch rises, and more enemies may
  // be on screen at once, never more than the cap (to keep the dojo from getting crowded).
  difficulty: Object.freeze({
    fullAfterDefeats: 30,
    kickChance: Object.freeze({ start: 0.1, end: 0.6 }),
    // The chance a punch is a feint: the wind-up, then no punch (and no swish).
    feintChance: Object.freeze({ start: 0, end: 0.15 }),
    // The chance an enemy in front of the player walks round to attack from behind.
    flankChance: Object.freeze({ start: 0.15, end: 0.4 }),
    onScreen: Object.freeze({ start: 2, end: 7 }),
    maxOnScreen: 7,
    spawnGapMs: Object.freeze({ start: 2000, end: 900 }),
  }),

  waveIntroMs: 2000,
  spawnGapMs: 1000,
  // [walkers, dashers, max on stage at once]
  waves: Object.freeze([
    [4, 0, 2],
    [5, 1, 2],
    [6, 2, 3],
    [6, 4, 3],
    [7, 5, 4],
  ]),

  score: Object.freeze({
    throw: 100,
    perfectBonus: 50,
    // An enemy hit by someone being thrown is defeated too, worth the same as a throw.
    chainDefeat: 100,
    strikeDefeat: 50,
    dodge: 0,
  }),
});
