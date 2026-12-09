import { describe, expect, it } from 'vitest';
import { applyStrike, createEnemy, difficulty, throwEnemy } from './enemies.js';
import { judgeParry } from './parry.js';
import { createRandom } from './random.js';
import { createSession, pushInput, step } from './session.js';
import { STEP_MS, TUNING } from './tuning.js';

/** A session already fighting, with no automatic spawning, the player at (400, 400). */
function arena(enemies = []) {
  const session = createSession({ seed: 7, easyMode: false });
  session.phase = 'fighting';
  session.player.x = 400;
  session.player.y = 400;
  session.player.facing = 1;
  for (const options of enemies) {
    // Default: a male enemy going for a punch. Tests set `plan: 'kick'` for the hurricane kick.
    const enemy = createEnemy({ id: session.nextEnemyId++, kind: 'npcMale', x: 460, y: 400, now: 0, ...options });
    // Its random hesitation is already over, so it attacks as soon as it's in range; the
    // hesitation itself has its own tests (set `hesitateUntil: null` to roll one).
    Object.assign(enemy, { plan: 'punch', hesitateUntil: 0 }, options);
    session.enemies.push(enemy);
  }
  return session;
}

function run(session, ms) {
  const events = [];
  const steps = Math.ceil(ms / STEP_MS - 1e-9);
  for (let i = 0; i < steps; i += 1) events.push(...step(session, STEP_MS));
  return events;
}

const types = (events) => events.map((e) => e.type);
const FULL = TUNING.player.health;
const hits = (events) => events.filter((e) => e.type === 'playerHit');
const first = (session) => session.enemies[0];
const PUNCH = TUNING.enemy.punch;
const TO_CONTACT = PUNCH.windUpMs + PUNCH.actionMs + PUNCH.impactMs;

describe('walking and winding up', () => {
  it('enemies approach the player', () => {
    const session = arena([{ x: 800 }]);
    run(session, 500);
    expect(first(session).x).toBeLessThan(800);
    expect(first(session).action).toBe('approaching');
  });

  it('a punching enemy winds up at 80 units, not at 81, with no warning', () => {
    const at80 = arena([{ x: 480 }]);
    expect(types(run(at80, STEP_MS))).not.toContain('warning');
    expect(first(at80).action).toBe('windingUp');

    const at81 = arena([{ x: 481 }]);
    run(at81, STEP_MS);
    expect(first(at81).action).toBe('approaching');
  });

  it('a punch has its phases: wind-up, action, impact, then contact', () => {
    const session = arena([{ x: 460 }]);
    run(session, STEP_MS);
    const enemy = first(session);
    const start = session.time;
    expect(enemy.actionStartsAt).toBeCloseTo(start + PUNCH.windUpMs, 6);
    expect(enemy.impactStartsAt).toBeCloseTo(start + PUNCH.windUpMs + PUNCH.actionMs, 6);
    expect(enemy.attackLandsAt).toBeCloseTo(start + TO_CONTACT, 6);
  });

  it('announces the punch when its action starts (for its sound), not at the wind-up', () => {
    const session = arena([{ x: 460 }]);
    const windUp = run(session, STEP_MS);
    expect(types(windUp)).not.toContain('attack');
    const actionAt = first(session).actionStartsAt;
    const events = run(session, 700);
    const attack = events.filter((e) => e.type === 'attack');
    expect(attack).toHaveLength(1);
    expect(attack[0]).toMatchObject({ move: 'punch' });
    expect(attack[0].at).toBeCloseTo(actionAt, 6);
  });

  it('announces the whirlwind kick when its spin starts', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 700 }]);
    const events = run(session, 1000);
    const attack = events.filter((e) => e.type === 'attack');
    expect(attack).toHaveLength(1);
    expect(attack[0]).toMatchObject({ move: 'kick' });
  });

  it('easy mode makes the action and impact twice as long', () => {
    const session = arena([{ x: 460 }]);
    session.easyMode = true;
    run(session, STEP_MS);
    const enemy = first(session);
    const start = session.time;
    expect(enemy.impactStartsAt - enemy.actionStartsAt).toBeCloseTo(PUNCH.actionMs * 2, 6);
    expect(enemy.attackLandsAt - start).toBeCloseTo(PUNCH.windUpMs + (PUNCH.actionMs + PUNCH.impactMs) * 2, 6);
  });

  it('a punch lands at the end of its phases, for 1 to 2 damage', () => {
    const session = arena([{ x: 460 }]);
    run(session, STEP_MS);
    const started = session.time;
    expect(first(session).attackLandsAt).toBeCloseTo(started + TO_CONTACT, 0);
    const events = run(session, TO_CONTACT);
    expect(types(events)).toContain('playerHit');
    const [hit] = hits(events);
    expect(hit).toMatchObject({ special: false, critical: false });
    expect(hit.amount).toBeGreaterThanOrEqual(1);
    expect(hit.amount).toBeLessThanOrEqual(2);
    expect(session.player.health).toBe(FULL - hit.amount);
  });

  it('enemies line up with the player before winding up', () => {
    const session = arena([{ x: 460, y: 440 }]);
    run(session, STEP_MS);
    expect(first(session).action).toBe('approaching');
    run(session, 300);
    expect(Math.abs(first(session).y - 400)).toBeLessThanOrEqual(20);
    expect(first(session).action).toBe('windingUp');
  });

  it('never starts a wind-up before nextAttackNotBefore', () => {
    const session = arena([{ x: 460, nextAttackNotBefore: 1000 }]);
    run(session, 900);
    expect(first(session).action).toBe('approaching');
    run(session, 200);
    expect(first(session).action).toBe('windingUp');
    expect(first(session).attackLandsAt).toBeGreaterThanOrEqual(1000 + TO_CONTACT - 1e-6);
  });
});

