const { createPublicClient, erc20Abi, formatEther, http, parseEther } = require("viem");

const chains = require("./chains");
const HoneypotCheckerCaller = require("./HoneypotCheckerCaller");

const findPoolAndCheck = async (caller, config, token) => {
  const value = parseEther(config.VALUE);
  let result;

  // V3 pools smaller than the amount are skipped, and new tokens often have only those.
  // only NoPool is retried: a smaller amount could hide a token that blocks large sells
  for (const amount of [value, value / 100n]) {
    caller.value = amount;

    for (const baseToken of config.BASE_TOKEN_ADDRESSES) {
      result = await caller.check(
        config.V2_ROUTER_ADDRESS,
        [baseToken, token],
        config.V3_ROUTER_ADDRESS
      );

      if (result.status !== "NoPool") return result;
    }
  }

  return result;
};

/**
 * status is "Ok", "NoPool", "BuyFailed" or "SellFailed". the other fields are only set for "Ok".
 * throws when the check itself failed, which says nothing about the token.
 */
const checkToken = async (token, { chain = "bsc", rpc } = {}) => {
  const config = chains[chain];
  if (!config) {
    throw new Error(`chain must be one of ${Object.keys(chains).join(", ")}`);
  }

  const client = createPublicClient({ transport: http(rpc || config.RPC) });
  const caller = new HoneypotCheckerCaller(client);

  // doubled, so it still covers the base fee if that rises before the check
  caller.gasPrice = (await client.getGasPrice()) * 2n;

  const result = await findPoolAndCheck(caller, config, token);

  if (result.status !== "Ok") return { status: result.status, chain, token };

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
    testedWith: `${formatEther(caller.value)} ${config.NATIVE_SYMBOL}`,
    buyGas: Number(result.buyGas),
    sellGas: Number(result.sellGas),
    buyTax: Number(caller.calculateTaxFee(result.estimatedBuy, result.exactBuy)),
    sellTax: Number(caller.calculateTaxFee(result.estimatedSell, result.exactSell)),
  };
};

module.exports = { checkToken, chains, HoneypotCheckerCaller };
