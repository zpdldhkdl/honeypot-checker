const test = require("node:test");
const assert = require("node:assert");
const {
  createPublicClient,
  custom,
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  isAddressEqual,
  parseAbi,
  parseAbiParameters,
  parseEther,
  toHex,
  zeroAddress,
} = require("viem");

const { ethereum: config } = require("../src/chains");
const { checkPools, findPools, tokensInOlderPools } = require("../src/v4");

const TOKEN = "0x6982508145454Ce325dDbE47a25d4ec3d2311933";
const HOOK = "0xbcb7c92e193c69A6Ee7a221A9C4E7D8F8f1ca145";
const ETH = parseEther("0.1");
const GAS_PRICE = 10n ** 9n;
const GAS_USED = 100000n;

const abi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
  "function approve(address spender, uint256 amount)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function balanceOf(address account) view returns (uint256)",
  "function getEthBalance(address account) view returns (uint256)",
]);

const pool = (fee, hooks = zeroAddress) => ({
  currency0: zeroAddress,
  currency1: TOKEN,
  fee,
  tickSpacing: 1,
  hooks,
});

/** reads the fee, which tells the pools of a test apart, and the amount from a router call. */
const decodeSwap = (args) => {
  const [, params] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), args[1][0]);
  const [, , , fee] = decodeAbiParameters(
    parseAbiParameters("uint256, address, address, uint24"),
    params[0]
  );
  const [, amount] = decodeAbiParameters(parseAbiParameters("address, uint256"), params[1]);

  return { fee, amount };
};

/**
 * a wallet on a fake chain. pools maps a fee to { buy, sell }, which turn the amount that goes in
 * into what comes out, or throw to revert. every call costs gas, as on a real chain.
 */
const clientWith = (pools) => {
  const simulate = ({ blockStateCalls }) => {
    let eth = parseEther("1000");
    let tokens = 0n;

    const run = ({ to, data, value }) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      if (functionName === "getEthBalance") return eth;
      if (functionName === "balanceOf") return tokens;
      if (functionName === "approve") return 1n;

      const { fee, amount } = decodeSwap(args);
      if (BigInt(value) > 0n) {
        tokens += pools[fee].buy(amount, to);
        eth -= BigInt(value);
      } else {
        eth += pools[fee].sell(amount, to);
        tokens -= amount;
      }
      return 0n;
    };

    return blockStateCalls.map(({ calls }) => ({
      calls: calls.map((call) => {
        // the gas of a call is paid after it ran
        try {
          const returnData = encodeAbiParameters([{ type: "uint256" }], [run(call)]);
          return { status: "0x1", gasUsed: toHex(GAS_USED), returnData };
        } catch (e) {
          return { status: "0x0", gasUsed: toHex(GAS_USED), returnData: "0x" };
        } finally {
          eth -= GAS_USED * GAS_PRICE;
        }
      }),
    }));
  };

  return createPublicClient({
    transport: custom(
      {
        request: async ({ method, params }) => {
          assert.strictEqual(method, "eth_simulateV1");
          return simulate(params[0]);
        },
      },
      { retryCount: 0 }
    ),
  });
};

const revert = () => {
  throw new Error("reverted");
};
/** keeps the price for any size, and takes a share in percent of what a sell returns. */
const deep = (sellFee = 0n) => ({
  buy: (amount) => amount * 1000n,
  sell: (amount) => ((amount / 1000n) * (100n - sellFee)) / 100n,
});
/** gives twice as many tokens as the deep pool, but runs out after a small buy. */
const decoy = {
  buy: (amount) => (amount > ETH ? ETH : amount) * 2000n,
  sell: (amount) => amount / 2000n,
};

const check = (pools, keys) =>
  checkPools(clientWith(pools), config, TOKEN, keys, ETH, GAS_PRICE);

test("the round trip loss does not include gas", async () => {
  const result = await check({ 1: deep(2n) }, [pool(1)]);

  assert.strictEqual(result.status, "Ok");
  assert.strictEqual(result.roundTripLoss, 2);
});

test("a hook that blocks the sell is SellFailed", async () => {
  const result = await check({ 1: { ...deep(), sell: revert } }, [pool(1, HOOK)]);

  assert.strictEqual(result.status, "SellFailed");
});

test("a hook that keeps nearly all of the sell is SellFailed", async () => {
  const result = await check({ 1: deep(99n) }, [pool(1, HOOK)]);

  assert.strictEqual(result.status, "SellFailed");
  assert.strictEqual(result.roundTripLoss, 99);
});

test("a small pool with a better price does not hide a main pool that blocks sells", async () => {
  const main = pool(1, HOOK);
  const result = await check({ 1: { ...deep(), sell: revert }, 2: decoy }, [pool(2), main]);

  assert.strictEqual(result.status, "SellFailed");
  assert.strictEqual(result.key, main);
});

test("a small pool that blocks sells does not condemn a token with a good main pool", async () => {
  const main = pool(1);
  const result = await check({ 1: deep(), 2: { ...decoy, sell: revert } }, [pool(2, HOOK), main]);

  assert.strictEqual(result.status, "Ok");
  assert.strictEqual(result.key, main);
  assert.strictEqual(result.blockedPools, 1);
});

test("a pool is fine if any official router can trade in it", async () => {
  const last = config.V4.ROUTERS[config.V4.ROUTERS.length - 1].ADDRESS;
  const only = (trade) => (amount, router) =>
    isAddressEqual(router, last) ? trade(amount) : revert();
  const result = await check({ 1: { buy: only(deep().buy), sell: only(deep().sell) } }, [pool(1)]);

  assert.strictEqual(result.status, "Ok");
});

test("empty and closed pools are told apart", async () => {
  const empty = { buy: () => 0n, sell: revert };
  const closed = { buy: revert, sell: revert };

  assert.strictEqual((await check({ 1: empty }, [pool(1)])).status, "NoPool");
  assert.strictEqual((await check({ 1: closed }, [pool(1)])).status, "BuyFailed");
  assert.strictEqual((await check({}, [])).status, "NoPool");
});

const logClient = (getLogs) => ({ getBlockNumber: async () => 100000n, getLogs });

test("searches recent blocks when the RPC refuses the full range", async () => {
  const client = logClient(async ({ fromBlock, args }) => {
    if (fromBlock === 0n) throw new Error("range too long");
    return args.currency1 ? [pool(1), pool(900000), pool(0x800000)].map((args) => ({ args })) : [];
  });
  const { isComplete, pools } = await findPools(client, client, config, TOKEN);

  assert.strictEqual(isComplete, false);
  // 90 % is a trap for nobody, 0x800000 means that the hook sets the fee
  assert.deepStrictEqual(pools.map(({ fee }) => fee), [1, 0x800000]);
});

test("tokens from before the searched blocks are in pools that were not found", async () => {
  const moved = (received, sent) =>
    logClient(async ({ args }) => [{ args: { value: args.to ? received : sent } }]);
  const older = (client) => tokensInOlderPools(client, config, TOKEN, 1000n);

  assert.strictEqual(await older(moved(1200n, 200n)), 0n);
  assert.strictEqual(await older(moved(300n, 100n)), 800n);
  assert.strictEqual(await older(moved(100n, 500n)), 1000n);
  // without logs nothing is known, so all of it counts as not found
  assert.strictEqual(await older(logClient(revert)), 1000n);
});
