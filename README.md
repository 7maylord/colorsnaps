# ColorSnap Confidential Gaming

**This project is not audited, endorsed or operated by Zama. Use at your own risk.**

ColorSnap is a confidential color-memory game built with Zama FHEVM on Ethereum Sepolia. Players briefly view a randomly generated color pattern, recreate it, and submit an encrypted solution. Patterns and guesses stay encrypted; a proof-verified win/loss result supports on-chain points.

Before the one-time program submission, review the [submission checklist](SUBMISSION_CHECKLIST.md).

## What is private

- Classic target patterns and submitted solutions are encrypted FHE ciphertexts.
- Only the player can request decryption of their Classic puzzle with a wallet-signed permit. The win/loss boolean becomes public after KMS proof verification so the Arcade can award points.
- Multiplayer challenges share a private target while publishing only a proof-verified win/loss outcome.
- Duels use confidential ERC-7984 stakes; escrow accepts only proof-verified stake amounts before the FHE referee settles the match.

The hidden pattern is essential to the game: if it were public on-chain, players could read the answer before opening a room. The contract creates each pattern with FHE randomness and grants decryption only to the participating wallet or wallets. The frontend shows the private pattern for three seconds. Submitted arrangements stay encrypted; the contracts publish only proof-verified results and the resulting scores or winner.

## Fairness and limits

- Classic uses encrypted random swaps; Daily, Challenge, and Duel sort encrypted random priorities to form their patterns. Players can inspect this construction in the verified Sepolia source and decrypt the pattern they are entitled to see.
- Each submitted answer is compared with FHE. A public win/loss value affects points or settlement only after the contract checks the KMS decryption proof. Duel escrow verifies each encrypted stake amount before starting the referee.
- A player who is allowed to decrypt a pattern can save or automate their own answer. The three-second reveal is a play rule in the UI, not a cryptographic anti-bot guarantee. Outsiders and other players cannot read a Classic pattern before permission is granted.

## Ethereum Sepolia deployment

Chain ID: `11155111`

