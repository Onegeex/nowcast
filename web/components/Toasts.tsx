"use client";

import { useEffect, useState } from "react";

type Item = { id: string; kind: "ok" | "bad"; text: string; href?: string };

export function Toasts({
  receipt,
  error,
}: {
  receipt: { label: string; sig: string } | null;
  error: string | null;
}) {
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    if (!receipt) return;
    const id = receipt.sig;
    setItems((xs) => {
      if (xs.some((x) => x.id === id)) return xs;
      const item: Item = { id, kind: "ok", text: receipt.label, href: `https://explorer.solana.com/tx/${receipt.sig}?cluster=devnet` };
      return [...xs, item].slice(-4);
    });
    const t = setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 8000);
    return () => clearTimeout(t);
  }, [receipt]);
  useEffect(() => {
    if (!error) return;
    const id = `e-${error.slice(0, 40)}-${Date.now()}`;
    const item: Item = { id, kind: "bad", text: error };
    setItems((xs) => [...xs, item].slice(-4));
    const t = setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 9000);
    return () => clearTimeout(t);
  }, [error]);
  if (!items.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={item.kind === "bad" ? "toast bad" : "toast"}>
          <div>{item.text}</div>
          {item.href ? (
            <a href={item.href} target="_blank" rel="noreferrer">
              View on Explorer
            </a>
          ) : null}
        </div>
      ))}
    </div>
  );
}
