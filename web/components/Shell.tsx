"use client";

import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import Link from "next/link";
import { useNowcast } from "@/lib/chain";
import { fmtUsd } from "@/lib/math";
import { Toasts } from "./Toasts";

export function Shell({ children }: { children: React.ReactNode }) {
  const { usdc, faucet, busy, connected, receipt, error } = useNowcast();
  return (
    <>
      <header className="nav">
        <Link href="/portfolio" className="pill">Portfolio</Link>
        <Link href="/" className="brand">
          <strong>
            NOW<span>CAST</span>
          </strong>
          <small>Cost-of-living desk</small>
        </Link>
        <div className="nav-actions">
          <div className="pill">{connected ? (usdc == null ? "…" : `${fmtUsd(usdc)} test USDC`) : "Read only"}</div>
          <button className="btn slim" disabled={!connected || busy !== null} onClick={() => faucet()}>
            {busy === "Test USDC" ? "Minting…" : "Get test USDC"}
          </button>
          <WalletMultiButton />
        </div>
      </header>
      {children}
      <Toasts receipt={receipt} error={error} />
    </>
  );
}