describe('dodging (FR-001a)', () => {
  it('an attack misses when the player has left the line, with no damage and no points', () => {
    const session = arena([{ x: 460 }]);
    run(session, STEP_MS);
    session.player.y = 430;
    const events = run(session, TO_CONTACT);
    expect(types(events)).toContain('dodged');
    expect(types(events)).not.toContain('playerHit');
    expect(session.player.health).toBe(FULL);
    expect(session.stats.dodges).toBe(1);
    expect(session.stats.score).toBe(0);
    expect(first(session).action).toBe('recovering');
  });
});

describe('the hurricane kick', () => {
  const { kickSpeed } = TUNING.enemy;

  it('starts its crouch only between 250 and 450 units, with no warning', () => {
    const near = arena([{ kind: 'npcFemale', plan: 'kick', x: 400 + 249 }]);
    run(near, STEP_MS);
    expect(first(near).action).toBe('approaching');

    const inside = arena([{ kind: 'npcFemale', plan: 'kick', x: 400 + 450 }]);
    const events = run(inside, STEP_MS);
    expect(types(events)).toContain('dashStarted');
    expect(types(events)).not.toContain('warning');
    expect(first(inside).action).toBe('dashWindUp');

    const far = arena([{ kind: 'npcFemale', plan: 'kick', x: 400 + 451 }]);
    run(far, STEP_MS);
    expect(first(far).action).toBe('approaching');
  });

  it('crouches 500 ms, then spins toward the player at kick speed and lands beside them', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 700 }]);
    run(session, STEP_MS);
    const crouchedAt = session.time;
    run(session, 500);
    const enemy = first(session);
    expect(enemy.action).toBe('spinning');
    const travel = 700 - (400 + TUNING.distance.standOff);
    const arrives = crouchedAt + 500 + (travel / kickSpeed) * 1000;
    // Hop (still wind-up), spin (action) until it arrives, landing (impact), then contact.
    expect(enemy.actionStartsAt).toBeCloseTo(crouchedAt + 500 + TUNING.enemy.kick.hopMs, 0);
    expect(enemy.impactStartsAt).toBeCloseTo(arrives, 0);
    expect(enemy.attackLandsAt).toBeCloseTo(arrives + TUNING.enemy.kick.impactMs, 0);
    expect(kickSpeed).toBeLessThan(700); // slower than the old dash, so there is time to react
  });

  it('hits on landing for 3 to 6 damage', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 700 }]);
    // Long enough for the kick to land, not for the punch that may follow it.
    const events = run(session, 1500);
    const [hit] = hits(events);
    expect(hit).toMatchObject({ special: true, critical: false });
    expect(hit.amount).toBeGreaterThanOrEqual(3);
    expect(hit.amount).toBeLessThanOrEqual(6);
    expect(session.player.health).toBe(FULL - hit.amount);
  });

  it('keeps its line: a player who steps off it makes it miss and skid 150 units, then recover for 600 ms', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 700 }]);
    run(session, 600);
    expect(first(session).action).toBe('spinning');
    const line = first(session).lineY;
    session.player.y = 440;
    const events = run(session, 1400);
    expect(types(events)).toContain('dodged');
    expect(types(events)).toContain('overshoot');
    expect(first(session).y).toBe(line);
    expect(session.player.health).toBe(FULL);
    expect(first(session).x).toBeCloseTo(400 + TUNING.distance.standOff - 150, -1);
    // The landing (impact) adds 100 ms before the skid, so recovery ends a little later.
    run(session, 550);
    expect(first(session).action).toBe('approaching');
  });

  it('can be parried in the window before landing; the next attack is normal again', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 700 }]);
    run(session, 600);
    pushInput(session, { type: 'parry', at: first(session).attackLandsAt - 100 });
    run(session, 1500);
    expect(session.player.health).toBe(FULL);
    expect(session.stats.throws).toBe(1);
  });

  it('an enemy that meant to kick but is caught up close punches instead', () => {
    const session = arena([{ kind: 'npcFemale', plan: 'kick', x: 460 }]);
    const events = run(session, 800);
    expect(hits(events)[0]).toMatchObject({ special: false });
  });
});

