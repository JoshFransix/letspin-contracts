import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { artifacts } from 'hardhat'

async function main() {
  const { abi } = await artifacts.readArtifact('Letspin')
  const dir = path.join(__dirname, '..', 'abi')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'Letspin.json'), `${JSON.stringify(abi, null, 2)}\n`)
  console.log(`Wrote abi/Letspin.json (${abi.length} entries)`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
