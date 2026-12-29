import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

// initDependencies opens the database. Stub it so no connection opens.
const fakeDb = { fake: true };
const openDatabase = mock.fn(() => fakeDb);
mock.module("../src/lib/db/index.js", { exports: { openDatabase } });

const { initDependencies, requireENV } = await import("../src/dependencies.js");

const FAKE_SIGNING_KEY = "a".repeat(64);
const REQUIRED = {
  HOST: "127.0.0.1",
  DATABASE_URL: "postgres://fake-user@localhost/fake-db",
  DOWNLOAD_SIGNING_KEY: FAKE_SIGNING_KEY,
};
const TEST_VARIABLE = "KITCHENWARDEN_TEST_VARIABLE";

// requireENV reads process.env, not the env argument, so the required settings are set in both
// places. process.env is restored after each test.
const savedEnv: Record<string, string | undefined> = {};

function envWith(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...REQUIRED, ...overrides };
}

beforeEach(() => {
  for (const key of [...Object.keys(REQUIRED), TEST_VARIABLE]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, REQUIRED);
  openDatabase.mock.resetCalls();
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("requireENV", () => {
  it("returns the value of a set variable", () => {
    process.env[TEST_VARIABLE] = "value";

    assert.equal(requireENV(TEST_VARIABLE), "value");
  });

  it("throws a readable error when the variable is missing or empty", () => {
    const message = `Missing required environment variable: ${TEST_VARIABLE}`;

    assert.throws(() => requireENV(TEST_VARIABLE), { message });
    process.env[TEST_VARIABLE] = "";
    assert.throws(() => requireENV(TEST_VARIABLE), { message });
  });
});

describe("initDependencies", () => {
  it("uses port 3000, the localhost origin, zero proxy hops, and no dev tools when unset", () => {
    const deps = initDependencies(envWith());

    assert.equal(deps.port, 3000);
    assert.equal(deps.appOrigin, "http://localhost:3000");
    assert.equal(deps.trustedProxyHops, 0);
    assert.equal(deps.devTools, false);
  });

  it("reads the port, host, and database path", () => {
    const deps = initDependencies(envWith({ PORT: "4000" }));

    assert.equal(deps.port, 4000);
    assert.equal(deps.host, REQUIRED.HOST);
    assert.equal(deps.databasePath, REQUIRED.DATABASE_URL);
  });

  it("decodes the signing key from hex into 32 bytes", () => {
    const deps = initDependencies(envWith());

    assert.deepEqual(deps.downloadSigningKey, Buffer.from(FAKE_SIGNING_KEY, "hex"));
    assert.equal(deps.downloadSigningKey.length, 32);
  });

  it("keeps only the origin of APP_ORIGIN", () => {
    const deps = initDependencies(envWith({ APP_ORIGIN: "https://kitchen.example.test/some/path" }));

    assert.equal(deps.appOrigin, "https://kitchen.example.test");
  });

  it("reads TRUST_PROXY_HOPS as a number", () => {
    const deps = initDependencies(envWith({ TRUST_PROXY_HOPS: "2" }));

    assert.equal(deps.trustedProxyHops, 2);
  });

  it("turns on dev tools only when DEV_TOOLS is 'true'", () => {
    assert.equal(initDependencies(envWith({ DEV_TOOLS: "true" })).devTools, true);
    assert.equal(initDependencies(envWith({ DEV_TOOLS: "false" })).devTools, false);
  });

  it("turns on product lookup only when PRODUCT_LOOKUP is exactly 'true'", () => {
    assert.equal(initDependencies(envWith({ PRODUCT_LOOKUP: "true" })).productLookupEnabled, true);
    assert.equal(initDependencies(envWith({ PRODUCT_LOOKUP: "1" })).productLookupEnabled, false);
    assert.equal(initDependencies(envWith({ PRODUCT_LOOKUP: "TRUE" })).productLookupEnabled, false);
  });

  it("keeps product lookup off when PRODUCT_LOOKUP is unset", () => {
    assert.equal(initDependencies(envWith()).productLookupEnabled, false);
  });

  it("returns the database opened by openDatabase", () => {
    const deps = initDependencies(envWith());

    assert.equal(deps.db, fakeDb);
    assert.equal(openDatabase.mock.callCount(), 1);
  });

  it("rejects a PORT that is not a non-negative integer", () => {
    for (const value of ["-1", "3000.5", "abc"]) {
      assert.throws(() => initDependencies(envWith({ PORT: value })), {
        message: "PORT must be a non-negative integer",
      });
    }
  });

  it("accepts a PORT of 65535 and rejects 65536", () => {
    assert.equal(initDependencies(envWith({ PORT: "65535" })).port, 65535);
    assert.throws(() => initDependencies(envWith({ PORT: "65536" })), {
      message: "PORT must be no greater than 65535",
    });
  });

  it("rejects a TRUST_PROXY_HOPS that is not a non-negative integer", () => {
    assert.throws(() => initDependencies(envWith({ TRUST_PROXY_HOPS: "-1" })), {
      message: "TRUST_PROXY_HOPS must be a non-negative integer",
    });
  });

  it("rejects a DOWNLOAD_SIGNING_KEY that is not 64 characters", () => {
    const shortKey = "a".repeat(63);
    process.env.DOWNLOAD_SIGNING_KEY = shortKey;

    assert.throws(() => initDependencies(envWith({ DOWNLOAD_SIGNING_KEY: shortKey })), {
      message: "DOWNLOAD_SIGNING_KEY length must equal 64",
    });
  });

  it("fails when HOST is missing", () => {
    const env = envWith();
    delete env.HOST;
    delete process.env.HOST;

    assert.throws(() => initDependencies(env), {
      message: "Missing required environment variable: HOST",
    });
  });
});
