const test = require("node:test");
const assert = require("node:assert");

const HoneypotCheckerCaller = require("../src/HoneypotCheckerCaller");

const callerWith = (call) =>
  new HoneypotCheckerCaller({
    utils: { toWei: (value) => value },
    eth: {
      Contract: class {
        methods = { check: () => ({ call }) };
      },
    },
  });

test("a reverted simulation is reported as null", async () => {
  const caller = callerWith(async () => {
    throw new Error("Returned error: execution reverted: 0x");
  });

  assert.strictEqual(await caller.check("router", []), null);
});

test("an RPC failure is not reported as a honeypot", async () => {
  const caller = callerWith(async () => {
    throw new Error("CONNECTION ERROR: Couldn't connect to node");
  });

  await assert.rejects(caller.check("router", []), /CONNECTION ERROR/);
});

test("tax is the gap between the quoted and received amount", () => {
  const caller = callerWith();

  assert.strictEqual(caller.calculateTaxFee("1000", "900"), "10.0");
  assert.strictEqual(caller.calculateTaxFee("1000", "1000"), 0);
});
