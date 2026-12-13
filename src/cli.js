#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { isAddress, isHash } = require("viem");

const { checkToken, chains } = require(".");

const USAGE = `usage: honeypot-checker <token address> [options]

  --chain <name>  ${Object.keys(chains).join(", ")} (default: bsc)
  --rpc <url>     use your own RPC endpoint
  --pool <id>     check only this Uniswap V4 pool
  --json          print the result as JSON
  --help          show this help

exit code: 0 the token could be bought and sold (check the tax or loss too)
           1 the check itself failed, which says nothing about the token
           2 no pool, buy failed or sell failed`;

const FAILURE_MESSAGES = {
  NoPool: "no liquidity pool for this token",
  BuyFailed: "buy failed: trading may be closed or limited, or the pool too small",
  SellFailed: "sell failed: this looks like a honeypot",
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      chain: { type: "string" },
      rpc: { type: "string" },
      pool: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });

  if (values.help) return console.log(USAGE);

  const [token] = positionals;
  if (positionals.length !== 1 || !isAddress(token)) {
    throw new Error(`pass one valid token address\n\n${USAGE}`);
  }

  if (values.pool && !isHash(values.pool)) {
    throw new Error("--pool must be a Uniswap V4 pool id, 0x and 64 hex digits");
  }

  const result = await checkToken(token, values);
  if (result.status !== "Ok") process.exitCode = 2;

  if (values.json) return console.log(JSON.stringify(result, null, 2));

  const v4Pool = result.poolId
    ? `\nUniswap V4 pool ${result.poolId}, ${result.hook ? `hook ${result.hook}` : "no hook"}`
    : "";
  const v4Note =
    (result.blockedPools
      ? `\nnote: ${result.blockedPools} smaller V4 pools of this token block selling, so check the route before you buy`
      : "") +
    (result.uncheckedV4Pools
      ? "\nnote: the token also has Uniswap V4 pools that were not checked. see --pool and --rpc"
      : "");

  if (result.status !== "Ok") {
    const lost = result.roundTripLoss
      ? `\nselling right after buying loses ${result.roundTripLoss} %`
      : "";

    return console.log(FAILURE_MESSAGES[result.status] + lost + v4Pool + v4Note);
  }

  const cost = result.poolId
    ? `     round trip loss: ${result.roundTripLoss} % (pool fees, hook and token tax)`
    : `         buy tax fee: ${result.buyTax} %
        sell tax fee: ${result.sellTax} %`;

  console.log(`
  ===============================================
                name: ${result.name}
              symbol: ${result.symbol}
                pool: ${result.pool}
         tested with: ${result.testedWith}
    used gas for buy: ${result.buyGas}
            for sell: ${result.sellGas}
${cost}
  ===============================================${v4Pool}${v4Note}
    `);
};

main().catch((e) => {
  // shortMessage leaves out the RPC URL, which can contain an API key
  console.error(`check failed: ${e.shortMessage || e.message}`);
  process.exitCode = 1;
});
