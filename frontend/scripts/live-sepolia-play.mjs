import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, decodeEventLog, encodeAbiParameters,
  http, parseAbiParameters,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { sepolia as fheSepolia } from "@fhevm/sdk/chains";
import { createFhevmClient, initFhevmRuntime, setFhevmRuntimeConfig } from "@fhevm/sdk/viem";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(readFileSync(resolve(root, ".env.example"), "utf8")
  .split(/\r?\n/).filter(line => /^NEXT_PUBLIC_COLOR_SNAP_[A-Z_]+_ADDRESS=/.test(line))
  .map(line => line.split("=")));
const addresses = Object.fromEntries([
  ["classic", "GASLESS_ARCADE"], ["daily", "DAILY"], ["challenge", "CHALLENGE"],
  ["escrow", "DUEL_ESCROW"], ["duel", "DUEL"], ["token", "TEST_TOKEN"],
  ["registry", "PLAYER_REGISTRY"],
].map(([key, suffix]) => [key, env[`NEXT_PUBLIC_COLOR_SNAP_${suffix}_ADDRESS`]]));
const abis = Object.fromEntries([
  ["classic", "ColorSnapArcadeGasless"], ["daily", "ColorSnapDaily"],
  ["challenge", "ColorSnapChallenge"], ["escrow", "ColorSnapDuelEscrow"],
  ["duel", "ColorSnapDuel"], ["token", "ERC7984Mock"],
  ["registry", "ColorSnapPlayerRegistry"],
].map(([key, file]) => [key, JSON.parse(readFileSync(resolve(root, `src/contracts/abis/${file}.json`), "utf8"))]));
const rpc = process.env.RPC_URL;
if (!rpc || !process.env.PRIVATE_KEY || !process.env.PK_2) throw Error("Set RPC_URL, PRIVATE_KEY, and PK_2 from smart-contracts/.env.");
const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc) });
const players = [
  ["Maylord", process.env.PRIVATE_KEY], ["Olumide", process.env.PK_2],
].map(([name, key]) => {
  const account = privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
  return { name, account, wallet: createWalletClient({ chain: sepolia, account, transport: http(rpc) }) };
});
if (players[0].account.address.toLowerCase() === players[1].account.address.toLowerCase()) throw Error("PRIVATE_KEY and PK_2 must be different wallets.");
if (await publicClient.getChainId() !== sepolia.id) throw Error("RPC_URL must point to Ethereum Sepolia.");
if (Object.values(addresses).some(address => !address)) throw Error("Sepolia contract address is missing from frontend/.env.example.");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function retry(label, fn, attempts = 25) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try { return await fn(); }
    catch (error) { last = error; if (i < attempts - 1) await delay(3000); }
  }
  throw new Error(`${label} failed after ${attempts} attempts: ${last?.message ?? last}`);
}
async function read(kind, functionName, args = [], account) {
  return publicClient.readContract({ address: addresses[kind], abi: abis[kind], functionName, args, account: account?.address });
}
async function send(player, kind, functionName, args = []) {
  const hash = await player.wallet.writeContract({ address: addresses[kind], abi: abis[kind], functionName, args });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw Error(`${kind}.${functionName} reverted: ${hash}`);
  console.log(`${player.name} ${kind}.${functionName} ${hash}`);
  return receipt;
}
function event(receipt, kind, name) {
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== addresses[kind].toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: abis[kind], topics: log.topics, data: log.data });
      if (decoded.eventName === name) return decoded.args;
    } catch { /* unrelated event */ }
  }
  throw Error(`${name} event missing from ${receipt.transactionHash}`);
}

