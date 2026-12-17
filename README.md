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

## CLI

```bash
npx prompt-cache-economics --create 12870 --read 8578 --preset anthropicSonnet5m
```

Exit `0` if caching is recommended, `2` otherwise.

## Non-goals

- No Anthropic SDK / HTTP
- No product-specific metrics or UI
