import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearFailures, isBlocked, recordFailure } from "../src/lib/auth/rateLimit.js";

const MINUTE_MS = 60 * 1000;
const WINDOW_MS = 15 * MINUTE_MS;
const BLOCK_MS = 60 * MINUTE_MS;
const START = Date.UTC(2026, 10, 22, 12, 0, 0);
const MAX_TRACKED_KEYS = 10_000;

function failTimes(key: string, times: number, now: number): void {
  for (let i = 0; i < times; i += 1) {
    recordFailure(key, now);
  }
}

// Each test uses its own key, so the module-level counters do not leak between tests.
describe("login rate limiter", () => {
  it("does not block a key after four failures", () => {
    const key = "email:four-failures@example.test";
    failTimes(key, 4, START);
    assert.equal(isBlocked(key, START), false);
  });

  it("blocks a key after five failures", () => {
    const key = "email:five-failures@example.test";
    failTimes(key, 5, START);
    assert.equal(isBlocked(key, START), true);
  });

  it("ends the block 60 minutes after the block starts, not after the window starts", () => {
    const key = "email:block-start@example.test";
    failTimes(key, 4, START);
    const blockStart = START + 10 * MINUTE_MS;
    recordFailure(key, blockStart);
    assert.equal(isBlocked(key, blockStart + BLOCK_MS - 1), true);
    assert.equal(isBlocked(key, blockStart + BLOCK_MS), false);
  });

  it("keeps the block in force after the 15-minute window has passed", () => {
    const key = "email:outlasts-window@example.test";
    failTimes(key, 5, START);
    assert.equal(isBlocked(key, START + WINDOW_MS + MINUTE_MS), true);
  });

  it("does not extend the block when a key fails again during it", () => {
    const key = "email:failure-during-block@example.test";
    failTimes(key, 5, START);
    recordFailure(key, START + 30 * MINUTE_MS);
    assert.equal(isBlocked(key, START + BLOCK_MS - 1), true);
    assert.equal(isBlocked(key, START + BLOCK_MS), false);
  });

  it("keeps a block on one key from affecting other keys", () => {
    const blockedKey = "email:blocked@example.test";
    const otherKey = "email:other@example.test";
    failTimes(blockedKey, 5, START);
    assert.equal(isBlocked(blockedKey, START), true);
    assert.equal(isBlocked(otherKey, START), false);
  });

  it("clearFailures resets a blocked key", () => {
    const key = "email:cleared@example.test";
    failTimes(key, 5, START);
    clearFailures(key);
    assert.equal(isBlocked(key, START), false);
  });
});

// The keys the tests above create. The limit tests start from an empty map, so these are cleared first.
const EARLIER_KEYS = [
  "email:four-failures@example.test",
  "email:five-failures@example.test",
  "email:block-start@example.test",
  "email:outlasts-window@example.test",
  "email:failure-during-block@example.test",
  "email:blocked@example.test",
  "email:other@example.test",
  "email:cleared@example.test",
];

describe("tracked key limit", () => {
  let createdKeys: string[] = [];

  // Records a failure for a key this test created, so afterEach can clear it.
  function trackFailures(key: string, times: number, now: number): void {
    createdKeys.push(key);
    failTimes(key, times, now);
  }

  beforeEach(() => {
    for (const key of EARLIER_KEYS) {
      clearFailures(key);
    }
    createdKeys = [];
  });

  afterEach(() => {
    for (const key of createdKeys) {
      clearFailures(key);
    }
  });

  it("evicts the oldest unblocked key once the map is full", () => {
    trackFailures("cap:first", 4, START);
    for (let i = 0; i < MAX_TRACKED_KEYS; i += 1) {
      trackFailures(`cap:fill:${i}`, 1, START);
    }

    // The first key was evicted, so this failure starts its count again at one instead of the fifth.
    trackFailures("cap:first", 1, START);
    assert.equal(isBlocked("cap:first", START), false);
  });

  it("does not evict a blocked key while unblocked keys are evicted", () => {
    trackFailures("cap:blocked", 5, START);
    for (let i = 0; i < MAX_TRACKED_KEYS; i += 1) {
      trackFailures(`cap:fill:${i}`, 1, START);
    }

    assert.equal(isBlocked("cap:blocked", START + MINUTE_MS), true);
  });

  it("admits a new key while the map is full of blocked keys, without counting it", () => {
    // 10,000 blocked keys fill the map and none can be dropped. A key that is not tracked is admitted,
    // so a flood of blocked keys cannot lock out everyone else.
    for (let i = 0; i < MAX_TRACKED_KEYS; i += 1) {
      trackFailures(`cap:blocked:${i}`, 5, START);
    }
    assert.equal(isBlocked("cap:new", START), false);

    // Its failures are not recorded while the map is full, so five of them still do not block it.
    trackFailures("cap:new", 5, START);
    assert.equal(isBlocked("cap:new", START), false);

    // The blocked keys that filled the map keep their blocks.
    assert.equal(isBlocked("cap:blocked:0", START), true);
  });

  it("counts a new key again once the blocks have expired", () => {
    for (let i = 0; i < MAX_TRACKED_KEYS; i += 1) {
      trackFailures(`cap:blocked:${i}`, 5, START);
    }

    // The blocks have ended, so expired counters are dropped to make room. Five failures now block the new key.
    const afterBlocks = START + BLOCK_MS + 1;
    trackFailures("cap:new", 5, afterBlocks);
    assert.equal(isBlocked("cap:new", afterBlocks), true);
  });

  it("does not refuse a key that is already tracked when the map is full", () => {
    // cap:tracked is counted before the map fills. The fill never needs to make room, so nothing is evicted.
    trackFailures("cap:tracked", 1, START);
    for (let i = 0; i < MAX_TRACKED_KEYS - 1; i += 1) {
      trackFailures(`cap:blocked:${i}`, 5, START);
    }

    // The map is full. A tracked key is counted, not refused, so four more failures block it.
    trackFailures("cap:tracked", 4, START);
    assert.equal(isBlocked("cap:tracked", START), true);
  });
});
