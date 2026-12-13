# honeypot-checker

[![CI](https://github.com/zpdldhkdl/honeypot-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/zpdldhkdl/honeypot-checker/actions/workflows/ci.yml)

Checks whether a token on BSC, Ethereum or Arbitrum can actually be sold before you buy it.

A honeypot token lets you buy but blocks or heavily taxes the sell. This project simulates a buy and a sell against the real liquidity pool in a single `eth_call`. Nothing is deployed or sent on chain, and no private key or funds are needed.

| Network | Checked pools | Node.js | Python `LAUNCH_ENVIRONMENT` |
| --- | --- | --- | --- |
| BSC | PancakeSwap V2, V3 | `npm run start:mainnet` | `MAINNET` |
| Ethereum | Uniswap V2, V3 | `npm run start:ethereum` | `ETHEREUM` |
| Arbitrum | Uniswap V2, V3 | `npm run start:arbitrum` | `ARBITRUM` |
| BSC testnet | PancakeSwap V2, V3 | `npm run start:testnet` | `TESTNET` |

## Quick start

Pass the address of the token you want to check. Without one, the examples check USDT.

Node.js 18+

```shell
cd example/nodejs
npm install
npm run start:mainnet -- 0x55d398326f99059fF775485246999027B3197955
```

Python

```shell
cd example/python
pip install -r requirements.txt
cp .env.example .env   # choose the network here
python main.py 0x55d398326f99059fF775485246999027B3197955
```

Output

```
===============================================
              name: Tether USD
            symbol: USDT
              pool: V3 0.05 %
       tested with: 1 BNB
  used gas for buy: 126954
          for sell: 71150
       buy tax fee: 0 %
      sell tax fee: 0 %
===============================================
```

## How it works

The examples inject the checker's bytecode into an `eth_call` with a [state override](https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth#eth-call). The code exists only during that call, at a new random address each time, so a token cannot recognize it by address.

[`HoneypotChecker.check(router, v3Router, [baseToken, targetToken])`](honeypot-checker-contract/contracts/HoneypotChecker.sol) runs these steps in one call:

1. Wraps the simulated BNB or ETH, or swaps it for the base token if that is not WBNB or WETH.
2. Picks the V2 pair or V3 pool that holds the most base token, gets a quote from it, then buys the target token.
3. Asks for a quote again, then approves the router and sells everything it received.
4. Returns the quoted amount, the received amount and the gas used for both swaps, plus the V3 fee tier (0 for V2).

The examples try WBNB or WETH, then USDT, then USDC as the base token, and stop at the first one that has a pool. They test with 1 BNB or 0.1 ETH. If no pool fits, they try again with a hundredth of that, because new tokens often have only a small V3 pool.

The examples turn that into a tax: `(quoted - received) / quoted * 100`. The quote already includes the pool fee and price impact, so the gap is what the token itself takes.

## Reading the result

| Result | Meaning |
| --- | --- |
| Low buy and sell tax | The token could be bought and sold at the current block |
| High sell tax | The sell goes through, but the token keeps most of the value |
| `sell failed` (`SellFailed`) | The token was bought but could not be approved or sold. This is the typical honeypot |
| `buy failed` (`BuyFailed`) | The buy reverted or delivered nothing. Trading may be closed, the amount may be over a limit, or the pool may be too small to fill it |
| `no liquidity pool` (`NoPool`) | The token has no usable V2 or V3 pool with WBNB or WETH, USDT or USDC |
| Any other error | The check itself failed (RPC, address), so it says nothing about the token |

## Limitations

- The result holds for the current block only. An owner can still change taxes, pause trading or block addresses later.
- The buyer is a contract, so a token that blocks contracts or allows only listed wallets can behave differently for a normal wallet.
- A token with a maximum transaction size can fail without being a honeypot. Lower `VALUE` in the example config to check.
- Only the pools in the table above are checked. A token that trades only on Uniswap V4, PancakeSwap Infinity or a launchpad is reported as having no pool. On Ethereum, many new tokens launch on Uniswap V4.
- V3 pools holding less than 0.01 BNB or 0.001 ETH are ignored.
- V3 pools reject tokens that take a tax on sell, so such a token is reported as `SellFailed` if its main pool is on V3.
- Only one pool is tested. A token can behave differently in its other pools.
- The RPC must support state overrides in `eth_call`. The default endpoints do.

Use it as one signal, not as proof that a token is safe.

## Upgrading from v1.3.0

- In the example config, `PANCAKE_SWAP_ROUTER_ADDRESS` is now `V2_ROUTER_ADDRESS`, and `PANCAKE_SWAP_V3_ROUTER_ADDRESS` is now `V3_ROUTER_ADDRESS`.
- The Node.js example stops with an error if `ENV` is not a known network. It used to fall back to the testnet.

## Upgrading from v1.2.0

- A successful `check()` result has one more value at the end, `v3Fee`. Python code that unpacks the result needs a seventh variable.
- `check()` still checks only V2 unless you pass the V3 router as the third argument.
- `WBNB_ADDRESS` in the example config is now the `BASE_TOKEN_ADDRESSES` list.

## Upgrading from v1.1.0

- The contract at `0x18E1D9d91D4ad5D05eCE0122257A5F88FE8E3e33` is no longer used. Tokens sent to it beforehand can hide a tax, so do not rely on it.
- `check()` returns a status (`Ok`, `NoPool`, `BuyFailed`, `SellFailed`) instead of `null` or `None` on failure.
- The caller no longer takes a contract address.
- The Node.js example uses [viem](https://viem.sh), because web3.js is no longer maintained.

## Layout

- [`honeypot-checker-contract`](honeypot-checker-contract): the Solidity contract and its tests
- [`example/HoneypotChecker.json`](example/HoneypotChecker.json): the compiled contract both examples use
- [`example/nodejs`](example/nodejs): viem example
- [`example/python`](example/python): web3.py example

## License

[MIT](LICENSE)
