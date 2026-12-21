import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

// logger.ts appends to data/kitchenwarden.log. Stub the file calls so no log file is written.
const appendFileSync = mock.fn((_path: string, _data: string) => {});
const mkdirSync = mock.fn((_path: string, _options?: unknown) => undefined);
mock.module("node:fs", { exports: { appendFileSync, mkdirSync } });

const { logEvent } = await import("../src/logger.js");

function writtenEntry(): Record<string, unknown> {
  const data = appendFileSync.mock.calls[0].arguments[1] as string;
  return JSON.parse(data);
}

beforeEach(() => {
  appendFileSync.mock.resetCalls();
  mkdirSync.mock.resetCalls();
});

describe("logEvent", () => {
  it("appends one JSON line with the event name, a timestamp, and the given fields", () => {
    logEvent("pantry_added", { count: 2 });

    assert.equal(appendFileSync.mock.callCount(), 1);
    const data = appendFileSync.mock.calls[0].arguments[1] as string;
    assert.ok(data.endsWith("\n"));
    const entry = writtenEntry();
    assert.equal(entry.event, "pantry_added");
    assert.equal(entry.count, 2);
    assert.equal(new Date(entry.timestamp as string).toISOString(), entry.timestamp);
  });

  it("replaces sensitive fields with [REDACTED] and keeps other fields", () => {
    logEvent("login_failed", { email: "someone@example.test", sessionId: "session-value", userId: "user-1" });

    const entry = writtenEntry();
    assert.equal(entry.email, "[REDACTED]");
    assert.equal(entry.sessionId, "[REDACTED]");
    assert.equal(entry.userId, "user-1");
  });
});
