// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {VRFConsumerBaseV2Plus} from "@chainlink/contracts/src/v0.8/vrf/VRFConsumerBaseV2Plus.sol";
import {VRFV2PlusClient} from "@chainlink/contracts/src/v0.8/vrf/libraries/VRFV2PlusClient.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Letspin
/// @notice Fixed-stake rooms that fill up and pay one winner picked by Chainlink VRF.
/// @dev Players can always get their ETH back: leave an open room, refund a draw that
///      never came back, or claim a payout the winner's wallet refused.
contract Letspin is VRFConsumerBaseV2Plus, Pausable, ReentrancyGuard {
    enum Status {
        None,
        Open,
        Drawing,
        Settled,
        Refunded
    }

    struct Room {
        uint8 size;
        Status status;
        uint40 drawingSince;
        uint40 requestedAt;
        address winner;
        uint96 betAmount;
        uint256 requestId;
        address[] players;
        uint8[] characters;
    }

    struct RoomConfig {
        uint96 betAmount;
        bool active;
    }

    struct RoomView {
        uint256 id;
        uint8 size;
        Status status;
        uint96 betAmount;
        uint256 requestId;
        uint40 drawingSince;
        uint40 requestedAt;
        address winner;
        address[] players;
        uint8[] characters;
    }

    struct RoomConfigView {
        uint8 size;
        uint96 betAmount;
        bool active;
    }

    uint16 public constant FEE_BPS = 1_000;
    uint8 public constant MIN_ROOM_SIZE = 2;
    uint8 public constant MAX_ROOM_SIZE = 20;
    uint8 public constant CHARACTER_COUNT = 10;
    uint256 public constant MAX_NICKNAME_BYTES = 24;
    uint256 public constant RETRY_AFTER = 1 hours;
    uint256 public constant REFUND_AFTER = 24 hours;

    uint16 private constant BPS = 10_000;
    uint32 private constant MIN_CALLBACK_GAS = 100_000;
    // Enough for a plain wallet to accept ETH, too little to do anything with it.
    uint256 private constant PUSH_GAS = 30_000;

    uint256 public subscriptionId;
    bytes32 public keyHash;
    uint32 public callbackGasLimit;
    uint16 public requestConfirmations;

    uint256 public roomCount;
    uint256 public accumulatedFees;

    mapping(uint8 size => uint256 roomId) public openRoomOf;
    mapping(address account => uint256 amount) public credits;
    mapping(address account => string nickname) public nicknameOf;

    mapping(uint256 roomId => Room) private _rooms;
    mapping(uint256 roomId => mapping(address player => uint8 seatPlusOne)) private _seatOf;
    mapping(uint256 requestId => uint256 roomId) private _roomOfRequest;
    mapping(uint8 size => RoomConfig) private _configs;
    uint8[] private _sizes;

    event RoomCreated(uint256 indexed roomId, uint8 size, uint256 betAmount);
    event PlayerJoined(uint256 indexed roomId, address indexed player, uint8 character, uint8 seat, string nickname);
    event PlayerLeft(uint256 indexed roomId, address indexed player, uint8 seat);
    event DrawRequested(uint256 indexed roomId, uint256 indexed requestId, uint256 pot);
    event RoomSettled(uint256 indexed roomId, address indexed winner, uint256 payout, uint256 fee);
    event RoomRefunded(uint256 indexed roomId, uint256 amountEach);
    event PaymentDeferred(address indexed account, uint256 amount);
    event Claimed(address indexed account, uint256 amount);
    event NicknameSet(address indexed player, string nickname);
    event RoomConfigSet(uint8 indexed size, uint256 betAmount, bool active);
    event VrfConfigSet(uint256 subscriptionId, bytes32 keyHash, uint32 callbackGasLimit, uint16 requestConfirmations);
    event FeesWithdrawn(address indexed to, uint256 amount);

    error InvalidCharacter();
    error RoomSizeUnavailable(uint8 size);
    error WrongBetAmount(uint256 expected);
    error AlreadyJoined();
    error NotInRoom();
    error RoomNotFound();
    error RoomNotOpen();
    error RoomNotDrawing();
    error TooEarly(uint256 availableAt);
    error NothingToClaim();
    error TransferFailed();
    error InvalidNickname();
    error InvalidRoomConfig();
    error InvalidVrfConfig();
    error NoFees();

    constructor(
        address coordinator,
        uint256 subscriptionId_,
        bytes32 keyHash_,
        uint32 callbackGasLimit_
    ) VRFConsumerBaseV2Plus(coordinator) {
        _setVrfConfig(subscriptionId_, keyHash_, callbackGasLimit_, 3);
        _setRoomConfig(2, 0.01 ether, true);
        _setRoomConfig(3, 0.01 ether, true);
        _setRoomConfig(5, 0.005 ether, true);
        _setRoomConfig(10, 0.002 ether, true);
    }

    function join(uint8 size, uint8 character) external payable whenNotPaused returns (uint256 roomId) {
        if (character >= CHARACTER_COUNT) revert InvalidCharacter();
        RoomConfig memory config = _configs[size];
        if (!config.active) revert RoomSizeUnavailable(size);
        if (msg.value != config.betAmount) revert WrongBetAmount(config.betAmount);

        roomId = openRoomOf[size];
        // A stake change leaves the old room behind; its players can still leave it.
        if (roomId == 0 || _rooms[roomId].betAmount != config.betAmount) {
            roomId = _createRoom(size, config.betAmount);
        }

        Room storage room = _rooms[roomId];
        if (_seatOf[roomId][msg.sender] != 0) revert AlreadyJoined();

        room.players.push(msg.sender);
        room.characters.push(character);
        uint8 seat = uint8(room.players.length - 1);
        _seatOf[roomId][msg.sender] = seat + 1;

        emit PlayerJoined(roomId, msg.sender, character, seat, nicknameOf[msg.sender]);

        if (room.players.length == size) {
            delete openRoomOf[size];
            room.status = Status.Drawing;
            room.drawingSince = uint40(block.timestamp);
            _requestDraw(roomId, room);
        }
    }

    /// @notice Leave a room that has not filled yet and take the stake back.
    /// @dev The last player moves into the vacated seat.
    function leave(uint256 roomId) external nonReentrant {
        Room storage room = _rooms[roomId];
        if (room.status != Status.Open) revert RoomNotOpen();
        uint8 seatPlusOne = _seatOf[roomId][msg.sender];
        if (seatPlusOne == 0) revert NotInRoom();

        uint256 seat = seatPlusOne - 1;
        uint256 last = room.players.length - 1;
        if (seat != last) {
            address moved = room.players[last];
            room.players[seat] = moved;
            room.characters[seat] = room.characters[last];
            _seatOf[roomId][moved] = seatPlusOne;
        }
        room.players.pop();
        room.characters.pop();
        delete _seatOf[roomId][msg.sender];

        emit PlayerLeft(roomId, msg.sender, uint8(seat));
        _send(msg.sender, room.betAmount);
    }

    /// @notice Return every stake in a room whose draw never arrived. Anyone can call it.
    function refund(uint256 roomId) external nonReentrant {
        Room storage room = _rooms[roomId];
        if (room.status != Status.Drawing) revert RoomNotDrawing();
        uint256 availableAt = uint256(room.drawingSince) + REFUND_AFTER;
        if (block.timestamp < availableAt) revert TooEarly(availableAt);

        room.status = Status.Refunded;
        delete _roomOfRequest[room.requestId];

        uint256 amount = room.betAmount;
        emit RoomRefunded(roomId, amount);

        address[] storage players = room.players;
        for (uint256 i; i < players.length; ++i) {
            _pushOrCredit(players[i], amount);
        }
    }

    function claim() external nonReentrant {
        uint256 amount = credits[msg.sender];
        if (amount == 0) revert NothingToClaim();
        credits[msg.sender] = 0;
        emit Claimed(msg.sender, amount);
        _send(msg.sender, amount);
    }

    function setNickname(string calldata nickname) external {
        uint256 length = bytes(nickname).length;
        if (length == 0 || length > MAX_NICKNAME_BYTES) revert InvalidNickname();
        nicknameOf[msg.sender] = nickname;
        emit NicknameSet(msg.sender, nickname);
    }

    /// @notice Ask for a fresh random number when a draw is taking too long.
    /// @dev Does not move the refund deadline, so it cannot be used to hold stakes hostage.
    function retryDraw(uint256 roomId) external onlyOwner {
        Room storage room = _rooms[roomId];
        if (room.status != Status.Drawing) revert RoomNotDrawing();
        uint256 availableAt = uint256(room.requestedAt) + RETRY_AFTER;
        if (block.timestamp < availableAt) revert TooEarly(availableAt);

        delete _roomOfRequest[room.requestId];
        _requestDraw(roomId, room);
    }

    function setRoomConfig(uint8 size, uint96 betAmount, bool active) external onlyOwner {
        _setRoomConfig(size, betAmount, active);
    }

    function setVrfConfig(
        uint256 subscriptionId_,
        bytes32 keyHash_,
        uint32 callbackGasLimit_,
        uint16 requestConfirmations_
    ) external onlyOwner {
        _setVrfConfig(subscriptionId_, keyHash_, callbackGasLimit_, requestConfirmations_);
    }

    function withdrawFees(address to) external onlyOwner nonReentrant {
        uint256 amount = accumulatedFees;
        if (amount == 0) revert NoFees();
        accumulatedFees = 0;
        emit FeesWithdrawn(to, amount);
        _send(to, amount);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function getRoom(uint256 roomId) external view returns (RoomView memory) {
        Room storage room = _rooms[roomId];
        if (room.status == Status.None) revert RoomNotFound();
        return RoomView({
            id: roomId,
            size: room.size,
            status: room.status,
            betAmount: room.betAmount,
            requestId: room.requestId,
            drawingSince: room.drawingSince,
            requestedAt: room.requestedAt,
            winner: room.winner,
            players: room.players,
            characters: room.characters
        });
    }

    function getRoomConfigs() external view returns (RoomConfigView[] memory configs) {
        configs = new RoomConfigView[](_sizes.length);
        for (uint256 i; i < _sizes.length; ++i) {
            uint8 size = _sizes[i];
            configs[i] = RoomConfigView(size, _configs[size].betAmount, _configs[size].active);
        }
    }

    function hasJoined(uint256 roomId, address player) external view returns (bool) {
        return _seatOf[roomId][player] != 0;
    }

    function fulfillRandomWords(uint256 requestId, uint256[] calldata randomWords) internal override {
        uint256 roomId = _roomOfRequest[requestId];
        // Superseded by a retry or already refunded. Reverting would only waste the callback.
        if (roomId == 0) return;
        delete _roomOfRequest[requestId];

        Room storage room = _rooms[roomId];
        address winner = room.players[randomWords[0] % room.size];
        uint256 pot = uint256(room.betAmount) * room.size;
        uint256 fee = (pot * FEE_BPS) / BPS;
        uint256 payout = pot - fee;

        room.status = Status.Settled;
        room.winner = winner;
        accumulatedFees += fee;

        emit RoomSettled(roomId, winner, payout, fee);
        _pushOrCredit(winner, payout);
    }

    function _createRoom(uint8 size, uint96 betAmount) private returns (uint256 roomId) {
        roomId = ++roomCount;
        Room storage room = _rooms[roomId];
        room.size = size;
        room.status = Status.Open;
        room.betAmount = betAmount;
        openRoomOf[size] = roomId;
        emit RoomCreated(roomId, size, betAmount);
    }

    function _requestDraw(uint256 roomId, Room storage room) private {
        uint256 requestId = s_vrfCoordinator.requestRandomWords(
            VRFV2PlusClient.RandomWordsRequest({
                keyHash: keyHash,
                subId: subscriptionId,
                requestConfirmations: requestConfirmations,
                callbackGasLimit: callbackGasLimit,
                numWords: 1,
                extraArgs: VRFV2PlusClient._argsToBytes(VRFV2PlusClient.ExtraArgsV1({nativePayment: false}))
            })
        );
        room.requestId = requestId;
        room.requestedAt = uint40(block.timestamp);
        _roomOfRequest[requestId] = roomId;
        emit DrawRequested(roomId, requestId, uint256(room.betAmount) * room.size);
    }

    function _setRoomConfig(uint8 size, uint96 betAmount, bool active) private {
        if (size < MIN_ROOM_SIZE || size > MAX_ROOM_SIZE || betAmount == 0) revert InvalidRoomConfig();
        if (_configs[size].betAmount == 0) _sizes.push(size);
        _configs[size] = RoomConfig(betAmount, active);
        emit RoomConfigSet(size, betAmount, active);
    }

    function _setVrfConfig(uint256 subscriptionId_, bytes32 keyHash_, uint32 callbackGasLimit_, uint16 confirmations) private {
        if (subscriptionId_ == 0 || keyHash_ == bytes32(0) || callbackGasLimit_ < MIN_CALLBACK_GAS || confirmations == 0) {
            revert InvalidVrfConfig();
        }
        subscriptionId = subscriptionId_;
        keyHash = keyHash_;
        callbackGasLimit = callbackGasLimit_;
        requestConfirmations = confirmations;
        emit VrfConfigSet(subscriptionId_, keyHash_, callbackGasLimit_, confirmations);
    }

    function _pushOrCredit(address to, uint256 amount) private {
        bool sent;
        // Raw call so a hostile receiver cannot burn our gas with oversized return data.
        assembly {
            sent := call(PUSH_GAS, to, amount, 0, 0, 0, 0)
        }
        if (!sent) {
            credits[to] += amount;
            emit PaymentDeferred(to, amount);
        }
    }

    function _send(address to, uint256 amount) private {
        (bool sent, ) = payable(to).call{value: amount}("");
        if (!sent) revert TransferFailed();
    }
}