describe('strikes', () => {
  it('on an approaching enemy: 1 damage, pushed back for 300 ms, combo armed, attack delayed briefly (shorter than the strike cooldown)', () => {
    const session = arena([{ x: 460, action: 'approaching' }]);
    const result = applyStrike(session, first(session), 0);
    const enemy = first(session);
    expect(result.delayed).toBe(true);
    expect(enemy).toMatchObject({ health: 3, action: 'pushedBack', comboArmed: true, delayUsed: true });
    expect(enemy.nextAttackNotBefore).toBeGreaterThanOrEqual(TUNING.strike.delayMinMs);
    expect(enemy.nextAttackNotBefore).toBeLessThanOrEqual(TUNING.strike.delayMaxMs);
    // The delay is a short reprieve: it always ends before the player can strike again.
    expect(TUNING.strike.delayMaxMs).toBeLessThan(TUNING.strike.cooldownMs);
    run(session, 300 + STEP_MS);
    expect(first(session).action).toBe('approaching');
  });

  it('a second strike before the enemy attacks does not delay it again', () => {
    const session = arena([{ x: 460, action: 'approaching' }]);
    applyStrike(session, first(session), 0);
    const delay = first(session).nextAttackNotBefore;
    first(session).action = 'approaching';
    const result = applyStrike(session, first(session), 1500);
    expect(result.delayed).toBe(false);
    expect(first(session).nextAttackNotBefore).toBe(delay);
  });

  it('cancels a wind-up only when the attack has not been delayed yet', () => {
    const fresh = arena([{ x: 460 }]);
    run(fresh, STEP_MS);
    applyStrike(fresh, first(fresh), fresh.time);
    expect(first(fresh).action).toBe('pushedBack');
    expect(first(fresh).attackLandsAt).toBe(null);

    const delayed = arena([{ x: 460, delayUsed: true }]);
    run(delayed, STEP_MS);
    const landsAt = first(delayed).attackLandsAt;
    const x = first(delayed).x;
    applyStrike(delayed, first(delayed), delayed.time);
    expect(first(delayed).action).toBe('windingUp');
    expect(first(delayed).attackLandsAt).toBe(landsAt);
    expect(first(delayed).x).toBe(x + 60);
  });

  it('four strikes defeat an enemy, for fewer points than a throw', () => {
    const session = arena([{ x: 460, action: 'approaching' }]);
    const events = [];
    for (let i = 0; i < 4; i += 1) {
      first(session).action = 'approaching';
      events.push(...applyStrike(session, first(session), i * 1500).events);
    }
    expect(first(session).action).toBe('defeated');
    expect(events.at(-1)).toMatchObject({ type: 'enemyDefeated', by: 'strikes' });
    expect(session.stats.enemiesDefeated).toBe(1);
    expect(session.stats.score).toBe(TUNING.score.strikeDefeat);
    expect(session.stats.score).toBeLessThan(TUNING.score.throw);
  });

  it('do not affect enemies that are spinning, attacking, recovering or thrown', () => {
    for (const action of ['spinning', 'attacking', 'recovering', 'thrown']) {
      const session = arena([{ x: 460, action }]);
      const result = applyStrike(session, first(session), 0);
      expect(result.affected, action).toBe(false);
      expect(first(session).health, action).toBe(4);
    }
  });

  it('striking one enemy every 1500 ms for 20 s still lets it attack', () => {
    const session = arena([{ x: 460, health: 1000 }]);
    for (let at = 0; at < 20000; at += 1500) pushInput(session, { type: 'strike', at });
    const events = run(session, 20000);
    expect(types(events)).toContain('playerHit');
  });

  it('delayUsed and comboArmed clear when the attack resolves', () => {
    const session = arena([{ x: 460, delayUsed: true, comboArmed: true }]);
    run(session, 800);
    expect(first(session)).toMatchObject({ delayUsed: false, comboArmed: false });
  });
});

