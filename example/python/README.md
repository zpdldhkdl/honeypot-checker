# HONEYPOT-CHECKER-CONTRACT-CALLER-EXAMPLE-PYTHON

![img](https://user-images.githubusercontent.com/49149450/193416379-b1e9d249-f041-4f81-b64a-aa3c057c2394.png)

- if the token is a `honeypot` or `the liquidity pool for the pair does not exist`, `honeypot or lp doesn't exist` is printed. any other error means the check itself failed.

- if the base token is not WBNB, it is displayed through the swap process of `wbnb` -> `base token` -> `target` token.

- since correct results can be obtained only when the LP pool exists, logic to check the existence of the lp pool is required in actual use.

## BSC MAINNET

- set `LAUNCH_ENVIRONMENT` in an .env file according to the format of the .env.example file.

- pass the token address as an argument: `python main.py [token address]`

## BSC TESTNET

- need to modify `HONEYPOT_CHECKER_ADDRESS` of constants before use.
