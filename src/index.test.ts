import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  breakEvenReadShare,
  evaluatePromptCacheEconomics,
  evaluatePromptCacheRun,
  inputCostRatio,
} from "./index.js";

describe("breakEvenReadShare", () => {
  it("matches Anthropic Sonnet 5m (1.25 / 0.05)", () => {
    const s = breakEvenReadShare(1.25, 0.05);
    assert.ok(Math.abs(s - 0.2083333333) < 1e-9);
  });

  it("matches default 0.1× read (~0.1667)", () => {
    const s = breakEvenReadShare(1.25, 0.1);
    assert.ok(Math.abs(s - 0.25 / 1.15) < 1e-9);
  });
});

describe("evaluatePromptCacheEconomics", () => {
  it("s = 0 → ratio 1.25, recommend false", () => {
    const r = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 1000,
      cacheReadInputTokens: 0,
      writeMultiplier: 1.25,
      readMultiplier: 0.05,
    });
    assert.equal(r.readShare, 0);
    assert.equal(r.inputCostRatio, 1.25);
    assert.equal(r.recommendCaching, false);
  });

  it("near break-even s ≈ 0.21", () => {
    // C=79, R=21 → s=0.21
    const r = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 79,
      cacheReadInputTokens: 21,
      writeMultiplier: 1.25,
      readMultiplier: 0.05,
    });
    assert.ok(r.readShare !== null && Math.abs(r.readShare - 0.21) < 1e-9);
    assert.ok(r.inputCostRatio !== null && r.inputCostRatio < 1.01);
    assert.ok(r.inputCostRatio !== null && r.inputCostRatio > 0.99);
  });

  it("s = 0.4 → ratio ~0.77, recommend true", () => {
    const r = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 60,
      cacheReadInputTokens: 40,
      writeMultiplier: 1.25,
      readMultiplier: 0.05,
    });
    assert.equal(r.readShare, 0.4);
    assert.ok(r.inputCostRatio !== null && Math.abs(r.inputCostRatio - 0.77) < 1e-9);
    assert.equal(r.recommendCaching, true);
  });

  it("s = 1 → ratio = readMult", () => {
    const r = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 100,
      writeMultiplier: 1.25,
      readMultiplier: 0.05,
    });
    assert.equal(r.readShare, 1);
    assert.equal(r.inputCostRatio, 0.05);
    assert.equal(r.recommendCaching, true);
  });

  it("C = R = 0 → null shares, recommend false", () => {
    const r = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
    });
    assert.equal(r.readShare, null);
    assert.equal(r.inputCostRatio, null);
    assert.equal(r.recommendCaching, false);
  });
});

describe("inputCostRatio", () => {
  it("returns null when total is zero", () => {
    assert.equal(inputCostRatio(0, 0, 1.25, 0.05), null);
  });
});

