"use client";

import { useCallback, useEffect, useState } from "react";
import { decodeEventLog, encodeAbiParameters, keccak256, parseAbiParameters, type Hex } from "viem";
import { useAccount, usePublicClient, useWalletClient, useWriteContract } from "wagmi";
import { CHAIN_IDS } from "@/config/chains";
import { colorSnapArcadeAbi, colorSnapGaslessArcadeAbi, SEPOLIA_CONTRACTS, SEPOLIA_CHAIN_ID } from "@/contracts";
import { createArcadePermit, decryptClassicValues, decryptPublicBooleanWithProof, encryptArcadeSolution, prepareFhevmRuntime } from "@/lib/zama/classic-fhe";
import { ArcadeSponsorUnavailableError, arcadeSponsorAvailable, relayArcade } from "@/lib/arcade-relay";
import { errorText, notify, useMessageToast } from "@/lib/notifications";

type Phase = "idle" | "creating" | "revealing" | "playing" | "submitting" | "decrypting" | "won" | "lost" | "error";
type Saved = { id?: string; pending?: Hex; pendingType?: "create" | "submit"; dismissed?: boolean };
const START = [0, 1, 2, 3, 4];

async function readEventually<T>(read: () => Promise<T>, ready: (value: T) => boolean, message: string): Promise<T> {
  let lastError: unknown = new Error(message);
  for (let attempt = 0; attempt < 8; ++attempt) {
    try {
      const value = await read();
      if (ready(value)) return value;
    } catch (error) { lastError = error; }
    if (attempt < 7) await new Promise(resolve => setTimeout(resolve, 750));
  }
  throw lastError;
}

