import { facesAttacker } from './parry.js';
import { TUNING } from './tuning.js';

/**
 * Enemy state machine (data-model.md "Enemy"). Actions:
 * approaching → windingUp (punch) → attacking → recovering → approaching
 * approaching → dashWindUp (crouch) → spinning (whirlwind kick) → lands: attacking | overshoot → recovering
 * pushedBack (struck), thrown → defeated → removed.
 */

const { enemy: E, distance: D, strike: S, player: P, score: SCORE, floor } = TUNING;

// Step ends are sums of floating-point step lengths; compare times with a little slack.
export const EPS = 1e-6;

export function createEnemy({ id, kind, x, y, now = 0 }) {
  return {
    id,
    kind,
    x,
    y,
    health: E.health,
    // The next attack it is going for: 'punch' or 'kick'; chosen when it starts approaching.
    plan: null,
    action: 'approaching',
    actionStartedAt: now,
    actionEndsAt: 0,
    attackLandsAt: null,
    lastLandedAt: null,
    lastDodgedAt: null,
    lineY: null,
    dashDir: 0,
    // Whirlwind kick: where it lands, and where it skids to after a miss.
    kickTo: null,
    overshootTo: null,
    nextAttackNotBefore: 0,
    delayUsed: false,
    comboArmed: false,
    // Walking round the player to attack from behind: { side, dy, until }, or null.
    route: null,
    // In range, it won't attack before this time (a random hesitation); null until rolled.
    hesitateUntil: null,
    // True when the punch being wound up is a feint: no punch follows.
    feint: false,
    // True for the whirlwind kick (a special move, 3 × damage).
    special: false,
    // True after a whirlwind kick has landed, until the next attack (for the landing pose).
    kickLanded: false,
    // Flight after a throw or strike.
    fromX: x,
    toX: x,
    critical: false,
    knocked: [],
  };
}

