const { randomBytes } = require("node:crypto");
const {
  ContractFunctionZeroDataError,
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseAbiItem,
  parseAbiParameters,
  toHex,
  zeroAddress,
} = require("viem");

/**
 * Uniswap V4 pools can run their own code (a hook) on every trade. A hook can refuse some wallets
 * or routers, or keep the money on a sell, while the token itself takes no tax. So a plain wallet
 * with a random address trades through Uniswap's own routers here, and what counts is how much
 * money comes back.
 */

const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const GAS = 5000000n;
const MAX_UINT48 = 2 ** 48 - 1;

const POOLS_AT_ONCE = 10;
// 50 %. anyone can create such a pool for any token, and no wallet would trade in it
const ABSURD_FEE = 500000;
const DYNAMIC_FEE = 0x800000;

const abi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
  "function approve(address spender, uint256 amount)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function balanceOf(address account) view returns (uint256)",
  "function getEthBalance(address account) view returns (uint256)",
  "function deposit() payable",
  "function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable",
  "function poolKeys(bytes25 id) view returns (address, address, uint24, int24, address)",
]);

const transferEvent = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)"
);

const initializeEvent = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)"
);

const POOL_KEY =
  "(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey";
const swapParams = {
  old: parseAbiParameters(
    `(${POOL_KEY}, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)`
  ),
  // router 2.1 added a minimum price
  new: parseAbiParameters(
    `(${POOL_KEY}, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, uint256 minHopPriceX36, bytes hookData)`
  ),
};
const currencyAndAmount = parseAbiParameters("address, uint256");

const encode = (functionName, args) => encodeFunctionData({ abi, functionName, args });

const poolId = ({ currency0, currency1, fee, tickSpacing, hooks }) =>
  keccak256(
    encodeAbiParameters(parseAbiParameters("address, address, uint24, int24, address"), [
      currency0,
      currency1,
      fee,
      tickSpacing,
      hooks,
    ])
  );

/** the currency the token is paired with, or undefined if this tool cannot pay with it. */
const baseOf = (key, token, config) => {
  const base = isAddressEqual(key.currency0, token) ? key.currency1 : key.currency0;

  return [zeroAddress, ...config.BASE_TOKEN_ADDRESSES].find((known) =>
    isAddressEqual(known, base)
  );
};

/** isComplete is false if the RPC only allows the latest blocks, or no search at all. */
const searchPools = async (client, logClient, config, args) => {
  const latest = await client.getBlockNumber();

  for (const [isComplete, source, fromBlock] of [
    [true, logClient, 0n],
    [false, client, latest - config.V4.LOG_BLOCKS],
  ]) {
    try {
      const logs = await Promise.all(
        args.map((filter) =>
          source.getLogs({
            address: config.V4.POOL_MANAGER,
            event: initializeEvent,
            args: filter,
            fromBlock,
            toBlock: "latest",
          })
        )
      );

      return { isComplete, keys: logs.flat().map((log) => log.args) };
    } catch (e) {
      // most public RPCs refuse a long range
    }
  }

  return { isComplete: false, keys: [] };
};

const findPools = async (client, logClient, config, token) => {
  const { isComplete, keys } = await searchPools(client, logClient, config, [
    { currency0: token },
    { currency1: token },
  ]);

  const pools = keys.filter(
    (key) => baseOf(key, token, config) && (key.fee < ABSURD_FEE || key.fee === DYNAMIC_FEE)
  );

  return { isComplete, pools };
};

/** one contract holds the tokens of every V4 pool. */
const tokensInV4 = (client, config, token) =>
  client
    .readContract({
      address: token,
      abi,
      functionName: "balanceOf",
      args: [config.V4.POOL_MANAGER],
    })
    .catch((e) => {
      // the address is not a token, so no pool can hold it
      if (e.walk?.((cause) => cause instanceof ContractFunctionZeroDataError)) return 0n;
      throw e;
    });

/**
 * what V4 held before the blocks that were searched, so it sits in pools that were not found:
 * the balance now, minus what moved during those blocks.
 */
const tokensInOlderPools = async (client, config, token, held) => {
  const { POOL_MANAGER, LOG_BLOCKS } = config.V4;

  try {
    const fromBlock = (await client.getBlockNumber()) - LOG_BLOCKS;
    const [received, sent] = await Promise.all(
      [{ to: POOL_MANAGER }, { from: POOL_MANAGER }].map(async (args) => {
        const logs = await client.getLogs({
          address: token,
          event: transferEvent,
          args,
          fromBlock,
          toBlock: "latest",
        });

        return logs.reduce((sum, log) => sum + log.args.value, 0n);
      })
    );
    const before = held - received + sent;
    if (before < 0n) return 0n;

    return before < held ? before : held;
  } catch (e) {
    // without logs any of it can be in a pool that was not found
    return held;
  }
};

