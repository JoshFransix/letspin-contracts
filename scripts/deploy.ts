import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ethers, network } from 'hardhat'

const SEPOLIA = {
  coordinator: '0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B',
  keyHash: '0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae',
  subscriptionId: '93492659129385350335680168000037202617816353408584723886983388386012251412632',
  callbackGasLimit: 200_000,
}

async function main() {
  if (network.name !== 'sepolia') throw new Error(`Refusing to deploy to ${network.name}; the test suite covers local networks`)

  const [deployer] = await ethers.getSigners()
  if (!deployer) throw new Error('No deployer key. Run: npx hardhat vars set DEPLOYER_PRIVATE_KEY')
  const balance = await ethers.provider.getBalance(deployer)
  console.log(`Deploying Letspin from ${deployer.address} (${ethers.formatEther(balance)} ETH)`)

  const game = await ethers.deployContract('Letspin', [SEPOLIA.coordinator, SEPOLIA.subscriptionId, SEPOLIA.keyHash, SEPOLIA.callbackGasLimit])
  const receipt = await game.deploymentTransaction()!.wait()
  const address = await game.getAddress()

  const deployment = {
    contract: 'Letspin',
    address,
    deployer: deployer.address,
    blockNumber: receipt!.blockNumber,
    transactionHash: receipt!.hash,
    vrf: SEPOLIA,
    deployedAt: new Date().toISOString(),
  }
  const dir = path.join(__dirname, '..', 'deployments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'sepolia.json'), `${JSON.stringify(deployment, null, 2)}\n`)

  console.log(`Letspin deployed at ${address} in block ${receipt!.blockNumber}`)
  console.log('Add it as a consumer on the VRF subscription before anyone fills a room.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
