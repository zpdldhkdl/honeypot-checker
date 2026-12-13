const {
  createPublicClient,
  erc20Abi,
  formatEther,
  http,
  parseAbi,
  parseEther,
  zeroAddress,
} = require("viem");

const chains = require("./chains");
const HoneypotCheckerCaller = require("./HoneypotCheckerCaller");
const v4 = require("./v4");

const poolAbi = parseAbi([
  "function factory() view returns (address)",
  "function getPair(address, address) view returns (address)",
  "function getPool(address, address, uint24) view returns (address)",
]);

/** how many tokens the checked V2 or V3 pool holds. */
const tokensInPool = async (client, config, token, { baseToken, v3Fee }) => {
  const read = (address, functionName, args) =>
    client.readContract({ address, abi: poolAbi, functionName, args });

  const factory = await read(
    v3Fee ? config.V3_ROUTER_ADDRESS : config.V2_ROUTER_ADDRESS,
    "factory"
  );
  const pool = v3Fee
    ? await read(factory, "getPool", [baseToken, token, v3Fee])
    : await read(factory, "getPair", [baseToken, token]);

  return client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [pool],
  });
};

/**
 * V3 pools smaller than the amount are skipped, and new tokens often have only small pools.
 * only NoPool is retried: a smaller amount could hide a token that blocks large sells
 */
const checkWithAmounts = async (config, check) => {
  const value = parseEther(config.VALUE);
  const result = await check(value);

  return result.status === "NoPool" ? check(value / 100n) : result;
};

const checkV2AndV3 = async (caller, config, token, amount, baseTokens) => {
  caller.value = amount;
  let result = { status: "NoPool" };

  for (const baseToken of baseTokens) {
    result = await caller.check(
      config.V2_ROUTER_ADDRESS,
      [baseToken, token],
      config.V3_ROUTER_ADDRESS
    );

    if (result.status !== "NoPool") return { ...result, baseToken, amount };
  }

  return result;
};

/** returns an Ok result from a V2 or V3 pool that is large compared to V4, if there is one. */
const findLargePool = async (caller, config, token, first, held) => {
  let result = first;

  while (result.status === "Ok") {
    // large tokens hold up to 5 times as much in V4, and their V2 or V3 pool is still a real way out
    const inPool = await tokensInPool(caller.client, config, token, result);
    if (inPool * 10n >= held) return result;

    const next = config.BASE_TOKEN_ADDRESSES.indexOf(result.baseToken) + 1;
    const others = config.BASE_TOKEN_ADDRESSES.slice(next);
    result = await checkV2AndV3(caller, config, token, result.amount, others);
  }

  return undefined;
};

const checkV4 = async (caller, logClient, config, token, pool, held) => {
  const { client, gasPrice } = caller;
  let pools;
  let uncheckedV4Pools = false;

  if (pool) {
    pools = [await v4.getPool(client, logClient, config, token, pool)];
  } else {
    let isComplete;
    ({ isComplete, pools } = await v4.findPools(client, logClient, config, token));

    if (!isComplete) {
      const older = await v4.tokensInOlderPools(client, config, token, held);
      if (older > held - older) {
        throw new Error(
          "most of this token is in Uniswap V4 pools that are too old for this RPC to find, so the " +
            "result would not be reliable. pass the pool id with --pool, or an RPC that can search all logs with --rpc"
        );
      }
      uncheckedV4Pools = older > 0n;
    }
  }

  const result = await checkWithAmounts(config, (amount) =>
    v4.checkPools(client, config, token, pools, amount, gasPrice)
  );

  return { ...result, uncheckedV4Pools };
};

const checkAllPools = async (caller, logClient, config, token, pool) => {
  if (pool) return checkV4(caller, logClient, config, token, pool);

  const result = await checkWithAmounts(config, (amount) =>
    checkV2AndV3(caller, config, token, amount, config.BASE_TOKEN_ADDRESSES)
  );
  // a token that cannot be sold here is a honeypot, even if it can be sold in some V4 pool
  if (!config.V4 || result.status === "SellFailed") return result;

  const held = await v4.tokensInV4(caller.client, config, token);
  if (held === 0n) return result;

  const large = await findLargePool(caller, config, token, result, held);
  if (large) return large;

  const v4Result = await checkV4(caller, logClient, config, token, undefined, held);
  if (["Ok", "SellFailed"].includes(v4Result.status) || result.status === "NoPool") {
    return v4Result;
  }

  return { ...result, uncheckedV4Pools: true };
};

/**
 * status is "Ok", "NoPool", "BuyFailed" or "SellFailed". name, gas and tax are only set for "Ok".
 * a V4 pool has roundTripLoss instead of buyTax and sellTax, because its hook can take money too.
 * blockedPools is the number of smaller V4 pools of the token that block selling.
 * uncheckedV4Pools is true if the token also has V4 pools that could not be checked.
 * pass pool, a V4 pool id, to check only that pool.
 * throws when the check itself failed, which says nothing about the token.
 */
const checkToken = async (token, { chain = "bsc", rpc, pool } = {}) => {
  const config = chains[chain];
  if (!config) {
    throw new Error(`chain must be one of ${Object.keys(chains).join(", ")}`);
  }
  if (pool && !config.V4) throw new Error(`Uniswap V4 is not supported on ${chain}`);

  const client = createPublicClient({ transport: http(rpc || config.RPC) });
  // a given RPC is used for everything, so the token is not sent anywhere else
  const logClient =
    !rpc && config.V4?.LOG_RPC
      ? createPublicClient({ transport: http(config.V4.LOG_RPC, { timeout: 20000 }) })
      : client;
  const caller = new HoneypotCheckerCaller(client);

  // doubled, so it still covers the base fee if that rises before the check
  caller.gasPrice = (await client.getGasPrice()) * 2n;

  const result = await checkAllPools(caller, logClient, config, token, pool);

  const v4Details = {
    ...(result.key && {
      pool: "V4",
      poolId: v4.poolId(result.key),
      ...(result.key.hooks !== zeroAddress && { hook: result.key.hooks }),
    }),
    ...(result.roundTripLoss !== undefined && { roundTripLoss: result.roundTripLoss }),
    ...(result.blockedPools && { blockedPools: result.blockedPools }),
    ...(result.uncheckedV4Pools && { uncheckedV4Pools: true }),
  };

  if (result.status !== "Ok") return { status: result.status, chain, token, ...v4Details };

  const read = (functionName) =>
    client.readContract({ address: token, abi: erc20Abi, functionName }).then(
      // the token creator chooses this text, so it must not be able to fake output lines
      (text) => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ""),
      // some old tokens do not return a string, which must not hide the result
      () => "unknown"
    );

  return {
    status: result.status,
    chain,
    token,
    name: await read("name"),
    symbol: await read("symbol"),
    pool: result.v3Fee ? `V3 ${result.v3Fee / 10000}%` : "V2",
    testedWith: `${formatEther(result.amount)} ${config.NATIVE_SYMBOL}`,
    buyGas: Number(result.buyGas),
    sellGas: Number(result.sellGas),
    ...(!result.key && {
      buyTax: Number(caller.calculateTaxFee(result.estimatedBuy, result.exactBuy)),
      sellTax: Number(caller.calculateTaxFee(result.estimatedSell, result.exactSell)),
    }),
    ...v4Details,
  };
};

module.exports = { checkToken, chains, HoneypotCheckerCaller };
