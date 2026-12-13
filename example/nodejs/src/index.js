const { createPublicClient, erc20Abi, formatEther, http, parseEther } = require("viem");

const {
  RPC,
  V2_ROUTER_ADDRESS,
  V3_ROUTER_ADDRESS,
  VALUE,
  NATIVE_SYMBOL,
  BASE_TOKEN_ADDRESSES,
} = require("./constants")(process.env.ENV);

const HoneypotCheckerCaller = require("./HoneypotCheckerCaller");

const client = createPublicClient({ transport: http(RPC) });

const FAILURE_MESSAGES = {
  NoPool: "no liquidity pool for this token",
  BuyFailed: "buy failed: trading may be closed or limited, or the pool too small",
  SellFailed: "sell failed: this looks like a honeypot",
};

const checkToken = async (honeypotCheckerCaller, targetTokenAddress) => {
  const value = parseEther(VALUE);
  let result;

  // V3 pools smaller than the amount are skipped, and new tokens often have only those.
  // only NoPool is retried: a smaller amount could hide a token that blocks large sells
  for (const amount of [value, value / 100n]) {
    honeypotCheckerCaller.value = amount;

    for (const baseTokenAddress of BASE_TOKEN_ADDRESSES) {
      result = await honeypotCheckerCaller.check(
        V2_ROUTER_ADDRESS,
        [baseTokenAddress, targetTokenAddress],
        V3_ROUTER_ADDRESS
      );

      if (result.status !== "NoPool") return result;
    }
  }

  return result;
};

const main = async () => {
  const honeypotCheckerCaller = new HoneypotCheckerCaller(client),
    targetTokenAddress = process.argv[2] || BASE_TOKEN_ADDRESSES[1];

  // doubled, so it still covers the base fee if that rises before the check
  honeypotCheckerCaller.gasPrice = (await client.getGasPrice()) * 2n;

  const result = await checkToken(honeypotCheckerCaller, targetTokenAddress);

  if (result.status !== "Ok") {
    console.log(FAILURE_MESSAGES[result.status]);
    return;
  }

  const { buyGas, sellGas, estimatedBuy, exactBuy, estimatedSell, exactSell, v3Fee } =
    result;

  const [buyTax, sellTax] = [
    honeypotCheckerCaller.calculateTaxFee(estimatedBuy, exactBuy),
    honeypotCheckerCaller.calculateTaxFee(estimatedSell, exactSell),
  ];

  /**
   * get symbol & token name
   */
  const read = (functionName) =>
    client
      .readContract({ address: targetTokenAddress, abi: erc20Abi, functionName })
      // some old tokens do not return a string, which must not hide the result
      .catch(() => "unknown");

  const tokenSymbol = await read("symbol"),
    tokenName = await read("name");

  console.log(`
  ===============================================
                name: ${tokenName}
              symbol: ${tokenSymbol}
                pool: ${v3Fee ? `V3 ${v3Fee / 10000} %` : "V2"}
         tested with: ${formatEther(honeypotCheckerCaller.value)} ${NATIVE_SYMBOL}
    used gas for buy: ${buyGas}
            for sell: ${sellGas}
         buy tax fee: ${buyTax} %
        sell tax fee: ${sellTax} %
  ===============================================
    `);
};

main();
