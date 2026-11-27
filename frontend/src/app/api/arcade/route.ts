import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, encodeAbiParameters, hashTypedData, http, isAddress, isHex, keccak256, parseAbiParameters, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { colorSnapArcadeAbi, colorSnapGaslessArcadeAbi, SEPOLIA_CONTRACTS } from "@/contracts";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const DECRYPTION_VERIFIER = "0x5D8BD78e2ea6bbE41f26dFe9fdaEAa349e077478";
const SUBMIT_TYPES = { SubmitSolution: [
  { name: "player", type: "address" }, { name: "gameId", type: "uint256" },
  { name: "inputHash", type: "bytes32" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
] } as const;
const rpc = process.env.SEPOLIA_RPC_URL || process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const publicClient = createPublicClient({ chain: sepolia, transport: http(rpc) });
type GameState = readonly [Address, number, number, bigint, boolean, boolean];

async function readEventually<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  let last: T | undefined;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      last = await read();
      if (ready(last)) return last;
    } catch (cause) { if (attempt === 11) throw cause; }
    if (attempt < 11) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (last === undefined) throw new Error("Sepolia RPC did not return the game state.");
  return last;
}

function error(message: string, status = 400) { return NextResponse.json({ error: message }, { status }); }
function address(value: unknown): value is Address { return typeof value === "string" && isAddress(value); }
function hex(value: unknown): value is Hex { return typeof value === "string" && isHex(value); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function equal(a: string, b: string) { return a.toLowerCase() === b.toLowerCase(); }
function sponsor() {
  const key = process.env.ARCADE_RELAYER_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("The Classic gas sponsor is not configured.");
  const account = privateKeyToAccount(key as Hex);
  return { account, wallet: createWalletClient({ account, chain: sepolia, transport: http(rpc) }) };
}

async function hasFundedSponsor(account: Address): Promise<boolean> {
  const [configured, balance, gasPrice] = await Promise.all([
    publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "relayer" }) as Promise<Address>,
    publicClient.getBalance({ address: account }),
    publicClient.getGasPrice(),
  ]);
  return equal(configured, account) && balance >= BigInt(8_000_000) * gasPrice;
}

export async function GET() {
  try {
    const { account } = sponsor();
    return NextResponse.json({ sponsored: await hasFundedSponsor(account.address) }, { headers: { "cache-control": "no-store" } });
  } catch { return NextResponse.json({ sponsored: false }, { headers: { "cache-control": "no-store" } }); }
}

type Permit = { version: number; signerAddress: Address; signature: Hex; eip712: {
  domain: { name: string; version: string; chainId: string | number; verifyingContract: Address };
  primaryType: string; types: Record<string, { name: string; type: string }[]>; message: Record<string, unknown>;
} };

function parsePermit(value: unknown, player: Address): Permit {
  if (!record(value) || !record(value.eip712) || !record(value.eip712.domain) || !record(value.eip712.message) || !record(value.eip712.types)) throw new Error("Invalid decryption permit.");
  const permit = value as unknown as Permit;
  const { domain, message, types } = permit.eip712;
  if (![1, 2].includes(permit.version) || !address(permit.signerAddress) || !hex(permit.signature) ||
      !equal(permit.signerAddress, player) || domain.name !== "Decryption" || domain.version !== "1" ||
      Number(domain.chainId) !== sepolia.id || !address(domain.verifyingContract) || !equal(domain.verifyingContract, DECRYPTION_VERIFIER) ||
      permit.eip712.primaryType !== "UserDecryptRequestVerification") throw new Error("Decryption permit has the wrong signer or domain.");
  const expected = permit.version === 2
    ? ["userAddress:address", "publicKey:bytes", "allowedContracts:address[]", "startTimestamp:uint256", "durationSeconds:uint256", "extraData:bytes"]
    : ["publicKey:bytes", "contractAddresses:address[]", "startTimestamp:uint256", "durationDays:uint256", "extraData:bytes"];
  const actual = types.UserDecryptRequestVerification;
  if (!Array.isArray(actual) || actual.map(field => `${field.name}:${field.type}`).join("|") !== expected.join("|")) throw new Error("Invalid permit type.");
  const scopes = permit.version === 2 ? message.allowedContracts : message.contractAddresses;
  if (!Array.isArray(scopes) || scopes.length !== 1 || !address(scopes[0]) || !equal(scopes[0], SEPOLIA_CONTRACTS.gaslessArcade)) throw new Error("Permit must be scoped to this Classic contract.");
  if (permit.version === 2 && (!address(message.userAddress) || !equal(message.userAddress, player))) throw new Error("Permit belongs to another player.");
  if (!hex(message.publicKey) || !hex(message.extraData)) throw new Error("Invalid permit key.");
  const start = Number(message.startTimestamp);
  const duration = permit.version === 2 ? Number(message.durationSeconds) : Number(message.durationDays) * 86400;
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(duration) || start > now + 300 || start + duration < now + 300 || duration > 86400) throw new Error("Decryption permit has expired or lasts too long.");
  return permit;
}

