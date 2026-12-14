# ColorSnap contracts

Solidity contracts for ColorSnap, a confidential color-memory game built with Zama FHEVM on Ethereum Sepolia. Patterns, guesses and Duel stakes are stored as FHE ciphertexts; only proof-verified win/loss results become public.

Deployed addresses, transaction evidence and the full deployment guide are in the [root README](../README.md).

## Contracts

| Contract | Role |
| --- | --- |
| `ColorSnapGame` | Classic game: encrypted random pattern, encrypted guess, FHE comparison. |
| `ColorSnapArcade` | Classic puzzles that grow from 5 to 7 bottles, plus verified Classic (10) and Daily (20) points and the leaderboard. |
| `ColorSnapArcadeGasless` | The Arcade with a sponsor relayer, so a wallet with no ETH can play Classic. It carries over points from `ColorSnapArcade`. |
| `ColorSnapDaily` | One shared encrypted puzzle per UTC day, one submission per wallet. |
| `ColorSnapChallenge` | Two players race on the same private pattern; the earliest correct submission wins once verified. |
| `ColorSnapDuel` | FHE referee for staked duels; settles the escrow from verified results. |
| `ColorSnapDuelEscrow` | Holds confidential ERC-7984 stakes; only the referee can settle, and a funding timeout refunds. |
| `ERC7984Mock` (OpenZeppelin, deployed by the script) | Public-mint confidential test cUSD for duels. It has no value. |
| `ColorSnapPlayerRegistry` | Public callsigns keyed by wallet. |
| `FhevmSmoke` | Test fixture that checks the local FHEVM toolchain. Not deployed. |

## How the FHE flow works

1. **Randomness:** each pattern is built on-chain from `FHE.randEbool` or `FHE.randEuint64`, so nobody, including the deployer, knows it in advance.
2. **Access control:** `FHE.allow` grants decryption only to the player, or to both players in multiplayer modes. Players decrypt their pattern with a wallet-signed user-decryption request.
3. **Private comparison:** the encrypted guess (`FHE.fromExternal`) is compared with the pattern using `FHE.eq` and `FHE.and`. Neither value is decrypted.
4. **Verified result:** only the encrypted win/loss boolean is marked publicly decryptable. Points or settlement apply only after `FHE.checkSignatures` verifies the KMS decryption proof.

## Build and test

Dependencies are managed with Soldeer and are not committed.

```bash
forge soldeer install
forge build
forge test
```

The suite runs FHE operations locally through `forge-fhevm`, including KMS proof checks, replay protection, sponsor signatures, Duel settlement and timeouts.

## Deploy

```bash
set -a; source .env; set +a
forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000
```

See the [root README](../README.md#smart-contracts) for partial redeployments and the frontend wiring.

This project is not audited, endorsed or operated by Zama. Use at your own risk.
