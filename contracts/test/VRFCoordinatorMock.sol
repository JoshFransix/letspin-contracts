// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/VRFConsumerBaseV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/libraries/VRFV2PlusClient.sol";

/// @dev Like the real coordinator, the consumer gets exactly its callback gas limit and a revert is swallowed.
contract VRFCoordinatorMock {
    struct Request {
        address consumer;
        uint32 callbackGasLimit;
    }

    uint256 public nextRequestId = 1;
    mapping(uint256 requestId => Request) public requests;

    event RandomWordsRequested(uint256 indexed requestId, address indexed consumer, uint32 callbackGasLimit);
    event RandomWordsFulfilled(uint256 indexed requestId, bool success);

    function requestRandomWords(VRFV2PlusClient.RandomWordsRequest calldata request) external returns (uint256 requestId) {
        requestId = nextRequestId++;
        requests[requestId] = Request(msg.sender, request.callbackGasLimit);
        emit RandomWordsRequested(requestId, msg.sender, request.callbackGasLimit);
    }

    function fulfill(uint256 requestId, uint256[] calldata words) external returns (bool success) {
        Request memory request = requests[requestId];
        require(request.consumer != address(0), "unknown request");
        delete requests[requestId];
        (success, ) = request.consumer.call{gas: request.callbackGasLimit}(
            abi.encodeCall(VRFConsumerBaseV2Plus.rawFulfillRandomWords, (requestId, words))
        );
        emit RandomWordsFulfilled(requestId, success);
    }
}
