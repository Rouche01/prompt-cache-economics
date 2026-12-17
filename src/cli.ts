#!/usr/bin/env node
import {
  evaluatePromptCacheEconomics,
  presets,
  type PresetName,
} from "./index.js";

function usage(): never {
  console.error(`Usage:
  pce --create <C> --read <R> [--preset <name>] [--write <w>] [--read-mult <r>]
  prompt-cache-economics …   (same)

Presets: ${Object.keys(presets).join(", ")}
Defaults: anthropicSonnet5m (write 1.25, read 0.05)`);
  process.exit(1);
}

function parseArgs(argv: string[]) {
  let create: number | undefined;
  let read: number | undefined;
  let preset: PresetName = "anthropicSonnet5m";
  let writeMult: number | undefined;
  let readMult: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === "--create" && next !== undefined) {
      create = Number(next);
      i++;
    } else if (a === "--read" && next !== undefined) {
      read = Number(next);
      i++;
    } else if (a === "--preset" && next !== undefined) {
      if (!(next in presets)) {
        console.error(`Unknown preset: ${next}`);
        usage();
      }
      preset = next as PresetName;
      i++;
    } else if (a === "--write" && next !== undefined) {
      writeMult = Number(next);
      i++;
    } else if (a === "--read-mult" && next !== undefined) {
      readMult = Number(next);
      i++;
    } else if (a === "--help" || a === "-h") {
      usage();
    } else {
      console.error(`Unknown argument: ${a}`);
      usage();
    }
  }

  if (create === undefined || read === undefined || Number.isNaN(create) || Number.isNaN(read)) {
    usage();
  }

  const base = presets[preset];
  return {
    cacheCreationInputTokens: create,
    cacheReadInputTokens: read,
    writeMultiplier: writeMult ?? base.writeMultiplier,
    readMultiplier: readMult ?? base.readMultiplier,
  };
}

const result = evaluatePromptCacheEconomics(parseArgs(process.argv.slice(2)));

console.log(
  JSON.stringify(
    {
      readShare: result.readShare,
      breakEvenReadShare: result.breakEvenReadShare,
      inputCostRatio: result.inputCostRatio,
      recommendCaching: result.recommendCaching,
      reason: result.reason,
    },
    null,
    2,
  ),
);

process.exit(result.recommendCaching ? 0 : 2);
