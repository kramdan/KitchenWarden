// In-memory failure counters. Keys are chosen by the caller, for example "email:<address>",
// "ip:<address>", "account:<id>", "register:ip:<address>", and "add-member:<id>". Counters reset
// when the server restarts, which is acceptable for a single local process.
//
// Failures are counted in a 15-minute window. Reaching the limit blocks the key for 60 minutes,
// counted from the moment of the block.
//
// The map holds at most MAX_KEYS counters. When it is full of blocked counters, a key that is not
// tracked is neither refused nor counted. Only blocked keys are refused, so a flood cannot lock out
// everyone else. The trade-off: while the map is full, an untracked key gets its attempts uncounted.
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 60 * 60 * 1000;
const MAX_KEYS = 10_000;

type Counter = { failures: number; windowStart: number; blockedUntil?: number };
const counters = new Map<string, Counter>();

// Returns the counter while it still matters: inside its failure window or inside its block.
// An expired counter is removed. A block always outlasts its window, so the two never disagree.
function live(key: string, now: number): Counter | undefined {
  const counter = counters.get(key);
  if (!counter) {
    return undefined;
  }
  const blocked = (counter.blockedUntil ?? 0) > now;
  if (!blocked && now - counter.windowStart >= WINDOW_MS) {
    counters.delete(key);
    return undefined;
  }
  return counter;
}

// Makes room for a new key. The map is walked in insertion order, oldest first, and unblocked
// counters are dropped until there is room. Blocked counters stay until their block ends, and the
// key being recorded is never dropped. Returns false when the map is still full, which means it
// is full of blocked counters.
function makeRoom(keep: string, now: number): boolean {
  for (const [key, counter] of counters) {
    if (counters.size < MAX_KEYS) {
      return true;
    }
    if (key !== keep && (counter.blockedUntil ?? 0) <= now) {
      counters.delete(key);
    }
  }
  return counters.size < MAX_KEYS;
}

// True while the key is blocked. Other keys are unaffected. It is not an account lockout.
export function isBlocked(key: string, now: number = Date.now()): boolean {
  return (live(key, now)?.blockedUntil ?? 0) > now;
}

export function recordFailure(key: string, now: number = Date.now()): void {
  const counter = live(key, now);
  if (!counter) {
    if (makeRoom(key, now)) {
      counters.set(key, { failures: 1, windowStart: now });
    }
    return;
  }
  // A failure during a block does not extend it.
  if ((counter.blockedUntil ?? 0) > now) {
    return;
  }
  counter.failures += 1;
  if (counter.failures >= MAX_FAILURES) {
    counter.blockedUntil = now + BLOCK_MS;
  }
}

export function clearFailures(key: string): void {
  counters.delete(key);
}
