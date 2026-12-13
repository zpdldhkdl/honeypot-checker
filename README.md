# honeypot-checker

[![CI](https://github.com/zpdldhkdl/honeypot-checker/actions/workflows/ci.yml/badge.svg)](https://github.com/zpdldhkdl/honeypot-checker/actions/workflows/ci.yml)

Checks whether a BSC token can actually be sold before you buy it.

A honeypot token lets you buy but blocks or heavily taxes the sell. This project simulates a buy and a sell against the real liquidity pool in a single `eth_call`, so nothing is sent on chain and no private key or BNB is needed.

Checker contract on BSC mainnet:
[0x18E1D9d91D4ad5D05eCE0122257A5F88FE8E3e33](https://bscscan.com/address/0x18E1D9d91D4ad5D05eCE0122257A5F88FE8E3e33)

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
cp .env.example .env
python main.py 0x55d398326f99059fF775485246999027B3197955
```

Output

```
===============================================
              name: Tether USD
            symbol: USDT
  used gas for buy: 56783
          for sell: 56036
       buy tax fee: 0 %
      sell tax fee: 0 %
===============================================
```

## How it works

[`HoneypotChecker.check(router, [baseToken, targetToken])`](honeypot-checker-contract/contracts/HoneypotChecker.sol) runs these steps in one call:

1. Wraps the simulated BNB (the examples use 1 BNB), or swaps it for the base token if that is not WBNB.
2. Asks the router for a quote, then buys the target token.
3. Asks for a quote again, then sells everything it received.
4. Returns the quoted amount, the received amount and the gas used for both swaps.

The examples turn that into a tax: `(quoted - received) / quoted * 100`. The quote already includes the pool fee and price impact, so the gap is what the token itself takes.

## Reading the result

| Result | Meaning |
| --- | --- |
| Low buy and sell tax | The token could be bought and sold at the current block |
| High sell tax | The sell goes through, but the token keeps most of the value |
| `honeypot or lp doesn't exist` | A swap reverted: selling is blocked, or the pair has no pool |
| Any other error | The check itself failed (RPC, address), so it says nothing about the token |

## Limitations

- The result holds for the current block only. An owner can still change taxes, pause trading or block addresses later.
- A token can recognize the checker contract and treat it differently from a normal wallet.
- A token with a maximum transaction size can revert at 1 BNB without being a honeypot. Lower `value` in the caller to check.
- The deployed contract above counts its whole token balance, so tokens sent to it beforehand can hide a tax. This is fixed in the source, but the address above still runs the old version.
- Only routers with the PancakeSwap V2 interface are supported.

Use it as one signal, not as proof that a token is safe.

## Layout

- [`honeypot-checker-contract`](honeypot-checker-contract): the Solidity contract and deploy script
- [`example/nodejs`](example/nodejs): web3.js example
- [`example/python`](example/python): web3.py example

## License

[MIT](LICENSE)
