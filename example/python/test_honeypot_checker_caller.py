import unittest

from web3 import Web3
from web3.exceptions import ContractLogicError
from web3.providers import BaseProvider

from honeypot_checker_caller import HoneyPotCheckerCaller

ROUTER = "0x10ED43C718714eb63d5aA57B78B54704E256024E"
PATH = [
    "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    "0x55d398326f99059fF775485246999027B3197955",
]


class RevertingProvider(BaseProvider):
    def __init__(self, data):
        super().__init__()
        self.data = data

    def make_request(self, method, params):
        if method == "eth_chainId":
            return {"jsonrpc": "2.0", "id": 1, "result": "0x38"}
        return {"jsonrpc": "2.0", "id": 1, "error": {
            "code": 3, "message": "execution reverted", "data": self.data}}


def check_with_revert(data):
    return HoneyPotCheckerCaller(Web3(RevertingProvider(data))).check(ROUTER, PATH)


class CheckTest(unittest.TestCase):
    def test_known_failures_are_returned_as_a_status(self):
        for name in ("NoPool", "BuyFailed", "SellFailed"):
            data = Web3.to_hex(Web3.keccak(text=f"{name}()")[:4])
            self.assertEqual(check_with_revert(data), (name, None))

    def test_unknown_reverts_are_raised(self):
        for data in ("0x", "0x12345678"):
            with self.assertRaises(ContractLogicError):
                check_with_revert(data)


if __name__ == "__main__":
    unittest.main()
