import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { SpinTheWheel, VRFCoordinatorV2Mock } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

describe("SpinTheWheel", function () {
  // Fixture to deploy contract
  async function deploySpinTheWheelFixture() {
    const [owner, player1, player2, player3]: HardhatEthersSigner[] = await ethers.getSigners();

    // Mock VRF Coordinator for testing
    const VRFCoordinatorV2Mock = await ethers.getContractFactory("VRFCoordinatorV2Mock");
    const vrfCoordinator: VRFCoordinatorV2Mock = await VRFCoordinatorV2Mock.deploy(
      ethers.parseEther("0.1"), // base fee
      1e9 // gas price
    );
    await vrfCoordinator.waitForDeployment();

    // Create subscription
    const tx = await vrfCoordinator.createSubscription();
    await tx.wait();
    const subscriptionId = 1; // First subscription is always 1

    // Fund subscription
    await vrfCoordinator.fundSubscription(subscriptionId, ethers.parseEther("10"));

    const keyHash = "0x474e34a077df58807dbe9c96d3c009b23b3c6d0cce433e59bbf5b34f823bc56c";

    // Deploy SpinTheWheel
    const SpinTheWheel = await ethers.getContractFactory("SpinTheWheel");
    const spinTheWheel: SpinTheWheel = await SpinTheWheel.deploy(
      await vrfCoordinator.getAddress(),
      subscriptionId,
      keyHash
    );
    await spinTheWheel.waitForDeployment();

    // Add contract as consumer
    await vrfCoordinator.addConsumer(subscriptionId, await spinTheWheel.getAddress());

    return { spinTheWheel, vrfCoordinator, owner, player1, player2, player3, subscriptionId };
  }

  describe("Deployment", function () {
    it("Should set the right owner", async function () {
      const { spinTheWheel, owner } = await loadFixture(deploySpinTheWheelFixture);
      expect(await spinTheWheel.owner()).to.equal(owner.address);
    });

    it("Should have correct default room configurations", async function () {
      const { spinTheWheel } = await loadFixture(deploySpinTheWheelFixture);
      const [sizes, amounts] = await spinTheWheel.getBetOptions();
      
      expect(sizes.length).to.equal(4);
      expect(sizes[0]).to.equal(2);
      expect(sizes[1]).to.equal(3);
      expect(sizes[2]).to.equal(5);
      expect(sizes[3]).to.equal(10);
    });

    it("Should have zero accumulated fees", async function () {
      const { spinTheWheel } = await loadFixture(deploySpinTheWheelFixture);
      expect(await spinTheWheel.accumulatedFees()).to.equal(0);
    });
  });

  describe("Nickname Management", function () {
    it("Should allow setting nickname", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(spinTheWheel.connect(player1).setMyNickName("CryptoGamer"))
        .to.emit(spinTheWheel, "NicknameSet")
        .withArgs(player1.address, "CryptoGamer", await ethers.provider.getBlock('latest').then(b => b!.timestamp + 1));

      expect(await spinTheWheel.connect(player1).getMyNickName()).to.equal("CryptoGamer");
    });

    it("Should revert on empty nickname", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      await expect(spinTheWheel.connect(player1).setMyNickName(""))
        .to.be.revertedWithCustomError(spinTheWheel, "EmptyNickname");
    });

    it("Should revert when getting unset nickname", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      await expect(spinTheWheel.connect(player1).getMyNickName())
        .to.be.revertedWithCustomError(spinTheWheel, "NicknameNotSet");
    });
  });

  describe("Place Bet", function () {
    it("Should create new room when placing first bet", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") }))
        .to.emit(spinTheWheel, "RoomCreated");
    });

    it("Should emit PlayerJoined event", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") }))
        .to.emit(spinTheWheel, "PlayerJoined");
    });

    it("Should revert with invalid character ID", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(
        spinTheWheel.connect(player1).placeBet(2, 10, { value: ethers.parseEther("0.01") })
      ).to.be.revertedWithCustomError(spinTheWheel, "InvalidCharacterId");
    });

    it("Should revert with invalid room size", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(
        spinTheWheel.connect(player1).placeBet(7, 3, { value: ethers.parseEther("0.01") })
      ).to.be.revertedWithCustomError(spinTheWheel, "InvalidRoomSize");
    });

    it("Should revert with insufficient bet", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(
        spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.005") })
      ).to.be.revertedWithCustomError(spinTheWheel, "InsufficientBet");
    });

    it("Should prevent duplicate joins", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") });
      
      await expect(
        spinTheWheel.connect(player1).placeBet(2, 5, { value: ethers.parseEther("0.01") })
      ).to.be.revertedWithCustomError(spinTheWheel, "AlreadyJoined");
    });

    it("Should use default nickname 'Anonymous' if not set", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") });
      
      const roomId = await spinTheWheel.getCurrentRoomId();
      const players = await spinTheWheel.getCaracterInRoom(roomId);
      
      expect(players[0].nickname).to.equal("Anonymous");
    });
  });

  describe("Room Management", function () {
    it("Should get room info correctly", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") });
      
      const roomId = await spinTheWheel.getCurrentRoomId();
      const roomInfo = await spinTheWheel.getRoomInfo(roomId);
      
      expect(roomInfo.roomSize).to.equal(2);
      expect(roomInfo.currentPlayers).to.equal(1);
      expect(roomInfo.status).to.equal(0); // TO_FULLFILL
    });

    it("Should get characters in room", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.connect(player1).setMyNickName("Player1");
      await spinTheWheel.connect(player1).placeBet(2, 3, { value: ethers.parseEther("0.01") });
      
      const roomId = await spinTheWheel.getCurrentRoomId();
      const players = await spinTheWheel.getCaracterInRoom(roomId);
      
      expect(players.length).to.equal(1);
      expect(players[0].wallet).to.equal(player1.address);
      expect(players[0].character).to.equal(3);
      expect(players[0].nickname).to.equal("Player1");
    });

    it("Should reuse room with same config", async function () {
      const { spinTheWheel, player1, player2 } = await loadFixture(deploySpinTheWheelFixture);
      
      // First player joins
      await spinTheWheel.connect(player1).placeBet(3, 1, { value: ethers.parseEther("0.01") });
      const firstRoomId = await spinTheWheel.getCurrentRoomId();
      
      // Second player should join same room
      await spinTheWheel.connect(player2).placeBet(3, 2, { value: ethers.parseEther("0.01") });
      const secondRoomId = await spinTheWheel.getCurrentRoomId();
      
      expect(firstRoomId).to.equal(secondRoomId);
    });
  });

  describe("Game Flow", function () {
    it("Should start game when room fills (2 players)", async function () {
      const { spinTheWheel, player1, player2 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") });
      
      await expect(spinTheWheel.connect(player2).placeBet(2, 2, { value: ethers.parseEther("0.01") }))
        .to.emit(spinTheWheel, "GameStarted")
        .and.to.emit(spinTheWheel, "RandomnessRequested");
    });

    it("Should complete game and select winner", async function () {
      const { spinTheWheel, vrfCoordinator, player1, player2 } = await loadFixture(deploySpinTheWheelFixture);
      
      // Fill room
      await spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") });
      const tx = await spinTheWheel.connect(player2).placeBet(2, 2, { value: ethers.parseEther("0.01") });
      const receipt = await tx.wait();
      
      // Extract VRF request ID from RandomnessRequested event
      const requestedEvent = receipt!.logs.find(
        (log: any) => log.fragment && log.fragment.name === "RandomnessRequested"
      ) as any;
      const requestId = requestedEvent.args[1];
      
      // Fulfill VRF
      const player1BalanceBefore = await ethers.provider.getBalance(player1.address);
      const player2BalanceBefore = await ethers.provider.getBalance(player2.address);
      
      await expect(vrfCoordinator.fulfillRandomWords(requestId, await spinTheWheel.getAddress()))
        .to.emit(spinTheWheel, "GameCompleted");
      
      const roomId = await spinTheWheel.getCurrentRoomId();
      const roomInfo = await spinTheWheel.getRoomInfo(roomId);
      
      expect(roomInfo.status).to.equal(2); // DONE
      expect(roomInfo.winner).to.not.equal(ethers.ZeroAddress);
      
      // Check winner got paid
      const player1BalanceAfter = await ethers.provider.getBalance(player1.address);
      const player2BalanceAfter = await ethers.provider.getBalance(player2.address);
      
      const player1Diff = player1BalanceAfter - player1BalanceBefore;
      const player2Diff = player2BalanceAfter - player2BalanceBefore;
      
      // One player should have received payout (0.018 ETH = 90% of 0.02)
      expect(player1Diff === 0n || player2Diff === 0n).to.be.true;
      expect(player1Diff > 0n || player2Diff > 0n).to.be.true;
    });

    it("Should accumulate fees correctly", async function () {
      const { spinTheWheel, vrfCoordinator, player1, player2 } = await loadFixture(deploySpinTheWheelFixture);
      
      // Fill room
      await spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") });
      const tx = await spinTheWheel.connect(player2).placeBet(2, 2, { value: ethers.parseEther("0.01") });
      const receipt = await tx.wait();
      
      const requestedEvent = receipt!.logs.find(
        (log: any) => log.fragment && log.fragment.name === "RandomnessRequested"
      ) as any;
      const requestId = requestedEvent.args[1];
      
      await vrfCoordinator.fulfillRandomWords(requestId, await spinTheWheel.getAddress());
      
      const fees = await spinTheWheel.accumulatedFees();
      expect(fees).to.equal(ethers.parseEther("0.002")); // 10% of 0.02
    });
  });

  describe("Owner Functions", function () {
    it("Should allow owner to withdraw fees", async function () {
      const { spinTheWheel, vrfCoordinator, owner, player1, player2 } = await loadFixture(deploySpinTheWheelFixture);
      
      // Play a game to accumulate fees
      await spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") });
      const tx = await spinTheWheel.connect(player2).placeBet(2, 2, { value: ethers.parseEther("0.01") });
      const receipt = await tx.wait();
      
      const requestedEvent = receipt!.logs.find(
        (log: any) => log.fragment && log.fragment.name === "RandomnessRequested"
      ) as any;
      const requestId = requestedEvent.args[1];
      
      await vrfCoordinator.fulfillRandomWords(requestId, await spinTheWheel.getAddress());
      
      const ownerBalanceBefore = await ethers.provider.getBalance(owner.address);
      
      await expect(spinTheWheel.withdrawFees())
        .to.emit(spinTheWheel, "FeeCollected");
      
      const ownerBalanceAfter = await ethers.provider.getBalance(owner.address);
      expect(ownerBalanceAfter).to.be.gt(ownerBalanceBefore);
      
      expect(await spinTheWheel.accumulatedFees()).to.equal(0);
    });

    it("Should revert withdrawal with no fees", async function () {
      const { spinTheWheel } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(spinTheWheel.withdrawFees())
        .to.be.revertedWithCustomError(spinTheWheel, "NoFeesToWithdraw");
    });

    it("Should allow owner to pause/unpause", async function () {
      const { spinTheWheel, player1 } = await loadFixture(deploySpinTheWheelFixture);
      
      await spinTheWheel.pause();
      
      await expect(
        spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") })
      ).to.be.revertedWithCustomError(spinTheWheel, "EnforcedPause");
      
      await spinTheWheel.unpause();
      
      await expect(
        spinTheWheel.connect(player1).placeBet(2, 1, { value: ethers.parseEther("0.01") })
      ).to.not.be.reverted;
    });

    it("Should allow owner to add room config", async function () {
      const { spinTheWheel } = await loadFixture(deploySpinTheWheelFixture);
      
      await expect(spinTheWheel.addRoomConfig(20, ethers.parseEther("0.001")))
        .to.emit(spinTheWheel, "RoomConfigAdded")
        .withArgs(20, ethers.parseEther("0.001"), await ethers.provider.getBlock('latest').then(b => b!.timestamp + 1));
      
      const [sizes, amounts] = await spinTheWheel.getBetOptions();
      expect(sizes[sizes.length - 1]).to.equal(20);
    });
  });
});
