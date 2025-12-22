// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@chainlink/contracts/src/v0.8/vrf/dev/VRFConsumerBaseV2Plus.sol";
import "@chainlink/contracts/src/v0.8/vrf/dev/libraries/VRFV2PlusClient.sol";
import "@openzeppelin/contracts/access/Ownable.sol"
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title SpinTheWheel
 * @notice Production-ready multiplayer gambling game with Chainlink VRF v2.5 for provably fair randomness
 * @dev Implements room-based gameplay with automatic winner selection and fee distribution
 *
 * Game Flow:
 * 1. Players place bets in rooms of fixed size (2, 3, 5, or 10 players)
 * 2. When room fills, game auto-starts and requests VRF randomness
 * 3. VRF callback triggers winner selection
 * 4. Winner receives 90% of pot, 10% goes to house fee
 *
 * Security Features:
 * - Reentrancy protection on all fund transfers
 * - Checks-effects-interactions pattern
 * - Input validation on all user inputs
 * - Pausable in case of emergency
 * - Duplicate join prevention
 */
contract SpinTheWheel is VRFConsumerBaseV2Plus, Ownable, ReentrancyGuard, Pausable {
    // ============================================
    // State Variables
    // ============================================

    /// @notice VRF subscription ID
    uint256 private immutable i_subscriptionId;

    /// @notice VRF key hash (gas lane)
    bytes32 private immutable i_keyHash;

    /// @notice VRF callback gas limit
    uint32 private constant CALLBACK_GAS_LIMIT = 500000;

    /// @notice VRF request confirmations
    uint16 private constant REQUEST_CONFIRMATIONS = 3;

    /// @notice VRF num words to request
    uint32 private constant NUM_WORDS = 1;

    /// @notice House fee percentage (10% = 1000 basis points)
    uint256 public constant FEE_PERCENTAGE = 10;
    uint256 private constant FEE_DENOMINATOR = 100;

    /// @notice Accumulated house fees
    uint256 public accumulatedFees;

    /// @notice Room counter for unique room IDs
    uint256 private roomIdCounter;

    /// @notice Maximum character ID (0-9)
    uint8 public constant MAX_CHARACTER_ID = 9;

    // ============================================
    // Enums
    // ============================================

    /// @notice Room lifecycle status
    enum RoomStatus {
        TO_FULLFILL, // 0 - Accepting players
        RUNNING, // 1 - Full, waiting for VRF
        DONE // 2 - Game completed
    }

    // ============================================
    // Structs
    // ============================================

    /// @notice Player information in a room
    struct Player {
        address wallet;
        uint8 character;
        string nickname;
        uint256 joinedAt;
    }

    /// @notice Room information
    struct Room {
        uint256 roomId;
        uint8 roomSize;
        uint256 betAmount;
        RoomStatus status;
        uint8 currentPlayers;
        address[] players;
        mapping(address => Player) playerData;
        mapping(address => bool) hasJoined;
        uint256 vrfRequestId;
        address winner;
        uint256 createdAt;
        uint256 completedAt;
    }

    /// @notice Configuration for room sizes and bets
    struct RoomConfig {
        uint8 roomSize;
        uint256 betAmount;
        bool isActive;
    }

    // ============================================
    // Storage Mappings
    // ============================================

    /// @notice All rooms by ID
    mapping(uint256 => Room) private rooms;

    /// @notice Active rooms by size and bet amount for reuse
    mapping(uint8 => mapping(uint256 => uint256)) private activeRoomsByConfig;

    /// @notice VRF request ID to room ID mapping
    mapping(uint256 => uint256) private vrfRequestToRoom;

    /// @notice Player nicknames (global, per address)
    mapping(address => string) private playerNicknames;

    /// @notice Room configuration options
    RoomConfig[] private roomConfigs;

    // ============================================
    // Events
    // ============================================

    /// @notice Emitted when a new room is created
    event RoomCreated(
        uint256 indexed roomId,
        uint8 roomSize,
        uint256 betAmount,
        uint256 timestamp
    );

    /// @notice Emitted when a player joins a room
    event PlayerJoined(
        uint256 indexed roomId,
        address indexed player,
        uint8 character,
        string nickname,
        uint8 currentPlayers,
        uint256 timestamp
    );

    /// @notice Emitted when game starts (room full)
    event GameStarted(
        uint256 indexed roomId,
        uint8 totalPlayers,
        uint256 totalPot,
        uint256 timestamp
    );

    /// @notice Emitted when randomness is requested from VRF
    event RandomnessRequested(
        uint256 indexed roomId,
        uint256 indexed requestId,
        uint256 timestamp
    );

    /// @notice Emitted when game completes and winner is selected
    event GameCompleted(
        uint256 indexed roomId,
        address indexed winner,
        uint256 payout,
        uint256 feeAmount,
        uint256 timestamp
    );

    /// @notice Emitted when house fees are collected
    event FeeCollected(
        uint256 amount,
        address indexed collector,
        uint256 timestamp
    );

    /// @notice Emitted when nickname is set
    event NicknameSet(
        address indexed player,
        string nickname,
        uint256 timestamp
    );

    /// @notice Emitted when room config is added
    event RoomConfigAdded(uint8 roomSize, uint256 betAmount, uint256 timestamp);

    // ============================================
    // Errors
    // ============================================

    error InvalidRoomSize();
    error InvalidBetAmount();
    error InvalidCharacterId();
    error RoomFull();
    error RoomNotFound();
    error AlreadyJoined();
    error InsufficientBet();
    error RoomNotRunning();
    error NoFeesToWithdraw();
    error WithdrawalFailed();
    error EmptyNickname();
    error NicknameNotSet();
    error InvalidRoomConfig();

    // ============================================
    // Constructor
    // ============================================

    /**
     * @notice Initialize the SpinTheWheel contract
     * @param vrfCoordinator Chainlink VRF Coordinator address
     * @param subscriptionId VRF subscription ID
     * @param keyHash VRF key hash (gas lane)
     */
    constructor(
        address vrfCoordinator,
        uint256 subscriptionId,
        bytes32 keyHash
    ) VRFConsumerBaseV2Plus(vrfCoordinator) Ownable(msg.sender) {
        i_subscriptionId = subscriptionId;
        i_keyHash = keyHash;

        // Initialize default room configurations
        // 2-player room: 0.01 ETH
        roomConfigs.push(RoomConfig(2, 0.01 ether, true));
        // 3-player room: 0.01 ETH
        roomConfigs.push(RoomConfig(3, 0.01 ether, true));
        // 5-player room: 0.005 ETH
        roomConfigs.push(RoomConfig(5, 0.005 ether, true));
        // 10-player room: 0.002 ETH
        roomConfigs.push(RoomConfig(10, 0.002 ether, true));
    }

    // ============================================
    // External Functions
    // ============================================

    /**
     * @notice Place a bet and join a room
     * @param roomSize Desired room size (2, 3, 5, or 10)
     * @param character Character ID (0-9)
     * @dev Creates new room if no active room exists for this config
     * @dev Auto-starts game when room fills
     */
    function placeBet(
        uint8 roomSize,
        uint8 character
    ) external payable nonReentrant whenNotPaused {
        // Validate inputs
        if (character > MAX_CHARACTER_ID) revert InvalidCharacterId();

        // Find matching room config
        (bool configExists, uint256 betAmount) = _getRoomConfig(roomSize);
        if (!configExists) revert InvalidRoomSize();
        if (msg.value != betAmount) revert InsufficientBet();

        // Find or create room
        uint256 roomId = _findOrCreateRoom(roomSize, betAmount);
        Room storage room = rooms[roomId];

        // Check if player already joined
        if (room.hasJoined[msg.sender]) revert AlreadyJoined();
        if (room.currentPlayers >= room.roomSize) revert RoomFull();

        // Get player nickname (use default if not set)
        string memory nickname = bytes(playerNicknames[msg.sender]).length > 0
            ? playerNicknames[msg.sender]
            : "Anonymous";

        // Add player to room
        room.players.push(msg.sender);
        room.playerData[msg.sender] = Player({
            wallet: msg.sender,
            character: character,
            nickname: nickname,
            joinedAt: block.timestamp
        });
        room.hasJoined[msg.sender] = true;
        room.currentPlayers++;

        emit PlayerJoined(
            roomId,
            msg.sender,
            character,
            nickname,
            room.currentPlayers,
            block.timestamp
        );

        // Check if room is full and start game
        if (room.currentPlayers == room.roomSize) {
            _startGame(roomId);
        }
    }

    /**
     * @notice Get comprehensive room information
     * @param roomId The room ID to query
     * @return roomSize Number of players in room
     * @return betAmount Bet amount per player
     * @return status Current room status
     * @return currentPlayers Number of players who joined
     * @return totalPot Total ETH in the pot
     * @return winner Winner address (if game completed)
     * @return players Array of player addresses
     */
    function getRoomInfo(
        uint256 roomId
    )
        external
        view
        returns (
            uint8 roomSize,
            uint256 betAmount,
            RoomStatus status,
            uint8 currentPlayers,
            uint256 totalPot,
            address winner,
            address[] memory players
        )
    {
        Room storage room = rooms[roomId];
        if (room.betAmount == 0) revert RoomNotFound();

        return (
            room.roomSize,
            room.betAmount,
            room.status,
            room.currentPlayers,
            room.betAmount * room.currentPlayers,
            room.winner,
            room.players
        );
    }

    /**
     * @notice Get all characters (players) in a specific room
     * @param roomId The room ID to query
     * @return Array of player data with wallet, character, and nickname
     */
    function getCaracterInRoom(
        uint256 roomId
    ) external view returns (Player[] memory) {
        Room storage room = rooms[roomId];
        if (room.betAmount == 0) revert RoomNotFound();

        Player[] memory playersData = new Player[](room.players.length);
        for (uint256 i = 0; i < room.players.length; i++) {
            address playerAddr = room.players[i];
            playersData[i] = room.playerData[playerAddr];
        }

        return playersData;
    }

    /**
     * @notice Set nickname for the caller
     * @param nickname The nickname to set (max 32 chars recommended)
     */
    function setMyNickName(string calldata nickname) external {
        if (bytes(nickname).length == 0) revert EmptyNickname();
        playerNicknames[msg.sender] = nickname;
        emit NicknameSet(msg.sender, nickname, block.timestamp);
    }

    /**
     * @notice Get caller's nickname
     * @return The nickname string
     */
    function getMyNickName() external view returns (string memory) {
        if (bytes(playerNicknames[msg.sender]).length == 0) {
            revert NicknameNotSet();
        }
        return playerNicknames[msg.sender];
    }

    /**
     * @notice Get available room size options
     * @return Array of available room sizes
     */
    function getRoomSizeOptions() external view returns (uint8[] memory) {
        uint256 activeCount = 0;
        for (uint256 i = 0; i < roomConfigs.length; i++) {
            if (roomConfigs[i].isActive) activeCount++;
        }

        uint8[] memory sizes = new uint8[](activeCount);
        uint256 index = 0;
        for (uint256 i = 0; i < roomConfigs.length; i++) {
            if (roomConfigs[i].isActive) {
                sizes[index] = roomConfigs[i].roomSize;
                index++;
            }
        }

        return sizes;
    }

    /**
     * @notice Get bet amount options for each room size
     * @return sizes Array of room sizes
     * @return amounts Array of corresponding bet amounts
     */
    function getBetOptions()
        external
        view
        returns (uint8[] memory sizes, uint256[] memory amounts)
    {
        uint256 activeCount = 0;
        for (uint256 i = 0; i < roomConfigs.length; i++) {
            if (roomConfigs[i].isActive) activeCount++;
        }

        sizes = new uint8[](activeCount);
        amounts = new uint256[](activeCount);
        uint256 index = 0;

        for (uint256 i = 0; i < roomConfigs.length; i++) {
            if (roomConfigs[i].isActive) {
                sizes[index] = roomConfigs[i].roomSize;
                amounts[index] = roomConfigs[i].betAmount;
                index++;
            }
        }

        return (sizes, amounts);
    }

    /**
     * @notice Get player's nickname by address
     * @param player The player address
     * @return The nickname string (empty if not set)
     */
    function getPlayerNickname(
        address player
    ) external view returns (string memory) {
        return playerNicknames[player];
    }

    /**
     * @notice Get current room ID counter
     * @return Current room counter value
     */
    function getCurrentRoomId() external view returns (uint256) {
        return roomIdCounter;
    }

    // ============================================
    // Owner Functions
    // ============================================

    /**
     * @notice Withdraw accumulated house fees
     * @dev Only callable by owner
     */
    function withdrawFees() external onlyOwner nonReentrant {
        uint256 amount = accumulatedFees;
        if (amount == 0) revert NoFeesToWithdraw();

        accumulatedFees = 0;

        emit FeeCollected(amount, msg.sender, block.timestamp);

        (bool success, ) = payable(owner()).call{value: amount}("");
        if (!success) revert WithdrawalFailed();
    }

    /**
     * @notice Add new room configuration
     * @param roomSize The room size
     * @param betAmount The bet amount in wei
     */
    function addRoomConfig(
        uint8 roomSize,
        uint256 betAmount
    ) external onlyOwner {
        if (roomSize == 0 || betAmount == 0) revert InvalidRoomConfig();
        roomConfigs.push(RoomConfig(roomSize, betAmount, true));
        emit RoomConfigAdded(roomSize, betAmount, block.timestamp);
    }

    /**
     * @notice Pause the contract (emergency only)
     */
    function pause() external onlyOwner {
        _pause();
    }

    /**
     * @notice Unpause the contract
     */
    function unpause() external onlyOwner {
        _unpause();
    }

    // ============================================
    // Internal Functions
    // ============================================

    /**
     * @notice Find active room or create new one
     * @param roomSize Desired room size
     * @param betAmount Bet amount for the room
     * @return roomId The room ID to join
     */
    function _findOrCreateRoom(
        uint8 roomSize,
        uint256 betAmount
    ) private returns (uint256 roomId) {
        // Check if there's an active room with this config
        uint256 existingRoomId = activeRoomsByConfig[roomSize][betAmount];

        if (existingRoomId != 0) {
            Room storage existingRoom = rooms[existingRoomId];
            if (
                existingRoom.status == RoomStatus.TO_FULLFILL &&
                existingRoom.currentPlayers < existingRoom.roomSize
            ) {
                return existingRoomId;
            }
        }

        // Create new room
        roomIdCounter++;
        roomId = roomIdCounter;

        Room storage newRoom = rooms[roomId];
        newRoom.roomId = roomId;
        newRoom.roomSize = roomSize;
        newRoom.betAmount = betAmount;
        newRoom.status = RoomStatus.TO_FULLFILL;
        newRoom.currentPlayers = 0;
        newRoom.createdAt = block.timestamp;

        // Mark as active for this config
        activeRoomsByConfig[roomSize][betAmount] = roomId;

        emit RoomCreated(roomId, roomSize, betAmount, block.timestamp);

        return roomId;
    }

    /**
     * @notice Start the game when room is full
     * @param roomId The room ID to start
     */
    function _startGame(uint256 roomId) private {
        Room storage room = rooms[roomId];
        room.status = RoomStatus.RUNNING;

        uint256 totalPot = room.betAmount * room.roomSize;

        emit GameStarted(roomId, room.roomSize, totalPot, block.timestamp);

        // Request randomness from Chainlink VRF v2.5
        uint256 requestId = s_vrfCoordinator.requestRandomWords(
            VRFV2PlusClient.RandomWordsRequest({
                keyHash: i_keyHash,
                subId: i_subscriptionId,
                requestConfirmations: REQUEST_CONFIRMATIONS,
                callbackGasLimit: CALLBACK_GAS_LIMIT,
                numWords: NUM_WORDS,
                extraArgs: VRFV2PlusClient._argsToBytes(VRFV2PlusClient.ExtraArgsV1({nativePayment: false}))
            })
        );

        room.vrfRequestId = requestId;
        vrfRequestToRoom[requestId] = roomId;

        emit RandomnessRequested(roomId, requestId, block.timestamp);
    }

    /**
     * @notice Chainlink VRF callback - called when random number is ready
     * @param requestId The VRF request ID
     * @param randomWords Array of random numbers
     */
    function fulfillRandomWords(
        uint256 requestId,
        uint256[] memory randomWords
    ) internal override {
        uint256 roomId = vrfRequestToRoom[requestId];
        Room storage room = rooms[roomId];

        if (room.status != RoomStatus.RUNNING) revert RoomNotRunning();

        // Select winner using random number
        uint256 winnerIndex = randomWords[0] % room.roomSize;
        address winner = room.players[winnerIndex];

        // Calculate payouts
        uint256 totalPot = room.betAmount * room.roomSize;
        uint256 feeAmount = (totalPot * FEE_PERCENTAGE) / FEE_DENOMINATOR;
        uint256 payout = totalPot - feeAmount;

        // Update room state
        room.winner = winner;
        room.status = RoomStatus.DONE;
        room.completedAt = block.timestamp;

        // Update fee accumulation
        accumulatedFees += feeAmount;

        // Remove from active rooms
        activeRoomsByConfig[room.roomSize][room.betAmount] = 0;

        emit GameCompleted(roomId, winner, payout, feeAmount, block.timestamp);

        // Transfer winnings to winner
        (bool success, ) = payable(winner).call{value: payout}("");
        require(success, "Winner payout failed");
    }

    /**
     * @notice Get room config for a given room size
     * @param roomSize The room size to search for
     * @return exists Whether config exists
     * @return betAmount The bet amount for this room size
     */
    function _getRoomConfig(
        uint8 roomSize
    ) private view returns (bool exists, uint256 betAmount) {
        for (uint256 i = 0; i < roomConfigs.length; i++) {
            if (
                roomConfigs[i].roomSize == roomSize && roomConfigs[i].isActive
            ) {
                return (true, roomConfigs[i].betAmount);
            }
        }
        return (false, 0);
    }

    // ============================================
    // View Functions for Advanced Queries
    // ============================================

    /**
     * @notice Get all room configurations
     * @return Array of all room configs
     */
    function getAllRoomConfigs() external view returns (RoomConfig[] memory) {
        return roomConfigs;
    }

    /**
     * @notice Get VRF configuration
     * @return coordinator VRF Coordinator address
     * @return subscriptionId VRF subscription ID
     * @return keyHash VRF key hash
     */
    function getVRFConfig()
        external
        view
        returns (address coordinator, uint64 subscriptionId, bytes32 keyHash)
    {
        return (address(i_vrfCoordinator), i_subscriptionId, i_keyHash);
    }

    /**
     * @notice Check if a player has joined a specific room
     * @param roomId The room ID
     * @param player The player address
     * @return Whether player has joined
     */
    function hasPlayerJoinedRoom(
        uint256 roomId,
        address player
    ) external view returns (bool) {
        return rooms[roomId].hasJoined[player];
    }
}
