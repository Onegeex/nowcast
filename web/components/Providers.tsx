"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DemoKeyWallet } from "@/lib/demoWallet";
import { RPC_ENDPOINT } from "@/lib/deployment";
import { connectionConfig } from "@/lib/rpc";
import "@solana/wallet-adapter-react-ui/styles.css";

export function Providers({ children }: { children: ReactNode }) {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (window.__NOWCAST_SECRET) setDemo(true);
  }, []);
  const wallets = useMemo(
    () => [...(demo ? [new DemoKeyWallet()] : []), new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [demo]
  );
  return (
    <ConnectionProvider endpoint={RPC_ENDPOINT} config={connectionConfig}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
