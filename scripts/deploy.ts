import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Deployment script for SpinTheWheel contract
 * 
 * Before running:
 * 1. Create a Chainlink VRF v2.5 subscription at https://vrf.chain.link/
 * 2. Fund the subscription with LINK tokens
 * 3. Set environment variables in .env file
 * 4. Run: npx hardhat run scripts/deploy.ts --network sepolia
 */

interface VRFConfig {
  coordinator: string;
  keyHash: string;
  subscriptionId: string;
}

interface DeploymentInfo {
  network: string;
  contractAddress: string;
  deployer: string;
  vrfCoordinator: string;
  vrfKeyHash: string;
  vrfSubscriptionId: string;
  deployedAt: string;
  blockNumber: number;
}

async function main() {
  console.log("🎡 Deploying SpinTheWheel Contract...\n");

  // Get network
  const network = await ethers.provider.getNetwork();
  const networkName = network.name === "unknown" ? "localhost" : network.name;
  console.log(`Network: ${networkName}`);

  // VRF Configuration for Sepolia
  const VRF_CONFIG: Record<string, VRFConfig> = {
    sepolia: {
      coordinator: process.env.VRF_COORDINATOR_SEPOLIA || "0x8103B0A8A00be2DDC778e6e7eaa21791Cd364625",
      keyHash: process.env.VRF_KEY_HASH_SEPOLIA || "0x474e34a077df58807dbe9c96d3c009b23b3c6d0cce433e59bbf5b34f823bc56c",
      subscriptionId: process.env.VRF_SUBSCRIPTION_ID || "0",
    },
    localhost: {
      // For local testing, you'll need to deploy a mock VRF coordinator
      coordinator: "0x0000000000000000000000000000000000000000",
      keyHash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      subscriptionId: "1",
    },
  };

  const config = VRF_CONFIG[networkName] || VRF_CONFIG.sepolia;

  console.log("VRF Configuration:");
  console.log(`  Coordinator: ${config.coordinator}`);
  console.log(`  Key Hash: ${config.keyHash}`);
  console.log(`  Subscription ID: ${config.subscriptionId}\n`);

  if (config.subscriptionId === "0" && networkName === "sepolia") {
    console.error("❌ Error: VRF_SUBSCRIPTION_ID not set in .env file");
    console.error("Please create a VRF subscription and set the ID in .env");
    process.exit(1);
  }

  // Get deployer
  const [deployer] = await ethers.getSigners();
  console.log(`Deploying from: ${deployer.address}`);

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Account balance: ${ethers.formatEther(balance)} ETH\n`);

  // Deploy contract
  console.log("📝 Deploying SpinTheWheel contract...");
  
  const SpinTheWheel = await ethers.getContractFactory("SpinTheWheel");
  const spinTheWheel = await SpinTheWheel.deploy(
    config.coordinator,
    config.subscriptionId,
    config.keyHash
  );

  await spinTheWheel.waitForDeployment();
  const contractAddress = await spinTheWheel.getAddress();

  console.log(`✅ SpinTheWheel deployed to: ${contractAddress}\n`);

  // Display contract info
  console.log("📊 Contract Information:");
  console.log(`  Network: ${networkName}`);
  console.log(`  Address: ${contractAddress}`);
  console.log(`  Deployer: ${deployer.address}`);
  console.log(`  Fee Percentage: 10%`);
  
  // Get room configurations
  const [sizes, amounts] = await spinTheWheel.getBetOptions();
  console.log("\n🎮 Room Configurations:");
  for (let i = 0; i < sizes.length; i++) {
    console.log(`  ${sizes[i]}-player room: ${ethers.formatEther(amounts[i])} ETH`);
  }

  // Important next steps
  console.log("\n⚠️  IMPORTANT NEXT STEPS:");
  console.log("1. Add this contract as a consumer to your VRF subscription:");
  console.log(`   https://vrf.chain.link/sepolia/${config.subscriptionId}`);
  console.log(`   Consumer Address: ${contractAddress}`);
  console.log("\n2. Verify contract on Etherscan (if on testnet/mainnet):");
  console.log(`   npx hardhat verify --network ${networkName} ${contractAddress} "${config.coordinator}" "${config.subscriptionId}" "${config.keyHash}"`);
  console.log("\n3. Update your frontend with the new contract address");
  console.log("\n4. Test the contract:");
  console.log(`   - Place a bet: spinTheWheel.placeBet(2, 0, { value: ethers.parseEther("0.01") })`);
  
  // Save deployment info
  const deploymentInfo: DeploymentInfo = {
    network: networkName,
    contractAddress: contractAddress,
    deployer: deployer.address,
    vrfCoordinator: config.coordinator,
    vrfKeyHash: config.keyHash,
    vrfSubscriptionId: config.subscriptionId,
    deployedAt: new Date().toISOString(),
    blockNumber: await ethers.provider.getBlockNumber(),
  };
  
  // Create deployments directory if it doesn't exist
  const deploymentsDir = path.join(__dirname, "..", "deployments");
  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir);
  }

  // Save deployment info
  fs.writeFileSync(
    path.join(deploymentsDir, `${networkName}.json`),
    JSON.stringify(deploymentInfo, null, 2)
  );

  console.log(`\n💾 Deployment info saved to: deployments/${networkName}.json`);

  // Export ABI to frontend
  const artifactPath = path.join(__dirname, "..", "artifacts", "contracts", "SpinTheWheel.sol", "SpinTheWheel.json");
  if (fs.existsSync(artifactPath)) {
    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
    const frontendConstantsDir = path.join(__dirname, "..", "..", "wheel-spin-frontend", "src", "constants");
    
    if (fs.existsSync(frontendConstantsDir)) {
      fs.writeFileSync(
        path.join(frontendConstantsDir, "SpinTheWheelABI.json"),
        JSON.stringify(artifact.abi, null, 2)
      );
      console.log(`✅ ABI exported to: wheel-spin-frontend/src/constants/SpinTheWheelABI.json`);
    }
  }

  console.log("\n🎉 Deployment complete!\n");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