function emit(session, event) {
  session.events.push(event);
  return event;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function moveToward(value, target, maxStep) {
  if (Math.abs(target - value) <= maxStep) return target;
  return value + Math.sign(target - value) * maxStep;
}

function setAction(enemy, action, startedAt, durationMs = 0) {
  enemy.action = action;
  enemy.actionStartedAt = startedAt;
  enemy.actionEndsAt = startedAt + durationMs;
}

/**
 * How far the fight has built up (progress 0 to 1, by enemies defeated), and what that means:
 * the chance an enemy goes for a hurricane kick, how many enemies may be on screen at once
 * (never more than the cap), and the gap between new enemies.
 */
export function difficulty(session) {
  const DIF = TUNING.difficulty;
  const progress = Math.min(1, session.stats.enemiesDefeated / DIF.fullAfterDefeats);
  const lerp = ({ start, end }) => start + (end - start) * progress;
  return {
    progress,
    kickChance: lerp(DIF.kickChance),
    flankChance: lerp(DIF.flankChance),
    feintChance: lerp(DIF.feintChance),
    onScreen: Math.min(DIF.maxOnScreen, Math.round(lerp(DIF.onScreen))),
    spawnGapMs: lerp(DIF.spawnGapMs),
  };
}

/** How long an enemy recovers after an attack: random each time, so there's no fixed beat. */
function recoverTime(session) {
  return session.rng.int(E.recoverMinMs, E.recoverMaxMs);
}

/**
 * In range and allowed to attack: wait a random hesitation first (rolled once, when it first
 * gets there), so an enemy doesn't attack the instant it arrives.
 */
function doneHesitating(session, enemy, end) {
  if (enemy.hesitateUntil == null) {
    enemy.hesitateUntil = end + session.rng.int(E.hesitateMinMs, E.hesitateMaxMs);
  }
  return end >= enemy.hesitateUntil - EPS;
}

/** Easy mode stretches the action and impact phases, so attacks are slower to read. */
function phaseScale(session) {
  return session.easyMode ? TUNING.parry.easyPhaseScale : 1;
}

/**
 * Which phase an attack is in at `time`: 'windup', 'action', 'impact', or null when no
 * attack is on its way. Contact (the hit) is at the end of the impact, `attackLandsAt`.
 */
export function attackPhase(enemy, time) {
  if (enemy.attackLandsAt == null || time > enemy.attackLandsAt) return null;
  if (time < enemy.actionStartsAt) return 'windup';
  if (time < enemy.impactStartsAt) return 'action';
  return 'impact';
}

/**
 * When an attack's action starts, say so once: the game plays that technique's own sound
 * (a punch swish, a kick whirl). There is no separate warning sound (FR-003).
 */
function announceAction(session, enemy, end, move) {
  if (enemy.actionAnnounced || enemy.actionStartsAt == null || end < enemy.actionStartsAt - EPS) return;
  enemy.actionAnnounced = true;
  emit(session, { type: 'attack', at: enemy.actionStartsAt, enemyId: enemy.id, move });
}

function startWindUp(session, enemy, at, { special = false } = {}) {
  enemy.actionAnnounced = false;
  const { windUpMs, actionMs, impactMs } = E.punch;
  const scale = phaseScale(session);
  enemy.kickLanded = false;
  enemy.plan = null;
  enemy.actionStartsAt = at + windUpMs;
  enemy.impactStartsAt = enemy.actionStartsAt + actionMs * scale;
  enemy.attackLandsAt = enemy.impactStartsAt + impactMs * scale;
  setAction(enemy, 'windingUp', at, enemy.attackLandsAt - at);
  enemy.special = special;
  enemy.hesitateUntil = null;
  // Later in the fight, some punches are feints (no roll while the chance is still 0).
  const { feintChance } = difficulty(session);
  enemy.feint = !special && feintChance > 0 && session.rng.next() < feintChance;
}

function cancelAttack(enemy) {
  enemy.attackLandsAt = null;
  enemy.actionStartsAt = null;
  enemy.impactStartsAt = null;
  enemy.special = false;
}

/**
 * Sometimes a puncher in front of the player decides to walk round and attack from behind
 * (a hit on the back is critical and can't be blocked). More often as the fight builds up.
 */
function planRoute(session, enemy, end) {
  const { player } = session;
  const inFront = Math.sign(enemy.x - player.x) === player.facing;
  if (enemy.plan !== 'punch' || !inFront) return;
  if (session.rng.next() >= difficulty(session).flankChance) return;
  // Go round above or below the player's line, wherever there's room (either, at random).
  const up = player.y - D.flankDetour >= floor.top;
  const down = player.y + D.flankDetour <= floor.bottom;
  const dy = (up && down ? session.rng.next() < 0.5 : up) ? -D.flankDetour : D.flankDetour;
  enemy.route = { side: -player.facing, dy, until: end + D.flankMaxMs };
}

/**
 * Walks the route round the player: off their line first, then across behind them. Returns
 * true while still walking it; once behind them (or after flankMaxMs) it comes in as usual.
 */
function followRoute(session, enemy, end, walk) {
  const { player } = session;
  const { route } = enemy;
  const toX = clamp(player.x + route.side * D.standOff * 1.5, floor.left, floor.right);
  const toY = clamp(player.y + route.dy, floor.top, floor.bottom);
  const arrived = Math.abs(enemy.x - toX) <= walk && Math.abs(enemy.y - toY) <= walk;
  if (arrived || end >= route.until) {
    enemy.route = null;
    return false;
  }
  enemy.y = moveToward(enemy.y, toY, walk);
  // Only cross over once clear of the player's line, so it walks round them, not through.
  if (Math.abs(enemy.y - player.y) > D.lineTolerance + 10) enemy.x = moveToward(enemy.x, toX, walk);
  return true;
}

/** Where an enemy stops: beside the player, on its own side. */
function standOffX(enemy, player) {
  const side = Math.sign(enemy.x - player.x) || 1;
  return player.x + side * D.standOff;
}

/** The attack lands now. Returns 'dodged', 'missed', 'blocked' or 'hit'. */
function resolveAttack(session, enemy) {
  const { player } = session;
  const at = enemy.attackLandsAt;
  const { special } = enemy;
  enemy.lastLandedAt = at;
  cancelAttack(enemy);
  enemy.delayUsed = false;
  enemy.comboArmed = false;

  const dodged = Math.abs(player.y - enemy.y) > D.lineTolerance;
  const outOfReach = Math.abs(player.x - enemy.x) > D.reach;
  const protectedByThrow = player.action === 'throwing' && player.actionEndsAt > at;

  if (dodged) {
    enemy.lastDodgedAt = at;
    session.stats.dodges += 1;
    session.stats.score += SCORE.dodge;
    emit(session, { type: 'dodged', at, enemyId: enemy.id });
    setAction(enemy, 'recovering', at, recoverTime(session));
    return 'dodged';
  }
  if (outOfReach || protectedByThrow) {
    setAction(enemy, 'recovering', at, recoverTime(session));
    return 'missed';
  }
  if (player.guard && facesAttacker(player, enemy)) {
    // Hold to block (FR-006a): no damage, no throw, no points; the attacker bounces off.
    // With their back to the attacker, the player is hit whatever they are holding.
    player.guard.blocked = true;
    emit(session, { type: 'blocked', at, enemyId: enemy.id, special });
    setAction(enemy, 'recovering', at, recoverTime(session));
    return 'blocked';
  }
  // Damage is rolled per hit; a hit on the player's back is critical: double damage.
  const range = special ? E.damage.kick : E.damage.punch;
  const critical = !facesAttacker(player, enemy);
  const amount = session.rng.int(range.min, range.max) * (critical ? E.criticalMultiplier : 1);
  player.health = Math.max(0, player.health - amount);
  player.action = 'hit';
  player.actionEndsAt = at + P.hitMs;
  emit(session, { type: 'playerHit', at, enemyId: enemy.id, amount, special, critical });
  setAction(enemy, 'attacking', at, E.attackMs);
  return 'hit';
}

/** Anyone the thrown attacker touches on its way is defeated too (FR-008). */
function defeatOthersOnPath(session, thrown, at) {
  for (const other of session.enemies) {
    if (other === thrown || thrown.knocked.includes(other.id)) continue;
    if (['thrown', 'defeated'].includes(other.action)) continue;
    if (Math.abs(other.x - thrown.x) > D.chainRadius) continue;
    if (Math.abs(other.y - thrown.y) > D.lineTolerance) continue;
    thrown.knocked.push(other.id);
    session.stats.score += SCORE.chainDefeat;
    defeat(session, other, at, 'thrownInto');
  }
}

function defeat(session, enemy, at, by) {
  cancelAttack(enemy);
  enemy.defeatedBy = by;
  // Lies still on the floor for downMs, then vanishes in a puff of smoke over smokeMs.
  setAction(enemy, 'defeated', at, E.downMs + E.smokeMs);
  session.stats.enemiesDefeated += 1;
  return emit(session, { type: 'enemyDefeated', at, enemyId: enemy.id, by });
}

function updateEnemy(session, enemy, end, dtMs) {
  const { player } = session;
  const dx = player.x - enemy.x;
  const dy = player.y - enemy.y;
  const lined = Math.abs(dy) <= D.lineTolerance;
  const canAttack = end >= enemy.nextAttackNotBefore - EPS;
  const walk = (E.walkSpeed * dtMs) / 1000;
  const kick = (E.kickSpeed * dtMs) / 1000;
  const done = end >= enemy.actionEndsAt - EPS;

  switch (enemy.action) {
    case 'approaching': {
      const distance = Math.abs(dx);
      // Choose the next attack: more hurricane kicks as the fight builds up (FR-002).
      if (!enemy.plan) {
        enemy.plan = session.rng.next() < difficulty(session).kickChance ? 'kick' : 'punch';
        planRoute(session, enemy, end);
      }
      if (enemy.route && followRoute(session, enemy, end, walk)) return;
      const kickReady = enemy.plan === 'kick' && distance >= D.dashMin && distance <= D.dashMax;
      const punchReady = distance <= D.attackRange;
      if (lined && canAttack && (kickReady || punchReady) && doneHesitating(session, enemy, end)) {
        if (kickReady) {
          // Hurricane kick: crouch first (its wind-up).
          enemy.plan = null;
          enemy.hesitateUntil = null;
          setAction(enemy, 'dashWindUp', end, E.dashWindUpMs);
          enemy.special = true;
          emit(session, { type: 'dashStarted', at: end, enemyId: enemy.id });
          return;
        }
        // A punch, or a kick planner caught too close (for example against a wall) punches.
        startWindUp(session, enemy, end);
        return;
      }
      // A puncher walks in close; a kicker keeps its distance, backing off if need be.
      const side = Math.sign(enemy.x - player.x) || 1;
      const targetX =
        enemy.plan === 'kick'
          ? clamp(player.x + side * D.kickFrom, floor.left, floor.right)
          : standOffX(enemy, player);
      enemy.x = moveToward(enemy.x, targetX, walk);
      enemy.y = moveToward(enemy.y, player.y, walk);
      return;
    }
    case 'windingUp': {
      if (enemy.feint && end >= enemy.actionStartsAt - EPS) {
        // A feint: the wind-up, then no punch and no swish. It comes in again at once, so the
        // real punch may follow straight away.
        enemy.feint = false;
        cancelAttack(enemy);
        emit(session, { type: 'feinted', at: end, enemyId: enemy.id });
        setAction(enemy, 'approaching', end);
        return;
      }
      announceAction(session, enemy, end, 'punch');
      if (end >= enemy.attackLandsAt - EPS) {
        resolveAttack(session, enemy);
        return;
      }
      // Close in during the wind-up (only across: moving off the line still dodges).
      enemy.x = moveToward(enemy.x, standOffX(enemy, player), walk);
      return;
    }
    case 'attacking':
      if (done) setAction(enemy, 'recovering', enemy.actionEndsAt, recoverTime(session));
      return;
    case 'recovering':
      if (done) setAction(enemy, 'approaching', enemy.actionEndsAt);
      return;
    case 'pushedBack': {
      const progress = Math.min(1, (end - enemy.actionStartedAt) / S.pushedBackMs);
      enemy.x = enemy.fromX + (enemy.toX - enemy.fromX) * progress;
      if (done) setAction(enemy, 'approaching', enemy.actionEndsAt);
      return;
    }
    case 'dashWindUp':
      if (done) {
        // Leap into the spin: it keeps this line and flies to a spot beside where the player
        // stands now. The hop is still wind-up, the spin is the action, the landing is the
        // impact, and the hit comes at the end of the landing.
        const at = enemy.actionEndsAt;
        enemy.lineY = enemy.y;
        enemy.dashDir = Math.sign(dx) || 1;
        enemy.fromX = enemy.x;
        enemy.kickTo = player.x - enemy.dashDir * D.standOff;
        const arrives = at + (Math.abs(enemy.kickTo - enemy.x) / E.kickSpeed) * 1000;
        enemy.actionStartsAt = Math.min(at + E.kick.hopMs, arrives);
        enemy.impactStartsAt = arrives;
        enemy.attackLandsAt = arrives + E.kick.impactMs * phaseScale(session);
        enemy.actionAnnounced = false;
        setAction(enemy, 'spinning', at);
      }
      return;
    case 'spinning': {
      announceAction(session, enemy, end, 'kick');
      enemy.y = enemy.lineY;
      const flight = enemy.impactStartsAt - enemy.actionStartedAt;
      const progress = flight > 0 ? Math.min(1, (end - enemy.actionStartedAt) / flight) : 1;
      enemy.x = enemy.fromX + (enemy.kickTo - enemy.fromX) * progress;
      if (end >= enemy.attackLandsAt - EPS) {
        enemy.x = enemy.kickTo;
        enemy.kickLanded = true;
        const landedAt = enemy.attackLandsAt;
        if (resolveAttack(session, enemy) === 'dodged') {
          // The player left its line: it skids on past (FR-001b).
          enemy.overshootTo = clamp(enemy.x + enemy.dashDir * D.overshoot, floor.left, floor.right);
          setAction(enemy, 'overshoot', landedAt);
          emit(session, { type: 'overshoot', at: landedAt, enemyId: enemy.id });
        }
      }
      return;
    }
    case 'overshoot':
      enemy.x = moveToward(enemy.x, enemy.overshootTo, kick);
      if (enemy.x === enemy.overshootTo) setAction(enemy, 'recovering', end, E.overshootRecoverMs);
      return;
    case 'thrown': {
      const progress = Math.min(1, (end - enemy.actionStartedAt) / E.thrownFlightMs);
      enemy.x = enemy.fromX + (enemy.toX - enemy.fromX) * progress;
      enemy.y = enemy.fromY + (enemy.toY - enemy.fromY) * progress;
      defeatOthersOnPath(session, enemy, end);
      if (done) {
        enemy.x = enemy.toX;
        enemy.y = enemy.toY;
        defeat(session, enemy, enemy.actionEndsAt, 'throw');
      }
      return;
    }
    default:
  }
}

/** Updates every enemy for the step ending at `end`, and removes those whose smoke has cleared. */
export function updateEnemies(session, end, dtMs) {
  for (const enemy of session.enemies) {
    if (enemy.action !== 'defeated') updateEnemy(session, enemy, end, dtMs);
  }
  session.enemies = session.enemies.filter(
    (enemy) => !(enemy.action === 'defeated' && end >= enemy.actionEndsAt - EPS),
  );
}

/** A successful parry: the enemy is thrown and will be defeated when it lands. */
export function throwEnemy(session, enemy, { perfect, at = session.time }) {
  // Led over the player to the far side: right beside them, or 3 to 6 feet away when perfect.
  const { player } = session;
  const side = Math.sign(enemy.x - player.x) || player.facing || 1;
  const distance = perfect ? session.rng.int(D.throwCriticalMin, D.throwCriticalMax) : D.throwBeside;
  enemy.fromX = enemy.x;
  enemy.toX = clamp(player.x - side * distance, floor.left, floor.right);
  enemy.lineY = enemy.y;
  // It comes down on the floor on the player's line, level with their feet.
  enemy.fromY = enemy.y;
  enemy.toY = player.y;
  enemy.critical = Boolean(perfect);
  cancelAttack(enemy);
  enemy.delayUsed = false;
  enemy.comboArmed = false;
  enemy.knocked = [];
  setAction(enemy, 'thrown', at, E.thrownFlightMs);
}

const STRIKABLE = new Set(['approaching', 'windingUp']);

/**
 * A strike that reached `enemy` at time `at` (FR-007, FR-008). Returns what it did and the
 * events it added to the session.
 */
export function applyStrike(session, enemy, at) {
  if (!STRIKABLE.has(enemy.action)) return { affected: false, delayed: false, events: [] };
  const before = session.events.length;
  enemy.health -= S.damage;
  enemy.comboArmed = true;
  const delayed = !enemy.delayUsed;

  emit(session, { type: 'struck', at, enemyId: enemy.id, delayed: delayed && enemy.health > 0 });
  if (enemy.health <= 0) {
    session.stats.score += SCORE.strikeDefeat;
    defeat(session, enemy, at, 'strikes');
    return { affected: true, delayed: false, defeated: true, events: session.events.slice(before) };
  }

  const dir = Math.sign(enemy.x - session.player.x) || 1;
  if (delayed) {
    enemy.nextAttackNotBefore = at + session.rng.int(S.delayMinMs, S.delayMaxMs);
    enemy.delayUsed = true;
  }
  if (enemy.action === 'approaching' || delayed) {
    cancelAttack(enemy);
    enemy.fromX = enemy.x;
    enemy.toX = enemy.x + dir * S.pushBack;
    setAction(enemy, 'pushedBack', at, S.pushedBackMs);
  } else {
    // Already delayed once: pushed back, but the wind-up keeps going.
    enemy.x += dir * S.pushBack;
  }
  return { affected: true, delayed, defeated: false, events: session.events.slice(before) };
}
