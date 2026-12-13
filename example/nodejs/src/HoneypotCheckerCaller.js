const { randomBytes } = require("node:crypto");
const {
  ContractFunctionRevertedError,
  getAddress,
  parseEther,
  parseGwei,
  toHex,
} = require("viem");

const { abi, deployedBytecode } = require("../../HoneypotChecker.json");

const FAILURES = ["NoPool", "BuyFailed", "SellFailed"];

const randomAddress = () => getAddress(toHex(randomBytes(20)));

module.exports = class HoneypotCheckerCaller {
  constructor(client) {
    this.client = client;

    /**
     * always use
     * 4000000 GAS LIMIT,
     * 10 gwei gasPrice,
     * 1 BNB Value
     * for simulation
     */
    this.gasLimit = 4000000n;
    this.gasPrice = parseGwei("10");
    this.value = parseEther("1");
  }

  /**
   * status is "Ok", "NoPool", "BuyFailed" or "SellFailed".
   * throws when the check itself failed, which says nothing about the token.
   */
  async check(routerAddress, path) {
    // new addresses every time, so a token cannot recognize the checker
    const checker = randomAddress();
    const account = randomAddress();

    try {
      const { result } = await this.client.simulateContract({
        account,
        address: checker,
        abi,
        functionName: "check",
        args: [routerAddress, path],
        value: this.value,
        gas: this.gasLimit,
        gasPrice: this.gasPrice,
        stateOverride: [
          { address: checker, code: deployedBytecode },
          { address: account, balance: this.value * 2n },
        ],
      });

      return { status: "Ok", ...result };
    } catch (e) {
      const revert = e.walk?.(
        (cause) => cause instanceof ContractFunctionRevertedError
      );
      const status = revert?.data?.errorName;

      if (FAILURES.includes(status)) return { status };
      throw e;
    }
  }

  calculateTaxFee(estimatedPrice, exactPrice) {
    const result = (
      (Number(estimatedPrice - exactPrice) / Number(estimatedPrice)) *
      100
    ).toFixed(1);

    return result <= 0 ? 0 : result;
  }
};
