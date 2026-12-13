# HONEYPOT-CHECKER-CONTRACT

the contract is never deployed. the examples inject its bytecode into an `eth_call`.

test 👇

```shell
npm install
npm test
```

after changing `HoneypotChecker.sol`, update the bytecode the examples use 👇

```shell
npm run export
```
