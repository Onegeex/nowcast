"use client";

import { useEffect, useRef, useState } from "react";

export function Num({ value, digits = 2, suffix = "" }: { value: number; digits?: number; suffix?: string }) {
  const [n, setN] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 520);
      const eased = 1 - (1 - p) ** 3;
      setN(start + (value - start) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span className="num">
      {n.toFixed(digits)}
      {suffix}
    </span>
  );
}