describe('throws and knock-downs', () => {
  it('a normal throw lands right beside the player on the far side; then the enemy is defeated and removed', () => {
    const session = arena([{ x: 460 }]);
    throwEnemy(session, first(session), { perfect: false });
    const events = run(session, TUNING.enemy.thrownFlightMs + STEP_MS);
    expect(first(session).action).toBe('defeated');
    expect(first(session).x).toBe(400 - TUNING.distance.throwBeside);
    expect(events.find((e) => e.type === 'enemyDefeated')).toMatchObject({ by: 'throw' });
    // It lies still for downMs, then fades into smoke over smokeMs, then it's gone.
    run(session, TUNING.enemy.downMs - STEP_MS);
    expect(session.enemies).toHaveLength(1);
    run(session, TUNING.enemy.smokeMs + 2 * STEP_MS);
    expect(session.enemies).toHaveLength(0);
  });

  it('a thrown enemy comes down on the floor at the height of the player\'s feet', () => {
    const session = arena([{ x: 460, y: 415 }]);
    throwEnemy(session, first(session), { perfect: false });
    run(session, TUNING.enemy.thrownFlightMs + STEP_MS);
    expect(first(session).action).toBe('defeated');
    expect(first(session).y).toBe(session.player.y);
  });

  it('a critical throw lands 70 to 140 units from the player on the far side (3 to 6 feet)', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const session = arena([{ x: 460 }]);
      session.rng = createRandom(seed);
      throwEnemy(session, first(session), { perfect: true });
      run(session, TUNING.enemy.thrownFlightMs + STEP_MS);
      const distance = 400 - first(session).x;
      expect(distance).toBeGreaterThanOrEqual(70);
      expect(distance).toBeLessThanOrEqual(140);
    }
  });

  it('an enemy right behind the player is defeated by a normal throw, so one throw defeats two', () => {
    const session = arena([{ x: 460 }, { x: 400 - 50, y: 405 }]);
    throwEnemy(session, first(session), { perfect: false });
    run(session, TUNING.enemy.thrownFlightMs + STEP_MS);
    expect(session.enemies.every((e) => e.action === 'defeated')).toBe(true);
    expect(session.stats.enemiesDefeated).toBe(2);
  });

  it('a thrown enemy defeats any other enemy on its path, for the same points as a throw', () => {
    // The off-line enemy starts far enough away that it is still off the line when the throw passes.
    // Throws go over to the far side, so the others stand on that side, near the landing spot.
    const session = arena([{ x: 460 }, { x: 360, y: 410 }, { x: 360, y: 480 }]);
    const [thrown, onLine, offLine] = session.enemies;
    throwEnemy(session, thrown, { perfect: false });
    const events = run(session, 600);
    expect(onLine.action).toBe('defeated');
    expect(offLine.action).not.toBe('defeated');
    expect(events.filter((e) => e.type === 'enemyDefeated' && e.by === 'thrownInto')).toEqual([
      expect.objectContaining({ enemyId: onLine.id, by: 'thrownInto' }),
    ]);
    expect(session.stats.score).toBe(TUNING.score.chainDefeat);
    expect(TUNING.score.chainDefeat).toBe(TUNING.score.throw);
    // Both the thrown attacker and the one it hit count as defeated.
    expect(session.stats.enemiesDefeated).toBe(2);
  });

  it('the player cannot be hit while throwing', () => {
    const session = arena([{ x: 460 }]);
    run(session, STEP_MS);
    session.player.action = 'throwing';
    session.player.actionEndsAt = session.time + 2000;
    run(session, 800);
    expect(session.player.health).toBe(FULL);
  });
});

