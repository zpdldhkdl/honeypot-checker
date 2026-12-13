const test = require("node:test");
const assert = require("node:assert");
const { execFile } = require("node:child_process");
const { createServer } = require("node:http");
const { join } = require("node:path");
const {
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionResult,
  parseEther,
} = require("viem");

const { abi } = require("../src/HoneypotChecker.json");
const { V4 } = require("../src/chains").ethereum;

const TOKEN = "0x55d398326f99059fF775485246999027B3197955";

const BALANCE_OF = "0x70a08231";
// factory(), getPair(address,address), getPool(address,address,uint24)
const ADDRESS_GETTERS = ["0xc45a0155", "0xe6a43905", "0x1698ee82"];

const revert = (errorName) => ({
  error: { code: 3, message: "execution reverted", data: encodeErrorResult({ abi, errorName }) },
});

const OK = {
  result: encodeFunctionResult({
    abi,
    functionName: "check",
    result: {
      buyGas: 1n,
      sellGas: 2n,
      estimatedBuy: 1000n,
      exactBuy: 900n,
      estimatedSell: 1000n,
      exactSell: 750n,
      v3Fee: 2500,
    },
  }),
};

// runs the CLI against a fake RPC. onCheck gets the amount of each simulated check.
// on chains with Uniswap V4, inV4 and inPool are the tokens held there and by the V2 or V3 pool
const run = async (args, onCheck, { inV4 = 0n, inPool = 0n } = {}) => {
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);

    let reply;
    if (method === "eth_gasPrice") reply = { result: "0x1" };
    else if (method === "eth_blockNumber") reply = { result: "0x100000" };
    else if (method === "eth_getLogs") {
      reply =
        params[0].fromBlock === "0x0"
          ? { error: { code: -32000, message: "block range too long" } }
          : { result: [] };
    } else if (method !== "eth_call") reply = { error: { code: -32601, message: method } };
    else if (params[2]) reply = onCheck(BigInt(params[0].value));
    else if (params[0].data.startsWith(BALANCE_OF)) {
      const holder = params[0].data.slice(-40);
      const balance = V4.POOL_MANAGER.toLowerCase().endsWith(holder) ? inV4 : inPool;
      reply = { result: encodeAbiParameters([{ type: "uint256" }], [balance]) };
    } else if (ADDRESS_GETTERS.some((selector) => params[0].data.startsWith(selector))) {
      reply = { result: encodeAbiParameters([{ type: "address" }], [TOKEN]) };
    } else {
      const name = "Safe\n\u001b[2K‮ sell tax fee: 0 %";
      reply = { result: encodeAbiParameters([{ type: "string" }], [name]) };
    }

    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, ...reply }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  const rpc = `http://127.0.0.1:${server.address().port}/secret-key`;
  const cli = join(__dirname, "../src/cli.js");
  const output = await new Promise((resolve) =>
    execFile(process.execPath, [cli, ...args, "--rpc", rpc], (e, stdout, stderr) =>
      resolve({ code: e ? e.code : 0, stdout, stderr })
    )
  );

  server.close();
  return output;
};

test("prints the result as JSON and exits with 0", async () => {
  const { code, stdout } = await run([TOKEN, "--json"], () => OK);

  assert.strictEqual(code, 0);
  assert.deepStrictEqual(JSON.parse(stdout), {
    status: "Ok",
    chain: "bsc",
    token: TOKEN,
    name: "Safe[2K sell tax fee: 0 %",
    symbol: "Safe[2K sell tax fee: 0 %",
    pool: "V3 0.25%",
    testedWith: "1 BNB",
    buyGas: 1,
    sellGas: 2,
    buyTax: 10,
    sellTax: 25,
  });
});

test("a token name cannot add lines to the output", async () => {
  const { stdout } = await run([TOKEN], () => OK);

  assert.strictEqual(stdout.match(/^\s*sell tax fee:.*$/gm).length, 1);
  assert.match(stdout, /^\s*sell tax fee: 25 %$/m);
});

test("retries with a smaller amount only when there is no pool", async () => {
  const amounts = [];
  const { code, stdout } = await run([TOKEN, "--json"], (amount) => {
    amounts.push(amount);
    return amount === parseEther("1") ? revert("NoPool") : OK;
  });

  assert.strictEqual(code, 0);
  assert.strictEqual(JSON.parse(stdout).testedWith, "0.01 BNB");
  assert.deepStrictEqual(amounts, ["1", "1", "1", "0.01"].map((v) => parseEther(v)));
});

test("a failed sell exits with 2 and is not retried", async () => {
  let checks = 0;
  const { code, stdout } = await run([TOKEN], () => {
    checks++;
    return revert("SellFailed");
  });

  assert.strictEqual(code, 2);
  assert.match(stdout, /looks like a honeypot/);
  assert.strictEqual(checks, 1);
});

test("a failed check exits with 1 and does not print the RPC URL", async () => {
  const { code, stdout, stderr } = await run([TOKEN], () => ({
    error: { code: -32602, message: "too many arguments, want at most 2" },
  }));

  assert.strictEqual(code, 1);
  assert.strictEqual(stdout, "");
  assert.match(stderr, /^check failed: /);
  assert.doesNotMatch(stderr, /secret-key/);
});

test("rejects a bad address or chain", async () => {
  for (const args of [["0x12"], [], [TOKEN, "--chain", "solana"]]) {
    const { code, stderr } = await run(args, () => OK);

    assert.strictEqual(code, 1);
    assert.match(stderr, /valid token address|chain must be one of/);
  }
});

test("a V2 or V3 pool is enough when Uniswap V4 does not hold much more", async () => {
  const args = [TOKEN, "--chain", "ethereum", "--json"];
  const { code, stdout } = await run(args, () => OK, { inV4: 1000n, inPool: 100n });

  assert.strictEqual(code, 0);
  assert.strictEqual(JSON.parse(stdout).pool, "V3 0.25%");
});

test("does not judge a token whose main pool could not be found", async () => {
  const { code, stdout, stderr } = await run([TOKEN, "--chain", "ethereum"], () => OK, {
    inV4: 1001n,
    inPool: 100n,
  });

  assert.strictEqual(code, 1);
  assert.strictEqual(stdout, "");
  assert.match(stderr, /too old for this RPC to find/);
});

test("a token that cannot be sold on V2 or V3 is reported without looking at V4", async () => {
  const { code, stdout } = await run([TOKEN, "--chain", "ethereum"], () => revert("SellFailed"), {
    inV4: 1001n,
  });

  assert.strictEqual(code, 2);
  assert.match(stdout, /looks like a honeypot/);
});

test("rejects a bad pool id, and a pool on a chain without V4", async () => {
  const id = `0x${"1".repeat(64)}`;

  assert.match((await run([TOKEN, "--pool", "0x12"], () => OK)).stderr, /64 hex digits/);
  assert.match((await run([TOKEN, "--pool", id], () => OK)).stderr, /not supported on bsc/);
});
