const { createPublicClient, erc20Abi, http } = require("viem");

const {
  RPC,
  PANCAKE_SWAP_ROUTER_ADDRESS,
  WBNB_ADDRESS,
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
    baseTokenAddress = WBNB_ADDRESS,
    targetTokenAddress =
      process.argv[2] || "0x55d398326f99059fF775485246999027B3197955";

  const result = await honeypotCheckerCaller.check(
    PANCAKE_SWAP_ROUTER_ADDRESS,
    [baseTokenAddress, targetTokenAddress]
  );

  if (result.status !== "Ok") {
    console.log(FAILURE_MESSAGES[result.status]);
    return;
  }

  const { buyGas, sellGas, estimatedBuy, exactBuy, estimatedSell, exactSell } =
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
    used gas for buy: ${buyGas}
            for sell: ${sellGas}
         buy tax fee: ${buyTax} %
        sell tax fee: ${sellTax} %
  ===============================================
    `);
};

main();
