import json
import os
from pathlib import Path

from web3 import Web3
from web3.exceptions import ContractCustomError

ZERO_ADDRESS = "0x" + "0" * 40

CHECKER = json.loads(
    (Path(__file__).resolve().parents[2] / "src/HoneypotChecker.json").read_text())

FAILURES = {
    Web3.to_hex(Web3.keccak(text=f"{name}()")[:4]): name
    for name in ("NoPool", "BuyFailed", "SellFailed")
}


def random_address():
    return Web3.to_checksum_address(os.urandom(20))


class HoneyPotCheckerCaller:
    def __init__(self, web3: Web3) -> None:
        self.web3 = web3

        # defaults for BSC, gas_price must not be below the base fee of the chain
        self.gas_limit = 4_000_000
        self.gas_price = self.web3.to_wei("10", "gwei")
        self.value = self.web3.to_wei("1", "ether")

    def check(self, router_address, path, v3_router_address=ZERO_ADDRESS):
        """
        Returns (status, result). status is "Ok", "NoPool", "BuyFailed" or
        "SellFailed", and result is None unless it is "Ok".
        The last value of result is the fee tier of the V3 pool used, or 0 for
        the V2 pair. Without v3_router_address only the V2 pair is checked.
        Raises when the check itself failed, which says nothing about the token.
        """
        # new addresses every time, so a token cannot recognize the checker
        checker = random_address()
        account = random_address()

        contract = self.web3.eth.contract(address=checker, abi=CHECKER["abi"])

        try:
            result = contract.functions.check(router_address, v3_router_address, path).call(
                {
                    "from": account,
                    "gas": self.gas_limit,
                    "gasPrice": self.gas_price,
                    "value": self.value
                },
                state_override={
                    checker: {"code": CHECKER["deployedBytecode"]},
                    account: {
                        "balance": self.value + self.gas_limit * self.gas_price
                    },
                },
            )
        except ContractCustomError as e:
            if e.data not in FAILURES:
                raise
            return FAILURES[e.data], None

        return "Ok", result

    def calculate_tax_fee(self, estimated_price, exact_price):
        result = round(
            ((estimated_price - exact_price) / estimated_price) * 100, 1)

        return 0 if result <= 0 else result
