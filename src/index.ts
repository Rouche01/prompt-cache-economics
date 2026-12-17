/**
 * Prompt-cache economics: break-even math for Anthropic-style cache create/read.
 *
 * C = cache_creation_input_tokens, R = cache_read_input_tokens
 * Win when read share s = R/(C+R) exceeds (writeMult-1)/(writeMult-readMult).
 */

export type CacheMultipliers = {
  writeMultiplier: number;
  readMultiplier: number;
};

export type EvaluateInput = {
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  writeMultiplier?: number;
  readMultiplier?: number;
};

export type EvaluateResult = {
  readShare: number | null;
  breakEvenReadShare: number;
  inputCostRatio: number | null;
  recommendCaching: boolean;
  reason: string;
};

/** Sonnet 5.5 / Opus 5.5 list: 5m write 1.25×, read 0.05× */
export const anthropicSonnet5m: CacheMultipliers = {
  writeMultiplier: 1.25,
  readMultiplier: 0.05,
};

/** Sonnet 5.5 / Opus 5.5 list: 1h write 2.0×, read 0.05× */
export const anthropicSonnet1h: CacheMultipliers = {
  writeMultiplier: 2.0,
  readMultiplier: 0.05,
};

/** “Most models” list: 5m write 1.25×, read 0.10× */
export const anthropicDefault5m: CacheMultipliers = {
  writeMultiplier: 1.25,
  readMultiplier: 0.1,
};

export const presets = {
  anthropicSonnet5m,
  anthropicSonnet1h,
  anthropicDefault5m,
} as const;

export type PresetName = keyof typeof presets;

/**
 * Minimum read share s = R/(C+R) needed for cached input cost < plain input cost.
 */
export function breakEvenReadShare(
  writeMultiplier: number,
  readMultiplier: number,
): number {
  const denom = writeMultiplier - readMultiplier;
  if (denom <= 0) {
    throw new Error(
      `writeMultiplier (${writeMultiplier}) must be greater than readMultiplier (${readMultiplier})`,
    );
  }
  return (writeMultiplier - 1) / denom;
}

/**
 * Cached input cost relative to plain input: (w·C + r·R) / (C + R).
 * Equivalent to: writeMult - (writeMult - readMult) * s
 */
export function inputCostRatio(
  cacheCreationInputTokens: number,
  cacheReadInputTokens: number,
  writeMultiplier: number,
  readMultiplier: number,
): number | null {
  const total = cacheCreationInputTokens + cacheReadInputTokens;
  if (total <= 0) return null;
  return (
    (writeMultiplier * cacheCreationInputTokens +
      readMultiplier * cacheReadInputTokens) /
    total
  );
}

const DEFAULT = anthropicSonnet5m;

/**
 * Score observed (or estimated) cache create/read tokens against break-even.
 */
export function evaluatePromptCacheEconomics(
  input: EvaluateInput,
): EvaluateResult {
  const writeMultiplier = input.writeMultiplier ?? DEFAULT.writeMultiplier;
  const readMultiplier = input.readMultiplier ?? DEFAULT.readMultiplier;
  const C = input.cacheCreationInputTokens;
  const R = input.cacheReadInputTokens;

  if (C < 0 || R < 0) {
    throw new Error("cacheCreationInputTokens and cacheReadInputTokens must be >= 0");
  }

  const be = breakEvenReadShare(writeMultiplier, readMultiplier);
  const total = C + R;

  if (total <= 0) {
    return {
      readShare: null,
      breakEvenReadShare: be,
      inputCostRatio: null,
      recommendCaching: false,
      reason: "No cache create or read tokens observed; cannot score economics.",
    };
  }

  const s = R / total;
  const ratio = inputCostRatio(C, R, writeMultiplier, readMultiplier)!;
  const recommendCaching = ratio < 1;

  const reason = recommendCaching
    ? `Read share ${(s * 100).toFixed(1)}% exceeds break-even ${(be * 100).toFixed(1)}% (input cost ratio ${ratio.toFixed(3)}).`
    : `Read share ${(s * 100).toFixed(1)}% is at or below break-even ${(be * 100).toFixed(1)}% (input cost ratio ${ratio.toFixed(3)}).`;

  return {
    readShare: s,
    breakEvenReadShare: be,
    inputCostRatio: ratio,
    recommendCaching,
    reason,
  };
}
