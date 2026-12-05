import { describe, expect, it } from 'vitest';
import { judgeParry, judgeStrike } from './parry.js';
import { TUNING } from './tuning.js';

const STRIKE_CD = TUNING.strike.cooldownMs;

// One punch, phase by phase: action from T - 250, impact from T - 100, contact at T.
const T = 10000;
const ACTION = T - 250;
const IMPACT = T - 100;

function makePlayer(over = {}) {
  return { x: 400, y: 400, facing: 1, parryReadyAt: 0, stumbleUntil: 0, strikeReadyAt: 0, action: 'idle', ...over };
}

function makeEnemy(over = {}) {
  return {
    id: 1,
    x: 460,
    y: 400,
    health: 4,
    action: 'windingUp',
    actionStartsAt: ACTION,
    impactStartsAt: IMPACT,
    attackLandsAt: T,
    comboArmed: false,
    lastLandedAt: null,
    ...over,
  };
}

function parry(at, { player = makePlayer(), enemies = [makeEnemy()], easyMode = false } = {}) {
  return judgeParry({ at, player, enemies, easyMode });
}

describe('judgeParry: the attack phases (FR-004, FR-005)', () => {
  it('a press during the wind-up only raises the guard: no catch', () => {
    const early = parry(ACTION - 1);
    expect(early).toMatchObject({ result: 'guard' });
    expect(early.stumbleUntil).toBeUndefined();
  });

  it('a press during the action, before the impact, is a perfect parry', () => {
    expect(parry(ACTION)).toMatchObject({ result: 'success', perfect: true, combo: false });
    expect(parry(IMPACT - 1)).toMatchObject({ result: 'success', perfect: true });
  });

  it('a press during the impact, up to contact, is a normal throw', () => {
    expect(parry(IMPACT)).toMatchObject({ result: 'success', perfect: false });
    expect(parry(T)).toMatchObject({ result: 'success', perfect: false });
  });

  it('a press just after contact is too late: a stumble', () => {
    const late = parry(T + 1, { enemies: [makeEnemy({ action: 'attacking', lastLandedAt: T })] });
    expect(late).toMatchObject({ result: 'miss', missKind: 'late', stumbleUntil: T + 1 + 500 });
  });

  it('a press with no attack anywhere near is a guard', () => {
    expect(parry(T, { enemies: [] })).toMatchObject({ result: 'guard' });
  });

  it('judges a whirlwind kick the same way: the spin is the action, the landing the impact', () => {
    const kick = makeEnemy({ action: 'spinning', actionStartsAt: T - 900, impactStartsAt: T - 100, kickTo: 470 });
    expect(parry(T - 950, { enemies: [kick] }).result).toBe('guard');
    expect(parry(T - 600, { enemies: [kick] })).toMatchObject({ result: 'success', perfect: true });
    expect(parry(T - 50, { enemies: [kick] })).toMatchObject({ result: 'success', perfect: false });
  });
});

describe('judgeParry: facing the attacker', () => {
  it('only catches an attacker the player is facing', () => {
    expect(parry(ACTION + 10, { player: makePlayer({ facing: -1 }) }).result).toBe('guard');
    const behind = makeEnemy({ x: 340 });
    expect(parry(ACTION + 10, { enemies: [behind] }).result).toBe('guard');
    expect(parry(ACTION + 10, { enemies: [behind], player: makePlayer({ facing: -1 }) }).result).toBe('success');
  });
});

describe('judgeParry: cooldown and stumble', () => {
  it('sets parryReadyAt to press + 250 ms after every press (500 ms in easy mode)', () => {
    expect(parry(T - 100).parryReadyAt).toBe(T - 100 + 250);
    expect(parry(T - 900).parryReadyAt).toBe(T - 900 + 250);
    expect(parry(T - 100, { easyMode: true }).parryReadyAt).toBe(T - 100 + 500);
  });

  it('ignores a press during the cooldown without restarting it', () => {
    const result = parry(T - 100, { player: makePlayer({ parryReadyAt: T - 50 }) });
    expect(result.result).toBe('ignored');
    expect(result.parryReadyAt).toBeUndefined();
  });

  it('ignores a press while stumbling', () => {
    expect(parry(T - 100, { player: makePlayer({ stumbleUntil: T }) }).result).toBe('ignored');
  });

  it('ignores a press while throwing', () => {
    expect(parry(T - 100, { player: makePlayer({ action: 'throwing' }) }).result).toBe('ignored');
  });
});

