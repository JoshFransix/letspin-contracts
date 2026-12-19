import { vars, type HardhatUserConfig } from 'hardhat/config'
import '@nomicfoundation/hardhat-toolbox'

// Secrets are Hardhat config variables (`npx hardhat vars set NAME`), stored in the user profile rather than the repo.
const accounts = vars.has('DEPLOYER_PRIVATE_KEY') ? [vars.get('DEPLOYER_PRIVATE_KEY')] : []

const config: HardhatUserConfig = {
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
    },
  },
  networks: {
    sepolia: {
      url: vars.get('SEPOLIA_RPC_URL', 'https://ethereum-sepolia-rpc.publicnode.com'),
      accounts,
      chainId: 11155111,
    },
  },
  etherscan: {
    apiKey: vars.get('ETHERSCAN_API_KEY', ''),
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === 'true',
  },
}

export default config
