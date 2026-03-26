#!/usr/bin/env node
/**
 * Solana Wallet X-Ray MCP Server
 *
 * Analyzes any Solana wallet: SOL balance, top token holdings,
 * NFT collections, recent transactions, and whale status.
 * Requires HELIUS_API_KEY env var.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { analyzeWallet } from "./tools/wallet-xray.js";

const server = new McpServer({
  name: "solana-wallet-xray",
  version: "1.0.0",
});

server.tool(
  "solana_wallet_xray",
  "Analyze any Solana wallet: SOL balance, top token holdings (with names via DAS), NFT collections, recent transactions, and whale status. Requires HELIUS_API_KEY env var.",
  {
    wallet_address: z.string().describe("Solana wallet address (base58, 32-44 chars)"),
  },
  async ({ wallet_address }) => {
    try {
      const result = await analyzeWallet(wallet_address);
      return { content: [{ type: "text", text: result }] };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { content: [{ type: "text", text: `Error analyzing wallet: ${message}` }], isError: true };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Solana Wallet X-Ray MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
