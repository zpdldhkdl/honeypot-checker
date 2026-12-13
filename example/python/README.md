# HONEYPOT-CHECKER-CONTRACT-CALLER-EXAMPLE-PYTHON

![img](https://user-images.githubusercontent.com/49149450/193416379-b1e9d249-f041-4f81-b64a-aa3c057c2394.png)

- if the token cannot be checked to the end, the reason is printed: no liquidity pool, buy failed, or sell failed (typical for a `honeypot`). any other error means the check itself failed.

- if the base token is not WBNB or WETH, it is displayed through the swap process of `wbnb` or `weth` -> `base token` -> `target` token.

## BSC MAINNET

- set `LAUNCH_ENVIRONMENT` in an .env file according to the format of the .env.example file.

- pass the token address as an argument: `python main.py [token address]`

## ETHEREUM, ARBITRUM, BSC TESTNET

- set `LAUNCH_ENVIRONMENT` in the .env file to `ETHEREUM`, `ARBITRUM` or `TESTNET`, and pass a token address from that network.