describe('two enemy types with the same moves (FR-002)', () => {
  it('a male and a female enemy can both punch and both hurricane-kick', () => {
    for (const kind of ['npcMale', 'npcFemale']) {
      const punch = arena([{ kind, x: 460, plan: 'punch' }]);
      expect(hits(run(punch, 800))[0], kind).toMatchObject({ special: false });
      const kick = arena([{ kind, x: 700, plan: 'kick' }]);
      expect(hits(run(kick, 1500))[0], kind).toMatchObject({ special: true });
    }
  });

  it('an enemy going for a kick keeps its distance instead of walking in', () => {
    // Not allowed to attack yet, so it waits at kicking distance instead of walking in.
    const session = arena([{ kind: 'npcMale', x: 900, plan: 'kick', nextAttackNotBefore: 99999 }]);
    run(session, 3000);
    const gap = Math.abs(first(session).x - session.player.x);
    expect(gap).toBeGreaterThanOrEqual(TUNING.distance.dashMin);
  });
});

describe('critical hits from behind', () => {
  it('a punch on the player\'s back does double damage (2 to 4)', () => {
    const session = arena([{ x: 460 }]);
    session.player.facing = -1; // back turned to the attacker
    const [hit] = hits(run(session, 800));
    expect(hit.critical).toBe(true);
    expect(hit.amount).toBeGreaterThanOrEqual(2);
    expect(hit.amount).toBeLessThanOrEqual(4);
    expect(hit.amount % 2).toBe(0);
  });

  it('a hurricane kick on the player\'s back does double damage (6 to 12)', () => {
    const session = arena([{ kind: 'npcFemale', x: 700, plan: 'kick' }]);
    session.player.facing = -1;
    const [hit] = hits(run(session, 1500));
    expect(hit).toMatchObject({ special: true, critical: true });
    expect(hit.amount).toBeGreaterThanOrEqual(6);
    expect(hit.amount).toBeLessThanOrEqual(12);
  });

  it('damage rolls stay inside their ranges over many hits', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const session = arena([{ x: 460 }]);
      session.rng = createRandom(seed);
      const [hit] = hits(run(session, 800));
      expect([1, 2]).toContain(hit.amount);
    }
  });
});

describe('the fight builds up (difficulty)', () => {
  function atDefeats(n) {
    const session = arena();
    session.stats.enemiesDefeated = n;
    return difficulty(session);
  }

  it('starts with mostly punches and few enemies, and ends with more kicks and more enemies', () => {
    const start = atDefeats(0);
    const late = atDefeats(TUNING.difficulty.fullAfterDefeats);
    expect(start.kickChance).toBeLessThan(late.kickChance);
    expect(start.onScreen).toBeLessThan(late.onScreen);
    expect(start.spawnGapMs).toBeGreaterThan(late.spawnGapMs);
    expect(start.kickChance).toBeLessThanOrEqual(0.15);
  });

  it('never allows more than 7 enemies on screen, however long the fight', () => {
    for (const n of [0, 10, 30, 100, 1000]) expect(atDefeats(n).onScreen).toBeLessThanOrEqual(7);
    expect(atDefeats(1000).onScreen).toBe(7);
  });

  it('early enemies mostly choose punches, late ones kick much more often', () => {
    function kickShare(defeats) {
      const session = arena();
      session.stats.enemiesDefeated = defeats;
      let kicks = 0;
      for (let i = 0; i < 400; i += 1) {
        const enemy = createEnemy({ id: i, kind: 'npcMale', x: 900, y: 400 });
        session.enemies = [enemy];
        step(session, STEP_MS);
        if (enemy.plan === 'kick') kicks += 1;
      }
      return kicks / 400;
    }
    expect(kickShare(0)).toBeLessThan(0.2);
    expect(kickShare(TUNING.difficulty.fullAfterDefeats)).toBeGreaterThan(0.45);
  });
});