| Contract | Address | Explorer |
| --- | --- | --- |
| ColorSnapGame | `0xe1C59a34eFc3C75c9FcccBF118d1CbC2aaF89d91` | [Verified](https://sepolia.etherscan.io/address/0xe1C59a34eFc3C75c9FcccBF118d1CbC2aaF89d91#code) |
| ColorSnapChallenge | `0x8d87FA9088a001C17F348f59DF2eFAFcaCB794c5` | [Verified](https://sepolia.etherscan.io/address/0x8d87FA9088a001C17F348f59DF2eFAFcaCB794c5#code) |
| ColorSnapDaily | `0x70f8dEaf56D643298eA8E283a417817AEB3447da` | [Verified](https://sepolia.etherscan.io/address/0x70f8dEaf56D643298eA8E283a417817AEB3447da#code) |
| ColorSnapArcade | `0x9dAc2630835A736F0307C5ABAbbc352B24d5Aa8c` | [Verified](https://sepolia.etherscan.io/address/0x9dAc2630835A736F0307C5ABAbbc352B24d5Aa8c#code) |
| ColorSnapArcadeGasless | `0x1A6abB9998c62DA7428891CedEdf2a31798Ffe30` | [Verified](https://sepolia.etherscan.io/address/0x1A6abB9998c62DA7428891CedEdf2a31798Ffe30#code) |
| ColorSnapPlayerRegistry | `0x975A7CF9d23633476c8747aC70947224d16C561A` | [Verified](https://sepolia.etherscan.io/address/0x975A7CF9d23633476c8747aC70947224d16C561A#code) |
| ColorSnap Test USD (ERC-7984) | `0xD5B6b20C6A8c04396C5901cbAf95E1431a278bA4` | [Verified](https://sepolia.etherscan.io/address/0xD5B6b20C6A8c04396C5901cbAf95E1431a278bA4#code) |
| ColorSnapDuelEscrow | `0x72153A66Bab62A55F8fFc8982B1f4Cc42c58aAda` | [Verified](https://sepolia.etherscan.io/address/0x72153A66Bab62A55F8fFc8982B1f4Cc42c58aAda#code) |
| ColorSnapDuel | `0xc633A44B1c0C1B08c377d3406d36f1e16c9d4745` | [Verified](https://sepolia.etherscan.io/address/0xc633A44B1c0C1B08c377d3406d36f1e16c9d4745#code) |

The test cUSD token is intentionally public-mint for Sepolia testing only. It has no value and must not be used as a production asset.
All nine contracts were freshly deployed together on Sepolia in November 2026. The gasless Arcade points to the Arcade and Daily contracts above; the escrow holds the test token address and points to the Duel referee. Earlier deployments, games, callsigns, and scores are not migrated to this stack.

## Repository layout

```text
smart-contracts/  Foundry contracts, deployment script, and FHE tests
frontend/         Next.js client with Reown/Wagmi and the Zama FHEVM SDK
scripts/          ABI export tooling
```

## Smart contracts

```bash
cd smart-contracts
forge soldeer install   # dependencies are not committed
forge test --offline --disable-labels
```

The suite has 62 tests across 12 files. Contract roles and the FHE flow are summarized in [smart-contracts/README.md](smart-contracts/README.md).

The deployment script deploys the full stack—Classic, Challenge, Daily, both Arcades, player registry, test cUSD, Duel Escrow, and Duel referee—and wires the escrow referee in the same broadcast. It derives both the Arcade sponsor and escrow owner from `PRIVATE_KEY`; `ARCADE_RELAYER_ADDRESS` is not needed. Duel escrow has a one-hour funding timeout that returns pending deposits if the other player does not fund.

```bash
set -a
source .env
set +a

forge script script/Colorsnap.s.sol:ColorSnapScript \
  --rpc-url "$RPC_URL" \
  --broadcast \
  --slow \
  --gas-estimate-multiplier 1000
```

The high multiplier is a transaction gas ceiling, not a prepaid allocation: the chain charges only gas actually used. Contract verification is separate from deployment.

To replace only the escrow and referee while reusing the deployed test token:

```bash
DUEL_ONLY=true EXISTING_TEST_TOKEN_ADDRESS=0xD5B6b20C6A8c04396C5901cbAf95E1431a278bA4 \
  forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000
```

To deploy only a new player registry without replacing the game contracts:

```bash
PROFILE_ONLY=true forge script script/Colorsnap.s.sol:ColorSnapScript --rpc-url "$RPC_URL" --broadcast --slow --gas-estimate-multiplier 1000 --offline
```

To deploy only a new gasless Arcade against the earlier Arcade:

```bash
ARCADE_ONLY=true EXISTING_ARCADE_ADDRESS=0x9dAc2630835A736F0307C5ABAbbc352B24d5Aa8c \
  EXISTING_DAILY_ADDRESS=0x70f8dEaf56D643298eA8E283a417817AEB3447da \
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

Callsigns are public on the separate registry and can be edited by their wallet owner. The gasless Arcade leaderboard combines Classic and Daily points and displays callsigns. Classic wins earn 10 points on proof finalization; Daily wins earn 20 points when claimed after Daily proof finalization. Classic grows from five to six bottles after 10 finalized games, then seven after 30. Reveals last three seconds.

1. Connect an Ethereum Sepolia wallet.
2. Sign one scoped Zama decryption permit. The server verifies it and sponsors the transaction that creates the encrypted target pattern. The permit's transport private key stays in the browser tab.
3. View the private pattern for three seconds, then arrange the colors. The browser encrypts the submission for the configured sponsor with `@fhevm/sdk`.
4. With a funded sponsor, sign one short-lived EIP-712 approval for the exact encrypted input, game ID, and nonce. The server sponsors submission and proof finalization. If sponsorship is unavailable, the connected wallet pays Sepolia gas for creation, submission, and finalization on the same Arcade contract. The contract verifies each proof before awarding points.
5. Daily wins are claimed on the gasless Arcade. Submitted Classic games can be finished through the Classic room's recovery action.

The frontend starts at the entrance, routes signed-in players to `/modes`, and offers Classic, Daily, Challenge, and Duel rooms. Challenge and Duel invitations preserve their IDs through sign-in. Duel deposits use encrypted ERC-7984 transfers and remain disabled if the selected escrow does not expose timeout recovery.

On this deployment, a fresh wallet with zero Sepolia ETH completed a sponsored Classic game: [creation](https://sepolia.etherscan.io/tx/0x7c8831d023f5485d6d32d46f9b5bb40488eede43b681c33e90eb6e255200d48a), [encrypted submission](https://sepolia.etherscan.io/tx/0xe6afe59531fef7523f7bc59cbf74be9852c10e59544e6d9e28a1415a982ec0e7), and [proof finalization](https://sepolia.etherscan.io/tx/0xadecb922e33265d5869b053609b352d965137db5018d34ca200caf52747432fb). The result awarded 10 points while the player wallet remained at zero ETH.

Two additional wallets registered the on-chain callsigns [Maylord](https://sepolia.etherscan.io/tx/0x5156a6135e536b0808485952e9bd682efff36374e3ea2d8741a1244d3f43e919) and [Olumide](https://sepolia.etherscan.io/tx/0xb3fcbf057cd6a69f709a513f66771486faf194ff8df32e55815b31547607475c). Each completed five proof-verified Classic wins and claimed a Daily win ([Maylord](https://sepolia.etherscan.io/tx/0xba3a6c028fa8a0588ada74fa1bb7875f749dc9ee871df64a800f06e9d7ac967d), [Olumide](https://sepolia.etherscan.io/tx/0xe879ebbb0f6443a63981c37763d65460edb0edf953312d776c6ab88e28757478)), reaching 70 Arcade points. They completed six two-player Challenges, alternating the winner, with the [sixth resolution](https://sepolia.etherscan.io/tx/0x991fc69081095ad35d8994aba9794e1bc24bc87b91db846aba71d3eb49704be1) on chain. They also minted public test cUSD and settled six Duels with encrypted deposits and proof-verified results; the [sixth settlement](https://sepolia.etherscan.io/tx/0x596215e86bb3fb19d427e2084874178acb3eb1047f6bc4fe3607684852a609c7) paid the expected winner. Private balance decryption confirmed each Duel payout. These live checks used the SDK and locally signed test wallets; browser wallet and email flows still need manual checks.

## Development notes

- This project targets Zama FHEVM on Ethereum Sepolia; old multi-network game deployments are intentionally not part of the current product direction.
- Keep `ARCADE_RELAYER_PRIVATE_KEY` only in the server-side `frontend/.env` or hosting secret store; never expose it with `NEXT_PUBLIC_`. For this deployment it is the same private key as `smart-contracts/.env` `PRIVATE_KEY` and must derive to `0xAD6433f3a49eb065e6470F231a3dc3Dee26F0f9d`. Set `SEPOLIA_RPC_URL` on the server to the same dependable RPC used for deployment. Monitor and top up this address to keep Classic gasless. Run `cd frontend && pnpm check:deployment` to check all nine addresses, owner and sponsor roles, contract links, and sponsor balance.
- Daily, Challenge, Duel, and callsign transactions still use the connected wallet's Sepolia ETH. The test cUSD is for confidential duel-flow testing only.
