// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract MockWETH is ERC20("Wrapped", "W") {
    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }
}

/// Burns a percentage of transfers from (buy) and to (sell) the router.
contract MockToken is ERC20("Mock", "MOCK") {
    address immutable router;
    uint256 immutable buyTax;
    uint256 immutable sellTax;
    bool immutable sellBlocked;

    constructor(address _router, uint256 _buyTax, uint256 _sellTax, bool _sellBlocked) {
        router = _router;
        buyTax = _buyTax;
        sellTax = _sellTax;
        sellBlocked = _sellBlocked;
        _mint(_router, 1000 ether);
    }

    function _transfer(address from, address to, uint256 amount) internal override {
        require(to != router || !sellBlocked, "sell blocked");

        uint256 tax = from == router ? buyTax : to == router ? sellTax : 0;
        uint256 fee = (amount * tax) / 100;

        if (fee > 0) _burn(from, fee);
        super._transfer(from, to, amount - fee);
    }
}

// shortcut: swaps 1:1 with no pool fee or price impact, use a forked PancakeSwap to test those
contract MockRouter {
    MockWETH public immutable WETH = new MockWETH();

    function getAmountsOut(uint256 amountIn, address[] calldata path) external pure returns (uint256[] memory amounts) {
        amounts = new uint256[](path.length);
        for (uint256 i = 0; i < path.length; i++) amounts[i] = amountIn;
    }

    function swapExactETHForTokensSupportingFeeOnTransferTokens(
        uint256,
        address[] calldata path,
        address to,
        uint256
    ) external payable {
        WETH.deposit{value: msg.value}();
        IERC20(path[1]).transfer(to, msg.value);
    }

    function swapExactTokensForTokensSupportingFeeOnTransferTokens(
        uint256 amountIn,
        uint256,
        address[] calldata path,
        address to,
        uint256
    ) external {
        uint256 balanceBefore = IERC20(path[0]).balanceOf(address(this));
        IERC20(path[0]).transferFrom(msg.sender, address(this), amountIn);
        uint256 received = IERC20(path[0]).balanceOf(address(this)) - balanceBefore;
        IERC20(path[1]).transfer(to, received);
    }
}
