import { describe, expect, it } from 'vitest';
import { createEnemy } from '../engine/enemies.js';
import { createSession } from '../engine/session.js';
import { TUNING } from '../engine/tuning.js';
import { characterScale, drawFrame, enemyFrame, playerFrame } from './draw.js';
import SPRITES from './sprites/sprites.json';
import THROW_POINTS from './sprites/throw-points.json';

/** A stand-in 2D context that accepts every call and remembers the transform. */
function fakeContext(width = 1280, height = 720) {
  const calls = [];
  const ctx = new Proxy(
    { canvas: { width, height } },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return (...args) => calls.push([prop, args]);
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    },
  );
  return { ctx, calls };
}

const ENEMY_ACTIONS = ['approaching', 'windingUp', 'attacking', 'recovering', 'pushedBack',
  'dashWindUp', 'spinning', 'overshoot', 'thrown', 'defeated'];
const PLAYER_ACTIONS = ['idle', 'moving', 'entering', 'bowing', 'striking', 'blocking',
  'stumbling', 'hit', 'throwing', 'settling'];

function sessionWithEveryAction() {
  const session = createSession({ seed: 1 });
  session.time = 1000;
  ENEMY_ACTIONS.forEach((action, i) => {
    // Two enemy types, male and female, with the same moves: alternate between them.
    const kind = i % 2 ? 'npcFemale' : 'npcMale';
    const enemy = createEnemy({ id: i + 1, kind, x: 100 + i * 80, y: 400 });
    Object.assign(enemy, {
      action, actionStartedAt: 900, critical: true, delayUsed: true, nextAttackNotBefore: 2000,
      dashDir: -1, fromX: 100 + i * 80, toX: 20 + i * 80,
    });
    // Attack phases, as the engine sets them: a punch (wind-up 450, action 150, impact 100),
    // or a whirlwind kick (hop 120 of wind-up, then a long spin, then the landing).
    if (action === 'windingUp') {
      Object.assign(enemy, { actionStartsAt: 1350, impactStartsAt: 1500, attackLandsAt: 1600 });
    }
    if (action === 'spinning') {
      Object.assign(enemy, { kickTo: 0, actionStartsAt: 1020, impactStartsAt: 1900, attackLandsAt: 2000 });
    }
    session.enemies.push(enemy);
  });
  return session;
}

describe('sprite frames', () => {
  it('every enemy action shows a frame that exists on its sheet, at every moment', () => {
    const session = sessionWithEveryAction();
    for (const enemy of session.enemies) {
      for (let t = 900; t < 1700; t += 20) {
        session.time = t;
        const { frame, facing } = enemyFrame(enemy, session);
        expect(SPRITES.characters[enemy.kind].frames, `${enemy.kind} ${enemy.action}`).toContain(frame);
        expect([1, -1]).toContain(facing);
      }
    }
  });

  it('every player action shows a frame that exists on both aikidoka sheets', () => {
    const player = createSession({ seed: 1 }).player;
    for (const action of PLAYER_ACTIONS) {
      for (const perfectThrow of [false, true]) {
        for (let t = 0; t < 500; t += 25) {
          const { frame } = playerFrame({ ...player, action, perfectThrow, actionEndsAt: 500 }, t);
          expect(SPRITES.characters.male.frames, action).toContain(frame);
          expect(SPRITES.characters.female.frames, action).toContain(frame);
        }
      }
    }
  });

  it('a perfect throw is ippon seoi nage: catch, turn in, load, pull over the shoulder, bow', () => {
    const player = { ...createSession({ seed: 1 }).player, action: 'throwing', perfectThrow: true, facing: -1 };
    const ends = TUNING.player.throwMs;
    const seen = [];
    for (let t = 0; t < ends; t += 10) {
      const { frame, facing } = playerFrame({ ...player, actionEndsAt: ends }, t);
      if (seen.at(-1)?.[0] !== frame) seen.push([frame, facing]);
    }
    expect(seen).toEqual([['grab', 1], ['turn', -1], ['seoiLoad', -1], ['seoiPull', -1], ['follow', -1]]);
  });

  it('the whirlwind kick hops, then loops through four spin frames', () => {
    const session = sessionWithEveryAction();
    const kicker = session.enemies.find((e) => e.action === 'spinning');
    const seen = [];
    for (let t = 900; t < 1300; t += 30) {
      session.time = t;
      seen.push(enemyFrame(kicker, session).frame);
    }
    expect(seen[0]).toBe('hop');
    expect(new Set(seen)).toEqual(new Set(['hop', 'spinFront', 'spinToward', 'spinBehind', 'spinAway']));
  });

  it('the whirlwind kicker jumps off the floor and stays up through the spin', () => {
    const session = sessionWithEveryAction();
    const kicker = session.enemies.find((e) => e.action === 'spinning');
    session.time = kicker.actionStartedAt;
    expect(enemyFrame(kicker, session).lift).toBe(0); // the hop starts on the floor
    session.time = kicker.actionStartedAt + 60;
    const halfway = enemyFrame(kicker, session).lift;
    session.time = kicker.actionStartedAt + 300;
    const spinning = enemyFrame(kicker, session).lift;
    expect(halfway).toBeGreaterThan(0);
    expect(spinning).toBeGreaterThan(halfway);
  });

  it('the whirlwind kick lands in the air, at head height, then drops to the landing pose', () => {
    const session = sessionWithEveryAction();
    const kicker = session.enemies.find((e) => e.action === 'spinning');
    session.time = kicker.actionStartedAt + 300;
    const spinLift = enemyFrame(kicker, session).lift;

    kicker.kickLanded = true;
    kicker.action = 'attacking';
    const hit = enemyFrame(kicker, session);
    expect(hit.frame).toBe('kickHit');
    expect(hit.lift).toBe(spinLift);
    expect(SPRITES.characters.npcMale.frames).toContain('kickHit');
    expect(SPRITES.characters.npcFemale.frames).toContain('kickHit');

    kicker.action = 'recovering';
    kicker.actionStartedAt = session.time;
    const after = enemyFrame(kicker, session);
    expect(after.frame).toBe('lands');
    expect(after.lift ?? 0).toBe(0);
  });

  it('a thrown enemy rises over the player and comes down', () => {
    const session = sessionWithEveryAction();
    const thrown = session.enemies.find((e) => e.action === 'thrown');
    session.time = 900 + 250;
    expect(enemyFrame(thrown, session).lift).toBeGreaterThan(100);
    session.time = 900 + 495;
    expect(enemyFrame(thrown, session).lift).toBeLessThan(10);
  });
});

