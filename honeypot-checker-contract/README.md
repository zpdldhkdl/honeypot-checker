# HONEYPOT-CHECKER-CONTRACT

the contract is never deployed. the tool and the Python example inject its bytecode into an `eth_call`.

test 👇

```shell
npm install
npm test
```

after changing `HoneypotChecker.sol`, update the bytecode they use 👇

```shell
npm run export
```
