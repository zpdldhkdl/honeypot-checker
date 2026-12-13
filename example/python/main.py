from web3 import Web3
from dotenv import load_dotenv
import os
import sys
from honeypot_checker_caller import HoneyPotCheckerCaller
from constants.config import CONFIG
from constants.abi import SIMPLE_BEP20

FAILURE_MESSAGES = {
    "NoPool": "no liquidity pool for this token",
    "BuyFailed": "buy failed: trading may be closed or limited",
    "SellFailed": "sell failed: this looks like a honeypot",
}

if __name__ == "__main__":
    load_dotenv()
    launch_environment = os.environ.get("LAUNCH_ENVIRONMENT")
    if not launch_environment:
        exit()

    config = CONFIG[launch_environment]
    rpc = config.get("RPC")

    w3 = Web3(Web3.HTTPProvider(rpc))
    honeypot_checker_caller = HoneyPotCheckerCaller(web3=w3)

    router_address = config.get("PANCAKE_SWAP_ROUTER_ADDRESS")
    v3_router_address = config.get("PANCAKE_SWAP_V3_ROUTER_ADDRESS")

    target_token_address = w3.to_checksum_address(
        sys.argv[1] if len(sys.argv) > 1 else "0x55d398326f99059ff775485246999027b3197955")

    for base_token_address in config["BASE_TOKEN_ADDRESSES"]:
        status, check_result = honeypot_checker_caller.check(
            router_address,
            [base_token_address, target_token_address],
            v3_router_address)

        if status != "NoPool":
            break

    if status != "Ok":
        print(FAILURE_MESSAGES[status])
        exit()

    buy_gas, sell_gas, estimated_buy, exact_buy, estimated_sell, exact_sell, v3_fee = check_result

    buy_tax = honeypot_checker_caller.calculate_tax_fee(
        estimated_buy, exact_buy)
    sell_tax = honeypot_checker_caller.calculate_tax_fee(
        estimated_sell, exact_sell)

    # get symbol & token name
    target_token_contract = w3.eth.contract(
        address=target_token_address,
        abi=SIMPLE_BEP20
    )

    target_token_name = target_token_contract.caller().name()
    target_token_symbol = target_token_contract.caller().symbol()

    pool = f"V3 {v3_fee / 10000} %" if v3_fee else "V2"

    print(f"""
          ===============================================
                      name: {target_token_name}
                    symbol: {target_token_symbol}
                      pool: {pool}
          used gas for buy: {buy_gas}
                  for sell: {sell_gas}
               buy tax fee: {buy_tax} %
              sell tax fee: {sell_tax} %
          ===============================================
          """)
