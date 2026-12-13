const Web3 = require("web3");

const {
  RPC,
  PANCAKE_SWAP_ROUTER_ADDRESS,
  WBNB_ADDRESS,
  HONEYPOT_CHECKER_ADDRESS,
} = require("./constants")(process.env.ENV);

const { bep20Abi } = require("./ABI");

const HoneypotCheckerCaller = require("./HoneypotCheckerCaller");

const web3 = new Web3(RPC);

const main = async () => {
  const honeypotCheckerCaller = new HoneypotCheckerCaller(
      web3,
      HONEYPOT_CHECKER_ADDRESS
    ),
    baseTokenAddress = WBNB_ADDRESS,
    targetTokenAddress =
      process.argv[2] || "0x55d398326f99059fF775485246999027B3197955";

  const result = await honeypotCheckerCaller.check(
    PANCAKE_SWAP_ROUTER_ADDRESS,
    [baseTokenAddress, targetTokenAddress]
  );

  if (!result) {
    console.log("honeypot or lp doesn't exist");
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
  const targetTokenContract = new web3.eth.Contract(
    bep20Abi,
    targetTokenAddress
  );

  const tokenSymbol = await targetTokenContract.methods.symbol().call(),
    tokenName = await targetTokenContract.methods.name().call();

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
