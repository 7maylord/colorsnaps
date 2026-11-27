# ColorSnap Confidential Gaming

ColorSnap is a confidential color-memory game built with Zama FHEVM on Ethereum Sepolia. Players briefly view a randomly generated color pattern, recreate it, and submit an encrypted solution. Patterns and guesses stay encrypted; a proof-verified win/loss result supports on-chain points.

## What is private

- Classic target patterns and submitted solutions are encrypted FHE ciphertexts.
- Only the player can request decryption of their Classic puzzle with a wallet-signed permit. The win/loss boolean becomes public after KMS proof verification so the Arcade can award points.
- Multiplayer challenges share a private target while publishing only a proof-verified win/loss outcome.
- Duels use confidential ERC-7984 stakes; escrow accepts only proof-verified stake amounts before the FHE referee settles the match.

## Ethereum Sepolia deployment

Chain ID: `11155111`

| Contract | Address | Explorer |
| --- | --- | --- |
| ColorSnapGame | `0x09f73868172Fca7c85EfB5b51647f07b21709Ddd` | [Verified](https://sepolia.etherscan.io/address/0x09f73868172Fca7c85EfB5b51647f07b21709Ddd) |
| ColorSnapChallenge | `0x15B206013E0A45313Ef3ab58574E54Aa71eC4A20` | [Verified](https://sepolia.etherscan.io/address/0x15B206013E0A45313Ef3ab58574E54Aa71eC4A20) |
| ColorSnapDaily | `0xA8486339E1E8622aE7C6466f4DB45b97150550d8` | [Verified](https://sepolia.etherscan.io/address/0xA8486339E1E8622aE7C6466f4DB45b97150550d8) |
| ColorSnapArcade | `0x0707958CBf45a0Fee890ebCD4ad72bb2e1eB42A1` | [Explorer](https://sepolia.etherscan.io/address/0x0707958CBf45a0Fee890ebCD4ad72bb2e1eB42A1) |
| ColorSnapArcadeGasless | `0x9fb02778B88c42142fB645510aCE30CFdC3400f5` | [Verified](https://sepolia.etherscan.io/address/0x9fb02778B88c42142fB645510aCE30CFdC3400f5) |
| ColorSnapPlayerRegistry | `0x35165A67155d78F32FC65CdA45614435b606Bf84` | [Explorer](https://sepolia.etherscan.io/address/0x35165A67155d78F32FC65CdA45614435b606Bf84) |
| ColorSnap Test USD (ERC-7984) | `0x62b38bd2B065029D1d45d55Ef78123a7e3C5b224` | [Verified](https://sepolia.etherscan.io/address/0x62b38bd2B065029D1d45d55Ef78123a7e3C5b224) |
| ColorSnapDuelEscrow | `0x12b37749d5D19fF6d77F9792F23c0cBAd7576F35` | [Explorer](https://sepolia.etherscan.io/address/0x12b37749d5D19fF6d77F9792F23c0cBAd7576F35) |
| ColorSnapDuel | `0x0a6B0dE27D7f922E47152EfA098Cb5235CAFE193` | [Explorer](https://sepolia.etherscan.io/address/0x0a6B0dE27D7f922E47152EfA098Cb5235CAFE193) |

The test cUSD token is intentionally public-mint for Sepolia testing only. It has no value and must not be used as a production asset.
The replacement escrow deployment is [transaction `0xf227…671c`](https://sepolia.etherscan.io/tx/0xf227b08bcb2af2458f9d176bd5ff9df7089875fa20c4f9c0d0fee75a55a1671c); the referee deployment is [transaction `0x2ab6…a2f`](https://sepolia.etherscan.io/tx/0x2ab60d6aaa883c6951fcd507098248ace76e087fc6615deed4e09d5f82f1da2f). The player registry was deployed in [transaction `0xa451…33f6`](https://sepolia.etherscan.io/tx/0xa451c84392ce61726e084985db7903693b42baf483d0b4aaa6cd3ff1d29533f6).
The Arcade deployment is [transaction `0x8c77…89b`](https://sepolia.etherscan.io/tx/0x8c77e91c8c07e347317cfb5d9e5c75cb5333c387fdd9d55f5e84b5d2de27989b).
The gasless Arcade deployment is [transaction `0x65d7…3f0e`](https://sepolia.etherscan.io/tx/0x65d7e8ed45a885d24b287dc2881d0e2b78035a0d3c7d7709d260d02fac423f0e). It reads the earlier Arcade for existing points and completed games. Daily claims continue on the earlier Arcade.

## Repository layout

```text
smart-contracts/  Foundry contracts, deployment script, and FHE tests
frontend/         Next.js client with Reown/Wagmi and the Zama FHEVM SDK
scripts/          ABI export tooling
```

## Smart contracts

```bash
cd smart-contracts
forge test --offline --disable-labels
```

The deployment script deploys the full stack—Classic, Challenge, Daily, both Arcades, player registry, test cUSD, Duel Escrow, and Duel referee—and wires the escrow referee in the same broadcast. Set `ARCADE_RELAYER_ADDRESS` before deployment. Duel escrow has a one-hour funding timeout that returns pending deposits if the other player does not fund.

```bash
set -a
source .env
set +a

forge script script/Colorsnap.s.sol:ColorSnapScript \
  --rpc-url "$RPC_URL" \
  --broadcast \
  --ffi \
  --gas-estimate-multiplier 2000
```

The high multiplier is a transaction gas ceiling, not a prepaid allocation: the chain charges only gas actually used. `--ffi` enables the script's optional Etherscan verification command.

To replace only the escrow and referee while reusing the deployed test token:

```bash
DUEL_ONLY=true EXISTING_TEST_TOKEN_ADDRESS=0x62b38bd2B065029D1d45d55Ef78123a7e3C5b224 \
  forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000
```

To deploy only a new player registry without replacing the game contracts:

```bash
PROFILE_ONLY=true forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000 --offline
```

To deploy only a new gasless Arcade against the earlier Arcade:

```bash
ARCADE_ONLY=true EXISTING_ARCADE_ADDRESS=0x0707958CBf45a0Fee890ebCD4ad72bb2e1eB42A1 \
  forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000 --offline
```

## Frontend

```bash
cd frontend
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm build
```

Set `NEXT_PUBLIC_PROJECT_ID` in `.env.local`. The Sepolia addresses are provided in `.env.example` and can be overridden for a deliberate redeployment.
Enable email login and allow the exact local, preview, and production origins in the Reown project settings. The app uses the current browser origin in wallet metadata and disables optional analytics.

All frontend contract integration is centralized in `frontend/src/contracts`:

- `index.ts` exports the canonical typed addresses and ABIs.
- `abis/` contains Foundry-generated ABI artifacts for every deployed contract.
- Components import from `@/contracts`; they do not hardcode contract addresses.

Refresh the ABI artifacts after a contract build or redeployment:

```bash
bash scripts/export-frontend-abis.sh
```

## Confidential game flow

Callsigns are public on the separate registry and can be edited by their wallet owner. The gasless Arcade leaderboard combines its Classic points with earlier Arcade points, including Daily claims, and displays callsigns. Classic wins earn 10 points on proof finalization; Daily wins earn 20 points when claimed after Daily proof finalization. Classic grows from five to six bottles after 10 finalized games, then seven after 30. Reveals last three seconds. Progress on the earlier `ColorSnapGame` deployment does not migrate to the Arcade.

1. Connect an Ethereum Sepolia wallet.
2. Sign one scoped Zama decryption permit. The server verifies it and sponsors the transaction that creates the encrypted target pattern. The permit's transport private key stays in the browser tab.
3. View the private pattern for three seconds, then arrange the colors. The browser encrypts the submission for the dedicated relayer with `@fhevm/sdk`.
4. Sign one short-lived EIP-712 approval for the exact encrypted input, game ID, and nonce. The server sponsors the submission, then sponsors proof finalization. The contract verifies the signature and proof before awarding points.
5. Daily wins are claimed on the earlier Arcade. Earlier submitted Classic games can be finished through the Classic room's recovery action.

The frontend starts at the entrance, routes signed-in players to `/modes`, and offers Classic, Daily, Challenge, and Duel rooms. Challenge and Duel invitations preserve their IDs through sign-in. Duel deposits use encrypted ERC-7984 transfers and remain disabled if the selected escrow does not expose timeout recovery.

## Development notes

- This project targets Zama FHEVM on Ethereum Sepolia; old multi-network game deployments are intentionally not part of the current product direction.
- Keep `ARCADE_RELAYER_PRIVATE_KEY` only in the server-side `frontend/.env` or hosting secret store; never expose it with `NEXT_PUBLIC_`. The dedicated relayer address is `0xE43d8731C51e494f1777Ab1dc99b6A799078456A`, funded with 0.01 Sepolia ETH in [transaction `0x2e2b…c369`](https://sepolia.etherscan.io/tx/0x2e2ba1cdb43adec784bb2893591a14d7c628cacc643e8ad2a71c6804fc92c369). Monitor and top up this address to keep Classic gasless.
- Daily, Challenge, Duel, and callsign transactions still use the connected wallet's Sepolia ETH. The test cUSD is for confidential duel-flow testing only.