setFhevmRuntimeConfig({ wasmAssetLoadMode: "auto" });
await initFhevmRuntime();
const fhevm = createFhevmClient({ publicClient, chain: fheSepolia });
await fhevm.ready;
const permits = new Map();
async function permit(player, kind) {
  const key = `${player.account.address}:${kind}`;
  if (!permits.has(key)) {
    const transportKeyPair = await fhevm.generateTransportKeyPair();
    const signedPermit = await fhevm.signDecryptionPermit({
      contractAddresses: [addresses[kind]],
      startTimestamp: Math.floor(Date.now() / 1000), durationSeconds: 86400,
      signerAddress: player.account.address,
      signer: { signTypedData: ({ domain, types, primaryType, message }) => player.account.signTypedData({ domain, types, primaryType, message }) },
      transportKeyPair,
    });
    permits.set(key, { transportKeyPair, signedPermit });
  }
  return permits.get(key);
}
async function reveal(player, kind, id) {
  const { transportKeyPair, signedPermit } = await permit(player, kind);
  const handles = await retry(`${kind} puzzle handles`, () => read(kind, "getPuzzleCiphertexts", [id], player.account), 10);
  const values = await retry(`${kind} private reveal`, () => fhevm.decryptValues({
    encryptedValues: [...handles], contractAddress: addresses[kind], transportKeyPair, signedPermit,
  }));
  const pattern = values.map(item => Number(item.value));
  if (pattern.length < 5 || new Set(pattern).size !== pattern.length || pattern.some((value, i) => value < 0 || value >= pattern.length)) {
    throw Error(`Invalid ${kind} target pattern for ${player.name}`);
  }
  console.log(`${player.name} ${kind} puzzle revealed (${pattern.length} bottles)`);
  return pattern;
}
async function encryptPattern(player, kind, pattern) {
  const encrypted = await retry(`${kind} input encryption`, () => fhevm.encryptValues({
    contractAddress: addresses[kind], userAddress: player.account.address,
    values: pattern.map(value => ({ type: "uint8", value })),
  }), 8);
  if (encrypted.encryptedValues.length !== pattern.length) throw Error("Incomplete encrypted arrangement");
  return [encrypted.encryptedValues, encrypted.inputProof];
}
async function publicProof(handle) {
  const result = await retry("Zama public proof", () => fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [handle] }));
  const value = result.clearValues[0];
  if (value?.type !== "bool") throw Error("Unexpected public proof type");
  return { solved: value.value, args: [[BigInt(value.value ? 1 : 0)], result.checkSignaturesArgs.decryptionProof] };
}
async function assertResult(kind, id, player) {
  const result = await read(kind, "getPlayerResult", [id, player.account.address]);
  const [finalized, solved] = kind === "daily" ? [result[2], result[3]] : [result[1], result[2]];
  if (!finalized || !solved) throw Error(`${player.name} ${kind} result is not a verified win`);
}

async function classic(count) {
  for (let round = 1; round <= count; round++) for (const player of players) {
    const ids = await read("classic", "getPlayerGames", [player.account.address]);
    let id = ids.at(-1);
    let game = id === undefined ? undefined : await read("classic", "getGame", [id]);
    if (!game || game[4] || game[2] === 3) {
      const receipt = await send(player, "classic", "createClassicGame");
      id = event(receipt, "classic", "GameCreated").gameId;
      game = await read("classic", "getGame", [id]);
    } else console.log(`${player.name} resuming Classic game ${id}`);
    if (game[2] === 1) {
      const pattern = await reveal(player, "classic", id);
      const [handles, proof] = await encryptPattern(player, "classic", pattern);
      await send(player, "classic", "submitSolution", [id, handles, proof]);
    }
    const handle = await retry("Classic result handle", () => read("classic", "getPublicResultCiphertext", [id]));
    const result = await publicProof(handle);
    if (!result.solved) throw Error(`${player.name} Classic game ${id} did not solve`);
    await send(player, "classic", "finalizeResult", [id, ...result.args]);
    const finished = await read("classic", "getGame", [id]);
    if (!finished[4] || !finished[5]) throw Error(`Classic game ${id} not finalized as a win`);
    console.log(`CLASSIC ${round}/${count} ${player.name} game=${id} points=${await read("classic", "totalPoints", [player.account.address])}`);
  }
}

async function daily() {
  const day = await read("daily", "currentDay");
  const challenge = await read("daily", "getDailyChallenge", [day]);
  if (!challenge[0]) await send(players[0], "daily", "createToday");
  for (const player of players) {
    const current = await read("daily", "getPlayerResult", [day, player.account.address]);
    if (!current[0]) await send(player, "daily", "joinToday");
    const pattern = await reveal(player, "daily", day);
    if (!current[1]) {
      const [handles, proof] = await encryptPattern(player, "daily", pattern);
      await send(player, "daily", "submitSolution", [day, handles, proof]);
    }
    const afterSubmit = await read("daily", "getPlayerResult", [day, player.account.address]);
    if (!afterSubmit[2]) {
      const handle = await retry("Daily result handle", () => read("daily", "getPublicResultCiphertext", [day, player.account.address]));
      const result = await publicProof(handle);
      if (!result.solved) throw Error(`${player.name} Daily did not solve`);
      await send(player, "daily", "finalizeResult", [day, player.account.address, ...result.args]);
    }
    await assertResult("daily", day, player);
    const claimed = await read("classic", "dailyClaimed", [day, player.account.address]);
    if (!claimed) await send(player, "classic", "claimDaily", [day]);
    console.log(`DAILY ${player.name} day=${day} points=${await read("classic", "totalPoints", [player.account.address])}`);
  }
}

