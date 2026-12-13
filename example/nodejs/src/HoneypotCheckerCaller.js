const { honeypotCheckerAbi } = require("./ABI");

module.exports = class HoneypotCheckerCaller {
  constructor(web3, checkerContract) {
    this.web3 = web3;

    /**
     * always use
     * 4000000 GAS LIMIT,
     * 10 gwei gasPrice,
     * 1 BNB Value
     * for simulation
     */
    this.gasLimit = 4000000;
    this.gasPrice = this.web3.utils.toWei("10", "gwei");
    this.value = this.web3.utils.toWei("1");

    this.honeypotCheckerContract = new web3.eth.Contract(
      honeypotCheckerAbi,
      checkerContract
    );
  }

  async check(routerAddress, path) {
    try {
      return await this.honeypotCheckerContract.methods
        .check(routerAddress, path)
        .call({
          value: this.value,
          gasLimit: this.gasLimit,
          gasPrice: this.gasPrice,
        });
    } catch (e) {
      // only a revert says something about the token; an RPC failure does not
      if (e.message.includes("execution reverted")) return null;
      throw e;
    }
  }

  calculateTaxFee(estimatedPrice, exactPrice) {
    const result = (((estimatedPrice - exactPrice) / estimatedPrice) * 100).toFixed(1);

    return result <= 0 ? 0 : result
  }
};
