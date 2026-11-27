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
| ColorSnapChallenge | `0xFD225C367B203a9f87fEB56658C817E00055A663` | [Explorer](https://sepolia.etherscan.io/address/0xFD225C367B203a9f87fEB56658C817E00055A663) |
| ColorSnapDaily | `0xeA016D894Fa0C0a5C92d96F33D404d62d2856854` | [Explorer](https://sepolia.etherscan.io/address/0xeA016D894Fa0C0a5C92d96F33D404d62d2856854) |
| ColorSnapArcade | `0x0707958CBf45a0Fee890ebCD4ad72bb2e1eB42A1` | [Explorer](https://sepolia.etherscan.io/address/0x0707958CBf45a0Fee890ebCD4ad72bb2e1eB42A1) |
| ColorSnapArcadeGasless | `0x646b2C4a49bf5174f6147Db552320b7d8Dcae1b2` | [Verified](https://sepolia.etherscan.io/address/0x646b2C4a49bf5174f6147Db552320b7d8Dcae1b2) |
| ColorSnapPlayerRegistry | `0x35165A67155d78F32FC65CdA45614435b606Bf84` | [Explorer](https://sepolia.etherscan.io/address/0x35165A67155d78F32FC65CdA45614435b606Bf84) |
| ColorSnap Test USD (ERC-7984) | `0x62b38bd2B065029D1d45d55Ef78123a7e3C5b224` | [Verified](https://sepolia.etherscan.io/address/0x62b38bd2B065029D1d45d55Ef78123a7e3C5b224) |
| ColorSnapDuelEscrow | `0x19e13441937c23F7546F1d9DC2A8C8A6ec3Caa12` | [Explorer](https://sepolia.etherscan.io/address/0x19e13441937c23F7546F1d9DC2A8C8A6ec3Caa12) |
| ColorSnapDuel | `0x6e81fb579de100A4B4a4B68B4d5867eed91833b4` | [Explorer](https://sepolia.etherscan.io/address/0x6e81fb579de100A4B4a4B68B4d5867eed91833b4) |

The test cUSD token is intentionally public-mint for Sepolia testing only. It has no value and must not be used as a production asset.
The player registry was deployed in [transaction `0xa451…33f6`](https://sepolia.etherscan.io/tx/0xa451c84392ce61726e084985db7903693b42baf483d0b4aaa6cd3ff1d29533f6). The new Arcade reads the earlier Arcade for existing Classic points and can settle older submitted results through the recovery action. New Daily claims accrue on the new Arcade. The current match deployment has [Challenge](https://sepolia.etherscan.io/tx/0x4175153e9fce38f784c33098902a2e7178c955c21ad4aa56e2ec07ae212c6770), [Escrow](https://sepolia.etherscan.io/tx/0xd80dcd10cd7997e874616486119923ae60909758e6e3e9ab763d37bcc220a2ce), and [Duel](https://sepolia.etherscan.io/tx/0xd85feb0feda033b912ca3cf215b5e3b44e488b8dc53d6a084f614f56266e7030) receipts.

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
  EXISTING_DAILY_ADDRESS=0xeA016D894Fa0C0a5C92d96F33D404d62d2856854 \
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

Callsigns are public on the separate registry and can be edited by their wallet owner. The gasless Arcade leaderboard combines current Classic and Daily points with earlier Arcade points and displays callsigns. Classic wins earn 10 points on proof finalization; Daily wins earn 20 points when claimed after Daily proof finalization. Classic grows from five to six bottles after 10 finalized games, then seven after 30. Reveals last three seconds. Progress on the earlier `ColorSnapGame` deployment does not migrate to the Arcade.

1. Connect an Ethereum Sepolia wallet.
2. Sign one scoped Zama decryption permit. The server verifies it and sponsors the transaction that creates the encrypted target pattern. The permit's transport private key stays in the browser tab.
3. View the private pattern for three seconds, then arrange the colors. The browser encrypts the submission for the dedicated relayer with `@fhevm/sdk`.
4. With a funded sponsor, sign one short-lived EIP-712 approval for the exact encrypted input, game ID, and nonce. The server sponsors submission and proof finalization. If sponsorship is unavailable, the connected wallet pays Sepolia gas for creation, submission, and finalization on the same Arcade contract. The contract verifies each proof before awarding points.
5. Daily wins are claimed on the current gasless Arcade. Earlier submitted Classic games can be finished through the Classic room's recovery action.

The frontend starts at the entrance, routes signed-in players to `/modes`, and offers Classic, Daily, Challenge, and Duel rooms. Challenge and Duel invitations preserve their IDs through sign-in. Duel deposits use encrypted ERC-7984 transfers and remain disabled if the selected escrow does not expose timeout recovery.

Live Sepolia smoke checks completed sponsored and [player-paid Classic wins](https://sepolia.etherscan.io/tx/0x75f2a0c876015090a82e0b895ede0c07374c6a5d0357b7662c0dd0cbdd391761), Daily wins, a two-player [Challenge resolution](https://sepolia.etherscan.io/tx/0x8d16b5456f93b13e65655ddc6d5f0819ff63e7a01f83446ed1d2e7d2106ca4e5), and a two-player [Duel settlement](https://sepolia.etherscan.io/tx/0x4090dfc1d20901b5867555379d71b7933ed10447a01582c34e2e5970fb7b1579). The Duel check included public test cUSD minting, confidential deposits, proof verification for each deposit and game result, and settlement.

## Development notes

- This project targets Zama FHEVM on Ethereum Sepolia; old multi-network game deployments are intentionally not part of the current product direction.
- Keep `ARCADE_RELAYER_PRIVATE_KEY` only in the server-side `frontend/.env` or hosting secret store; never expose it with `NEXT_PUBLIC_`. The key must derive to the deployed Arcade's dedicated relayer address `0xE43d8731C51e494f1777Ab1dc99b6A799078456A`, funded with 0.01 Sepolia ETH in [transaction `0x2e2b…c369`](https://sepolia.etherscan.io/tx/0x2e2ba1cdb43adec784bb2893591a14d7c628cacc643e8ad2a71c6804fc92c369). The deployment owner's `PRIVATE_KEY` is a different key and cannot sponsor this contract. Monitor and top up the relayer address to keep Classic gasless.
- Daily, Challenge, Duel, and callsign transactions still use the connected wallet's Sepolia ETH. The test cUSD is for confidential duel-flow testing only.
