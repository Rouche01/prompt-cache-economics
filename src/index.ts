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

/** Per-step usage from a finished multi-step run. */
export type RunStepUsage = {
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  /** Uncached input tokens this step. Missing counts as 0. */
  inputTokens?: number;
  /** Not used in cache win/hurt; included in run totals. Missing counts as 0. */
  outputTokens?: number;
};

/** Caller-supplied list prices. Presets stay multipliers only. */
export type RunPriceTable = {
  inputUsdPerMTok: number;
  cacheWriteUsdPerMTok: number;
  cacheReadUsdPerMTok: number;
  outputUsdPerMTok?: number;
};

export type EvaluateRunOptions = {
  writeMultiplier?: number;
  readMultiplier?: number;
  preset?: PresetName;
  prices?: RunPriceTable;
};

export type RunTotals = {
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  inputTokens: number;
  outputTokens: number;
};

export type RunSavings = {
  /** Uncached + C + R (plain input tokens). */
  plainInputTokens: number;
  /** Uncached + writeMult·C + readMult·R (token-equivalents at the base rate). */
  cachedInputCostTokens: number;
  /** plainInputTokens − cachedInputCostTokens. */
  inputTokensSaved: number;
  /** 1 − economics.inputCostRatio; null when C+R is 0. */
  inputSaveRatio: number | null;
  plainInputUsd?: number;
  cachedInputUsd?: number;
  inputUsdSaved?: number;
};

export type RunStepReplay = {
  index: number;
  step: RunStepUsage;
  cumulative: RunTotals;
  /** Score of running totals after this step. Retrospective only. */
  economics: EvaluateResult;
};

export type EvaluateRunResult = {
  totals: RunTotals;
  economics: EvaluateResult;
  savings: RunSavings;
  steps: RunStepReplay[];
  /** First 0-based index where running recommendCaching is true. */
  firstWinStep: number | null;
};

function assertNonNegativeFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite number >= 0`);
  }
}

function resolveRunMultipliers(options: EvaluateRunOptions): CacheMultipliers {
  if (options.preset !== undefined && !(options.preset in presets)) {
    throw new Error(`Unknown preset: ${String(options.preset)}`);
  }
  const base = options.preset ? presets[options.preset] : DEFAULT;
  return {
    writeMultiplier: options.writeMultiplier ?? base.writeMultiplier,
    readMultiplier: options.readMultiplier ?? base.readMultiplier,
  };
}

function stepInputTokens(step: RunStepUsage): number {
  return step.inputTokens ?? 0;
}

function stepOutputTokens(step: RunStepUsage): number {
  return step.outputTokens ?? 0;
}

function validateStep(step: RunStepUsage, index: number): void {
  assertNonNegativeFinite(
    `steps[${index}].cacheCreationInputTokens`,
    step.cacheCreationInputTokens,
  );
  assertNonNegativeFinite(
    `steps[${index}].cacheReadInputTokens`,
    step.cacheReadInputTokens,
  );
  if (step.inputTokens !== undefined) {
    assertNonNegativeFinite(`steps[${index}].inputTokens`, step.inputTokens);
  }
  if (step.outputTokens !== undefined) {
    assertNonNegativeFinite(`steps[${index}].outputTokens`, step.outputTokens);
  }
}

function validatePrices(prices: RunPriceTable): void {
  assertNonNegativeFinite("prices.inputUsdPerMTok", prices.inputUsdPerMTok);
  assertNonNegativeFinite(
    "prices.cacheWriteUsdPerMTok",
    prices.cacheWriteUsdPerMTok,
  );
  assertNonNegativeFinite(
    "prices.cacheReadUsdPerMTok",
    prices.cacheReadUsdPerMTok,
  );
  if (prices.outputUsdPerMTok !== undefined) {
    assertNonNegativeFinite(
      "prices.outputUsdPerMTok",
      prices.outputUsdPerMTok,
    );
  }
}

function computeRunSavings(
  totals: RunTotals,
  writeMultiplier: number,
  readMultiplier: number,
  inputCostRatioValue: number | null,
  prices: RunPriceTable | undefined,
): RunSavings {
  const U = totals.inputTokens;
  const C = totals.cacheCreationInputTokens;
  const R = totals.cacheReadInputTokens;
  const plainInputTokens = U + C + R;
  const cachedInputCostTokens =
    U + writeMultiplier * C + readMultiplier * R;
  const inputTokensSaved = plainInputTokens - cachedInputCostTokens;
  const inputSaveRatio =
    inputCostRatioValue === null ? null : 1 - inputCostRatioValue;

  const savings: RunSavings = {
    plainInputTokens,
    cachedInputCostTokens,
    inputTokensSaved,
    inputSaveRatio,
  };

  if (prices === undefined) {
    return savings;
  }

  validatePrices(prices);
  const perTok = 1e6;
  const plainInputUsd = (plainInputTokens * prices.inputUsdPerMTok) / perTok;
  const cachedInputUsd =
    (U * prices.inputUsdPerMTok +
      C * prices.cacheWriteUsdPerMTok +
      R * prices.cacheReadUsdPerMTok) /
    perTok;

  return {
    ...savings,
    plainInputUsd,
    cachedInputUsd,
    inputUsdSaved: plainInputUsd - cachedInputUsd,
  };
}

/**
 * Score a finished multi-step run: sum steps, replay cumulative C/R after each
 * step, and estimate savings vs no cache. Replay is a post-mortem, not a live
 * cache_control command.
 */
export function evaluatePromptCacheRun(
  steps: RunStepUsage[],
  options: EvaluateRunOptions = {},
): EvaluateRunResult {
  const { writeMultiplier, readMultiplier } = resolveRunMultipliers(options);

  const totals: RunTotals = {
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
  };

  const replay: RunStepReplay[] = [];
  let firstWinStep: number | null = null;

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (step === undefined) {
      throw new Error(`steps[${index}] is missing`);
    }
    validateStep(step, index);

    totals.cacheCreationInputTokens += step.cacheCreationInputTokens;
    totals.cacheReadInputTokens += step.cacheReadInputTokens;
    totals.inputTokens += stepInputTokens(step);
    totals.outputTokens += stepOutputTokens(step);

    const economics = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: totals.cacheCreationInputTokens,
      cacheReadInputTokens: totals.cacheReadInputTokens,
      writeMultiplier,
      readMultiplier,
    });

    if (firstWinStep === null && economics.recommendCaching) {
      firstWinStep = index;
    }

    replay.push({
      index,
      step,
      cumulative: {
        cacheCreationInputTokens: totals.cacheCreationInputTokens,
        cacheReadInputTokens: totals.cacheReadInputTokens,
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
      },
      economics,
    });
  }

  const economics = evaluatePromptCacheEconomics({
    cacheCreationInputTokens: totals.cacheCreationInputTokens,
    cacheReadInputTokens: totals.cacheReadInputTokens,
    writeMultiplier,
    readMultiplier,
  });

  return {
    totals,
    economics,
    savings: computeRunSavings(
      totals,
      writeMultiplier,
      readMultiplier,
      economics.inputCostRatio,
      options.prices,
    ),
    steps: replay,
    firstWinStep,
  };
}
