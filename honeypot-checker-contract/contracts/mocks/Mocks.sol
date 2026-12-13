// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "../interfaces/IV3Router.sol";

contract MockWETH is ERC20("Wrapped", "W") {
    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }
}

/// Burns a percentage of transfers from (buy) and to (sell) the router, and can block one step.
contract MockToken is ERC20("Mock", "MOCK") {
    enum Blocked { None, Buy, Approve, Sell }

    address immutable router;
    uint256 immutable buyTax;
    uint256 immutable sellTax;
    Blocked immutable blocked;

    constructor(address _router, uint256 _buyTax, uint256 _sellTax, Blocked _blocked) {
        router = _router;
        buyTax = _buyTax;
        sellTax = _sellTax;
        blocked = _blocked;
        _mint(_router, 1000 ether);
    }

    function approve(address spender, uint256 amount) public override returns (bool) {
        require(blocked != Blocked.Approve, "approve blocked");
        return super.approve(spender, amount);
    }

    function _transfer(address from, address to, uint256 amount) internal override {
        require(from != router || blocked != Blocked.Buy, "buy blocked");
        require(to != router || blocked != Blocked.Sell, "sell blocked");

        uint256 tax = from == router ? buyTax : to == router ? sellTax : 0;
        uint256 fee = (amount * tax) / 100;

        if (fee > 0) _burn(from, fee);
        super._transfer(from, to, amount - fee);
    }
}

// shortcut: swaps 1:1 with no pool fee or price impact, use a forked PancakeSwap to test those
contract MockRouter {
    MockWETH public immutable WETH = new MockWETH();
    address public immutable factory = address(this);

    function getPair(address, address) external view returns (address) {
        return address(this);
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory amounts) {
        require(IERC20(path[1]).balanceOf(address(this)) > 0, "no liquidity");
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

// shortcut: same 1:1 rate as MockRouter, with a single pool
contract MockV3Router {
    address public immutable factory = address(this);
    uint128 public liquidity = 1;
    uint24 public fee = 2500;

    function setFee(uint24 _fee) external {
        fee = _fee;
    }

    function setLiquidity(uint128 _liquidity) external {
        liquidity = _liquidity;
    }

    function getPool(address, address, uint24 _fee) external view returns (address) {
        return _fee == fee ? address(this) : address(0);
    }

    function exactInputSingle(IV3Router.ExactInputSingleParams calldata params) external returns (uint256) {
        require(params.fee == fee, "no pool");

        // V3 pools send the output first and then require the full input
        IERC20(params.tokenOut).transfer(params.recipient, params.amountIn);
        uint256 balanceBefore = IERC20(params.tokenIn).balanceOf(address(this));
        IERC20(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn);
        require(IERC20(params.tokenIn).balanceOf(address(this)) == balanceBefore + params.amountIn, "IIA");

        return params.amountIn;
    }
}
