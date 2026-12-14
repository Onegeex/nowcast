import type { ConnectionConfig } from "@solana/web3.js";

export const RPC_POOL = [
  process.env.NEXT_PUBLIC_SOLANA_RPC || "https://api.devnet.solana.com",
  "https://solana-devnet.api.onfinality.io/public",
  "https://devnet.rpcpool.com",
];

let cursor = 0;

export const rpcFetch: typeof fetch = async (_input, init) => {
  let last: Response | null = null;
  for (let attempt = 0; attempt < RPC_POOL.length + 1; attempt++) {
    const url = RPC_POOL[cursor % RPC_POOL.length];
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status !== 503) return res;
      last = res;
    } catch {
      last = null;
    }
    cursor++;
    await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
  }
  return last || fetch(RPC_POOL[0], init);
};

export const connectionConfig: ConnectionConfig = {
  commitment: "confirmed",
  fetch: rpcFetch,
  disableRetryOnRateLimit: true,
};
