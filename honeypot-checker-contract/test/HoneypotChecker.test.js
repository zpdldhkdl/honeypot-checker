const { expect } = require("chai");
const { ethers } = require("hardhat");

const ONE = ethers.utils.parseEther("1");
const percent = (amount, value) => amount.mul(value).div(100);

describe("HoneypotChecker", () => {
  let checker, router, weth;

  const deploy = async (name, ...args) =>
    (await ethers.getContractFactory(name)).deploy(...args);

  const deployToken = ({ buyTax = 0, sellTax = 0, sellBlocked = false } = {}) =>
    deploy("MockToken", router.address, buyTax, sellTax, sellBlocked);

  const check = (base, target) =>
    checker.callStatic.check(router.address, [base, target], { value: ONE });

  beforeEach(async () => {
    checker = await deploy("HoneypotChecker");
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

  it("reverts when selling is blocked", async () => {
    const token = await deployToken({ sellBlocked: true });

    await expect(check(weth, token.address)).to.be.revertedWith("sell blocked");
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
