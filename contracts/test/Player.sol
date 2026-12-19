// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Letspin} from "../Letspin.sol";

/// @dev A contract wallet with a configurable receive hook, to exercise deferred payouts.
contract Player {
    enum Mode {
        Accept,
        Refuse,
        BurnGas
    }

    Letspin private immutable game;
    Mode public mode;
    uint256 private sink;

    constructor(Letspin game_) {
        game = game_;
    }

    receive() external payable {
        if (mode == Mode.Refuse) revert("refusing ETH");
        if (mode == Mode.BurnGas) {
            while (gasleft() > 1_000) sink++;
        }
    }

    function setMode(Mode value) external {
        mode = value;
    }

    function join(uint8 size, uint8 character) external payable {
        game.join{value: msg.value}(size, character);
    }

    function leave(uint256 roomId) external {
        game.leave(roomId);
    }

    function claim() external {
        game.claim();
    }
}
