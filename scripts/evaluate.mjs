// Scores a list of addresses and reports how many would get a warning.
// Usage: npm run evaluate -- domains.txt   (one address per line, "#" for comments)
// Nothing is fetched: addresses are only read as text.
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run evaluate -- domains.txt");
  process.exit(1);
}

const bundle = await build({ entryPoints: ["src/detector/index.ts"], bundle: true, format: "esm", write: false });
const { detect } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const addresses = readFileSync(file, "utf8")
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

const counts = { safe: 0, low: 0, medium: 0, high: 0 };
for (const address of addresses) {
  const { level, score, reasons } = detect(address);
  counts[level]++;
  if (level === "medium" || level === "high") console.log(`${level}\t${score}\t${address}\t${reasons[0].message}`);
}

const warned = counts.medium + counts.high;
const percent = addresses.length ? ((100 * warned) / addresses.length).toFixed(2) : "0.00";
console.log(`\n${addresses.length} addresses: ${warned} warned (${percent}%)`, counts);