const getPool = async (client, logClient, config, token, id) => {
  const [currency0, currency1, fee, tickSpacing, hooks] = await client.readContract({
    address: config.V4.POSITION_MANAGER,
    abi,
    functionName: "poolKeys",
    args: [id.slice(0, 52)],
  });
  let key = { currency0, currency1, fee, tickSpacing, hooks };

  // pools created without the position manager are only in the logs
  if (poolId(key) !== id.toLowerCase()) {
    [key] = (await searchPools(client, logClient, config, [{ id }])).keys;
  }

  if (!key) throw new Error("the pool was not found. older pools may need your own RPC, see --rpc");
  if (![key.currency0, key.currency1].some((currency) => isAddressEqual(currency, token))) {
    throw new Error("the pool does not trade this token");
  }
  if (!baseOf(key, token, config)) {
    throw new Error("the pool is paired with a token this tool cannot pay with");
  }

  return key;
};

const encodeSwap = (key, input, amount, router) => {
  const zeroForOne = isAddressEqual(key.currency0, input);
  const { currency0, currency1, fee, tickSpacing, hooks } = key;
  const params = {
    poolKey: { currency0, currency1, fee, tickSpacing, hooks },
    zeroForOne,
    amountIn: amount,
    amountOutMinimum: 0n,
    minHopPriceX36: 0n,
    hookData: "0x",
  };
  // V4_SWAP: SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL
  const v4Swap = encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [
    "0x060c0f",
    [
      encodeAbiParameters(swapParams[router.PARAMS], [params]),
      encodeAbiParameters(currencyAndAmount, [input, amount]),
      encodeAbiParameters(currencyAndAmount, [zeroForOne ? currency1 : currency0, 0n]),
    ],
  ]);

  return encode("execute", ["0x10", [v4Swap], BigInt(MAX_UINT48)]);
};

/** one wallet that can buy, and then sell in the next block. */
const createTrader = (client, config, key, token, amount, router, gasPrice) => {
  const wallet = getAddress(toHex(randomBytes(20)));
  const base = baseOf(key, token, config);
  const weth = config.BASE_TOKEN_ADDRESSES[0];

  const call = (to, data, value = 0n) => ({
    from: wallet,
    to,
    data,
    value: toHex(value),
    gas: toHex(GAS),
    gasPrice: toHex(gasPrice),
  });
  const approve = (currency, spending) => [
    call(currency, encode("approve", [PERMIT2, spending])),
    call(PERMIT2, encode("approve", [currency, router.ADDRESS, spending, MAX_UINT48])),
  ];
  const balance = (currency) =>
    currency === zeroAddress
      ? call(MULTICALL, encode("getEthBalance", [wallet]))
      : call(currency, encode("balanceOf", [wallet]));

  const simulate = async (blocks) => {
    const result = await client.request({
      method: "eth_simulateV1",
      params: [
        {
          blockStateCalls: blocks.map((calls, i) => ({
            calls,
            blockOverrides: { baseFeePerGas: toHex(gasPrice / 2n) },
            // enough for the amount and the gas of every call
            ...(i === 0 && {
              stateOverrides: { [wallet]: { balance: toHex(amount + GAS * gasPrice * 20n) } },
            }),
          })),
        },
        "latest",
      ],
    });

    return result.map((block) => block.calls);
  };

  const ok = (result) => result.status === "0x1";
  const read = (result) => decodeAbiParameters([{ type: "uint256" }], result.returnData)[0];
  /** how much base the calls between two balance reads added, without the gas they cost. */
  const gained = (before, between, after) => {
    const gas =
      base === zeroAddress
        ? [before, ...between].reduce((sum, { gasUsed }) => sum + BigInt(gasUsed), 0n) * gasPrice
        : 0n;

    return read(after) - read(before) + gas;
  };

  const getBase = async () => {
    if (base === zeroAddress) return { calls: [], spend: amount };
    if (base === weth) {
      return {
        calls: [call(weth, encode("deposit"), amount), ...approve(base, amount)],
        spend: amount,
      };
    }

    const swap = call(
      config.V2_ROUTER_ADDRESS,
      encode("swapExactETHForTokensSupportingFeeOnTransferTokens", [
        0n,
        [weth, base],
        wallet,
        BigInt(MAX_UINT48),
      ]),
      amount
    );
    const [[, received]] = await simulate([[swap, balance(base)]]);
    // a little less than quoted, because the price can move before the next request
    const spend = (read(received) * 99n) / 100n;

    return { calls: [swap, ...approve(base, spend)], spend };
  };

  const buy = async () => {
    const { calls, spend } = await getBase();
    const value = base === zeroAddress ? spend : 0n;

    return [
      ...calls,
      balance(base),
      call(router.ADDRESS, encodeSwap(key, base, spend, router), value),
      balance(base),
      balance(token),
    ];
  };

  const readBuy = (results) => {
    const [before, swap, after, tokens] = results.slice(-4);

    return ok(swap)
      ? { received: read(tokens), spent: -gained(before, [swap], after), gas: BigInt(swap.gasUsed) }
      : null;
  };

  return {
    /** returns null if the buy reverts. */
    async tryBuy() {
      const calls = await buy();
      const [results] = await simulate([calls]);
      const bought = readBuy(results);

      return bought && { ...bought, calls };
    },

    async buyAndSell({ calls, received }) {
      for (let i = 0; i < 3 && received > 0n; i++) {
        const [buyResults, sellResults] = await simulate([
          calls,
          [
            ...approve(token, received),
            balance(base),
            call(router.ADDRESS, encodeSwap(key, token, received, router)),
            balance(base),
          ],
        ]);
        const bought = readBuy(buyResults);
        if (!bought) break;

        // someone traded since the last request, so the wallet now holds another amount
        if (bought.received !== received) {
          received = bought.received;
          continue;
        }

        const [approval, permit, before, swap, after] = sellResults;
        if (![approval, permit, swap].every(ok)) return { status: "SellFailed" };

        const returned = gained(before, [swap], after);
        const roundTripLoss = Number(((bought.spent - returned) * 1000n) / bought.spent) / 10;

        return {
          // a hook that keeps nearly everything is as bad as one that blocks the sell
          status: roundTripLoss >= 90 ? "SellFailed" : "Ok",
          roundTripLoss,
          buyGas: Number(bought.gas),
          sellGas: Number(swap.gasUsed),
        };
      }

      throw new Error("the pool kept changing during the check, try again");
    },
  };
};

