// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "./interfaces/IBEP20.sol";
import "./interfaces/IWETH.sol";
import "./interfaces/IRouter.sol";

/// Never deployed: callers inject this code at a random address with an eth_call
/// state override. Storage is empty there, so state must be constant or local.
contract HoneypotChecker {
    uint256 constant MAX_INT = 2**256 - 1;

    /// The pair does not exist or has no liquidity.
    error NoPool();
    /// The buy reverted or delivered no tokens.
    error BuyFailed();
    /// The tokens were bought but could not be approved or sold.
    error SellFailed();

    struct CheckerResponse {
        uint256 buyGas;
        uint256 sellGas;
        uint256 estimatedBuy;
        uint256 exactBuy;
        uint256 estimatedSell;
        uint256 exactSell;
    }

    /// Returns the gas used, or 0 if the swap reverted.
    function _swap(IRouter router, uint256 amountIn, address[] memory path) internal returns (uint256) {
        uint256 gasBefore = gasleft();

        try router.swapExactTokensForTokensSupportingFeeOnTransferTokens(
            amountIn,
            0,
            path,
            address(this),
            block.timestamp + 100
        ) {
            return gasBefore - gasleft();
        } catch {
            return 0;
        }
    }

    /// Returns the quoted output, or 0 if the router cannot quote the pair.
    function _quote(IRouter router, uint256 amountIn, address[] memory path) internal view returns (uint256) {
        try router.getAmountsOut(amountIn, path) returns (uint256[] memory amounts) {
            return amounts[1];
        } catch {
            return 0;
        }
    }

    function check(address dexRouter, address[] calldata path) external payable returns (CheckerResponse memory response) {
        require(path.length == 2);

        IRouter router = IRouter(dexRouter);

        IBEP20 baseToken = IBEP20(path[0]);
        IBEP20 targetToken = IBEP20(path[1]);

        address[] memory routePath = new address[](2);

        // anyone can send tokens to any address, so only count what each step adds
        uint256 balanceBefore = baseToken.balanceOf(address(this));

        if (path[0] == router.WETH()) {
            IWETH(path[0]).deposit{value: msg.value}();
        } else {
            routePath[0] = router.WETH();
            routePath[1] = path[0];
            router.swapExactETHForTokensSupportingFeeOnTransferTokens{value: msg.value}(
                0,
                routePath,
                address(this),
                block.timestamp + 100
            );
        }

        uint256 amountIn = baseToken.balanceOf(address(this)) - balanceBefore;

        response.estimatedBuy = _quote(router, amountIn, path);
        if (response.estimatedBuy == 0) revert NoPool();

        baseToken.approve(dexRouter, MAX_INT);

        balanceBefore = targetToken.balanceOf(address(this));
        response.buyGas = _swap(router, amountIn, path);
        response.exactBuy = targetToken.balanceOf(address(this)) - balanceBefore;
        if (response.buyGas == 0 || response.exactBuy == 0) revert BuyFailed();

        try targetToken.approve(dexRouter, MAX_INT) {} catch {
            revert SellFailed();
        }

        routePath[0] = path[1];
        routePath[1] = path[0];

        response.estimatedSell = _quote(router, response.exactBuy, routePath);

        balanceBefore = baseToken.balanceOf(address(this));
        response.sellGas = _swap(router, response.exactBuy, routePath);
        response.exactSell = baseToken.balanceOf(address(this)) - balanceBefore;
        if (response.sellGas == 0) revert SellFailed();
    }
}
