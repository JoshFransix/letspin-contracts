# SpinTheWheel Smart Contract

Production-ready Solidity smart contract for a multiplayer gambling game with Chainlink VRF v2 for provably fair randomness.

## 🎮 Game Overview

SpinTheWheel is a multiplayer, room-based gambling game where:
- Players join rooms of fixed sizes (2, 3, 5, or 10 players)
- Each player places a bet and selects a character (0-9)
- When the room fills, the game auto-starts
- Chainlink VRF v2 provides provably fair randomness
- Winner receives 90% of the pot, 10% goes to house fees

## 🏗️ Architecture

### Contract Structure

```
SpinTheWheel (Main Contract)
├── VRFConsumerBaseV2 (Chainlink VRF)
├── Ownable (Access Control)
├── ReentrancyGuard (Security)
└── Pausable (Emergency Stop)
```

### Room Lifecycle

```
TO_FULLFILL (0) → RUNNING (1) → DONE (2)
   ↓                 ↓            ↓
Accepting        VRF Request   Winner
Players          Pending       Selected
```

## 📋 Features

### Core Functionality
- ✅ Room-based multiplayer gameplay
- ✅ Multiple room sizes (2, 3, 5, 10 players)
- ✅ Configurable bet amounts per room size
- ✅ Character selection (0-9)
- ✅ Player nicknames (global per address)
- ✅ Automatic game start when room fills
- ✅ Chainlink VRF v2 for fair randomness
- ✅ 10% house fee
- ✅ Owner fee withdrawal

### Security Features
- ✅ Reentrancy protection on all fund transfers
- ✅ Checks-effects-interactions pattern
- ✅ Input validation on all user inputs
- ✅ Pausable in emergencies
- ✅ Duplicate join prevention
- ✅ VRF failure handling

## 🔧 Installation

```bash
cd wheel-spin-contracts

# Install dependencies
npm install

# Copy environment template
cp .env.example .env

# Edit .env with your values
# - PRIVATE_KEY: Your wallet private key
# - SEPOLIA_RPC_URL: Your Sepolia RPC endpoint
# - VRF_SUBSCRIPTION_ID: Your Chainlink VRF subscription ID
# - ETHERSCAN_API_KEY: For contract verification
```

## 🚀 Deployment

### 1. Create Chainlink VRF v2 Subscription