async function challenge(count) {
  for (let round = 1; round <= count; round++) {
    for (const player of players) await permit(player, "challenge");
    let id = (await read("challenge", "nextChallengeId")) - 1n;
    let state = id > 0n ? await read("challenge", "getChallenge", [id]) : undefined;
    const resumable = state && state[0].toLowerCase() === players[0].account.address.toLowerCase() &&
      (state[2] === 1 || (state[2] === 2 && Number(state[3]) > Math.floor(Date.now() / 1000) + 30));
    if (!resumable) {
      const receipt = await send(players[0], "challenge", "createChallenge");
      id = event(receipt, "challenge", "ChallengeCreated").challengeId;
    } else console.log(`Resuming Challenge ${id}`);
    state = await retry("Challenge creation visibility", async () => {
      const visible = await read("challenge", "getChallenge", [id]);
      if (visible[2] !== 1 && visible[2] !== 2) throw Error("Challenge creation has not reached the RPC yet");
      return visible;
    }, 12);
    if (state[2] === 1) await retry("Challenge join", () => send(players[1], "challenge", "joinChallenge", [id]), 8);
    const patterns = await Promise.all(players.map(player => reveal(player, "challenge", id)));
    if (patterns[0].join() !== patterns[1].join()) throw Error(`Challenge ${id} player reveals differ`);
    const order = id % 2n ? [0, 1] : [1, 0];
    for (const i of order) {
      const current = await read("challenge", "getPlayerResult", [id, players[i].account.address]);
      if (current[0]) continue;
      const [handles, proof] = await encryptPattern(players[i], "challenge", patterns[i]);
      await send(players[i], "challenge", "submitSolution", [id, handles, proof]);
    }
    for (const player of players) {
      const current = await read("challenge", "getPlayerResult", [id, player.account.address]);
      if (current[1]) continue;
      const handle = await retry("Challenge result handle", () => read("challenge", "getPublicResultCiphertext", [id, player.account.address]));
      const result = await publicProof(handle);
      if (!result.solved) throw Error(`${player.name} did not solve Challenge ${id}`);
      await send(player, "challenge", "finalizeResult", [id, player.account.address, ...result.args]);
      await assertResult("challenge", id, player);
    }
    await send(players[0], "challenge", "resolveChallenge", [id]);
    const resolved = await read("challenge", "getChallenge", [id]);
    if (resolved[2] !== 3 || resolved[5].toLowerCase() !== players[order[0]].account.address.toLowerCase()) {
      throw Error(`Challenge ${id} resolved to unexpected winner ${resolved[5]}`);
    }
    console.log(`CHALLENGE ${round}/${count} id=${id} winner=${players[order[0]].name}`);
  }
}

