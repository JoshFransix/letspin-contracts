// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/**
 * @title VRFCoordinatorV2Mock
 * @notice Mock VRF Coordinator for testing purposes
 * @dev This is a simplified version for local testing only
 */
contract VRFCoordinatorV2Mock {
    uint96 public baseFee;
    uint96 public gasPriceLink;
    uint64 public subscriptionCounter;

    mapping(uint64 => mapping(address => bool)) public consumers;
    mapping(uint64 => uint96) public subscriptionBalances;

    event SubscriptionCreated(uint64 indexed subId);
    event SubscriptionFunded(uint64 indexed subId, uint256 amount);
    event ConsumerAdded(uint64 indexed subId, address consumer);

    constructor(uint96 _baseFee, uint96 _gasPriceLink) {
        baseFee = _baseFee;
        gasPriceLink = _gasPriceLink;
    }

    function createSubscription() external returns (uint64) {
        subscriptionCounter++;
        emit SubscriptionCreated(subscriptionCounter);
        return subscriptionCounter;
    }

    function fundSubscription(uint64 subId, uint96 amount) external {
        subscriptionBalances[subId] += amount;
        emit SubscriptionFunded(subId, amount);
    }

    function addConsumer(uint64 subId, address consumer) external {
        consumers[subId][consumer] = true;
        emit ConsumerAdded(subId, consumer);
    }

    function requestRandomWords(
        bytes32,
        uint64,
        uint16,
        uint32,
        uint32
    ) external returns (uint256) {
        return
            uint256(keccak256(abi.encodePacked(block.timestamp, msg.sender)));
    }

    function fulfillRandomWords(uint256 requestId, address consumer) external {
        uint256[] memory randomWords = new uint256[](1);
        randomWords[0] = uint256(
            keccak256(abi.encodePacked(requestId, block.timestamp))
        );

        (bool success, ) = consumer.call(
            abi.encodeWithSignature(
                "rawFulfillRandomWords(uint256,uint256[])",
                requestId,
                randomWords
            )
        );
        require(success, "Fulfillment failed");
    }
}
