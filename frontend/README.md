# ColorSnap frontend

**This project is not audited, endorsed or operated by Zama. Use at your own risk.**

ColorSnap is a confidential color memory game on Ethereum Sepolia. Select **Play game**, choose wallet or email in Reown AppKit, choose a mode, and play with Zama FHEVM.

After sign-in, choose a callsign on the mode screen. Saving it signs a Sepolia transaction to the public player registry; the same name appears on the Arcade leaderboard across devices. Games and results remain keyed by wallet address. Each mode opens a short field guide on first visit, and its **How to play** button reopens the guide.

The entrance and game rooms use decorative bouncing stars and button glints. Reduced-motion settings stop these animations while preserving all controls.

## Run locally

```bash
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

Set `NEXT_PUBLIC_PROJECT_ID` in `.env.local`. In the Reown dashboard, enable email login and allow the exact origins you use: `http://localhost:3000`, `http://localhost:3002`, your preview URL, and production URL. A browser extension can also reject an origin independently of Reown; test in a clean browser profile if that happens.

The Sepolia addresses are in `.env.example` and `src/contracts/index.ts`. `src/contracts/abis/` contains the exported Foundry ABIs. From the repository root, run `bash scripts/export-frontend-abis.sh` after a contract build.

## Modes

- **Classic:** Gas sponsored puzzle creation, submission, and result finalization when the relayer is available, with a wallet-paid fallback. Sponsored creation uses one scoped Zama permit signature; sponsored submission uses one short-lived EIP-712 signature. The private reveal lasts three seconds. Each verified win earns 10 points. Puzzles grow from five to six bottles after 10 finalized games and seven after 30. The active game ID and pending transaction hash are scoped to the chain, contract, and account for refresh recovery.
- **Daily:** One shared puzzle per UTC day. The contract enforces one submission; a KMS proof makes only win/loss public. Verified wins can claim 20 Arcade points once.
- **Leaderboard:** The Arcade ranks wallets by on-chain points and reads wallet-owned callsigns from the player registry. Classic and Daily wins contribute to the same board. Every room links to it.
- **Challenge:** Create or join with an invite ID. The five-minute contract deadline begins when the second player joins. Each result needs a public proof before resolution.
- **Duel:** The room has a visible test cUSD faucet before duel creation. It publicly mints two stake amounts to the connected wallet; Sepolia ETH is needed for gas. Each confidential deposit and game result needs a proof. The frontend checks for timeout recovery before enabling deposits.

The current Sepolia contracts use scalar-encoded Zama KMS proofs. Challenge and Duel rooms read each player's submitted and verified state after a reload, so a completed proof is not offered for signing twice. RPC reads after confirmed transactions retry briefly while Sepolia nodes catch up. The deployed addresses in `.env.example` are the same defaults exported by `src/contracts/index.ts`.

The live Sepolia runner in `scripts/live-sepolia-play.mjs` uses `PRIVATE_KEY`, `PK_2`, and `RPC_URL` from `smart-contracts/.env`. It signs locally, sends real transactions, and consumes Sepolia gas. Run `classic N`, `daily`, `challenge N`, or `duel N` to exercise the corresponding SDK and contract flow; `balances` reads the leaderboard and private test cUSD balances. The `audit` command checks the November 27, 2026 campaign: Maylord and Olumide each have five Classic wins, a claimed Daily win, 70 points, and 12,000,000 cUSD base units; Challenges 1–6 are resolved and Duels 1–6 are settled.

```bash
cd frontend
set -a
source ../smart-contracts/.env
set +a
env -u NODE_OPTIONS -u NODE_EXTRA_CA_CERTS -u NODE_USE_SYSTEM_CA node scripts/live-sepolia-play.mjs audit
```

Every game room keeps its bottle board sealed until the current wallet decrypts that match's pattern from its contract. The color workbench and bottle legend appear only after that reveal, and a different wallet or match ID starts sealed again.

Classic uses the sponsor when its key and gas are available. If sponsorship is unavailable, the same Arcade lets the connected wallet pay Sepolia gas for creation, encrypted submission, result finalization, and recovery. The Classic room shows which gas path is active. Set `ARCADE_RELAYER_PRIVATE_KEY` as a server-only environment secret to enable sponsorship; for this deployment it is the same key as `smart-contracts/.env` `PRIVATE_KEY` and must derive to `0xAD6433f3a49eb065e6470F231a3dc3Dee26F0f9d`. Set server-only `SEPOLIA_RPC_URL` to the deployment RPC for timely reads, and run `pnpm check:deployment` before release. Daily, Challenge, Duel, and callsign transactions require player gas. Test cUSD has no real value.

## Build

```bash
pnpm build
```

The build uses webpack because Turbopack's CSS worker cannot open a local port in some restricted development environments.

The FHE client configures and initializes the browser runtime before Classic requests a sponsored creation transaction. If a previous attempt created a puzzle before private reveal failed, the Classic screen resumes the latest game for that address on refresh. A submitted game on the current Arcade can be settled from the Classic room.

Private-decryption permits use the SDK-required whole-day duration. Action progress, errors, and success messages appear as Sonner toasts with a copy icon; game phases and controls remain visible in each room.
