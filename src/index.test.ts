import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  breakEvenReadShare,
  evaluatePromptCacheEconomics,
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
