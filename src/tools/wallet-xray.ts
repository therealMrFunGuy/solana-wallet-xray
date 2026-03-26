/**
 * Solana Wallet X-Ray tool.
 * Analyzes any Solana wallet: SOL balance, token holdings, NFT collections,
 * recent transactions, and whale status.
 */

import { rpc } from "../utils/helius.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lamportsToSol(lamports: number): number {
  return lamports / 1_000_000_000;
}

function shortAddr(addr: string): string {
  if (addr.length > 12) return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
  return addr;
}

function whaleStatus(sol: number): string {
  if (sol >= 100) return "WHALE (>=100 SOL)";
  if (sol >= 10) return "DOLPHIN (>=10 SOL)";
  if (sol >= 1) return "FISH (>=1 SOL)";
  return "SHRIMP (<1 SOL)";
}

function whaleEmoji(sol: number): string {
  if (sol >= 100) return "🐋";
  if (sol >= 10) return "🐬";
  if (sol >= 1) return "🐟";
  return "🦐";
}

function formatAmount(amount: number): string {
  if (amount >= 1_000_000) return amount.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (amount >= 1) return amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return amount.toFixed(6);
}

// ---------------------------------------------------------------------------
// Data fetchers
// ---------------------------------------------------------------------------

async function getSolBalance(wallet: string): Promise<number> {
  const result = (await rpc("getBalance", [wallet])) as { value?: number } | null;
  if (!result) return 0;
  return lamportsToSol(result.value ?? 0);
}

interface TokenAccount {
  mint: string;
  amount: number;
  decimals: number;
}

