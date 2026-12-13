const test = require("node:test");
const assert = require("node:assert");
const {
  createPublicClient,
  custom,
  encodeErrorResult,
  encodeFunctionResult,
} = require("viem");

const HoneypotCheckerCaller = require("../src/HoneypotCheckerCaller");
const { abi, deployedBytecode } = require("../src/HoneypotChecker.json");

const ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E";
const PATH = [
  "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  "0x55d398326f99059fF775485246999027B3197955",
];

const callerWith = (request) =>
  new HoneypotCheckerCaller(
    createPublicClient({ transport: custom({ request }, { retryCount: 0 }) })
  );

const reverting = (data) => async () => {
  throw Object.assign(new Error("execution reverted"), { code: 3, data });
};

for (const errorName of ["NoPool", "BuyFailed", "SellFailed"]) {
  test(`${errorName} is returned as a status`, async () => {
    const caller = callerWith(reverting(encodeErrorResult({ abi, errorName })));

    assert.deepStrictEqual(await caller.check(ROUTER, PATH), {
      status: errorName,
    });
  });
}

test("an unknown revert or RPC failure is thrown, not reported as a result", async () => {
  await assert.rejects(callerWith(reverting("0x")).check(ROUTER, PATH));
  await assert.rejects(
    callerWith(async () => {
      throw new Error("connection refused");
    }).check(ROUTER, PATH),
    /connection refused/
  );
});

test("the code is injected at a new address on every call", async () => {
  const calls = [];
  const result = {
    buyGas: 1n,
    sellGas: 2n,
    estimatedBuy: 3n,
    exactBuy: 4n,
    estimatedSell: 5n,
    exactSell: 6n,
    v3Fee: 2500,
  };
  const caller = callerWith(async ({ params }) => {
    calls.push(params);
    return encodeFunctionResult({ abi, functionName: "check", result });
  });

  assert.deepStrictEqual(await caller.check(ROUTER, PATH), {
    status: "Ok",
    ...result,
  });
  await caller.check(ROUTER, PATH);

  for (const [{ to }, , overrides] of calls) {
    assert.strictEqual(overrides[to].code, deployedBytecode);
  }
  assert.notStrictEqual(calls[0][0].to, calls[1][0].to);
  assert.notStrictEqual(calls[0][0].from, calls[1][0].from);
});

test("tax is the gap between the quoted and received amount", () => {
  const caller = new HoneypotCheckerCaller();

  assert.strictEqual(caller.calculateTaxFee(1000n, 900n), "10.0");
  assert.strictEqual(caller.calculateTaxFee(1000n, 1000n), 0);
});
