/**
 * Shared Helius RPC/API client.
 * Reads HELIUS_API_KEY from the environment and constructs RPC + REST URLs.
 */

const HELIUS_RPC_BASE = "https://mainnet.helius-rpc.com";
const HELIUS_API_BASE = "https://api.helius.xyz";

function getApiKey(): string {
  const key = process.env.HELIUS_API_KEY;
  if (!key) {
    throw new Error("HELIUS_API_KEY environment variable is not set.");
  }
  return key;
}

function getRpcUrl(): string {
  return `${HELIUS_RPC_BASE}/?api-key=${getApiKey()}`;
}

/**
 * Send a JSON-RPC request to the Helius RPC endpoint.
 */
export async function rpc(method: string, params?: unknown): Promise<unknown> {
  const payload: Record<string, unknown> = {
    jsonrpc: "2.0",
    id: 1,
    method,
  };
  if (params !== undefined) {
    payload.params = params;
  }

  const resp = await fetch(getRpcUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });

  if (!resp.ok) {
    throw new Error(`Helius RPC HTTP ${resp.status}: ${await resp.text()}`);
  }

  const data = (await resp.json()) as Record<string, unknown>;
  if (data.error) {
    const err = data.error as Record<string, unknown>;
    throw new Error(`Helius RPC error in ${method}: ${JSON.stringify(err)}`);
  }
  return data.result;
}

/**
 * Call the Helius Enhanced Transactions (parse) REST API.
 */
export async function fetchEnhancedTransaction(signature: string): Promise<Record<string, unknown> | null> {
  const apiKey = getApiKey();
  const url = `${HELIUS_API_BASE}/v0/transactions/?api-key=${apiKey}`;

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactions: [signature] }),
      signal: AbortSignal.timeout(15_000),
    });

    if (resp.ok) {
      const data = (await resp.json()) as Record<string, unknown>[];
      if (data && data.length > 0) {
        return data[0];
      }
    }
  } catch {
    // Enhanced API unavailable, caller will fall back
  }
  return null;
}

/**
 * Standard Solana getTransaction RPC call with jsonParsed encoding.
 */
export async function fetchRawTransaction(signature: string): Promise<Record<string, unknown> | null> {
  const result = await rpc("getTransaction", [
    signature,
    { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 },
  ]);
  return (result as Record<string, unknown>) ?? null;
}
