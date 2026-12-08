"use client";

import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import Link from "next/link";
import { useNowcast } from "@/lib/chain";
import { fmtUsd } from "@/lib/math";

export function TopBar() {
  const { usdc, faucet, busy, connected } = useNowcast();
  return (
    <header className="top">
      <Link href="/" className="brand">
        <b>Nowcast</b>
        <span>Hedge the cost of living</span>
      </Link>
      <div className="top-actions">
        <div className="balance">{connected ? (usdc == null ? "…" : `${fmtUsd(usdc)} test USDC`) : "Devnet wallet"}</div>
        <button className="btn secondary" disabled={!connected || busy !== null} onClick={() => faucet()}>
          {busy === "Test USDC" ? "Minting…" : "Get test USDC"}
        </button>
        <WalletMultiButton />
      </div>
    </header>
  );
}
