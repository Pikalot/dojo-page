import { TUNING } from './tuning.js';

/**
 * Parry and strike judgment (data-model.md "Parry judgment" and "Strike judgment").
 * Pure functions of the press time and the current player and enemies: they return what
 * happened and the new cooldown values, and change nothing themselves.
 */

const { parry: PARRY, strike: STRIKE, distance: D } = TUNING;

// Enemies whose attack is on its way: a punch, or a whirlwind kick in the air.
const ATTACKING = new Set(['windingUp', 'spinning']);

/** How long the parry key is ignored after a press (FR-006). */
export function parryCooldown(easyMode) {
  return easyMode ? PARRY.easyCooldownMs : PARRY.cooldownMs;
}

/**
 * Within reach across (90) and on the same line (20 up or down). A whirlwind kick is judged
 * where it will land, since it is still flying in during its action.
 */
export function inReach(player, enemy) {
  const x = enemy.action === 'spinning' && enemy.kickTo != null ? enemy.kickTo : enemy.x;
  return Math.abs(x - player.x) <= D.reach && Math.abs(enemy.y - player.y) <= D.lineTolerance;
}

/**
 * Is the player facing the attacker? Parries, catches and blocks only work toward the front;
 * an attack from behind always lands.
 */
export function facesAttacker(player, enemy) {
  const x = enemy.action === 'spinning' && enemy.kickTo != null ? enemy.kickTo : enemy.x;
  const side = Math.sign(x - player.x);
  return side === 0 || side === player.facing;
}

/**
 * Judges a press of the parry key against the attacks' phases (FR-004, FR-005):
 * - during an attack's **action** (before its impact): a perfect parry, a critical throw;
 * - during its **impact** (up to contact): a throw;
 * - during the **wind-up**, or with no attack coming: a guard, which blocks if still held at
 *   contact (FR-006a);
 * - just after contact: too late, a stumble.
 * Only attackers the player is facing can be caught.
 *
 * @returns {{ result: 'ignored' } | { result: 'success', enemyId, perfect, combo, parryReadyAt }
 *   | { result: 'guard', parryReadyAt } | { result: 'miss', missKind: 'late', parryReadyAt, stumbleUntil }}
 */
export function judgeParry({ at, player, enemies, easyMode }) {
  const cooldown = parryCooldown(easyMode);
  if (at < player.parryReadyAt || at < player.stumbleUntil || player.action === 'throwing') {
    return { result: 'ignored' };
  }
  const parryReadyAt = at + cooldown;

  const candidates = enemies
    .filter(
      (enemy) =>
        ATTACKING.has(enemy.action) &&
        !enemy.feint &&
        enemy.attackLandsAt != null &&
        at >= enemy.actionStartsAt &&
        at <= enemy.attackLandsAt &&
        inReach(player, enemy) &&
        facesAttacker(player, enemy),
    )
    .sort(
      (a, b) =>
        a.attackLandsAt - b.attackLandsAt || Math.abs(a.x - player.x) - Math.abs(b.x - player.x),
    );

  const target = candidates[0];
  if (target) {
    const inAction = at < target.impactStartsAt;
    const combo = Boolean(target.comboArmed);
    return { result: 'success', enemyId: target.id, perfect: inAction || combo, combo, parryReadyAt };
  }

  // "Too late" when an attack within reach made contact just before the press.
  const late = enemies.some((enemy) => {
    const landed = ATTACKING.has(enemy.action) ? enemy.attackLandsAt : enemy.lastLandedAt;
    return landed != null && at > landed && at - landed <= cooldown && inReach(player, enemy);
  });
  if (!late) return { result: 'guard', parryReadyAt };
  return { result: 'miss', missKind: 'late', parryReadyAt, stumbleUntil: at + PARRY.stumbleMs };
}

const STRIKABLE = new Set(['approaching', 'windingUp']);

/** @returns {{ result: 'ignored' } | { result: 'struck', enemyId: number|null, strikeReadyAt }} */
export function judgeStrike({ at, player, enemies }) {
  if (at < player.strikeReadyAt || player.action === 'throwing') return { result: 'ignored' };
  const target = enemies
    .filter((enemy) => STRIKABLE.has(enemy.action) && inReach(player, enemy))
    .sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
  return { result: 'struck', enemyId: target ? target.id : null, strikeReadyAt: at + STRIKE.cooldownMs };
}
