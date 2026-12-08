"use client";

import { motion } from "framer-motion";

const STEPS = [
  { n: "01", t: "Ladder", d: "Each upcoming CPI print is a stack of yes/no questions. Above 3.4%? Above 3.5%? The book is a constant-product complete set, paid in test USDC." },
  { n: "02", t: "Distribution", d: "The yes prices are a survival function. We force them downhill so a crossed book still implies a real probability distribution." },
  { n: "03", t: "Perp mark", d: "The expected value of that distribution is the live mark. Longs and shorts settle against it, with funding pulling the premium back to the ladder." },
  { n: "04", t: "The print", d: "On release day the oracle posts the official number with a bond. Anyone can dispute. No dispute, and the ladder and the perp snap to the print." },
];

export function HowItWorks() {
  return (
    <section className="section">
      <h2 className="display">Ladder → distribution → mark → print</h2>
      <div className="steps">
        {STEPS.map((s, i) => (
          <motion.article
            key={s.n}
            className="step"
            initial={{ opacity: 1, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 * i, duration: 0.4 }}
          >
            <em>{s.n}</em>
            <h3>{s.t}</h3>
            <p>{s.d}</p>
          </motion.article>
        ))}
      </div>
    </section>
  );
}
