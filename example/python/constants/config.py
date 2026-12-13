CONFIG = {
    "MAINNET": {
        "RPC": "https://bsc-dataseed.binance.org/",
        "PANCAKE_SWAP_ROUTER_ADDRESS": "0x10ED43C718714eb63d5aA57B78B54704E256024E",
        "PANCAKE_SWAP_V3_ROUTER_ADDRESS": "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
        # tried in this order until one has a pool with the token
        "BASE_TOKEN_ADDRESSES": [
            "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",  # WBNB
            "0x55d398326f99059fF775485246999027B3197955",  # USDT
            "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",  # USDC
        ],
    },
    "TESTNET": {
        "RPC": "https://data-seed-prebsc-1-s1.binance.org:8545/",
        "PANCAKE_SWAP_ROUTER_ADDRESS": "0x9Ac64Cc6e4415144C455BD8E4837Fea55603e5c3",
        "PANCAKE_SWAP_V3_ROUTER_ADDRESS": "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
        # tried in this order until one has a pool with the token
        "BASE_TOKEN_ADDRESSES": [
            "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd",  # WBNB
        ],
    }
}
