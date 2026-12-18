# prompt-cache-economics

Tiny zero-runtime-dependency TypeScript utility that scores Anthropic-style prompt-cache **write/read** economics from observed (or estimated) tokens and recommends engage vs skip.

## Why

Blog calculators assume a fixed prefix reused N times. Agent runs produce uneven **C** (`cache_creation_input_tokens`) and **R** (`cache_read_input_tokens`). This package scores that case with model-aware multipliers (Sonnet 5.5 / Opus 5.5 use **0.05×** cache read, not 0.1×).

## Install

```bash
npm install prompt-cache-economics
# or from a sibling clone:
# npm install ../prompt-cache-economics
```

## API

```ts
import {
  evaluatePromptCacheEconomics,
  breakEvenReadShare,
  presets,
} from "prompt-cache-economics";

const result = evaluatePromptCacheEconomics({
  cacheCreationInputTokens: 12870,
  cacheReadInputTokens: 8578,
  ...presets.anthropicSonnet5m,
});

// result.recommendCaching, result.inputCostRatio, result.readShare, ...
```

### Whole-run scoring

Score a **finished** multi-step run (per-step usage). The run scorer sums steps, then calls `evaluatePromptCacheEconomics`. Per-step output is a **replay** of running C/R after each step — a post-mortem, not a live instruction to toggle `cache_control`.

```ts
import { evaluatePromptCacheRun, presets } from "prompt-cache-economics";

const run = evaluatePromptCacheRun(
  [
    { cacheCreationInputTokens: 4000, cacheReadInputTokens: 0, inputTokens: 200 },
    { cacheCreationInputTokens: 3000, cacheReadInputTokens: 2000, inputTokens: 180 },
    { cacheCreationInputTokens: 2000, cacheReadInputTokens: 4000, inputTokens: 160 },
  ],
  {
    preset: "anthropicSonnet5m",
    // optional list prices; omit for token-equivalent savings only
    prices: {
      inputUsdPerMTok: 3,
      cacheWriteUsdPerMTok: 3.75,
      cacheReadUsdPerMTok: 0.15,
    },
  },
);

// run.economics, run.savings, run.steps, run.firstWinStep
```

`firstWinStep` is the first 0-based index where **running** `recommendCaching` is true: “after which step did this run’s cache become a win?” Useful for the **next** similar run. It is not a command for the run that already happened. The next run still needs a seed write before any read.

Empty `steps` or all-zero C/R → same null-share / recommend false behavior as the single-pair evaluator.

Consumers (for example Incident Desk) collect per-step usage, call `evaluatePromptCacheRun`, and render Evidence themselves. This package does not include product UI, MCP, or mid-run Auto.

### Presets

| Preset | Write | Read |
|---|---|---|
| `anthropicSonnet5m` (default) | 1.25× | 0.05× |
| `anthropicSonnet1h` | 2.0× | 0.05× |
| `anthropicDefault5m` | 1.25× | 0.10× |

Pass custom `writeMultiplier` / `readMultiplier` for other providers.

## Math

| Path | Input cost (× base rate) |
|---|---|
| No cache | `C + R` |
| Cached | `writeMult · C + readMult · R` |

```text
s = R / (C + R)
inputCostRatio = writeMult - (writeMult - readMult) · s
# win when s > (writeMult - 1) / (writeMult - readMult)
# Sonnet 5m: s > ≈ 0.2083
```

### Run savings vs no cache

For a finished run with uncached `U`, create `C`, read `R`:

| Path | Input cost (× base rate) |
|---|---|
| No cache | `U + C + R` |
| Cached | `U + writeMult·C + readMult·R` |

```text
inputTokensSaved = C·(1 - writeMult) + R·(1 - readMult)
inputSaveRatio   = 1 - inputCostRatio    # null if no C/R
```

Output is unchanged by prompt cache; it is included in run totals, not in the cache win/hurt line.

If `prices` is set (caller-supplied; presets stay multipliers):

```text
plainInputUsd  = (U+C+R) * inputUsdPerMTok / 1e6
cachedInputUsd = (U * inputUsdPerMTok + C * cacheWriteUsdPerMTok + R * cacheReadUsdPerMTok) / 1e6
inputUsdSaved  = plainInputUsd - cachedInputUsd
```

## CLI

```bash
npx pce --create 12870 --read 8578 --preset anthropicSonnet5m
# full name also works: npx prompt-cache-economics …

# finished run: steps.json = RunStepUsage[]
npx pce --run steps.json --preset anthropicSonnet5m
# optional dollar savings:
npx pce --run steps.json --prices prices.json --preset anthropicSonnet5m
```

`--run` prints run totals, economics, savings, `firstWinStep`, and the per-step replay as JSON.

Exit `0` if caching is recommended, `2` otherwise.

## Release

With a clean `main` in sync with `origin`:

```bash
npm run release -- patch   # or minor | major | 0.2.0
```

That bumps `package.json`, commits, tags `v*`, pushes, and creates a GitHub Release. The [Publish](.github/workflows/publish.yml) workflow then runs tests and `npm publish`.

**Auth:** npm Trusted Publisher → GitHub Actions (`Rouche01` / `prompt-cache-economics` / `publish.yml`). Optional repo secret `NPM_TOKEN` only as bootstrap.

## Non-goals

- No Anthropic SDK / HTTP
- No product-specific metrics or UI
- No live mid-run `cache_control` switching (replay is retrospective)

