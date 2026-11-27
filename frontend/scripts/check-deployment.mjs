import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createPublicClient, getAddress, http, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readEnv(path) {
  return Object.fromEntries(readFileSync(path, "utf8").split(/\r?\n/)
    .filter(line => /^[A-Z][A-Z0-9_]*=/.test(line))
    .map(line => {
      const split = line.indexOf("=");
      return [line.slice(0, split), line.slice(split + 1).trim().replace(/^(['"])(.*)\1$/, "$2")];
    }));
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const local = readEnv(resolve(frontend, ".env"));
const example = readEnv(resolve(frontend, ".env.example"));
const deployment = readEnv(resolve(frontend, "../smart-contracts/.env"));
const key = deployment.PRIVATE_KEY;
const sponsorKey = local.ARCADE_RELAYER_PRIVATE_KEY;
check(/^(0x)?[0-9a-fA-F]{64}$/.test(key ?? ""), "Deployment PRIVATE_KEY is missing or invalid.");
check(/^(0x)?[0-9a-fA-F]{64}$/.test(sponsorKey ?? ""), "Frontend sponsor key is missing or invalid.");
const owner = privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`).address;
const sponsor = privateKeyToAccount(sponsorKey.startsWith("0x") ? sponsorKey : `0x${sponsorKey}`).address;
check(owner === sponsor, `Deployment owner ${owner} and frontend sponsor ${sponsor} differ.`);

const names = ["GAME", "CHALLENGE", "DAILY", "ARCADE", "GASLESS_ARCADE", "PLAYER_REGISTRY", "TEST_TOKEN", "DUEL_ESCROW", "DUEL"];
const addresses = {};
for (const name of names) {
  const variable = `NEXT_PUBLIC_COLOR_SNAP_${name}_ADDRESS`;
  check(local[variable] && example[variable] && local[variable].toLowerCase() === example[variable].toLowerCase(), `${variable} differs between frontend/.env and .env.example.`);
  addresses[name] = getAddress(local[variable]);
}

const rpc = local.SEPOLIA_RPC_URL || deployment.RPC_URL || local.NEXT_PUBLIC_SEPOLIA_RPC_URL;
check(rpc, "A Sepolia RPC URL is required.");
const client = createPublicClient({ chain: sepolia, transport: http(rpc) });
check(await client.getChainId() === sepolia.id, "RPC is not Ethereum Sepolia.");

for (const name of names) {
  const code = await client.getCode({ address: addresses[name] });
  check(code && code !== "0x", `${name} has no deployed code at ${addresses[name]}.`);
}

const arcadeAbi = parseAbi([
  "function relayer() view returns (address)",
  "function legacy() view returns (address)",
  "function daily() view returns (address)",
]);
const escrowAbi = parseAbi([
  "function owner() view returns (address)",
  "function token() view returns (address)",
  "function referee() view returns (address)",
  "function stake() view returns (uint64)",
]);
const duelAbi = parseAbi(["function escrow() view returns (address)"]);
async function read(address, abi, functionName) {
  return client.readContract({ address, abi, functionName });
}
function same(actual, expected, label) {
  check(getAddress(actual) === getAddress(expected), `${label}: ${actual} differs from ${expected}.`);
}

same(await read(addresses.GASLESS_ARCADE, arcadeAbi, "relayer"), owner, "Classic sponsor");
same(await read(addresses.GASLESS_ARCADE, arcadeAbi, "legacy"), addresses.ARCADE, "Classic legacy Arcade");
same(await read(addresses.GASLESS_ARCADE, arcadeAbi, "daily"), addresses.DAILY, "Classic Daily");
same(await read(addresses.ARCADE, arcadeAbi, "daily"), addresses.DAILY, "Legacy Arcade Daily");
same(await read(addresses.DUEL_ESCROW, escrowAbi, "owner"), owner, "Escrow owner");
same(await read(addresses.DUEL_ESCROW, escrowAbi, "token"), addresses.TEST_TOKEN, "Escrow token");
same(await read(addresses.DUEL_ESCROW, escrowAbi, "referee"), addresses.DUEL, "Escrow referee");
same(await read(addresses.DUEL, duelAbi, "escrow"), addresses.DUEL_ESCROW, "Duel escrow");
check(await read(addresses.DUEL_ESCROW, escrowAbi, "stake") === 1_000_000n, "Duel stake is not the configured test amount.");

const [balance, gasPrice] = await Promise.all([client.getBalance({ address: sponsor }), client.getGasPrice()]);
check(balance >= 8_000_000n * gasPrice, "The sponsor cannot cover the Classic transaction gas ceiling.");
console.log(`Verified ${names.length} deployed Sepolia contracts, wiring, and the funded owner/sponsor ${owner}.`);