const inBatches = async (items, run) => {
  const results = [];
  for (let i = 0; i < items.length; i += POOLS_AT_ONCE) {
    results.push(...(await Promise.all(items.slice(i, i + POOLS_AT_ONCE).map(run))));
  }

  return results;
};

/**
 * a honeypot often has small pools that can be sold in, next to the main pool that cannot, and a
 * good token can have a small pool that blocks sells. buying a hundred times the amount shows
 * which pools are deep. a pool counts as sellable if one of the official routers can sell.
 */
const checkPools = async (client, config, token, pools, amount, gasPrice) => {
  const tradersFor = (key, size) =>
    config.V4.ROUTERS.map((router) =>
      createTrader(client, config, key, token, size, router, gasPrice)
    );
  const buy = async (key, size) => {
    for (const trader of tradersFor(key, size)) {
      const bought = await trader.tryBuy();
      if (bought) return bought.received;
    }

    return undefined;
  };

  const buys = await inBatches(pools, async (key) => ({
    key,
    received: await buy(key, amount),
    receivedDeep: await buy(key, amount * 100n),
  }));

  const most = (name) =>
    buys.reduce((max, { [name]: value = 0n }) => (value > max ? value : max), 0n);
  const mostReceived = most("received");
  const mostReceivedDeep = most("receivedDeep");

  if (mostReceived === 0n) {
    const failed = buys.find(({ received }) => received === undefined);
    return failed ? { status: "BuyFailed", key: failed.key } : { status: "NoPool" };
  }

  const candidates = buys
    .filter(({ received }) => received)
    .map(({ key, received, receivedDeep }) => {
      const share = Number(received) / Number(mostReceived);
      // a hook can refuse large buys, which does not make the pool small
      const depth =
        receivedDeep === undefined ? share : Number(receivedDeep) / Number(mostReceivedDeep || 1n);

      return { key, received, share, depth };
    })
    .filter(({ share, depth }) => share >= 0.1 || depth >= 0.1);

  const sells = await inBatches(candidates, async (candidate) => {
    let result;
    for (const trader of tradersFor(candidate.key, amount)) {
      const bought = await trader.tryBuy();
      if (!bought) continue;

      result = await trader.buyAndSell(bought);
      if (result.status === "Ok") break;
    }
    // someone can empty the pool between the two requests
    if (!result) throw new Error("the pool kept changing during the check, try again");

    return { ...candidate, ...result, amount };
  });

  const sellable = sells.filter(({ status }) => status === "Ok");
  const blocked = sells.filter(({ status }) => status !== "Ok");
  // measured on Ethereum: 0.4 and more for honeypots, 0.05 and less next to good tokens
  const main = blocked.filter(({ depth }) => depth >= 0.2);

  const best = (results, name) => results.reduce((a, b) => (b[name] > a[name] ? b : a));
  if (main.length) return best(main, "depth");
  if (sellable.length) return { ...best(sellable, "received"), blockedPools: blocked.length };

  return best(blocked, "depth");
};

module.exports = { findPools, getPool, checkPools, tokensInV4, tokensInOlderPools, poolId };
