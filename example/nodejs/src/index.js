const { createPublicClient, erc20Abi, http } = require("viem");

const {
  RPC,
  PANCAKE_SWAP_ROUTER_ADDRESS,
  PANCAKE_SWAP_V3_ROUTER_ADDRESS,
  BASE_TOKEN_ADDRESSES,
} = require("./constants")(process.env.ENV);

const HoneypotCheckerCaller = require("./HoneypotCheckerCaller");

const client = createPublicClient({ transport: http(RPC) });

const FAILURE_MESSAGES = {
  NoPool: "no liquidity pool for this token",
  BuyFailed: "buy failed: trading may be closed or limited",
  SellFailed: "sell failed: this looks like a honeypot",
};

const main = async () => {
  const honeypotCheckerCaller = new HoneypotCheckerCaller(client),
    targetTokenAddress =
      process.argv[2] || "0x55d398326f99059fF775485246999027B3197955";

  let result;
  for (const baseTokenAddress of BASE_TOKEN_ADDRESSES) {
    result = await honeypotCheckerCaller.check(
      PANCAKE_SWAP_ROUTER_ADDRESS,
      [baseTokenAddress, targetTokenAddress],
      PANCAKE_SWAP_V3_ROUTER_ADDRESS
    );

    if (result.status !== "NoPool") break;
  }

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
  const targetTokenContract = { address: targetTokenAddress, abi: erc20Abi };

  const tokenSymbol = await client.readContract({
      ...targetTokenContract,
      functionName: "symbol",
    }),
    tokenName = await client.readContract({
      ...targetTokenContract,
      functionName: "name",
    });

  console.log(`
  ===============================================
                name: ${tokenName}
              symbol: ${tokenSymbol}
                pool: ${v3Fee ? `V3 ${v3Fee / 10000} %` : "V2"}
    used gas for buy: ${buyGas}
            for sell: ${sellGas}
         buy tax fee: ${buyTax} %
        sell tax fee: ${sellTax} %
  ===============================================
    `);
};

main();