1. Go to [Chainlink VRF](https://vrf.chain.link/)
2. Connect your wallet (Sepolia network)
3. Create a new subscription
4. Fund it with LINK tokens (5-10 LINK recommended)
5. Copy the Subscription ID to `.env`

### 2. Deploy Contract

```bash
# Compile contracts
npx hardhat compile

# Deploy to Sepolia
npx hardhat run scripts/deploy.js --network sepolia

# Deploy to local network (for testing)
npx hardhat node
npx hardhat run scripts/deploy.js --network localhost
```

### 3. Add Contract as VRF Consumer

After deployment:
1. Go to your VRF subscription page
2. Click "Add Consumer"
3. Enter the deployed contract address
4. Confirm transaction

### 4. Verify Contract (Optional but Recommended)

```bash
npx hardhat verify --network sepolia <CONTRACT_ADDRESS> "<VRF_COORDINATOR>" "<SUBSCRIPTION_ID>" "<KEY_HASH>"
```

## 📡 Contract API

### Public Functions

#### `placeBet(uint8 roomSize, uint8 character) payable`
Place a bet and join a room.

**Parameters:**
- `roomSize`: Desired room size (2, 3, 5, or 10)
- `character`: Character ID (0-9)
- `msg.value`: Must match the bet amount for the room size

**Events Emitted:**
- `PlayerJoined` - When player successfully joins
- `GameStarted` - When room fills and game starts
- `RandomnessRequested` - When VRF is called

**Example:**
```javascript
// Join a 2-player room with character 3
await contract.placeBet(2, 3, { value: ethers.parseEther("0.01") });
```

---

#### `getRoomInfo(uint256 roomId)`
Get comprehensive room information.

**Returns:**
- `roomSize`: Number of players in room
- `betAmount`: Bet amount per player
- `status`: Room status (0=TO_FULLFILL, 1=RUNNING, 2=DONE)
- `currentPlayers`: Number of players who joined
- `totalPot`: Total ETH in the pot
- `winner`: Winner address (if completed)
- `players`: Array of player addresses

**Example:**
```javascript
const info = await contract.getRoomInfo(1);
console.log(`Room 1 has ${info.currentPlayers}/${info.roomSize} players`);
```

---

#### `getCaracterInRoom(uint256 roomId)`
Get all players and their characters in a room.

**Returns:**
- Array of `Player` structs containing:
  - `wallet`: Player address
  - `character`: Character ID
  - `nickname`: Player nickname
  - `joinedAt`: Timestamp when joined

**Example:**
```javascript
const players = await contract.getCaracterInRoom(1);
players.forEach(p => {
  console.log(`${p.nickname} (char ${p.character}): ${p.wallet}`);
});
```

---

#### `setMyNickName(string calldata nickname)`
Set your nickname (persists across all games).

**Parameters:**
- `nickname`: Your desired nickname (cannot be empty)

**Events Emitted:**
- `NicknameSet`

**Example:**
```javascript
await contract.setMyNickName("CryptoGamer");
```

---

#### `getMyNickName()`
Get your current nickname.

**Returns:**
- `string`: Your nickname

**Example:**
```javascript
const nickname = await contract.getMyNickName();
```

---

#### `getRoomSizeOptions()`
Get available room sizes.

**Returns:**
- `uint8[]`: Array of available room sizes

**Example:**
```javascript
const sizes = await contract.getRoomSizeOptions();
// [2, 3, 5, 10]
```

---

#### `getBetOptions()`
Get bet amounts for each room size.

**Returns:**
- `sizes`: Array of room sizes
- `amounts`: Array of corresponding bet amounts in wei

**Example:**
```javascript
const [sizes, amounts] = await contract.getBetOptions();
for (let i = 0; i < sizes.length; i++) {
  console.log(`${sizes[i]}-player: ${ethers.formatEther(amounts[i])} ETH`);
}
```

---

#### `getPlayerNickname(address player)`
Get any player's nickname.

**Parameters:**
- `player`: Player address

**Returns:**
- `string`: Player's nickname (empty if not set)

---

#### `hasPlayerJoinedRoom(uint256 roomId, address player)`
Check if a player has joined a specific room.

**Parameters:**
- `roomId`: The room ID
- `player`: Player address

**Returns:**
- `bool`: True if player has joined

---

### Owner Functions

#### `withdrawFees()`
Withdraw accumulated house fees (owner only).

**Events Emitted:**
- `FeeCollected`

---

#### `addRoomConfig(uint8 roomSize, uint256 betAmount)`
Add new room configuration (owner only).

**Parameters:**
- `roomSize`: New room size
- `betAmount`: Bet amount in wei

---

#### `pause()` / `unpause()`
Emergency pause/unpause contract (owner only).

---

## 📊 Events Reference

### `RoomCreated`
```solidity
event RoomCreated(
    uint256 indexed roomId,
    uint8 roomSize,
    uint256 betAmount,
    uint256 timestamp
);
```
**When:** A new room is created
**Use:** Backend indexing, UI updates

---

### `PlayerJoined`
```solidity
event PlayerJoined(
    uint256 indexed roomId,
    address indexed player,
    uint8 character,
    string nickname,
    uint8 currentPlayers,
    uint256 timestamp
);
```
**When:** A player joins a room
**Use:** Real-time player list updates, UI animations

---

### `GameStarted`
```solidity
event GameStarted(
    uint256 indexed roomId,
    uint8 totalPlayers,
    uint256 totalPot,
    uint256 timestamp
);
```
**When:** Room fills and game starts
**Use:** Trigger spin animation, lock room

---

### `RandomnessRequested`
```solidity
event RandomnessRequested(
    uint256 indexed roomId,
    uint256 indexed requestId,
    uint256 timestamp
);
```
**When:** VRF randomness is requested
**Use:** Show "spinning" state

---

### `GameCompleted`
```solidity
event GameCompleted(
    uint256 indexed roomId,
    address indexed winner,
    uint256 payout,
    uint256 feeAmount,
    uint256 timestamp
);
```
**When:** Winner is selected and paid
**Use:** Show winner, update balances, confetti animation

---

### `FeeCollected`
```solidity
event FeeCollected(
    uint256 amount,
    address indexed collector,
    uint256 timestamp
);
```
**When:** Owner withdraws fees
**Use:** Administrative tracking

---

### `NicknameSet`
```solidity
event NicknameSet(
    address indexed player,
    string nickname,
    uint256 timestamp
);
```
**When:** Player sets/updates nickname
**Use:** Profile updates

---

## 🎯 Default Room Configurations

| Room Size | Bet Amount | Total Pot (90% to winner) |
|-----------|------------|---------------------------|
| 2 players | 0.01 ETH   | 0.02 ETH (0.018 ETH)     |
| 3 players | 0.01 ETH   | 0.03 ETH (0.027 ETH)     |
| 5 players | 0.005 ETH  | 0.025 ETH (0.0225 ETH)   |
| 10 players| 0.002 ETH  | 0.02 ETH (0.018 ETH)     |

**Note:** Owner can add more configurations via `addRoomConfig()`.

## 🔐 Security Considerations

### Implemented Protections
1. **Reentrancy Guard**: All fund transfers use `nonReentrant` modifier
2. **Checks-Effects-Interactions**: State updates before external calls
3. **Input Validation**: All user inputs validated
4. **Pausable**: Emergency stop mechanism
5. **Access Control**: Owner-only admin functions
6. **VRF Security**: Uses Chainlink VRF v2 for tamper-proof randomness

### Known Limitations
1. **VRF Delay**: 1-3 blocks delay for randomness (design tradeoff for security)
2. **Gas Costs**: Higher gas costs due to VRF callback
3. **LINK Dependency**: Requires funded VRF subscription

## 🧪 Testing

```bash
# Run tests (when implemented)
npx hardhat test

# Run with coverage
npx hardhat coverage

# Run gas reporter
REPORT_GAS=true npx hardhat test
```

## 📝 Frontend Integration

### 1. Import ABI
```javascript
import SpinTheWheelABI from './constants/SpinTheWheelABI.json';
```

### 2. Connect to Contract
```javascript
const contract = new ethers.Contract(
  CONTRACT_ADDRESS,
  SpinTheWheelABI,
  signer
);
```

### 3. Listen to Events
```javascript
// Listen for player joins
contract.on("PlayerJoined", (roomId, player, character, nickname, currentPlayers) => {
  console.log(`${nickname} joined room ${roomId}`);
  updateUI(roomId);
});

// Listen for game completion
contract.on("GameCompleted", (roomId, winner, payout) => {
  showWinner(winner, payout);
});
```

### 4. Place a Bet
```javascript
const tx = await contract.placeBet(2, 3, {
  value: ethers.parseEther("0.01")
});
await tx.wait();
```

## 🔄 Upgrade Path to Mainnet

1. **Deploy to Mainnet**
   - Update `.env` with mainnet RPC and VRF config
   - Use mainnet VRF coordinator: `0x271682DEB8C4E0901D1a1550aD2e64D568E69909`
   - Use mainnet key hash (500 gwei): `0x8af398995b04c28e9951adb9721ef74c74f93e6a478f39e7e0777be13527e7ef`

2. **Fund with More LINK**
   - Mainnet VRF costs ~0.25 LINK per request
   - Fund subscription with 100+ LINK for production

3. **Adjust Bet Amounts**
   - Current amounts are for testing
   - Consider higher minimums for mainnet

4. **Add Monitoring**
   - Monitor VRF subscription balance
   - Alert when LINK balance is low
   - Track accumulated fees

## 📚 Additional Resources

- [Chainlink VRF Documentation](https://docs.chain.link/vrf/v2/introduction)
- [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts)
- [Hardhat Documentation](https://hardhat.org/docs)

## 🐛 Troubleshooting

### "VRF subscription is not set and funded"
- Create VRF subscription at vrf.chain.link
- Fund with LINK tokens
- Add contract as consumer

### "Transaction reverted: InsufficientBet"
- Check bet amount matches room size configuration
- Use `getBetOptions()` to get correct amounts

### "Transaction reverted: AlreadyJoined"
- Each player can only join a room once
- Wait for game to complete or join different room

### "Transaction reverted: RoomFull"
- Room already has maximum players
- Find another room or create new one

## 📄 License

MIT License - See LICENSE file for details

## 🤝 Contributing

This is a production contract. Any changes should be:
1. Thoroughly tested
2. Audited for security
3. Documented

## 📞 Support

For issues or questions, please open a GitHub issue.

---

**⚠️ IMPORTANT**: This contract handles real funds. Always:
- Test thoroughly on testnet
- Consider a professional audit before mainnet deployment
- Start with small bet amounts
- Monitor VRF subscription balance
