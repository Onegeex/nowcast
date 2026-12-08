import type { Metadata } from "next";
import { Fraunces, Outfit } from "next/font/google";
import { Providers } from "@/components/Providers";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

const sans = Outfit({ subsets: ["latin"], variable: "--font-sans" });
const serif = Fraunces({ subsets: ["latin"], variable: "--font-serif" });

export const metadata: Metadata = {
  title: "Nowcast — hedge the cost of living",
  description: "Long or short a country's CPI on Solana devnet. The perp mark is the expected value of a ladder of prediction markets.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${sans.variable} ${serif.variable}`}>
        <div className="banner">
          <strong>Devnet · test funds only.</strong> Nothing here uses mainnet SOL or real USDC.
        </div>
        <Providers>
          <div className="shell">
            <TopBar />
            {children}
          </div>
        </Providers>
      </body>
    </html>
  );
}