async function tokenBalance(player) {
  const handle = await read("token", "confidentialBalanceOf", [player.account.address]);
  const { transportKeyPair, signedPermit } = await permit(player, "token");
  const result = await retry("private token balance", () => fhevm.decryptValue({
    encryptedValue: handle, contractAddress: addresses.token, transportKeyPair, signedPermit,
  }));
  return BigInt(result.value);
}
async function duel(count) {
  const stake = await read("escrow", "stake");
  const mintAmount = stake * BigInt(count * 2);
  for (const player of players) {
    await send(player, "token", "$_mint", [player.account.address, mintAmount]);
    console.log(`${player.name} test cUSD balance=${await tokenBalance(player)}`);
  }
  let balances = await Promise.all(players.map(tokenBalance));
  for (let round = 1; round <= count; round++) {
    for (const player of players) await permit(player, "duel");
    const receipt = await send(players[0], "escrow", "createDuel", [players[1].account.address]);
    const id = event(receipt, "escrow", "DuelCreated").duelId;
    for (const player of players) {
      const encrypted = await retry("Duel stake encryption", () => fhevm.encryptValues({
        contractAddress: addresses.token, userAddress: player.account.address,
        values: [{ type: "uint64", value: stake }],
      }), 8);
      await send(player, "token", "confidentialTransferAndCall", [
        addresses.escrow, encrypted.encryptedValues[0], encrypted.inputProof,
        encodeAbiParameters(parseAbiParameters("uint256"), [id]),
      ]);
      const matchHandle = await retry("Duel deposit handle", () => read("escrow", "getDepositMatchCiphertext", [id, player.account.address]));
      const result = await publicProof(matchHandle);
      if (!result.solved) throw Error(`${player.name} Duel ${id} deposit did not match stake`);
      await send(player, "escrow", "finalizeDeposit", [id, player.account.address, ...result.args]);
    }
    const funded = await read("escrow", "getDuel", [id]);
    if (funded[2] !== 3 || !funded[3] || !funded[4]) throw Error(`Duel ${id} not fully funded`);
    await send(players[0], "duel", "startDuel", [id]);
    const patterns = await Promise.all(players.map(player => reveal(player, "duel", id)));
    if (patterns[0].join() !== patterns[1].join()) throw Error(`Duel ${id} player reveals differ`);
    const order = id % 2n ? [0, 1] : [1, 0];
    for (const i of order) {
      const [handles, proof] = await encryptPattern(players[i], "duel", patterns[i]);
      await send(players[i], "duel", "submitSolution", [id, handles, proof]);
    }
    for (const player of players) {
      const handle = await retry("Duel result handle", () => read("duel", "getPublicResultCiphertext", [id, player.account.address]));
      const result = await publicProof(handle);
      if (!result.solved) throw Error(`${player.name} did not solve Duel ${id}`);
      await send(player, "duel", "finalizeResult", [id, player.account.address, ...result.args]);
      await assertResult("duel", id, player);
    }
    const resolution = await send(players[0], "duel", "resolveDuel", [id]);
    const winner = event(resolution, "duel", "DuelResolved").winner;
    if (winner.toLowerCase() !== players[order[0]].account.address.toLowerCase()) throw Error(`Duel ${id} resolved to unexpected winner ${winner}`);
    const settled = await read("escrow", "getDuel", [id]);
    if (settled[2] !== 4) throw Error(`Duel ${id} escrow not settled`);
    const after = await Promise.all(players.map(tokenBalance));
    for (let i = 0; i < players.length; i++) {
      const expected = balances[i] + (i === order[0] ? stake : -stake);
      if (after[i] !== expected) throw Error(`Duel ${id} ${players[i].name} confidential payout ${after[i]} differs from ${expected}`);
    }
    balances = after;
    console.log(`DUEL ${round}/${count} id=${id} winner=${players[order[0]].name} balances=${after.join(",")}`);
  }
}

async function audit() {
  const day = 20784n;
  for (const player of players) {
    const address = player.account.address;
    const [name, points, games, claimed, dailyResult, balance] = await Promise.all([
      read("registry", "names", [address]), read("classic", "totalPoints", [address]),
      read("classic", "totalCompletedGames", [address]),
      read("classic", "dailyClaimed", [day, address]),
      read("daily", "getPlayerResult", [day, address]), tokenBalance(player),
    ]);
    if (name !== player.name || points !== 70n || games !== 5n || !claimed || !dailyResult[2] || !dailyResult[3] || balance !== 12_000_000n) {
      throw Error(`${player.name} audit mismatch: name=${name} points=${points} games=${games} claimed=${claimed} balance=${balance}`);
    }
    console.log(`${name}: ${points} points, ${games} Classic wins, Daily claimed, ${balance} cUSD units`);
  }
  for (let id = 1n; id <= 6n; id++) {
    const [match, escrow] = await Promise.all([
      read("challenge", "getChallenge", [id]), read("escrow", "getDuel", [id]),
    ]);
    const expectedWinner = players[id % 2n ? 0 : 1].account.address;
    if (match[2] !== 3 || match[5].toLowerCase() !== expectedWinner.toLowerCase()) throw Error(`Challenge ${id} audit mismatch`);
    if (escrow[2] !== 4 || !escrow[3] || !escrow[4]) throw Error(`Duel ${id} audit mismatch`);
  }
  console.log("Six Challenges resolved, six Duels settled, and alternating winners verified.");
}

const [mode, countString] = process.argv.slice(2);
const count = Number(countString || 1);
if (!Number.isInteger(count) || count < 1 || count > 10) throw Error("Count must be 1-10");
try {
  if (mode === "classic") await classic(count);
  else if (mode === "daily") await daily();
  else if (mode === "challenge") await challenge(count);
  else if (mode === "duel") await duel(count);
  else if (mode === "balances") {
    for (const player of players) console.log(`${player.name} points=${await read("classic", "totalPoints", [player.account.address])} games=${await read("classic", "totalCompletedGames", [player.account.address])} cUSD=${await tokenBalance(player)}`);
    console.log("Leaderboard", await read("classic", "getLeaderboard", [0n, 10n]));
  } else if (mode === "audit") await audit();
  else throw Error("Use classic, daily, challenge, duel, balances, or audit.");
} catch (error) {
  console.error("LIVE_TEST_ERROR", error.reason || (error.shortMessage || error.message || String(error)).split("\n")[0]);
  process.exitCode = 1;
}
await delay(100);
process.exit(process.exitCode || 0);
