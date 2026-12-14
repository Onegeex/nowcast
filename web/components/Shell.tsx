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
        <Link href="/portfolio" className="pill nav-port" aria-label="Portfolio">
          <span className="full">Portfolio</span>
          <span className="short">Pf</span>
        </Link>
        <Link href="/" className="brand" aria-label="Nowcast">
          <strong>
            NOW<span>CAST</span>
          </strong>
          <small>Cost-of-living desk</small>
        </Link>
        <div className="nav-actions">
          <div className="pill read-only">{connected ? (usdc == null ? "…" : `${fmtUsd(usdc)} test USDC`) : "Read only"}</div>
          <button className="btn slim faucet-btn" aria-label="Get test USDC" disabled={!connected || busy !== null} onClick={() => faucet()}>
            <span className="full">{busy === "Test USDC" ? "Minting…" : "Get test USDC"}</span>
            <span className="short">{busy === "Test USDC" ? "…" : "+"}</span>
          </button>
          <WalletMultiButton />
        </div>
      </header>
      {children}
      <Toasts receipt={receipt} error={error} />
    </>
  );
}
