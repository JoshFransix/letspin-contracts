import * as fs from 'fs';
import * as path from 'path';

/**
 * Export ABI to frontend
 * Run: npx hardhat run scripts/exportABI.ts
 */

interface ABIItem {
  name?: string;
  type: string;
  stateMutability?: string;
  inputs?: Array<{ type: string; name: string; indexed?: boolean }>;
  outputs?: Array<{ type: string }>;
}

interface SimplifiedABIItem {
  name: string;
  type: string;
  stateMutability?: string;
  inputs: string[];
  outputs?: string[];
}

async function exportABI() {
  console.log('📤 Exporting ABI to frontend...\n');

  const artifactPath = path.join(__dirname, '..', 'artifacts', 'contracts', 'SpinTheWheel.sol', 'SpinTheWheel.json');
  
  if (!fs.existsSync(artifactPath)) {
    console.error('❌ Contract not compiled. Run: npx hardhat compile');
    process.exit(1);
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  
  // Export full ABI
  const frontendConstantsDir = path.join(__dirname, '..', '..', 'wheel-spin-frontend', 'src', 'constants');
  
  if (!fs.existsSync(frontendConstantsDir)) {
    console.warn('⚠️  Frontend constants directory not found. Creating in current directory...');
    fs.mkdirSync(path.join(__dirname, '..', 'abi'), { recursive: true });
    
    fs.writeFileSync(
      path.join(__dirname, '..', 'abi', 'SpinTheWheelABI.json'),
      JSON.stringify(artifact.abi, null, 2)
    );
    console.log('✅ ABI exported to: abi/SpinTheWheelABI.json');
  } else {
    fs.writeFileSync(
      path.join(frontendConstantsDir, 'SpinTheWheelABI.json'),
      JSON.stringify(artifact.abi, null, 2)
    );
    console.log('✅ ABI exported to: wheel-spin-frontend/src/constants/SpinTheWheelABI.json');
  }

  // Also export simplified version for quick reference
  const simplifiedABI: SimplifiedABIItem[] = artifact.abi
    .filter((item: ABIItem) => item.type === 'function' || item.type === 'event')
    .map((item: ABIItem) => {
      if (item.type === 'function') {
        return {
          name: item.name!,
          type: item.type,
          stateMutability: item.stateMutability,
          inputs: item.inputs?.map(i => `${i.type} ${i.name}`) || [],
          outputs: item.outputs?.map(o => o.type) || []
        };
      }
      return {
        name: item.name!,
        type: item.type,
        inputs: item.inputs?.map(i => `${i.indexed ? 'indexed ' : ''}${i.type} ${i.name}`) || []
      };
    });

  console.log('\n📋 Contract Interface Summary:\n');
  console.log('Functions:');
  simplifiedABI.filter(i => i.type === 'function').forEach(fn => {
    console.log(`  ${fn.name}(${fn.inputs.join(', ')}) ${fn.stateMutability === 'view' ? 'view' : ''}`);
  });

  console.log('\nEvents:');
  simplifiedABI.filter(i => i.type === 'event').forEach(evt => {
    console.log(`  ${evt.name}(${evt.inputs.join(', ')})`);
  });

  console.log('\n✨ Done!\n');
}

exportABI()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