describe('the throw, hands connected', () => {
  const K = SPRITES.unitsPerPixel;
  function throwing() {
    const session = createSession({ seed: 1 });
    const { player } = session;
    // Thrown from the right; the throw has turned the player to face the far side (left).
    Object.assign(player, { x: 400, y: 400, facing: -1, action: 'throwing', actionEndsAt: 1000 + TUNING.player.throwMs });
    const enemy = createEnemy({ id: 1, kind: 'npcFemale', x: 460, y: 400 });
    Object.assign(enemy, { action: 'thrown', actionStartedAt: 1000, critical: false, fromX: 460, toX: 355, fromY: 400, toY: 400 });
    session.enemies.push(enemy);
    return { session, player, enemy };
  }
  const where = ({ x, y, facing }, point) => [x + facing * K * (point[0] - SPRITES.originX), y + K * (point[1] - SPRITES.originY)];

  it('every throw frame on every sheet has its contact point', () => {
    for (const frame of ['grab', 'lead', 'turn', 'follow']) expect(THROW_POINTS.player[frame]).toHaveLength(2);
    for (const kind of ['npcMale', 'npcFemale']) {
      for (const frame of ['caught', 'air1', 'air2', 'air3', 'air4']) expect(THROW_POINTS[kind][frame]).toHaveLength(3);
    }
  });

  it('a normal throw keeps the held wrist in the player\'s hands', () => {
    const { session, player, enemy } = throwing();
    for (const t of [1050, 1150]) {
      session.time = t;
      const held = playerFrame(player, t);
      const e = enemyFrame(enemy, session);
      const wrist = where({ x: e.x, y: enemy.y - e.lift, facing: e.facing }, THROW_POINTS.npcFemale[e.frame]);
      const grip = where({ ...player, facing: held.facing }, THROW_POINTS.player[held.frame]);
      expect(wrist[0]).toBeCloseTo(grip[0], 6);
      expect(wrist[1]).toBeCloseTo(grip[1], 6);
    }
  });

  it('a thrown enemy is never drawn through the floor', () => {
    const { session, enemy } = throwing();
    for (let t = 1000; t < 1500; t += 10) {
      session.time = t;
      const e = enemyFrame(enemy, session);
      const lowest = THROW_POINTS.npcFemale[e.frame][2];
      expect(enemy.y - e.lift + K * (lowest - SPRITES.originY - 8)).toBeLessThanOrEqual(enemy.y + 1e-9);
    }
  });
});

describe('characterScale', () => {
  it('keeps characters full size on phones and small windows', () => {
    expect(characterScale(0.4)).toBe(1); // phone held upright
    expect(characterScale(0.88)).toBe(1); // phone sideways
    expect(characterScale(1)).toBe(1);
  });

  it('shrinks them gradually on larger screens, never below 80%', () => {
    expect(characterScale(1.5)).toBeCloseTo(0.82); // 1440 x 900 window
    expect(characterScale(1.25)).toBeGreaterThan(characterScale(1.5));
    expect(characterScale(4)).toBe(0.8);
  });
});

describe('drawFrame', () => {
  it('draws every action, for both characters and both motion settings, without errors', () => {
    const session = sessionWithEveryAction();
    for (const action of PLAYER_ACTIONS) {
      session.player.action = action;
      session.player.actionEndsAt = 1200;
      for (const character of ['male', 'female']) {
        for (const reducedMotion of [false, true]) {
          const { ctx, calls } = fakeContext();
          expect(() => drawFrame(ctx, session, { reducedMotion, character })).not.toThrow();
          expect(calls.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('letterboxes the stage without stretching', () => {
    const { ctx, calls } = fakeContext(1000, 1000);
    drawFrame(ctx, createSession({ seed: 1 }));
    const transforms = calls.filter(([name]) => name === 'setTransform').map(([, args]) => args);
    const [scaleX, , , scaleY] = transforms.at(-1);
    expect(scaleX).toBe(scaleY);
  });
});
