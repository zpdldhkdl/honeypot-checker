const { expect } = require("chai");
const { artifacts, ethers, network } = require("hardhat");

const exported = require("../../example/HoneypotChecker.json");

const ONE = ethers.utils.parseEther("1");
const Blocked = { None: 0, Buy: 1, Approve: 2, Sell: 3 };
const percent = (amount, value) => amount.mul(value).div(100);

describe("HoneypotChecker", () => {
  let checker, router, weth;

  const deploy = async (name, ...args) =>
    (await ethers.getContractFactory(name)).deploy(...args);

  const deployToken = ({ buyTax = 0, sellTax = 0, blocked = Blocked.None } = {}) =>
    deploy("MockToken", router.address, buyTax, sellTax, blocked);

  const check = (base, target) =>
    checker.callStatic.check(router.address, [base, target], { value: ONE });

  beforeEach(async () => {
    // same as the examples: the code sits at a random address, nothing is deployed
    const { deployedBytecode } = await artifacts.readArtifact("HoneypotChecker");
    const { address } = ethers.Wallet.createRandom();
    await network.provider.send("hardhat_setCode", [address, deployedBytecode]);
    checker = await ethers.getContractAt("HoneypotChecker", address);
    router = await deploy("MockRouter");
    weth = await router.WETH();
  });

  it("reports no tax for a clean token", async () => {
    const token = await deployToken();
    const result = await check(weth, token.address);

    expect(result.estimatedBuy).to.equal(ONE);
    expect(result.exactBuy).to.equal(ONE);
    expect(result.estimatedSell).to.equal(ONE);
    expect(result.exactSell).to.equal(ONE);
    expect(result.buyGas).to.be.gt(0);
    expect(result.sellGas).to.be.gt(0);
  });

  it("exposes buy and sell tax separately", async () => {
    const token = await deployToken({ buyTax: 10, sellTax: 25 });
    const result = await check(weth, token.address);

    const bought = percent(ONE, 90);
    expect(result.estimatedBuy).to.equal(ONE);
    expect(result.exactBuy).to.equal(bought);
    expect(result.estimatedSell).to.equal(bought);
    expect(result.exactSell).to.equal(percent(bought, 75));
  });

  for (const [reason, options, error] of [
    ["the buy is blocked", { blocked: Blocked.Buy }, "BuyFailed"],
    ["the buy delivers nothing", { buyTax: 100 }, "BuyFailed"],
    ["the approval is blocked", { blocked: Blocked.Approve }, "SellFailed"],
    ["the sell is blocked", { blocked: Blocked.Sell }, "SellFailed"],
  ]) {
    it(`reverts with ${error} when ${reason}`, async () => {
      const token = await deployToken(options);

      await expect(
        check(weth, token.address)
      ).to.be.revertedWithCustomError(checker, error);
    });
  }

  it("reverts with NoPool when the pair has no liquidity", async () => {
    const otherRouter = await deploy("MockRouter");
    const token = await deploy("MockToken", otherRouter.address, 0, 0, Blocked.None);

    await expect(
      check(weth, token.address)
    ).to.be.revertedWithCustomError(checker, "NoPool");
  });

  it("matches the code the examples use (npm run export)", async () => {
    const { abi, deployedBytecode } = await artifacts.readArtifact("HoneypotChecker");

    expect(exported).to.deep.equal({ abi, deployedBytecode });
  });

  it("swaps into the base token first when it is not WETH", async () => {
    const base = await deployToken();
    const token = await deployToken({ sellTax: 50 });
    const result = await check(base.address, token.address);

    expect(result.exactBuy).to.equal(ONE);
    expect(result.exactSell).to.equal(percent(ONE, 50));
  });

  describe("when the checker already holds tokens", () => {
    const prefund = async (token) => {
      const [sender] = await ethers.getSigners();
      await router.swapExactETHForTokensSupportingFeeOnTransferTokens(
        0,
        [weth, token.address],
        sender.address,
        0,
        { value: ONE.mul(2) }
      );
      await token.transfer(checker.address, ONE);
    };

    it("does not let target tokens hide the tax", async () => {
      const token = await deployToken({ buyTax: 50, sellTax: 50 });
      await prefund(token);
      const result = await check(weth, token.address);

      expect(result.exactBuy).to.equal(percent(ONE, 50));
      expect(result.estimatedSell).to.equal(percent(ONE, 50));
      expect(result.exactSell).to.equal(percent(ONE, 25));
    });

    it("does not let WETH hide the tax", async () => {
      const token = await deployToken({ buyTax: 50, sellTax: 50 });
      const wrapped = await ethers.getContractAt("MockWETH", weth);
      await wrapped.deposit({ value: ONE });
      await wrapped.transfer(checker.address, ONE);
      const result = await check(weth, token.address);

      expect(result.exactBuy).to.equal(percent(ONE, 50));
      expect(result.exactSell).to.equal(percent(ONE, 25));
    });

    it("does not count base tokens that are not WETH", async () => {
      const base = await deployToken();
      const token = await deployToken({ sellTax: 50 });
      await prefund(base);
      const result = await check(base.address, token.address);

      expect(result.estimatedBuy).to.equal(ONE);
      expect(result.exactSell).to.equal(percent(ONE, 50));
    });
  });

  it("rejects a path that is not a pair", async () => {
    await expect(
      checker.callStatic.check(router.address, [weth], { value: ONE })
    ).to.be.reverted;
  });
});
