import { describe, expect, it } from "vitest";
import { createDownsampler, joinPcm, toPcm16 } from "./recorderPcm";

const tone = (hertz: number, sampleRate: number, seconds: number) =>
  Float32Array.from({ length: Math.round(sampleRate * seconds) }, (_, index) =>
    Math.sin((2 * Math.PI * hertz * index) / sampleRate),
  );

// The loudest sample once the filter has settled.
const settledPeak = (samples: Float32Array) =>
  samples
    .subarray(samples.length >> 1)
    .reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);

describe("createDownsampler", () => {
  it("yields the new rate's count of samples", () => {
    const from48 = createDownsampler(48_000, 16_000)(tone(440, 48_000, 1));
    expect(Math.abs(from48.length - 16_000)).toBeLessThanOrEqual(1);
    const from441 = createDownsampler(44_100, 16_000)(tone(440, 44_100, 1));
    expect(Math.abs(from441.length - 16_000)).toBeLessThanOrEqual(1);
  });

  it("keeps a voice-band tone at its level", () => {
    for (const rate of [48_000, 44_100]) {
      const out = createDownsampler(rate, 16_000)(tone(1000, rate, 0.5));
      expect(settledPeak(out)).toBeGreaterThan(0.95);
      expect(settledPeak(out)).toBeLessThan(1.05);
    }
  });

  it("removes most of a tone the new rate cannot hold", () => {
    const out = createDownsampler(48_000, 16_000)(tone(12_000, 48_000, 0.5));
    expect(settledPeak(out)).toBeLessThan(0.1);
  });

  it("gives the same samples whatever the chunking", () => {
    for (const rate of [48_000, 44_100]) {
      const input = tone(700, rate, 0.25);
      const whole = createDownsampler(rate, 16_000)(input);
      const chunked = createDownsampler(rate, 16_000);
      const parts: number[] = [];
      // Uneven chunks, one of them empty.
      const sizes = [128, 1, 0, 2048, 333, 4096];
      let offset = 0;
      for (let turn = 0; offset < input.length; turn++) {
        const size = sizes[turn % sizes.length];
        parts.push(...chunked(input.subarray(offset, offset + size)));
        offset += size;
      }
      expect(parts).toHaveLength(whole.length);
      for (let index = 0; index < whole.length; index++) {
        expect(parts[index]).toBeCloseTo(whole[index], 6);
      }
    }
  });

  it("leaves a stream already at the rate, or under it, alone", () => {
    const input = tone(440, 16_000, 0.01);
    expect(createDownsampler(16_000, 16_000)(input)).toBe(input);
    expect(createDownsampler(8000, 16_000)(input)).toBe(input);
  });
});

describe("toPcm16", () => {
  it("scales to 16 bits and clips at full scale", () => {
    expect([...toPcm16(Float32Array.of(0, 1, -1, 0.5, -0.5, 2, -2))]).toEqual([
      0, 32767, -32768, 16384, -16384, 32767, -32768,
    ]);
  });
});

describe("joinPcm", () => {
  it("lays chunks end to end", () => {
    expect([
      ...joinPcm([Int16Array.of(1, 2), new Int16Array(0), Int16Array.of(3)]),
    ]).toEqual([1, 2, 3]);
  });

  it("cuts off at the most samples allowed", () => {
    const chunks = [
      Int16Array.of(1, 2, 3),
      Int16Array.of(4, 5),
      Int16Array.of(6),
    ];
    expect([...joinPcm(chunks, 4)]).toEqual([1, 2, 3, 4]);
    expect([...joinPcm(chunks, 3)]).toEqual([1, 2, 3]);
    expect([...joinPcm(chunks, 4.9)]).toEqual([1, 2, 3, 4]);
    expect([...joinPcm(chunks, 0)]).toEqual([]);
    expect([...joinPcm(chunks, 100)]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
