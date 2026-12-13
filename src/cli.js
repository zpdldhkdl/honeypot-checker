#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { isAddress } = require("viem");

const { checkToken, chains } = require(".");

const USAGE = `usage: honeypot-checker <token address> [options]

  --chain <name>  ${Object.keys(chains).join(", ")} (default: bsc)
  --rpc <url>     use your own RPC endpoint
  --json          print the result as JSON
  --help          show this help

exit code: 0 the token could be bought and sold (check the tax too)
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
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });

  if (values.help) return console.log(USAGE);

  const [token] = positionals;
  if (positionals.length !== 1 || !isAddress(token)) {
    throw new Error(`pass one valid token address\n\n${USAGE}`);
  }

  const result = await checkToken(token, values);
  if (result.status !== "Ok") process.exitCode = 2;

  if (values.json) return console.log(JSON.stringify(result, null, 2));
  if (result.status !== "Ok") return console.log(FAILURE_MESSAGES[result.status]);

  console.log(`
  ===============================================
                name: ${result.name}
              symbol: ${result.symbol}
                pool: ${result.pool}
         tested with: ${result.testedWith}
    used gas for buy: ${result.buyGas}
            for sell: ${result.sellGas}
         buy tax fee: ${result.buyTax} %
        sell tax fee: ${result.sellTax} %
  ===============================================
    `);
};

main().catch((e) => {
  // shortMessage leaves out the RPC URL, which can contain an API key
  console.error(`check failed: ${e.shortMessage || e.message}`);
  process.exitCode = 1;
});
