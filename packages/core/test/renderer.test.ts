import { describe, expect, test } from "vitest";

import { decodeRawPayload } from "../src/codecs.js";
import {
  ssd1677Profile,
  uc8179Profile,
  ucKwOldNewContext,
} from "../src/profiles.js";
import {
  renderSelectorContextView,
  renderWaveformTimeline,
} from "../src/renderers.js";
import { ssdPayload, ucPayload } from "./fixtures.js";

describe("compact renderers", () => {
  test("SSD timeline is ten repeated blocks rather than materialized frames", () => {
    const decoded = decodeRawPayload("ssd", ssd1677Profile, ssdPayload(), {
      format: "registerPayload",
      controllerModeId: "ssd1677-bwr-target",
      layoutId: "ssd1677.writeLutRegister",
    });
    const timeline = renderWaveformTimeline(decoded.waveform!, ssd1677Profile);
    const track = timeline.tracks[0]!;
    expect(timeline.tracks).toHaveLength(5);
    expect(track.blocks).toHaveLength(10);
    expect(track.blocks[0]).toMatchObject({
      startFrame: 0,
      cycleFrames: 10,
      repeatCount: 1,
      totalFrames: 10,
    });
    expect(track.blocks[1]?.startFrame).toBe(10);
    expect(track.totalFrames).toBe(
      track.blocks.reduce((total, block) => total + block.totalFrames, 0),
    );
  });

  test("UC timeline includes the stop state and truncates following states", () => {
    const bytes = ucPayload(10, 7);
    bytes[11] = 0;
    const decoded = decodeRawPayload("uc", uc8179Profile, bytes, {
      format: "registerPayload",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      layoutId: "uc8179.lutkw",
    });
    const timeline = renderWaveformTimeline(decoded.waveform!, uc8179Profile);
    expect(timeline.tracks[0]?.blocks).toHaveLength(2);
    expect(timeline.tracks[0]?.blocks[1]).toMatchObject({
      index: 1,
      status: "stop",
      repeatCount: 0,
      totalFrames: 0,
    });
    expect(timeline.tracks[0]?.totalFrames).toBe(10);
  });

  test("all-zero frame fields stop even when repeat is nonzero", () => {
    const bytes = ucPayload(10, 7);
    bytes.splice(7, 4, 0, 0, 0, 0);
    const decoded = decodeRawPayload("uc", uc8179Profile, bytes, {
      format: "binaryBlob",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      layoutId: "uc8179.lutkw",
    });
    const timeline = renderWaveformTimeline(decoded.waveform!, uc8179Profile);
    expect(timeline.tracks[0]?.blocks[1]?.status).toBe("stop");
    expect(timeline.tracks[0]?.blocks).toHaveLength(2);
  });

  test("old/new selector renders a 2x2 transition matrix", () => {
    const view = renderSelectorContextView(ucKwOldNewContext);
    expect(view.transitionMatrix?.rowInputId).toBe("old");
    expect(view.transitionMatrix?.columnInputId).toBe("new");
    expect(view.transitionMatrix?.rows).toHaveLength(2);
    expect(view.transitionMatrix?.rows[0]).toHaveLength(2);
    expect(view.classes.map((entry) => entry.rawTrackName)).toEqual([
      "LUTWW",
      "LUTKW",
      "LUTWK",
      "LUTKK",
    ]);
  });
});
