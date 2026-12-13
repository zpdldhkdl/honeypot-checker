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
    checker.callStatic.check(router.address, ethers.constants.AddressZero, [base, target], { value: ONE });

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

  it("reverts with NoPool when the target is not a token", async () => {
    await expect(
      check(weth, ethers.Wallet.createRandom().address)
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

  describe("with a V3 router", () => {
    let v3Router, wrapped;

    const deployV3Token = ({ buyTax = 0, sellTax = 0, blocked = Blocked.None } = {}) =>
      deploy("MockToken", v3Router.address, buyTax, sellTax, blocked);

    const checkV3 = (token) =>
      checker.callStatic.check(router.address, v3Router.address, [weth, token.address], { value: ONE });

    const fund = async (pool, amount) => {
      await wrapped.deposit({ value: amount });
      await wrapped.transfer(pool.address, amount);
    };

    beforeEach(async () => {
      v3Router = await deploy("MockV3Router");
      wrapped = await ethers.getContractAt("MockWETH", weth);
    });

    it("uses the V3 pool when it holds more than the V2 pair", async () => {
      await fund(router, ONE.mul(2));
      await fund(v3Router, ONE.mul(3));
      const result = await checkV3(await deployV3Token({ buyTax: 10 }));

      expect(result.v3Fee).to.equal(2500);
      expect(result.estimatedBuy).to.equal(ONE);
      expect(result.exactBuy).to.equal(percent(ONE, 90));
      expect(result.estimatedSell).to.equal(percent(ONE, 90));
      expect(result.exactSell).to.equal(percent(ONE, 90));
    });

    it("finds the pool in every fee tier", async () => {
      await fund(v3Router, ONE.mul(3));
      const token = await deployV3Token();

      for (const fee of [100, 500, 2500, 3000, 10000]) {
        await v3Router.setFee(fee);
        expect((await checkV3(token)).v3Fee).to.equal(fee);
      }
    });

    it("uses the V2 pair when it holds more than the V3 pool", async () => {
      await fund(router, ONE.mul(3));
      await fund(v3Router, ONE.mul(2));
      const result = await checkV3(await deployToken({ sellTax: 10 }));

      expect(result.v3Fee).to.equal(0);
      expect(result.exactSell).to.equal(percent(ONE, 90));
    });

    it("ignores a V3 pool with no liquidity at the current price", async () => {
      await fund(v3Router, ONE.mul(3));
      await v3Router.setLiquidity(0);
      const result = await checkV3(await deployToken());

      expect(result.v3Fee).to.equal(0);
    });

    it("ignores a V3 pool smaller than the trade", async () => {
      await fund(v3Router, ONE.div(2));
      const result = await checkV3(await deployToken({ sellTax: 10 }));

      expect(result.v3Fee).to.equal(0);
    });

    for (const [reason, options, error] of [
      ["the buy is blocked", { blocked: Blocked.Buy }, "BuyFailed"],
      ["the approval is blocked", { blocked: Blocked.Approve }, "SellFailed"],
      ["the sell is blocked", { blocked: Blocked.Sell }, "SellFailed"],
      ["the pool rejects a taxed sell", { sellTax: 10 }, "SellFailed"],
    ]) {
      it(`reverts with ${error} when ${reason}`, async () => {
        await fund(v3Router, ONE.mul(3));

        await expect(
          checkV3(await deployV3Token(options))
        ).to.be.revertedWithCustomError(checker, error);
      });
    }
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
      checker.callStatic.check(router.address, ethers.constants.AddressZero, [weth], { value: ONE })
    ).to.be.reverted;
  });
});
