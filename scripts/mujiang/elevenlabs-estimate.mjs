import { readFileSync } from "node:fs";
import { estimateBatch, readCharacterLimit } from "../../plugins/mujiang-elevenlabs/billing.mjs";

try {
  if (process.argv.length !== 3) throw new Error("用法：node scripts/mujiang/elevenlabs-estimate.mjs 台词.json");
  const lines = JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""));
  const estimate = estimateBatch(lines, readCharacterLimit());
  console.log(JSON.stringify(estimate, null, 2));
  if (estimate.overLimit.length) process.exitCode = 2;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
