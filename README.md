# letspin-contracts

The Solidity contract behind [Let'spin](https://letspin.joshfransix.work), a multiplayer wheel game on Sepolia. Players join a fixed-stake room with one of ten characters; when the last seat fills, the contract asks Chainlink VRF for a random number, picks the winning seat and pays out 90% of the pot.

Deployed on Sepolia at [`0x228bc9248243F120Da97083f08DB8b7A62bf16c4`](https://sepolia.etherscan.io/address/0x228bc9248243F120Da97083f08DB8b7A62bf16c4). The frontend lives in [letspin-web](https://github.com/JoshFransix/letspin-web) and the indexer and house players in [letspin-api](https://github.com/JoshFransix/letspin-api).

## Rooms

| Seats | Stake | Winner takes |
|---|---|---|
| 2 | 0.01 ETH | 0.018 ETH |
| 3 | 0.01 ETH | 0.027 ETH |
| 5 | 0.005 ETH | 0.0225 ETH |
| 10 | 0.002 ETH | 0.018 ETH |

The owner can add sizes from 2 to 20 seats, change a stake or switch a size off with `setRoomConfig`. Changing a stake starts a fresh room for that size; anyone already sitting in the old one can still leave it.

## Lifecycle

```
Open ──join (last seat)──▶ Drawing ──VRF callback──▶ Settled
 │                           │
 └─ leave: stake back        └─ refund after 24h ──▶ Refunded
```

- **Open.** `join(size, character)` with the exact stake. `leave(roomId)` returns it at any time before the room fills. The last player moves into the vacated seat, so seats stay contiguous.
- **Drawing.** The joining transaction that fills the room requests one random word. If Chainlink is slow, the owner can `retryDraw` after an hour; only the newest request can settle the room.
- **Settled.** The winning seat is `randomWord % size`. The callback sends the payout with a 30k gas stipend. If the winner's wallet refuses it or tries to burn the gas, the payout is recorded in `credits` instead and the draw still completes.
- **Refunded.** If no answer has arrived 24 hours after the room filled, anyone can call `refund(roomId)` and every stake goes back the same way. Retries do not move that deadline, so they cannot be used to hold stakes.

`claim()` pays out anything in `credits`. Pausing stops new joins but never `leave`, `refund` or `claim`.

## Why there is a v2

The first deployment ([`0x80b7…6469`](https://sepolia.etherscan.io/address/0x80b75957a030Ff3DCA54Cb2E974508dcBF166469)) had no way out once a room filled. Three rooms requested randomness while the VRF subscription was below Chainlink's minimum balance, the requests expired, and those stakes are locked in that contract permanently. It also paid winners with a `require`d transfer inside the callback, so one wallet that rejected ETH would have frozen its room the same way.

v2 adds leaving, retries, refunds and deferred payouts, and cuts the callback gas limit from 500k to 200k, which brings the subscription's minimum balance down from about 60 LINK to about 25.

## Chainlink VRF

| | Sepolia |
|---|---|
| Coordinator | `0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B` |
| Key hash | `0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae` |
| Payment | LINK |
| Callback gas limit | 200,000 |
| Confirmations | 3 |

The worst-case settlement (ten seats, a winner that burns its whole stipend and gets credited) uses about 105k gas, and the test suite fails if that ever crosses three quarters of the limit. Every VRF setting can be changed later with `setVrfConfig`.

## Development

```bash
npm install
npm test
npx hardhat coverage
```

31 tests cover joining, leaving, settling, deferred payouts, retries, refunds, pausing, fees and access control against a coordinator mock that, like the real one, forwards exactly the callback gas limit and swallows reverts. Coverage is 100% of lines and functions.

## Deploying

Secrets are Hardhat configuration variables, kept in your user profile rather than in a `.env` file inside the repo. Each command prompts for the value. `SEPOLIA_RPC_URL` is optional and falls back to a public node:

```bash
npx hardhat vars set DEPLOYER_PRIVATE_KEY
npx hardhat vars set SEPOLIA_RPC_URL
npm run deploy:sepolia
```

The deployer becomes the owner. The script writes the address and block to `deployments/sepolia.json`. Before anyone fills a room, add the new address as a consumer on the VRF subscription at [vrf.chain.link](https://vrf.chain.link).

`npm run export:abi` writes the ABI to `abi/Letspin.json`.

## Owner functions

| Function | Purpose |
|---|---|
| `setRoomConfig(size, stake, active)` | Add, reprice or disable a room size |
| `setVrfConfig(subId, keyHash, gasLimit, confirmations)` | Move to another subscription or lane |
| `retryDraw(roomId)` | Re-request randomness for a draw older than an hour |
| `withdrawFees(to)` | Send the accumulated 10% fees |
| `pause()` / `unpause()` | Stop and resume new joins |

Ownership transfer is two-step (`transferOwnership`, then `acceptOwnership`), inherited from Chainlink's `ConfirmedOwner`.
