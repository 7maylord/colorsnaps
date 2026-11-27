import type { Hex } from "viem";

export class ArcadeSponsorUnavailableError extends Error {}

export async function arcadeSponsorAvailable(): Promise<boolean> {
  try {
    const response = await fetch("/api/arcade", { cache: "no-store" });
    if (!response.ok) return false;
    const result: unknown = await response.json();
    return typeof result === "object" && result !== null && "sponsored" in result && result.sponsored === true;
  } catch { return false; }
}

export async function relayArcade(body: Record<string, unknown>): Promise<Hex> {
  const response = await fetch("/api/arcade", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result: unknown = await response.json();
  if (!response.ok || typeof result !== "object" || result === null || !("hash" in result) || typeof result.hash !== "string") {
    const detail = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Classic gas sponsor is unavailable.";
    if (response.status === 503) throw new ArcadeSponsorUnavailableError(detail);
    throw new Error(detail);
  }
  return result.hash as Hex;
}