describe('judgeParry: combo', () => {
  it('is perfect in the impact too when the enemy was struck first', () => {
    const result = parry(T - 5, { enemies: [makeEnemy({ comboArmed: true })] });
    expect(result).toMatchObject({ result: 'success', perfect: true, combo: true });
  });
});

describe('judgeParry: which enemy', () => {
  it('throws only the enemy whose contact comes soonest', () => {
    const enemies = [makeEnemy({ id: 1, attackLandsAt: T + 50 }), makeEnemy({ id: 2 })];
    expect(parry(T - 50, { enemies }).enemyId).toBe(2);
  });

  it('throws the nearest when two contacts come together', () => {
    const enemies = [makeEnemy({ id: 1, x: 480 }), makeEnemy({ id: 2, x: 450 })];
    expect(parry(T - 50, { enemies }).enemyId).toBe(2);
  });

  it('reaches 90 units across but not 91', () => {
    expect(parry(T, { enemies: [makeEnemy({ x: 490 })] }).result).toBe('success');
    expect(parry(T, { enemies: [makeEnemy({ x: 491 })] }).result).toBe('guard');
  });

  it('reaches 20 units up or down but not 21 (FR-001a)', () => {
    expect(parry(T, { enemies: [makeEnemy({ y: 420 })] }).result).toBe('success');
    expect(parry(T, { enemies: [makeEnemy({ y: 380 })] }).result).toBe('success');
    expect(parry(T, { enemies: [makeEnemy({ y: 421 })] }).result).toBe('guard');
    expect(parry(T, { enemies: [makeEnemy({ y: 379 })] }).result).toBe('guard');
  });

  it('succeeds whatever health the enemy has left', () => {
    expect(parry(T, { enemies: [makeEnemy({ health: 4 })] }).result).toBe('success');
    expect(parry(T, { enemies: [makeEnemy({ health: 1 })] }).result).toBe('success');
  });
});

describe('judgeStrike', () => {
  function strike(at, { player = makePlayer(), enemies = [makeEnemy({ action: 'approaching' })] } = {}) {
    return judgeStrike({ at, player, enemies });
  }

  it('starts the strike cooldown', () => {
    expect(strike(1000)).toMatchObject({ result: 'struck', enemyId: 1, strikeReadyAt: 1000 + STRIKE_CD });
  });

  it('ignores a second strike inside the cooldown', () => {
    const player = makePlayer({ strikeReadyAt: 1000 + STRIKE_CD });
    expect(strike(1000 + STRIKE_CD - 1, { player }).result).toBe('ignored');
  });

  it('leaves the parry available during the strike cooldown', () => {
    const player = makePlayer({ strikeReadyAt: T + STRIKE_CD });
    expect(parry(T, { player }).result).toBe('success');
  });

  it('still plays and cools down when nobody is in reach', () => {
    expect(strike(1000, { enemies: [] })).toMatchObject({ result: 'struck', enemyId: null, strikeReadyAt: 1000 + STRIKE_CD });
  });

  it('reaches only 90 across and 20 up or down', () => {
    expect(strike(0, { enemies: [makeEnemy({ action: 'approaching', x: 491 })] }).enemyId).toBe(null);
    expect(strike(0, { enemies: [makeEnemy({ action: 'approaching', y: 421 })] }).enemyId).toBe(null);
    expect(strike(0, { enemies: [makeEnemy({ action: 'approaching', y: 420 })] }).enemyId).toBe(1);
  });

  it('only affects approaching or winding-up enemies, picking the nearest', () => {
    const enemies = [
      makeEnemy({ id: 1, x: 420, action: 'dashing' }),
      makeEnemy({ id: 2, x: 470, action: 'windingUp' }),
      makeEnemy({ id: 3, x: 460, action: 'approaching' }),
    ];
    expect(strike(0, { enemies }).enemyId).toBe(3);
  });
});