async function getTokenAccounts(wallet: string): Promise<TokenAccount[]> {
  const result = (await rpc("getTokenAccountsByOwner", [
    wallet,
    { programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
    { encoding: "jsonParsed" },
  ])) as { value?: Array<Record<string, unknown>> } | null;

  if (!result?.value) return [];

  const tokens: TokenAccount[] = [];
  for (const acc of result.value) {
    const account = acc.account as Record<string, unknown> | undefined;
    const data = account?.data as Record<string, unknown> | undefined;
    const parsed = data?.parsed as Record<string, unknown> | undefined;
    const info = parsed?.info as Record<string, unknown> | undefined;
    const amountInfo = info?.tokenAmount as Record<string, unknown> | undefined;
    const uiAmount = amountInfo?.uiAmount as number | null | undefined;
    if (uiAmount && uiAmount > 0) {
      tokens.push({
        mint: (info?.mint as string) ?? "unknown",
        amount: uiAmount,
        decimals: (amountInfo?.decimals as number) ?? 0,
      });
    }
  }
  tokens.sort((a, b) => b.amount - a.amount);
  return tokens;
}

interface NftEntry {
  name: string;
  collection: string;
  image: string;
  id: string;
  compressed: boolean;
}

async function getNfts(wallet: string): Promise<{ nfts: NftEntry[]; cnfts: NftEntry[] }> {
  const result = (await rpc("searchAssets", {
    ownerAddress: wallet,
    tokenType: "nonFungible",
    page: 1,
    limit: 100,
    displayOptions: { showCollectionMetadata: true },
  })) as { items?: Array<Record<string, unknown>> } | null;

  if (!result?.items) return { nfts: [], cnfts: [] };

  const nfts: NftEntry[] = [];
  const cnfts: NftEntry[] = [];

  for (const item of result.items) {
    const content = item.content as Record<string, unknown> | undefined;
    const metadata = content?.metadata as Record<string, unknown> | undefined;
    const name = (metadata?.name as string) ?? "Unknown NFT";
    const grouping = (item.grouping as Array<Record<string, string>>) ?? [];

    let collection = "";
    for (const g of grouping) {
      if (g.group_key === "collection") {
        collection = g.group_value ?? "";
      }
    }

    let image = "";
    const files = (content?.files as Array<Record<string, string>>) ?? [];
    if (files.length > 0) {
      image = files[0].uri ?? "";
    }

    const compression = item.compression as Record<string, unknown> | undefined;
    const isCompressed = (compression?.compressed as boolean) ?? false;

    const entry: NftEntry = {
      name,
      collection,
      image,
      id: (item.id as string) ?? "",
      compressed: isCompressed,
    };

    if (isCompressed) cnfts.push(entry);
    else nfts.push(entry);
  }

  return { nfts, cnfts };
}

interface TxSignature {
  signature: string;
  blockTime: number | null;
  confirmationStatus: string | null;
  err: unknown;
  memo: string | null;
}

async function getRecentTxns(wallet: string, limit = 10): Promise<TxSignature[]> {
  const result = (await rpc("getSignaturesForAddress", [wallet, { limit }])) as TxSignature[] | null;
  return result ?? [];
}

interface TokenMeta {
  name: string;
  symbol: string;
}

async function getTokenMetadataBatch(mints: string[]): Promise<Record<string, TokenMeta>> {
  if (mints.length === 0) return {};
  const batch = mints.slice(0, 20);
  const result = (await rpc("getAssetBatch", { ids: batch })) as Array<Record<string, unknown>> | null;
  if (!result) return {};

  const meta: Record<string, TokenMeta> = {};
  for (const item of result) {
    const mintId = (item.id as string) ?? "";
    const content = item.content as Record<string, unknown> | undefined;
    const metadata = content?.metadata as Record<string, unknown> | undefined;
    const name = (metadata?.name as string) ?? "";
    const symbol = (metadata?.symbol as string) ?? "";
    meta[mintId] = { name, symbol };
  }
  return meta;
}

// ---------------------------------------------------------------------------
// Main analysis function
// ---------------------------------------------------------------------------

export async function analyzeWallet(walletAddress: string): Promise<string> {
  // Basic validation
  if (walletAddress.length < 32 || walletAddress.length > 44) {
    throw new Error(`Invalid Solana address: ${walletAddress}`);
  }

  // Fetch all data in parallel
  const [solBalance, tokens, { nfts, cnfts }, txns] = await Promise.all([
    getSolBalance(walletAddress),
    getTokenAccounts(walletAddress),
    getNfts(walletAddress),
    getRecentTxns(walletAddress),
  ]);

  // Resolve token metadata for top holdings
  const topMints = tokens.slice(0, 20).map((t) => t.mint);
  const metadata = await getTokenMetadataBatch(topMints);

  const totalNfts = nfts.length + cnfts.length;
  const lines: string[] = [];

  // Header
  lines.push("# Solana Wallet X-Ray");
  lines.push("");
  lines.push(`**Target:** \`${walletAddress}\``);
  lines.push(`**Scanned:** ${new Date().toISOString()}`);
  lines.push("");
  lines.push("---");

  // Balance & Whale Status
  lines.push("");
  lines.push("## Wallet Summary");
  lines.push("");
  lines.push(`| Metric | Value |`);
  lines.push(`|--------|-------|`);
  lines.push(`| **SOL Balance** | ${solBalance.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} SOL |`);
  lines.push(`| **Status** | ${whaleEmoji(solBalance)} ${whaleStatus(solBalance)} |`);
  lines.push(`| **Tokens** | ${tokens.length} |`);
  lines.push(`| **NFTs** | ${totalNfts} |`);

  // Token Holdings
  lines.push("");
  lines.push(`## Token Holdings (${tokens.length} token${tokens.length !== 1 ? "s" : ""} found)`);
  lines.push("");

  if (tokens.length === 0) {
    lines.push("_No SPL tokens found._");
  } else {
    lines.push("| # | Amount | Token |");
    lines.push("|---|--------|-------|");
    for (let i = 0; i < Math.min(tokens.length, 15); i++) {
      const tok = tokens[i];
      const meta = metadata[tok.mint];
      const symbol = meta?.symbol || shortAddr(tok.mint);
      const name = meta?.name && meta.name !== symbol ? ` (${meta.name})` : "";
      lines.push(`| ${i + 1} | ${formatAmount(tok.amount)} | **${symbol}**${name} |`);
    }
    if (tokens.length > 15) {
      lines.push("");
      lines.push(`_...and ${tokens.length - 15} more tokens_`);
    }
  }

  // NFT Collection
  lines.push("");
  lines.push(`## NFT Collection (${totalNfts} NFT${totalNfts !== 1 ? "s" : ""} found)`);
  lines.push("");

  if (totalNfts === 0) {
    lines.push("_No NFTs found._");
  } else {
    // Group by collection
    const collections: Record<string, string[]> = {};
    const standalone: string[] = [];
    const allNfts = [...nfts, ...cnfts];

    for (const nft of allNfts) {
      if (nft.collection) {
        if (!collections[nft.collection]) collections[nft.collection] = [];
        collections[nft.collection].push(nft.name);
      } else {
        standalone.push(nft.name);
      }
    }

    const collEntries = Object.entries(collections).sort((a, b) => b[1].length - a[1].length);
    if (collEntries.length > 0) {
      lines.push("### Collections");
      lines.push("");
      for (const [collAddr, names] of collEntries.slice(0, 10)) {
        const sample = names[0];
        let collLabel: string;
        if (sample.includes(" #")) {
          collLabel = sample.split(" #")[0];
        } else if (sample.includes("#")) {
          collLabel = sample.split("#")[0].trim();
        } else {
          collLabel = shortAddr(collAddr);
        }
        if (!collLabel) collLabel = shortAddr(collAddr);
        const marker = names.length >= 5 ? "🔥" : "📁";
        lines.push(`- ${marker} **${collLabel}** x${names.length} (\`${shortAddr(collAddr)}\`)`);
      }
      if (collEntries.length > 10) {
        lines.push(`- _...and ${collEntries.length - 10} more collections_`);
      }
    }

    if (standalone.length > 0) {
      lines.push("");
      lines.push("### Standalone NFTs");
      lines.push("");
      for (const name of standalone.slice(0, 8)) {
        lines.push(`- 🎨 ${name}`);
      }
      if (standalone.length > 8) {
        lines.push(`- _...and ${standalone.length - 8} more_`);
      }
    }

    if (cnfts.length > 0) {
      lines.push("");
      lines.push(`> Includes ${cnfts.length} compressed NFT${cnfts.length !== 1 ? "s" : ""}`);
    }
  }

  // Recent Activity
  lines.push("");
  lines.push(`## Recent Activity (last ${txns.length} transactions)`);
  lines.push("");

  if (txns.length === 0) {
    lines.push("_No recent transactions found._");
  } else {
    const success = txns.filter((tx) => tx.confirmationStatus === "finalized" && tx.err === null).length;
    const failed = txns.length - success;

    lines.push(`✅ ${success} successful / ❌ ${failed} failed`);
    lines.push("");
    lines.push("| Status | Time | Signature | Memo |");
    lines.push("|--------|------|-----------|------|");

    for (const tx of txns.slice(0, 10)) {
      const status = tx.err === null ? "✅" : "❌";
      let timeStr = "";
      if (tx.blockTime) {
        const dt = new Date(tx.blockTime * 1000);
        timeStr = `${String(dt.getUTCMonth() + 1).padStart(2, "0")}/${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
      }
      const sig = tx.signature;
      const sigShort = sig.length > 20 ? `${sig.slice(0, 8)}...${sig.slice(-8)}` : sig;
      const memo = tx.memo ? tx.memo.slice(0, 40) : "";
      lines.push(`| ${status} | ${timeStr} | \`${sigShort}\` | ${memo} |`);
    }
  }

  // Footer
  lines.push("");
  lines.push("---");
  lines.push("");
  lines.push("**X-Ray Complete**");
  lines.push(`SOL: ${solBalance.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} | Tokens: ${tokens.length} | NFTs: ${totalNfts}`);
  lines.push("");
  lines.push("_Powered by Helius DAS API_");

  return lines.join("\n");
}