describe('no fixed rhythm', () => {
  const E = TUNING.enemy;
  const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
  function seeded(seed, enemies) {
    const session = arena(enemies);
    session.rng = createRandom(seed);
    return session;
  }

  it('an enemy in range hesitates a random time before its wind-up', () => {
    const starts = seeds.map((seed) => {
      const session = seeded(seed, [{ x: 460, hesitateUntil: null }]);
      while (first(session).action === 'approaching') run(session, STEP_MS);
      return first(session).actionStartedAt;
    });
    for (const at of starts) {
      expect(at).toBeGreaterThanOrEqual(E.hesitateMinMs);
      expect(at).toBeLessThanOrEqual(E.hesitateMaxMs + STEP_MS);
    }
    expect(new Set(starts.map(Math.round)).size).toBeGreaterThan(5);
  });

  it('recovers a random time after an attack', () => {
    const pauses = seeds.map((seed) => {
      const session = seeded(seed, [{ x: 460 }]);
      run(session, STEP_MS);
      session.player.y = 430; // dodge it
      run(session, TO_CONTACT);
      const enemy = first(session);
      expect(enemy.action).toBe('recovering');
      return enemy.actionEndsAt - enemy.actionStartedAt;
    });
    for (const ms of pauses) {
      expect(ms).toBeGreaterThanOrEqual(E.recoverMinMs);
      expect(ms).toBeLessThanOrEqual(E.recoverMaxMs);
    }
    expect(new Set(pauses).size).toBeGreaterThan(5);
  });

  it('never feints early in the fight', () => {
    for (const seed of seeds) {
      const session = seeded(seed, [{ x: 460 }]);
      run(session, STEP_MS);
      expect(first(session).feint).toBe(false);
    }
  });

  it('later, some punches are feints: a wind-up, then no punch, no sound, nothing to catch', () => {
    const feints = seeds
      .map((seed) => {
        const session = seeded(seed, [{ x: 460 }]);
        session.stats.enemiesDefeated = TUNING.difficulty.fullAfterDefeats;
        run(session, STEP_MS);
        return session;
      })
      .filter((session) => first(session).feint);
    expect(feints.length).toBeGreaterThan(0);
    expect(feints.length).toBeLessThan(seeds.length / 2);

    const session = feints[0];
    const enemy = first(session);
    const caught = judgeParry({ at: enemy.actionStartsAt + 1, player: session.player, enemies: session.enemies });
    expect(caught.result).not.toBe('success');

    const events = run(session, TO_CONTACT);
    expect(types(events)).toContain('feinted');
    expect(types(events)).not.toContain('attack');
    expect(types(events)).not.toContain('playerHit');
    expect(session.player.health).toBe(FULL);
  });
});

describe('walking round the player', () => {
  it('a flanker steps off the line, walks round without attacking, and attacks from behind', () => {
    // The player faces right; the enemy is in front of them and is set to go round.
    const session = arena([{ x: 600, route: { side: -1, dy: 70, until: 4000 } }]);
    let offLine = false;
    let events = [];
    while (first(session).route && session.time < 4000) {
      events = events.concat(run(session, STEP_MS));
      const enemy = first(session);
      if (Math.abs(enemy.y - 400) > TUNING.distance.lineTolerance) offLine = true;
      // Never in front of the player's line while crossing.
      if (Math.abs(enemy.y - 400) <= TUNING.distance.lineTolerance) expect(enemy.x).toBeGreaterThan(400);
    }
    expect(offLine).toBe(true);
    expect(types(events)).not.toContain('playerHit');
    expect(first(session).x).toBeLessThan(400); // behind the player now
    const after = run(session, 3000);
    const hit = hits(after)[0];
    expect(hit).toBeDefined();
    expect(hit.critical).toBe(true); // a hit on the back
  });

  it('only some enemies go round, more as the fight builds up', () => {
    const flankShare = (defeated) => {
      let flanked = 0;
      for (let seed = 1; seed <= 200; seed += 1) {
        const session = arena([{ x: 600, plan: null }]);
        session.rng = createRandom(seed);
        session.stats.enemiesDefeated = defeated;
        run(session, STEP_MS);
        if (first(session).route) flanked += 1;
      }
      return flanked / 200;
    };
    const early = flankShare(0);
    const late = flankShare(TUNING.difficulty.fullAfterDefeats);
    expect(early).toBeGreaterThan(0.03);
    expect(early).toBeLessThan(0.3);
    expect(late).toBeGreaterThan(early);
  });
});