export async function POST(request: Request) {
  try {
    if (SEPOLIA_CONTRACTS.gaslessArcade === "0x0000000000000000000000000000000000000000") return error("Gasless Classic is not deployed yet.", 503);
    const raw = await request.text();
    if (raw.length > 30000) return error("Request is too large.", 413);
    const data: unknown = JSON.parse(raw);
    if (!record(data) || !address(data.player)) return error("Invalid player address.");
    const player = data.player;
    const { account, wallet } = sponsor();
    if (!await hasFundedSponsor(account.address)) return error("Classic gas sponsorship is unavailable. Pay your own Sepolia gas or check ARCADE_RELAYER_PRIVATE_KEY and sponsor funds.", 503);

    if (data.action === "create") {
      const permit = parsePermit(data.permit, player);
      const typed = permit.eip712;
      const types = { UserDecryptRequestVerification: typed.types.UserDecryptRequestVerification };
      const signatureValid = await publicClient.verifyTypedData({ address: player, domain: { ...typed.domain, chainId: BigInt(typed.domain.chainId) }, types, primaryType: "UserDecryptRequestVerification", message: typed.message, signature: permit.signature } as never);
      if (!signatureValid) return error("Invalid decryption permit signature.", 401);
      const permitHash = hashTypedData({ domain: { ...typed.domain, chainId: BigInt(typed.domain.chainId) }, types, primaryType: "UserDecryptRequestVerification", message: typed.message } as never);
      const used = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "usedCreatePermits", args: [permitHash] });
      if (used) return error("This puzzle permit was already used. Sign a fresh one.", 409);
      const hash = await wallet.writeContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "createClassicGameFor", args: [player, permitHash], gas: BigInt(8_000_000) });
      return NextResponse.json({ hash });
    }

    if (data.action === "submit") {
      if (!Array.isArray(data.handles) || data.handles.length < 5 || data.handles.length > 7 || !data.handles.every(hex) ||
          !hex(data.proof) || !hex(data.signature) || typeof data.gameId !== "string" || typeof data.deadline !== "string") return error("Invalid encrypted arrangement.");
      const gameId = BigInt(data.gameId);
      const deadline = BigInt(data.deadline);
      if (gameId < BigInt(1) || deadline < BigInt(Math.floor(Date.now() / 1000)) || deadline > BigInt(Math.floor(Date.now() / 1000) + 600)) return error("Submission authorization expired.");
      const game = await readEventually(
        () => publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "getGame", args: [gameId] }) as Promise<GameState>,
        value => equal(value[0], player) && value[2] === 1,
      );
      if (!equal(game[0], player) || game[2] !== 1 || game[1] !== data.handles.length) return error("Game is unavailable for this player.", 409);
      const nonce = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "nonces", args: [player] }) as bigint;
      const inputHash = keccak256(encodeAbiParameters(parseAbiParameters("bytes32[], bytes32"), [data.handles as Hex[], keccak256(data.proof)]));
      const message = { player, gameId, inputHash, nonce, deadline };
      const valid = await publicClient.verifyTypedData({ address: player, domain: { name: "ColorSnap Arcade", version: "1", chainId: sepolia.id, verifyingContract: SEPOLIA_CONTRACTS.gaslessArcade }, types: SUBMIT_TYPES, primaryType: "SubmitSolution", message, signature: data.signature });
      if (!valid) return error("Invalid arrangement signature.", 401);
      const args = [gameId, player, data.handles as Hex[], data.proof, deadline, data.signature] as const;
      await publicClient.simulateContract({ account: account.address, address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "submitSolutionFor", args });
      const hash = await wallet.writeContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "submitSolutionFor", args, gas: BigInt(8_000_000) });
      return NextResponse.json({ hash });
    }

    if (data.action === "finalize") {
      if (typeof data.gameId !== "string" || !Array.isArray(data.cleartexts) || data.cleartexts.length !== 1 || !["0", "1"].includes(data.cleartexts[0]) || !hex(data.proof)) return error("Invalid result proof.");
      const gameId = BigInt(data.gameId);
      const game = await readEventually(
        () => publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "getGame", args: [gameId] }) as Promise<GameState>,
        value => equal(value[0], player) && value[2] === 2,
      );
      if (!equal(game[0], player) || game[2] !== 2 || game[4]) return error("Game result is unavailable.", 409);
      const args = [gameId, [BigInt(data.cleartexts[0])], data.proof] as const;
      await publicClient.simulateContract({ account: account.address, address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "finalizeResult", args });
      const hash = await wallet.writeContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "finalizeResult", args, gas: BigInt(1_500_000) });
      return NextResponse.json({ hash });
    }
    if (data.action === "finalizeLegacy") {
      if (typeof data.gameId !== "string" || !Array.isArray(data.cleartexts) || data.cleartexts.length !== 1 || !["0", "1"].includes(data.cleartexts[0]) || !hex(data.proof)) return error("Invalid earlier result proof.");
      const gameId = BigInt(data.gameId);
      const game = await readEventually(
        () => publicClient.readContract({ address: SEPOLIA_CONTRACTS.arcade, abi: colorSnapArcadeAbi, functionName: "getGame", args: [gameId] }) as Promise<GameState>,
        value => equal(value[0], player) && value[2] === 2,
      );
      const alreadySettled = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "legacyFinalized", args: [gameId] }) as boolean;
      if (!equal(game[0], player) || game[2] !== 2 || game[4] || alreadySettled) return error("Earlier result is unavailable.", 409);
      const args = [gameId, [BigInt(data.cleartexts[0])], data.proof] as const;
      await publicClient.simulateContract({ account: account.address, address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "finalizeLegacyResult", args });
      const hash = await wallet.writeContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "finalizeLegacyResult", args, gas: BigInt(1_500_000) });
      return NextResponse.json({ hash });
    }
    return error("Unknown Classic action.");
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "The gas sponsor could not process this game action.";
    return error(message, message.includes("not configured") ? 503 : 400);
  }
}
