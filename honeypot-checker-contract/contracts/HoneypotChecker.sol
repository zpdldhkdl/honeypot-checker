// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "./interfaces/IBEP20.sol";
import "./interfaces/IWETH.sol";
import "./interfaces/IRouter.sol";
import "./interfaces/IV3Router.sol";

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
        uint24 v3Fee; // fee tier of the V3 pool used, 0 for a V2 pair
    }

    struct Trade {
        uint256 gasUsed; // 0 if the swap reverted
        uint256 estimated;
        uint256 exact;
    }

    /// Returns the V3 fee tier whose pool holds the most base token, or 0 if the V2 pair holds more.
    function _findV3Fee(
        IRouter router,
        IV3Router v3Router,
        address base,
        address target,
        uint256 amountIn
    ) internal view returns (uint24 v3Fee) {
        if (address(v3Router) == address(0)) return 0;

        // V3 pools reject tokens taxed on sell, so a tiny one must not decide the result
        uint256 deepest = amountIn;

        address pool = IFactory(router.factory()).getPair(base, target);
        if (pool != address(0)) {
            uint256 depth = IBEP20(base).balanceOf(pool);
            if (depth > deepest) deepest = depth;
        }

        IV3Factory v3Factory = IV3Factory(v3Router.factory());
        // 2500 exists on PancakeSwap, 3000 on Uniswap
        uint24[5] memory fees = [uint24(100), 500, 2500, 3000, 10000];

        for (uint256 i = 0; i < fees.length; i++) {
            pool = v3Factory.getPool(base, target, fees[i]);
            // a pool can hold tokens but have none on offer at the current price
            if (pool == address(0) || IV3Pool(pool).liquidity() == 0) continue;

            uint256 depth = IBEP20(base).balanceOf(pool);
            if (depth > deepest) {
                deepest = depth;
                v3Fee = fees[i];
            }
        }
    }

    function _trade(address router, uint24 v3Fee, uint256 amountIn, address[] memory path) internal returns (Trade memory trade) {
        // quote first: without a pool, path[1] may not even be a token
        if (v3Fee == 0) {
            try IRouter(router).getAmountsOut(amountIn, path) returns (uint256[] memory amounts) {
                trade.estimated = amounts[1];
            } catch {
                return trade;
            }
        }

        uint256 balanceBefore = IBEP20(path[1]).balanceOf(address(this));

        if (v3Fee == 0) {
            uint256 gasBefore = gasleft();
            try IRouter(router).swapExactTokensForTokensSupportingFeeOnTransferTokens(
                amountIn,
                0,
                path,
                address(this),
                block.timestamp + 100
            ) {
                trade.gasUsed = gasBefore - gasleft();
            } catch {}
        } else {
            uint256 gasBefore = gasleft();
            // the router returns what the pool sent, before any tax the token takes
            try IV3Router(router).exactInputSingle(
                IV3Router.ExactInputSingleParams(path[0], path[1], v3Fee, address(this), block.timestamp + 100, amountIn, 0, 0)
            ) returns (uint256 amountOut) {
                trade.gasUsed = gasBefore - gasleft();
                trade.estimated = amountOut;
            } catch {}
        }

        trade.exact = IBEP20(path[1]).balanceOf(address(this)) - balanceBefore;
    }

    /// Uses the V2 pair or V3 pool that holds the most base token. Pass address(0) as v3Router to check V2 only.
    function check(address dexRouter, address v3Router, address[] calldata path) external payable returns (CheckerResponse memory response) {
        require(path.length == 2);

        IRouter router = IRouter(dexRouter);
        IBEP20 baseToken = IBEP20(path[0]);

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

        response.v3Fee = _findV3Fee(router, IV3Router(v3Router), path[0], path[1], amountIn);
        address tradeRouter = response.v3Fee == 0 ? dexRouter : v3Router;

        baseToken.approve(tradeRouter, MAX_INT);

        Trade memory buy = _trade(tradeRouter, response.v3Fee, amountIn, path);
        if (response.v3Fee == 0 && buy.estimated == 0) revert NoPool();
        if (buy.gasUsed == 0 || buy.exact == 0) revert BuyFailed();

        try IBEP20(path[1]).approve(tradeRouter, MAX_INT) {} catch {
            revert SellFailed();
        }

        routePath[0] = path[1];
        routePath[1] = path[0];

        Trade memory sell = _trade(tradeRouter, response.v3Fee, buy.exact, routePath);
        if (sell.gasUsed == 0) revert SellFailed();

        response.buyGas = buy.gasUsed;
        response.sellGas = sell.gasUsed;
        response.estimatedBuy = buy.estimated;
        response.exactBuy = buy.exact;
        response.estimatedSell = sell.estimated;
        response.exactSell = sell.exact;
    }
}
