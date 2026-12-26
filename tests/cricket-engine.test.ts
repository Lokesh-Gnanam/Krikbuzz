import { describe, expect, it } from "vitest";
import {
  applyDeliveryToInnings,
  generateSimulatedDelivery,
  type GeneratedDelivery,
} from "@/lib/cricket/engine";
import {
  bucketForOverRuns,
  calculateRunRate,
  calculateStrikeRate,
  deliveryChipLabel,
  formatOvers,
  scorePredictionBucket,
} from "@/lib/cricket/types";

describe("cricket formatting & math", () => {
  it("formats legal balls as quotient.remainder overs", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(1)).toBe("0.1");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(119)).toBe("19.5");
    expect(formatOvers(120)).toBe("20.0");
  });

  it("computes run rate with zero legal-ball guard", () => {
    expect(calculateRunRate(0, 0)).toBe("0.00");
    expect(calculateRunRate(5, 0)).toBe("0.00");
    expect(calculateRunRate(12, 6)).toBe("12.00");
    expect(calculateRunRate(45, 30)).toBe("9.00");
  });

  it("computes strike rate with zero-ball guard", () => {
    expect(calculateStrikeRate(0, 0)).toBe("0.0");
    expect(calculateStrikeRate(30, 20)).toBe("150.0");
  });

  it("labels delivery chips accurately including wides, no-balls, wickets, fours, sixes", () => {
    expect(deliveryChipLabel({ runs: 0, extras: 0, extraType: null, isLegal: true, isWicket: false })).toBe("•");
    expect(deliveryChipLabel({ runs: 4, extras: 0, extraType: null, isLegal: true, isWicket: false })).toBe("4");
    expect(deliveryChipLabel({ runs: 6, extras: 0, extraType: null, isLegal: true, isWicket: false })).toBe("6");
    expect(deliveryChipLabel({ runs: 0, extras: 0, extraType: null, isLegal: true, isWicket: true })).toBe("W");
    expect(deliveryChipLabel({ runs: 1, extras: 1, extraType: "wide", isLegal: false, isWicket: false })).toBe("Wd");
    expect(deliveryChipLabel({ runs: 2, extras: 2, extraType: "wide", isLegal: false, isWicket: false })).toBe("2Wd");
    expect(deliveryChipLabel({ runs: 1, extras: 1, extraType: "noball", isLegal: false, isWicket: false })).toBe("Nb");
    expect(deliveryChipLabel({ runs: 5, extras: 1, extraType: "noball", isLegal: false, isWicket: false })).toBe("5Nb");
  });

  it("scores prediction buckets 10 / 3 / 0 including extras", () => {
    expect(bucketForOverRuns(0)).toBe("0-5");
    expect(bucketForOverRuns(5)).toBe("0-5");
    expect(bucketForOverRuns(6)).toBe("6-10");
    expect(bucketForOverRuns(10)).toBe("6-10");
    expect(bucketForOverRuns(11)).toBe("11+");

    expect(scorePredictionBucket("0-5", 4)).toBe(10);
    expect(scorePredictionBucket("0-5", 7)).toBe(3);
    expect(scorePredictionBucket("0-5", 14)).toBe(0);
    expect(scorePredictionBucket("6-10", 12)).toBe(3);
    expect(scorePredictionBucket("11+", 18)).toBe(10);
    expect(scorePredictionBucket("11+", 2)).toBe(0);
  });
});

describe("innings state transitions", () => {
  const baseState = {
    inningsNo: 1 as const,
    runs: 20,
    wickets: 1,
    legalBalls: 11, // 1.5 overs
    extras: 1,
    targetRuns: null,
  };

  it("treats wides and no-balls as illegal deliveries (legalBalls unchanged)", () => {
    const wide: GeneratedDelivery = {
      batterRuns: 0,
      extras: 1,
      totalRuns: 1,
      extraType: "wide",
      isLegal: false,
      isWicket: false,
      wicketType: null,
    };
    const res = applyDeliveryToInnings(baseState, wide);
    expect(res.legalBalls).toBe(11);
    expect(res.runs).toBe(21);
    expect(res.extras).toBe(2);
    expect(res.overCompleted).toBe(false);
    expect(res.overNo).toBe(1);
    expect(res.ballNo).toBe(6);
    expect(res.shouldSwapStrike).toBe(false);
  });

  it("completes over on 6th legal ball and handles odd-run double-swap correctly", () => {
    const single: GeneratedDelivery = {
      batterRuns: 1,
      extras: 0,
      totalRuns: 1,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
    const res = applyDeliveryToInnings(baseState, single);
    expect(res.legalBalls).toBe(12);
    expect(res.overCompleted).toBe(true);
    // Single swaps strike AND over-end swaps back -> same striker faces next over.
    expect(res.shouldSwapStrike).toBe(false);

    const dot: GeneratedDelivery = {
      batterRuns: 0,
      extras: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
    const dotRes = applyDeliveryToInnings(baseState, dot);
    expect(dotRes.overCompleted).toBe(true);
    expect(dotRes.shouldSwapStrike).toBe(true);
  });

  it("ends innings at 10 wickets", () => {
    const wicket: GeneratedDelivery = {
      batterRuns: 0,
      extras: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType: "bowled",
    };
    const res = applyDeliveryToInnings({ ...baseState, wickets: 9 }, wicket);
    expect(res.wickets).toBe(10);
    expect(res.inningsCompleted).toBe(true);
    expect(res.completionReason).toBe("all_out");
    expect(res.cycleCompleted).toBe(false);
  });

  it("ends chase and cycle immediately when target is reached in innings 2", () => {
    const four: GeneratedDelivery = {
      batterRuns: 4,
      extras: 0,
      totalRuns: 4,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
    const res = applyDeliveryToInnings(
      { inningsNo: 2, runs: 158, wickets: 4, legalBalls: 112, extras: 5, targetRuns: 160 },
      four,
    );
    expect(res.runs).toBe(162);
    expect(res.inningsCompleted).toBe(true);
    expect(res.cycleCompleted).toBe(true);
    expect(res.completionReason).toBe("target_chased");
  });

  it("ends innings when 20 overs are exhausted", () => {
    const dot: GeneratedDelivery = {
      batterRuns: 0,
      extras: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
    const res = applyDeliveryToInnings(
      { inningsNo: 2, runs: 140, wickets: 6, legalBalls: 119, extras: 3, targetRuns: 160 },
      dot,
    );
    expect(res.inningsCompleted).toBe(true);
    expect(res.cycleCompleted).toBe(true);
    expect(res.completionReason).toBe("overs_exhausted");
  });

  it("produces valid invariants across 500 seeded simulated deliveries", () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 500; i++) {
      const d = generateSimulatedDelivery(rng);
      expect(d.totalRuns).toBe(d.batterRuns + d.extras);
      if (d.extraType === "wide" || d.extraType === "noball") {
        expect(d.isLegal).toBe(false);
      } else {
        expect(d.isLegal).toBe(true);
      }
    }
  });
});
