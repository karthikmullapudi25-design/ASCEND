import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConsecutiveStreakDays,
  computeDashboard,
  gradeMCQDeterministic,
} from '../dist/skills/service.js';
import { SKILL_CATALOG } from '../dist/skills/catalog.js';
import {
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
} from '../dist/auth/security.js';
import { createRateLimiter } from '../dist/middleware/rateLimit.js';

test('computeConsecutiveStreakDays handles empty, today, yesterday, gaps, and stale days', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  assert.equal(computeConsecutiveStreakDays(new Set(), now), 0);
  assert.equal(computeConsecutiveStreakDays(new Set(['2026-12-30']), now), 1);
  assert.equal(computeConsecutiveStreakDays(new Set(['2026-12-29', '2026-12-28']), now), 2);
  assert.equal(
    computeConsecutiveStreakDays(new Set(['2026-12-30', '2026-12-29', '2026-12-27', '2026-12-26']), now),
    2
  );
  assert.equal(computeConsecutiveStreakDays(new Set(['2026-12-28', '2026-12-27']), now), 0);
});

test('computeDashboard computes consecutive streak, XP, and badges from attempts', () => {
  const now = new Date('2026-12-30T10:00:00Z');
  const firstSkill = SKILL_CATALOG[0].id;
  const dash = computeDashboard(
    [
      {
        id: 'a1',
        userId: 'u1',
        skillId: firstSkill,
        level: 1,
        scorePercent: 100,
        passed: true,
        weakTopics: [],
        xpAwarded: 70,
        createdAt: '2026-12-30T08:00:00Z',
      },
      {
        id: 'a2',
        userId: 'u1',
        skillId: firstSkill,
        level: 1,
        scorePercent: 40,
        passed: false,
        weakTopics: ['Basics'],
        xpAwarded: 15,
        createdAt: '2026-12-25T08:00:00Z',
      },
    ],
    [],
    now
  );
  assert.equal(dash.hasRealData, true);
  assert.equal(dash.streakDays, 1);
  assert.equal(dash.totalXp, 85);
  assert.ok(dash.badges.includes('First Pass (70%+)'));
  assert.ok(dash.badges.includes('Perfect Score'));
});

test('gradeMCQDeterministic scores deterministically and reports weak topics', () => {
  const track = SKILL_CATALOG[0];
  const level = track.levels[0];

  const allCorrect = Object.fromEntries(level.questions.map((q) => [q.id, q.correctIndex]));
  const passRes = gradeMCQDeterministic(track.id, level.level, allCorrect);
  assert.equal(passRes.passed, true);
  assert.equal(passRes.scorePercent, 100);
  assert.deepEqual(passRes.weakTopics, []);

  const allWrong = Object.fromEntries(level.questions.map((q) => [q.id, -1]));
  const failRes = gradeMCQDeterministic(track.id, level.level, allWrong);
  assert.equal(failRes.passed, false);
  assert.equal(failRes.scorePercent, 0);
  assert.ok(failRes.weakTopics.length > 0);
});

test('password hashing and session tokens round-trip and reject tampering', () => {
  const prevSecret = process.env.JWT_SECRET;
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.JWT_SECRET = 'a'.repeat(64);
    process.env.NODE_ENV = 'test';

    const hashed = hashPassword('super-secret-password');
    assert.equal(verifyPassword('super-secret-password', hashed), true);
    assert.equal(verifyPassword('wrong-password', hashed), false);

    const token = signSessionToken('user-123', 'user@example.com');
    const payload = verifySessionToken(token);
    assert.equal(payload?.sub, 'user-123');
    assert.equal(payload?.email, 'user@example.com');

    assert.equal(verifySessionToken(`${token}tamper`), null);
  } finally {
    process.env.JWT_SECRET = prevSecret;
    process.env.NODE_ENV = prevEnv;
  }
});

test('JWT_SECRET production guard throws when missing in production', () => {
  const prevSecret = process.env.JWT_SECRET;
  const prevEnv = process.env.NODE_ENV;
  try {
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'production';
    assert.throws(() => signSessionToken('u1', 'u1@example.com'), /JWT_SECRET/);
  } finally {
    process.env.JWT_SECRET = prevSecret;
    process.env.NODE_ENV = prevEnv;
  }
});

test('createRateLimiter allows within limit and returns 429 once exceeded', () => {
  const limiter = createRateLimiter({
    name: 'test-limit',
    windowMs: 60_000,
    maxAuthed: 2,
    maxGuest: 1,
  });

  const makeReq = (userId) => ({
    userId,
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
  });
  const makeRes = () => {
    const res = {
      statusCode: 200,
      headers: {},
      body: null,
      setHeader(k, v) {
        this.headers[k] = v;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
    };
    return res;
  };

  let nextCalls = 0;
  const r1 = makeRes();
  limiter(makeReq(undefined), r1, () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 1);

  const r2 = makeRes();
  limiter(makeReq(undefined), r2, () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 1);
  assert.equal(r2.statusCode, 429);
  assert.ok(r2.headers['Retry-After']);
});