export function useClassicSession() {
  const { address } = useAccount();
  const publicClient = usePublicClient({ chainId: CHAIN_IDS.ETHEREUM_SEPOLIA });
  const { data: walletClient } = useWalletClient({ chainId: CHAIN_IDS.ETHEREUM_SEPOLIA });
  const { writeContractAsync } = useWriteContract();
  const [id, setId] = useState<bigint>();
  const [target, setTarget] = useState<number[]>([]);
  const [hasPattern, setHasPattern] = useState(false);
  const [pieces, setPieces] = useState<number[]>(START);
  const [selected, setSelected] = useState<number>();
  const [phase, setPhase] = useState<Phase>("idle");
  const [size, setSize] = useState(5);
  const [nextSize, setNextSize] = useState(5);
  const [completedGames, setCompletedGames] = useState(0);
  const [points, setPoints] = useState(0);
  const [legacyPending, setLegacyPending] = useState<bigint>();
  const [sponsored, setSponsored] = useState<boolean | null>(null);
  const [message, setMessage] = useState("Create a puzzle to begin.");
  useMessageToast(message, phase);
  const gasless = SEPOLIA_CONTRACTS.gaslessArcade !== "0x0000000000000000000000000000000000000000";
  const contractAddress = gasless ? SEPOLIA_CONTRACTS.gaslessArcade : SEPOLIA_CONTRACTS.arcade;
  const contractAbi = gasless ? colorSnapGaslessArcadeAbi : colorSnapArcadeAbi;
  const key = address ? `colorsnap:classic:${SEPOLIA_CHAIN_ID}:${contractAddress.toLowerCase()}:${address.toLowerCase()}` : "";

  useEffect(() => {
    if (!gasless) { setSponsored(false); return; }
    let active = true;
    void arcadeSponsorAvailable().then(available => { if (active) setSponsored(available); });
    return () => { active = false; };
  }, [gasless]);

  const canSponsor = useCallback(async (): Promise<boolean> => {
    const available = gasless && await arcadeSponsorAvailable();
    setSponsored(available);
    return available;
  }, [gasless]);

  const save = useCallback((saved: Saved) => { if (key) localStorage.setItem(key, JSON.stringify(saved)); }, [key]);
  const loadStats = useCallback(async () => {
    if (!address || !publicClient) return;
    const [completed, earned, nextSize] = await Promise.all([
      publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: gasless ? "totalCompletedGames" : "completedGames", args: [address] }) as Promise<bigint>,
      publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: gasless ? "totalPoints" : "points", args: [address] }) as Promise<bigint>,
      publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "nextPuzzleSize", args: [address] }) as Promise<number>,
    ]);
    setCompletedGames(Number(completed)); setPoints(Number(earned)); setNextSize(Number(nextSize));
  }, [address, publicClient, contractAddress, contractAbi, gasless]);
  const reveal = useCallback(async (gameId: bigint) => {
    if (!address || !publicClient || !walletClient) throw new Error("Wallet is not ready for private reveal.");
    setHasPattern(false);
    setPhase("revealing"); setMessage("Opening your private pattern…");
    const ciphertexts = await readEventually(
      () => publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getPuzzleCiphertexts", args: [gameId], account: address }) as Promise<readonly Hex[]>,
      values => values.length >= 5 && values.length <= 7,
      "The private pattern is not available on Sepolia yet.",
    );
    const values = await decryptClassicValues({ publicClient, walletClient, playerAddress: address, contractAddress, ciphertexts });
    setSize(values.length); setTarget([...values]); setPieces(Array.from({ length: values.length }, (_, i) => i)); setSelected(undefined); setHasPattern(true);
    setMessage("Memorize your private pattern. It hides in three seconds.");
  }, [address, publicClient, walletClient, contractAddress, contractAbi]);

  const showResult = useCallback(async (gameId: bigint) => {
    if (!publicClient) throw new Error("Sepolia RPC is unavailable.");
    setPhase("decrypting"); setMessage("Verifying your encrypted result for points…");
    const game = await readEventually(
      () => publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getGame", args: [gameId] }) as Promise<readonly [Hex, number, number, bigint, boolean, boolean]>,
      value => value[2] === 2,
      "The submitted result is not available on Sepolia yet.",
    );
    let solved = game[5];
    if (!game[4]) {
      const ciphertext = await readEventually(
        () => publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getPublicResultCiphertext", args: [gameId] }) as Promise<Hex>,
        value => value !== "0x" && !/^0x0+$/.test(value),
        "The encrypted result is not available on Sepolia yet.",
      );
      const proof = await decryptPublicBooleanWithProof({ publicClient, ciphertext });
      solved = proof.solved;
      setMessage("Recording your verified Classic result…");
      const payGas = () => writeContractAsync({ address: contractAddress, abi: contractAbi, functionName: "finalizeResult", args: [gameId, [...proof.cleartexts], proof.decryptionProof], chainId: SEPOLIA_CHAIN_ID, gas: BigInt(1_500_000) });
      let hash: Hex;
      if (address && await canSponsor()) {
        try { hash = await relayArcade({ action: "finalize", player: address, gameId: gameId.toString(), cleartexts: proof.cleartexts.map(String), proof: proof.decryptionProof }); }
        catch (error) { if (!(error instanceof ArcadeSponsorUnavailableError)) throw error; setSponsored(false); hash = await payGas(); }
      } else hash = await payGas();
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Result proof was not accepted.");
      await readEventually(
        () => publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getGame", args: [gameId] }) as Promise<readonly [Hex, number, number, bigint, boolean, boolean]>,
        value => value[4],
        "The verified result has not appeared on Sepolia yet.",
      );
    }
    await loadStats();
    setPhase(solved ? "won" : "lost"); setMessage(solved ? "The confidential referee verified your match." : "The pattern did not match. Try another puzzle.");
  }, [address, publicClient, contractAddress, contractAbi, writeContractAsync, loadStats, canSponsor]);

  useEffect(() => {
    setLegacyPending(undefined);
    if (!gasless || !address || !publicClient) return;
    let cancelled = false;
    void (async () => {
      try {
        const games = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.arcade, abi: colorSnapArcadeAbi, functionName: "getPlayerGames", args: [address] }) as bigint[];
        for (const oldId of [...games].reverse()) {
          const game = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.arcade, abi: colorSnapArcadeAbi, functionName: "getGame", args: [oldId] }) as readonly [Hex, number, number, bigint, boolean, boolean];
          if (game[2] === 2 && !game[4]) {
            const settled = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "legacyFinalized", args: [oldId] }) as boolean;
            if (!settled) { if (!cancelled) setLegacyPending(oldId); break; }
          }
        }
      } catch { /* Earlier games remain available on chain. */ }
    })();
    return () => { cancelled = true; };
  }, [address, publicClient, gasless]);

  useEffect(() => {
    setId(undefined); setTarget([]); setHasPattern(false); setPieces(START); setSelected(undefined); setPhase("idle"); setMessage("Create a puzzle to begin.");
    if (!key || !publicClient || !address) return;
    void loadStats();
    let cancelled = false;
    (async () => {
      try {
        const saved = JSON.parse(localStorage.getItem(key) || "{}") as Saved;
        let gameId = saved.id ? BigInt(saved.id) : undefined;
        if (saved.pending) {
          setPhase(saved.pendingType === "submit" ? "submitting" : "creating");
          setMessage("Recovering your pending Sepolia transaction…");
          const receipt = await publicClient.waitForTransactionReceipt({ hash: saved.pending });
          if (receipt.status !== "success") throw new Error("The pending transaction reverted.");
          if (saved.pendingType === "create") {
            const event = receipt.logs.map(log => { try { return decodeEventLog({ abi: contractAbi, data: log.data, topics: log.topics }); } catch { return undefined; } }).find(event => event?.eventName === "GameCreated");
            if (event?.eventName !== "GameCreated") throw new Error("Game creation event was not found.");
            gameId = (event.args as unknown as { gameId: bigint }).gameId;
          }
          if (gameId) save({ id: gameId.toString() });
        }
        if (!gameId && !saved.dismissed) {
          const games = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getPlayerGames", args: [address] }) as bigint[];
          gameId = games.at(-1);
          if (gameId) save({ id: gameId.toString() });
        }
        if (cancelled || !gameId) return;
        setId(gameId);
        const game = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getGame", args: [gameId] }) as readonly [Hex, number, number, bigint, boolean, boolean];
        if (game[0].toLowerCase() !== address.toLowerCase()) throw new Error("Saved game belongs to another account.");
        if (game[2] === 3) { setId(undefined); save({ dismissed: true }); return; }
        if (cancelled) return;
        if (game[2] === 2) await showResult(gameId); else await reveal(gameId);
      } catch (error) { if (!cancelled) { setPhase("error"); notify("error", errorText(error, "Could not restore the game.")); } }
    })();
    return () => { cancelled = true; };
  }, [key, address, publicClient, contractAddress, save, reveal, showResult, loadStats]);

  useEffect(() => {
    if (phase === "idle" && id === undefined) setPieces(Array.from({ length: nextSize }, (_, index) => index));
  }, [phase, id, nextSize]);

  useEffect(() => {
    if (phase !== "revealing" || target.length !== size) return;
    const timer = window.setTimeout(() => { setTarget([]); setPhase("playing"); setMessage("Select two pieces to swap them. Submit when the pattern feels right."); }, 3000);
    return () => clearTimeout(timer);
  }, [phase, target, size]);

  function choose(index: number) {
    if (phase !== "playing") return;
    if (selected === undefined) { setSelected(index); return; }
    if (selected === index) { setSelected(undefined); return; }
    setPieces(current => { const next = [...current]; [next[selected], next[index]] = [next[index], next[selected]]; return next; });
    setSelected(undefined);
  }

  async function create() {
    if (!address || !publicClient || !walletClient) return;
    try {
      setHasPattern(false);
      setPhase("creating"); setMessage("Loading the private game engine…");
      await prepareFhevmRuntime();
      const payGas = () => writeContractAsync({ address: contractAddress, abi: contractAbi, functionName: "createClassicGame", chainId: SEPOLIA_CHAIN_ID, gas: BigInt(8_000_000) });
      const useSponsor = await canSponsor();
      setMessage(useSponsor ? "Sign one private reveal permit to create your puzzle." : "Approve puzzle creation with your Sepolia gas.");
      let hash: Hex;
      if (useSponsor) {
        const permit = await createArcadePermit({ publicClient, walletClient, playerAddress: address, contractAddress });
        try { hash = await relayArcade({ action: "create", player: address, permit }); }
        catch (error) { if (!(error instanceof ArcadeSponsorUnavailableError)) throw error; setSponsored(false); setMessage("Sponsor unavailable. Approve puzzle creation with your Sepolia gas."); hash = await payGas(); }
      } else hash = await payGas();
      save({ pending: hash, pendingType: "create" }); setMessage("Waiting for Sepolia confirmation…");
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Puzzle creation reverted.");
      const event = receipt.logs.map(log => { try { return decodeEventLog({ abi: contractAbi, data: log.data, topics: log.topics }); } catch { return undefined; } }).find(event => event?.eventName === "GameCreated");
      if (event?.eventName !== "GameCreated") throw new Error("Game creation event was not found.");
      const gameId = (event.args as unknown as { gameId: bigint }).gameId;
      setId(gameId); save({ id: gameId.toString() }); await reveal(gameId);
    } catch (error) { setPhase("error"); notify("error", errorText(error, "Could not create the puzzle.")); }
  }

  async function submit() {
    if (!id || !address || !publicClient || !walletClient) return;
    try {
      setPhase("submitting"); setMessage("Encrypting your arrangement…");
      const useSponsor = await canSponsor();
      const payGas = async () => {
        setMessage("Approve encrypted submission with your Sepolia gas.");
        const ownInput = await encryptArcadeSolution({ publicClient, contractAddress, playerAddress: address, bottleIds: pieces });
        return writeContractAsync({ address: contractAddress, abi: contractAbi, functionName: "submitSolution", args: [id, ownInput.handles, ownInput.inputProof], chainId: SEPOLIA_CHAIN_ID, gas: BigInt(8_000_000) });
      };
      let hash: Hex;
      if (useSponsor) {
        const sender = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "relayer" }) as Hex;
        const encrypted = await encryptArcadeSolution({ publicClient, contractAddress, playerAddress: sender, bottleIds: pieces });
        setMessage("Sign one gasless arrangement approval.");
        const nonce = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "nonces", args: [address] }) as bigint;
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
        const inputHash = keccak256(encodeAbiParameters(parseAbiParameters("bytes32[], bytes32"), [[...encrypted.handles], keccak256(encrypted.inputProof)]));
        const signature = await walletClient.signTypedData({ account: address, domain: { name: "ColorSnap Arcade", version: "1", chainId: SEPOLIA_CHAIN_ID, verifyingContract: contractAddress }, types: { SubmitSolution: [
          { name: "player", type: "address" }, { name: "gameId", type: "uint256" }, { name: "inputHash", type: "bytes32" },
          { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
        ] }, primaryType: "SubmitSolution", message: { player: address, gameId: id, inputHash, nonce, deadline } });
        try { hash = await relayArcade({ action: "submit", player: address, gameId: id.toString(), handles: encrypted.handles, proof: encrypted.inputProof, deadline: deadline.toString(), signature }); }
        catch (error) { if (!(error instanceof ArcadeSponsorUnavailableError)) throw error; setSponsored(false); hash = await payGas(); }
      } else hash = await payGas();
      save({ id: id.toString(), pending: hash, pendingType: "submit" }); setMessage("Waiting for Sepolia confirmation…");
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Submission reverted.");
      save({ id: id.toString() }); await showResult(id);
    } catch (error) { setPhase("error"); notify("error", errorText(error, "Could not submit the arrangement.")); }
  }

  async function recover() {
    try {
    if (!id || !address || !publicClient) {
      const saved = key ? JSON.parse(localStorage.getItem(key) || "{}") as Saved : {};
      if (saved.pending) { window.location.reload(); return; }
      if (address && publicClient) {
        const games = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getPlayerGames", args: [address] }) as bigint[];
        const latest = games.at(-1);
        if (latest) {
          const game = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getGame", args: [latest] }) as readonly [Hex, number, number, bigint, boolean, boolean];
          if (game[2] === 1 || (game[2] === 2 && !game[4])) {
            setId(latest); save({ id: latest.toString() });
            if (game[2] === 2) await showResult(latest); else await reveal(latest);
            return;
          }
        }
      }
      await create(); return;
    }
      const game = await publicClient.readContract({ address: contractAddress, abi: contractAbi, functionName: "getGame", args: [id] }) as readonly [Hex, number, number, bigint, boolean, boolean];
      if (game[2] === 2) await showResult(id); else await reveal(id);
    } catch (error) { setPhase("error"); notify("error", errorText(error, "Could not recover the game.")); }
  }

  async function settleLegacy() {
    if (!legacyPending || !address || !publicClient) return;
    try {
      setMessage("Verifying your earlier Classic result…");
      const ciphertext = await publicClient.readContract({ address: SEPOLIA_CONTRACTS.arcade, abi: colorSnapArcadeAbi, functionName: "getPublicResultCiphertext", args: [legacyPending] }) as Hex;
      const proof = await decryptPublicBooleanWithProof({ publicClient, ciphertext });
      const payGas = () => writeContractAsync({ address: SEPOLIA_CONTRACTS.gaslessArcade, abi: colorSnapGaslessArcadeAbi, functionName: "finalizeLegacyResult", args: [legacyPending, [...proof.cleartexts], proof.decryptionProof], chainId: SEPOLIA_CHAIN_ID, gas: BigInt(1_500_000) });
      let hash: Hex;
      if (await canSponsor()) {
        try { hash = await relayArcade({ action: "finalizeLegacy", player: address, gameId: legacyPending.toString(), cleartexts: proof.cleartexts.map(String), proof: proof.decryptionProof }); }
        catch (error) { if (!(error instanceof ArcadeSponsorUnavailableError)) throw error; setSponsored(false); hash = await payGas(); }
      } else hash = await payGas();
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Earlier result could not be recorded.");
      setLegacyPending(undefined);
      await loadStats();
      notify("success", "Your earlier Classic result is on the leaderboard.");
    } catch (error) { notify("error", errorText(error, "Could not finish the earlier Classic game.")); }
  }

  function reset() { save({ dismissed: true }); setId(undefined); setTarget([]); setHasPattern(false); setPieces(Array.from({ length: nextSize }, (_, i) => i)); setSelected(undefined); setPhase("idle"); setMessage("Create a puzzle to begin."); }
  return { id, target, hasPattern, pieces, selected, size: id ? size : nextSize, completedGames, points, legacyPending, sponsored, phase, message, choose, create, submit, recover, settleLegacy, reset };
}