describe("evaluatePromptCacheRun", () => {
  const writeMultiplier = 1.25;
  const readMultiplier = 0.05;

  it("sums steps and scores totals like evaluatePromptCacheEconomics", () => {
    const steps = [
      {
        cacheCreationInputTokens: 4000,
        cacheReadInputTokens: 0,
        inputTokens: 100,
        outputTokens: 50,
      },
      {
        cacheCreationInputTokens: 3000,
        cacheReadInputTokens: 2000,
        inputTokens: 200,
        outputTokens: 80,
      },
    ];

    const run = evaluatePromptCacheRun(steps, {
      writeMultiplier,
      readMultiplier,
    });

    assert.deepEqual(run.totals, {
      cacheCreationInputTokens: 7000,
      cacheReadInputTokens: 2000,
      inputTokens: 300,
      outputTokens: 130,
    });

    const expected = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 7000,
      cacheReadInputTokens: 2000,
      writeMultiplier,
      readMultiplier,
    });
    assert.deepEqual(run.economics, expected);
  });

  it("replays cumulative C/R and sets firstWinStep when reads cross break-even", () => {
    const steps = [
      { cacheCreationInputTokens: 4000, cacheReadInputTokens: 0 },
      { cacheCreationInputTokens: 3000, cacheReadInputTokens: 2000 },
      { cacheCreationInputTokens: 2000, cacheReadInputTokens: 4000 },
    ];

    const run = evaluatePromptCacheRun(steps, {
      writeMultiplier,
      readMultiplier,
    });

    assert.equal(run.steps.length, 3);
    assert.equal(run.steps[0]?.economics.recommendCaching, false);
    assert.equal(run.steps[0]?.economics.readShare, 0);
    assert.deepEqual(run.steps[0]?.cumulative, {
      cacheCreationInputTokens: 4000,
      cacheReadInputTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
    });

    // After step 1: C=7000 R=2000 → s ≈ 0.222 > 0.2083
    assert.equal(run.steps[1]?.economics.recommendCaching, true);
    assert.ok(
      run.steps[1]?.economics.readShare !== null &&
        Math.abs(run.steps[1].economics.readShare - 2000 / 9000) < 1e-12,
    );
    assert.equal(run.steps[2]?.economics.recommendCaching, true);
    assert.equal(run.firstWinStep, 1);
    assert.equal(run.economics.recommendCaching, true);
  });

  it("computes token-equivalent and USD savings vs no cache", () => {
    const steps = [
      {
        cacheCreationInputTokens: 1000,
        cacheReadInputTokens: 4000,
        inputTokens: 500,
        outputTokens: 999,
      },
    ];
    const prices = {
      inputUsdPerMTok: 3,
      cacheWriteUsdPerMTok: 3.75,
      cacheReadUsdPerMTok: 0.15,
    };

    const withoutPrices = evaluatePromptCacheRun(steps, {
      writeMultiplier,
      readMultiplier,
    });
    assert.equal(withoutPrices.savings.plainInputTokens, 5500);
    assert.equal(withoutPrices.savings.cachedInputCostTokens, 1950);
    assert.equal(withoutPrices.savings.inputTokensSaved, 3550);
    assert.ok(
      withoutPrices.savings.inputSaveRatio !== null &&
        withoutPrices.economics.inputCostRatio !== null &&
        Math.abs(
          withoutPrices.savings.inputSaveRatio -
            (1 - withoutPrices.economics.inputCostRatio),
        ) < 1e-12,
    );
    assert.equal(withoutPrices.savings.plainInputUsd, undefined);
    assert.equal(withoutPrices.savings.cachedInputUsd, undefined);
    assert.equal(withoutPrices.savings.inputUsdSaved, undefined);
    assert.equal(withoutPrices.totals.outputTokens, 999);

    const withPrices = evaluatePromptCacheRun(steps, {
      writeMultiplier,
      readMultiplier,
      prices,
    });
    assert.ok(
      withPrices.savings.plainInputUsd !== undefined &&
        Math.abs(withPrices.savings.plainInputUsd - 0.0165) < 1e-12,
    );
    assert.ok(
      withPrices.savings.cachedInputUsd !== undefined &&
        Math.abs(withPrices.savings.cachedInputUsd - 0.00585) < 1e-12,
    );
    assert.ok(
      withPrices.savings.inputUsdSaved !== undefined &&
        Math.abs(withPrices.savings.inputUsdSaved - 0.01065) < 1e-12,
    );
  });

  it("empty steps → null shares, recommend false", () => {
    const run = evaluatePromptCacheRun([]);
    assert.equal(run.economics.readShare, null);
    assert.equal(run.economics.inputCostRatio, null);
    assert.equal(run.economics.recommendCaching, false);
    assert.equal(run.savings.inputSaveRatio, null);
    assert.equal(run.savings.inputTokensSaved, 0);
    assert.equal(run.firstWinStep, null);
    assert.deepEqual(run.steps, []);
  });

  it("all-zero C/R steps → null shares, recommend false", () => {
    const run = evaluatePromptCacheRun([
      { cacheCreationInputTokens: 0, cacheReadInputTokens: 0, inputTokens: 10 },
      { cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    ]);
    assert.equal(run.economics.readShare, null);
    assert.equal(run.economics.recommendCaching, false);
    assert.equal(run.savings.plainInputTokens, 10);
    assert.equal(run.savings.cachedInputCostTokens, 10);
    assert.equal(run.savings.inputSaveRatio, null);
    assert.equal(run.firstWinStep, null);
  });

  it("applies a named preset", () => {
    const run = evaluatePromptCacheRun(
      [{ cacheCreationInputTokens: 60, cacheReadInputTokens: 40 }],
      { preset: "anthropicDefault5m" },
    );
    const expected = evaluatePromptCacheEconomics({
      cacheCreationInputTokens: 60,
      cacheReadInputTokens: 40,
      writeMultiplier: 1.25,
      readMultiplier: 0.1,
    });
    assert.deepEqual(run.economics, expected);
  });
});
