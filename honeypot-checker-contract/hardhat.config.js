require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

// compiling needs no key, only deploying does
const accounts = process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [];

const bscTestnet = {
  url: "https://data-seed-prebsc-1-s1.binance.org:8545/",
  chainId: 97,
  accounts,
};

const bscMainnet = {
  url: "https://bsc-dataseed.binance.org/",
  chainId: 56,
  accounts,
};
/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: "0.8.17",
  networks: {
    bscTestnet,
    bscMainnet,
  },
};
