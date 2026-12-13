# VALUE is the amount of NATIVE_SYMBOL to simulate with.
# BASE_TOKEN_ADDRESSES are tried in order until one has a pool with the token.
# The second one is also checked when no token is given.
CONFIG = {
    # BSC testnet, PancakeSwap
    "TESTNET": {
        "RPC": "https://data-seed-prebsc-1-s1.binance.org:8545/",
        "V2_ROUTER_ADDRESS": "0x9Ac64Cc6e4415144C455BD8E4837Fea55603e5c3",
        "V3_ROUTER_ADDRESS": "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
        "VALUE": "1",
        "NATIVE_SYMBOL": "BNB",
        "BASE_TOKEN_ADDRESSES": [
            "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd",  # WBNB
            "0xeD24FC36d5Ee211Ea25A80239Fb8C4Cfd80f12Ee",  # BUSD
        ],
    },
    # BSC, PancakeSwap
    "MAINNET": {
        "RPC": "https://bsc-dataseed.binance.org/",
        "V2_ROUTER_ADDRESS": "0x10ED43C718714eb63d5aA57B78B54704E256024E",
        "V3_ROUTER_ADDRESS": "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
        "VALUE": "1",
        "NATIVE_SYMBOL": "BNB",
        "BASE_TOKEN_ADDRESSES": [
            "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",  # WBNB
            "0x55d398326f99059fF775485246999027B3197955",  # USDT
            "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",  # USDC
        ],
    },
    # Uniswap
    "ETHEREUM": {
        "RPC": "https://ethereum-rpc.publicnode.com",
        "V2_ROUTER_ADDRESS": "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
        "V3_ROUTER_ADDRESS": "0xE592427A0AEce92De3Edee1F18E0157C05861564",
        "VALUE": "0.1",
        "NATIVE_SYMBOL": "ETH",
        "BASE_TOKEN_ADDRESSES": [
            "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",  # WETH
            "0xdAC17F958D2ee523a2206206994597C13D831ec7",  # USDT
            "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",  # USDC
        ],
    },
    # Uniswap
    "ARBITRUM": {
        "RPC": "https://arbitrum-one-rpc.publicnode.com",
        "V2_ROUTER_ADDRESS": "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
        "V3_ROUTER_ADDRESS": "0xE592427A0AEce92De3Edee1F18E0157C05861564",
        "VALUE": "0.1",
        "NATIVE_SYMBOL": "ETH",
        "BASE_TOKEN_ADDRESSES": [
            "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",  # WETH
            "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",  # USDT
            "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",  # USDC
        ],
    },
}
