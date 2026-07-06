import { expect, test } from "vitest";

import { decodeRawPayload } from "../src/codecs.js";
import {
  ssd1677Profile,
  ssdBwrTargetColorContext,
  uc8179Profile,
  ucKwOldNewContext,
} from "../src/profiles.js";
import {
  inspectRawArtifactRoundTrip,
  renderSelectorContextView,
  renderWaveformTimeline,
} from "../src/renderers.js";
import type { ControllerProfile, WaveformIR } from "../src/schema.js";
import { assertNoErrors } from "../src/validators.js";

const waveformFromPayload = (
  id: string,
  profile: typeof uc8179Profile | typeof ssd1677Profile,
  bytes: readonly number[],
  layoutId: string,
): WaveformIR => {
  const decoded = decodeRawPayload(
    id,
    profile,
    bytes,
    "registerPayload",
    layoutId,
  );

  assertNoErrors(decoded.diagnostics);
  expect(decoded.waveform).toBeDefined();

  return decoded.waveform;
};

test("renders UC state tables as timeline entries", () => {
  const bytes = Array.from({ length: 10 }, (_, state) => [
    0b00011011,
    state + 1,
    state + 2,
    state + 3,
    state + 4,
    state + 5,
  ]).flat();
  const waveform = waveformFromPayload(
    "uc8179-lutkw",
    uc8179Profile,
    bytes,
    "uc8179.lutkw",
  );
  const timeline = renderWaveformTimeline(waveform);
  const track = timeline.tracks[0];
  const firstEntry = track?.entries[0];

  expect(timeline.storageModel).toBe("ucPerTrackStateTable");
  expect(track?.entries).toHaveLength(40);
  expect(firstEntry?.path).toBe("tracks.uc8179.lutkw.states.0.phases.0");
  expect(firstEntry?.level.rawCode).toBe(0);
  expect(firstEntry?.frames.raw).toBe(1);
  expect(firstEntry?.repeat.raw).toBe(5);
});

test("renders SSD shared timing as per-track timeline entries", () => {
  const bytes = Array(105).fill(0);

  for (let lut = 0; lut < 5; lut += 1) {
    for (let group = 0; group < 10; group += 1) {
      bytes[lut * 10 + group] = 0b00011011;
    }
  }
  for (let group = 0; group < 10; group += 1) {
    const offset = 50 + group * 5;

    bytes[offset] = group + 1;
    bytes[offset + 1] = group + 2;
    bytes[offset + 2] = group + 3;
    bytes[offset + 3] = group + 4;
    bytes[offset + 4] = group + 5;
  }

  const waveform = waveformFromPayload(
    "ssd1677-lut",
    ssd1677Profile,
    bytes,
    "ssd1677.writeLutRegister",
  );
  const timeline = renderWaveformTimeline(waveform);
  const track = timeline.tracks[0];
  const firstEntry = track?.entries[0];

  expect(timeline.storageModel).toBe("ssdSharedTiming");
  expect(timeline.tracks).toHaveLength(5);
  expect(track?.entries).toHaveLength(40);
  expect(firstEntry?.path).toBe("tracks.ssd1677.lut0.sharedTiming.0.phases.0");
  expect(firstEntry?.level.rawCode).toBe(0);
  expect(firstEntry?.frames.raw).toBe(1);
  expect(firstEntry?.repeat.raw).toBe(5);
});

test("inspects register payload round-trip differences", () => {
  const bytes = Array.from({ length: 10 }, (_, state) => [
    0b00011011,
    state + 1,
    state + 2,
    state + 3,
    state + 4,
    state + 5,
  ]).flat();
  const decoded = decodeRawPayload(
    "uc8179-lutkw",
    uc8179Profile,
    bytes,
    "registerPayload",
    "uc8179.lutkw",
  );

  assertNoErrors(decoded.diagnostics);

  const inspection = inspectRawArtifactRoundTrip(
    decoded.rawArtifact,
    uc8179Profile,
  );

  expect(inspection.waveformRoundTrip).toBe(true);
  expect(inspection.originalLength).toBe(60);
  expect(inspection.encodedLength).toBe(60);
  expect(inspection.differences).toEqual([]);
  expect(inspection.traces).toHaveLength(90);
});

test("reports byte mismatches as round-trip diagnostics", () => {
  const layout = ssd1677Profile.payloadLayouts?.[0];

  expect(layout).toBeDefined();
  if (!layout) {
    throw new Error("SSD1677 profile has a payload layout");
  }

  const extendedLayout = { ...layout, payloadLength: 106 };
  const profile: ControllerProfile = {
    ...ssd1677Profile,
    rawByteLayout: extendedLayout,
    payloadLayouts: [extendedLayout],
  };
  const bytes = Array(106).fill(0) as number[];

  bytes[105] = 0xab;

  const inspection = inspectRawArtifactRoundTrip(
    {
      id: "ssd1677-extra-byte",
      kind: "registerPayload",
      profileId: profile.id,
      layoutId: extendedLayout.id,
      payloadKind: "registerPayload",
      bytes,
    },
    profile,
  );

  expect(inspection.differences).toHaveLength(1);
  expect(inspection.differences[0]?.byteOffset).toBe(105);
  expect(inspection.diagnostics).toContainEqual({
    severity: "error",
    code: "roundTrip.byteMismatch",
    message: "round-trip changed 1 byte",
    path: "bytes.105",
  });
});

test("renders selector class bindings", () => {
  const view = renderSelectorContextView(ssdBwrTargetColorContext);
  const redAlias = view.classes.find((entry) => entry.classId === "class11");

  expect(view.id).toBe("ssd_bwr_target_color");
  expect(view.transitionMatrix).toBeUndefined();
  expect(view.classes).toHaveLength(4);
  expect(view.classes[0]?.inputValues).toEqual({ targetRed: 0, targetBW: 0 });
  expect(redAlias?.trackId).toBe("ssd1677.lut3");
  expect(redAlias?.aliasOf).toBe("ssd1677.lut2");
});

test("renders old/new selector contexts as transition matrices", () => {
  const view = renderSelectorContextView(ucKwOldNewContext);
  const matrix = view.transitionMatrix;

  expect(matrix?.rowInputId).toBe("old");
  expect(matrix?.columnInputId).toBe("new");
  expect(matrix?.rows).toHaveLength(2);
  expect(matrix?.rows[0]?.[1]?.displayLabel).toBe("W -> K");
  expect(matrix?.rows[1]?.[0]?.trackId).toBe("uc8179.lutkw");
});
