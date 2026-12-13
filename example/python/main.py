from web3 import Web3
from dotenv import load_dotenv
import os
import sys
from honeypot_checker_caller import HoneyPotCheckerCaller
from constants.config import CONFIG
from constants.abi import SIMPLE_BEP20

FAILURE_MESSAGES = {
    "NoPool": "no liquidity pool for this token",
    "BuyFailed": "buy failed: trading may be closed or limited, or the pool too small",
    "SellFailed": "sell failed: this looks like a honeypot",
}

def check_token(honeypot_checker_caller, config, target_token_address):
    value = Web3.to_wei(config["VALUE"], "ether")

    # V3 pools smaller than the amount are skipped, and new tokens often have only those.
    # only NoPool is retried: a smaller amount could hide a token that blocks large sells
    for amount in (value, value // 100):
        honeypot_checker_caller.value = amount

        for base_token_address in config["BASE_TOKEN_ADDRESSES"]:
            status, result = honeypot_checker_caller.check(
                config["V2_ROUTER_ADDRESS"],
                [base_token_address, target_token_address],
                config["V3_ROUTER_ADDRESS"])

            if status != "NoPool":
                return status, result

    return status, result


if __name__ == "__main__":
    load_dotenv()
    launch_environment = os.environ.get("LAUNCH_ENVIRONMENT")
    if not launch_environment:
        exit()

    config = CONFIG[launch_environment]
    rpc = config.get("RPC")

    w3 = Web3(Web3.HTTPProvider(rpc))
    honeypot_checker_caller = HoneyPotCheckerCaller(web3=w3)

    # doubled, so it still covers the base fee if that rises before the check
    honeypot_checker_caller.gas_price = w3.eth.gas_price * 2

    target_token_address = w3.to_checksum_address(
        sys.argv[1] if len(sys.argv) > 1 else config["BASE_TOKEN_ADDRESSES"][1])

    status, check_result = check_token(
        honeypot_checker_caller, config, target_token_address)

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

    def read(function_name):
        try:
            text = target_token_contract.functions[function_name]().call()
            # the token creator chooses this text, so it must not be able to fake output lines
            return "".join(c for c in text if c.isprintable())
        except Exception:
            # some old tokens do not return a string, which must not hide the result
            return "unknown"

    target_token_name = read("name")
    target_token_symbol = read("symbol")

    amount = w3.from_wei(honeypot_checker_caller.value, "ether")
    pool = f"V3 {v3_fee / 10000} %" if v3_fee else "V2"

    print(f"""
          ===============================================
                      name: {target_token_name}
                    symbol: {target_token_symbol}
                      pool: {pool}
               tested with: {amount} {config["NATIVE_SYMBOL"]}
          used gas for buy: {buy_gas}
                  for sell: {sell_gas}
               buy tax fee: {buy_tax} %
              sell tax fee: {sell_tax} %
          ===============================================
          """)
