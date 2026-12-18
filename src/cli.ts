#!/usr/bin/env node
import { readFileSync } from "node:fs";
import {
  evaluatePromptCacheEconomics,
  evaluatePromptCacheRun,
  presets,
  type EvaluateRunOptions,
  type PresetName,
  type RunPriceTable,
  type RunStepUsage,
} from "./index.js";

function usage(): never {
  console.error(`Usage:
  pce --create <C> --read <R> [--preset <name>] [--write <w>] [--read-mult <r>]
  pce --run <steps.json> [--preset <name>] [--write <w>] [--read-mult <r>] [--prices <prices.json>]
  prompt-cache-economics …   (same)

Presets: ${Object.keys(presets).join(", ")}
Defaults: anthropicSonnet5m (write 1.25, read 0.05)
steps.json = RunStepUsage[]
prices.json = RunPriceTable (optional; token-equivalent savings only if omitted)`);
  process.exit(1);
}

function isPresetName(value: string): value is PresetName {
  return value in presets;
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Failed to read ${path}: ${message}`);
    process.exit(1);
  }
}

function parseSteps(raw: unknown, path: string): RunStepUsage[] {
  if (!Array.isArray(raw)) {
    console.error(`${path} must be a JSON array of RunStepUsage`);
    process.exit(1);
  }
  return raw.map((item, index) => {
    if (item === null || typeof item !== "object") {
      console.error(`${path}[${index}] must be an object`);
      process.exit(1);
    }
    const step = item as Record<string, unknown>;
    if (
      typeof step.cacheCreationInputTokens !== "number" ||
      typeof step.cacheReadInputTokens !== "number"
    ) {
      console.error(
        `${path}[${index}] requires numeric cacheCreationInputTokens and cacheReadInputTokens`,
      );
      process.exit(1);
    }
    const parsed: RunStepUsage = {
      cacheCreationInputTokens: step.cacheCreationInputTokens,
      cacheReadInputTokens: step.cacheReadInputTokens,
    };
    if (step.inputTokens !== undefined) {
      if (typeof step.inputTokens !== "number") {
        console.error(`${path}[${index}].inputTokens must be a number`);
        process.exit(1);
      }
      parsed.inputTokens = step.inputTokens;
    }
    if (step.outputTokens !== undefined) {
      if (typeof step.outputTokens !== "number") {
        console.error(`${path}[${index}].outputTokens must be a number`);
        process.exit(1);
      }
      parsed.outputTokens = step.outputTokens;
    }
    return parsed;
  });
}

function parsePrices(raw: unknown, path: string): RunPriceTable {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    console.error(`${path} must be a RunPriceTable object`);
    process.exit(1);
  }
  const prices = raw as Record<string, unknown>;
  if (
    typeof prices.inputUsdPerMTok !== "number" ||
    typeof prices.cacheWriteUsdPerMTok !== "number" ||
    typeof prices.cacheReadUsdPerMTok !== "number"
  ) {
    console.error(
      `${path} requires numeric inputUsdPerMTok, cacheWriteUsdPerMTok, and cacheReadUsdPerMTok`,
    );
    process.exit(1);
  }
  const parsed: RunPriceTable = {
    inputUsdPerMTok: prices.inputUsdPerMTok,
    cacheWriteUsdPerMTok: prices.cacheWriteUsdPerMTok,
    cacheReadUsdPerMTok: prices.cacheReadUsdPerMTok,
  };
  if (prices.outputUsdPerMTok !== undefined) {
    if (typeof prices.outputUsdPerMTok !== "number") {
      console.error(`${path}.outputUsdPerMTok must be a number`);
      process.exit(1);
    }
    parsed.outputUsdPerMTok = prices.outputUsdPerMTok;
  }
  return parsed;
}

function parseArgs(argv: string[]) {
  let create: number | undefined;
  let read: number | undefined;
  let runPath: string | undefined;
  let pricesPath: string | undefined;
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
    } else if (a === "--run" && next !== undefined) {
      runPath = next;
      i++;
    } else if (a === "--prices" && next !== undefined) {
      pricesPath = next;
      i++;
    } else if (a === "--preset" && next !== undefined) {
      if (!isPresetName(next)) {
        console.error(`Unknown preset: ${next}`);
        usage();
      }
      preset = next;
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

  const base = presets[preset];
  const writeMultiplier = writeMult ?? base.writeMultiplier;
  const readMultiplier = readMult ?? base.readMultiplier;

  if (runPath !== undefined) {
    if (create !== undefined || read !== undefined) {
      console.error("Use either --run or --create/--read, not both");
      usage();
    }
    const options: EvaluateRunOptions = {
      preset,
      writeMultiplier,
      readMultiplier,
    };
    if (pricesPath !== undefined) {
      options.prices = parsePrices(readJsonFile(pricesPath), pricesPath);
    }
    return {
      mode: "run" as const,
      steps: parseSteps(readJsonFile(runPath), runPath),
      options,
    };
  }

  if (pricesPath !== undefined) {
    console.error("--prices requires --run");
    usage();
  }

  if (
    create === undefined ||
    read === undefined ||
    Number.isNaN(create) ||
    Number.isNaN(read)
  ) {
    usage();
  }

  return {
    mode: "pair" as const,
    input: {
      cacheCreationInputTokens: create,
      cacheReadInputTokens: read,
      writeMultiplier,
      readMultiplier,
    },
  };
}

const parsed = parseArgs(process.argv.slice(2));

if (parsed.mode === "run") {
  const result = evaluatePromptCacheRun(parsed.steps, parsed.options);
  console.log(
    JSON.stringify(
      {
        totals: result.totals,
        economics: result.economics,
        savings: result.savings,
        firstWinStep: result.firstWinStep,
        steps: result.steps,
      },
      null,
      2,
    ),
  );
  process.exit(result.economics.recommendCaching ? 0 : 2);
}

const result = evaluatePromptCacheEconomics(parsed.input);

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
