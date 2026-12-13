const { randomBytes } = require("node:crypto");
const {
  ContractFunctionRevertedError,
  getAddress,
  parseEther,
  parseGwei,
  toHex,
  zeroAddress,
} = require("viem");

const { abi, deployedBytecode } = require("../../HoneypotChecker.json");

const FAILURES = ["NoPool", "BuyFailed", "SellFailed"];

const randomAddress = () => getAddress(toHex(randomBytes(20)));

module.exports = class HoneypotCheckerCaller {
  constructor(client) {
    this.client = client;

    /**
     * defaults for BSC:
     * 4000000 GAS LIMIT,
     * 10 gwei gasPrice,
     * 1 BNB Value
     * gasPrice must not be below the base fee of the chain
     */
    this.gasLimit = 4000000n;
    this.gasPrice = parseGwei("10");
    this.value = parseEther("1");
  }

  /**
   * status is "Ok", "NoPool", "BuyFailed" or "SellFailed".
   * v3Fee is the fee tier of the V3 pool used, or 0 for the V2 pair.
   * without v3RouterAddress only the V2 pair is checked.
   * throws when the check itself failed, which says nothing about the token.
   */
  async check(routerAddress, path, v3RouterAddress = zeroAddress) {
    // new addresses every time, so a token cannot recognize the checker
    const checker = randomAddress();
    const account = randomAddress();

    try {
      const { result } = await this.client.simulateContract({
        account,
        address: checker,
        abi,
        functionName: "check",
        args: [routerAddress, v3RouterAddress, path],
        value: this.value,
        gas: this.gasLimit,
        gasPrice: this.gasPrice,
        stateOverride: [
          { address: checker, code: deployedBytecode },
          {
            address: account,
            balance: this.value + this.gasLimit * this.gasPrice,
          },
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
