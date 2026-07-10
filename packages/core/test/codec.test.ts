import { describe, expect, test } from "vitest";

import {
  decodeRawPayload,
  encodeWaveformPayload,
  formatCArray,
  parseCArray,
} from "../src/codecs.js";
import { ssd1677Profile, uc8179Profile } from "../src/profiles.js";
import { assertNoErrors } from "../src/validators.js";
import { ssdPayload, ucPayload } from "./fixtures.js";

describe("artifact codecs", () => {
  test("C arrays accept comments and export internal-linkage declarations", () => {
    const bytes = parseCArray(
      "const unsigned char lut[] = { 0x00, 17, 255 }; // ok",
    );
    expect(bytes).toEqual([0, 17, 255]);
    expect(formatCArray("lut", bytes)).toContain(
      "static const unsigned char lut[3]",
    );
    expect(parseCArray(formatCArray("lut", bytes))).toEqual(bytes);
  });

  test("SSD zero timing decodes to skip/repeatOne and round-trips", () => {
    const bytes = Array(105).fill(0) as number[];
    bytes.splice(100, 5, 1, 2, 3, 4, 5);
    const decoded = decodeRawPayload("ssd-zero", ssd1677Profile, bytes, {
      format: "binaryBlob",
      controllerModeId: "ssd1677-bwr-target",
      layoutId: "ssd1677.writeLutRegister",
    });
    assertNoErrors(decoded.diagnostics);
    expect(decoded.waveform?.sharedTiming?.[0]?.phases[0]?.frames).toEqual({
      raw: 0,
      semantic: 0,
      special: "skip",
    });
    expect(decoded.waveform?.sharedTiming?.[0]?.repeat).toEqual({
      raw: 0,
      semantic: 1,
      special: "repeatOne",
    });
    expect(
      encodeWaveformPayload(
        "ssd-zero-out",
        decoded.waveform!,
        ssd1677Profile,
        "ssd1677.writeLutRegister",
        {
          controllerModeId: "ssd1677-bwr-target",
          baseArtifact: decoded.rawArtifact,
        },
      ).bytes,
    ).toEqual(bytes);
  });

  test("UC KW decodes seven states and preserves three inactive states", () => {
    const bytes = ucPayload(10, 7, 0xa5);
    const decoded = decodeRawPayload("kw-tail", uc8179Profile, bytes, {
      format: "registerPayload",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      commandByte: 0x22,
    });
    assertNoErrors(decoded.diagnostics);
    expect(decoded.rawArtifact.layoutId).toBe("uc8179.lutkw");
    expect(decoded.waveform?.tracks[0]?.states).toHaveLength(7);
    expect(
      decoded.traces.filter((trace) => trace.kind === "inactive"),
    ).toHaveLength(18);

    const waveform = structuredClone(decoded.waveform!);
    waveform.tracks[0]!.states![0]!.frames[0] = {
      raw: 9,
      semantic: 9,
      special: "none",
    };
    const encoded = encodeWaveformPayload(
      "kw-tail-out",
      waveform,
      uc8179Profile,
      "uc8179.lutkw",
      {
        controllerModeId: "uc8179-kw-old-new-ddx00",
        baseArtifact: decoded.rawArtifact,
      },
    );
    const changed = encoded.bytes.flatMap((byte, index) =>
      byte === bytes[index] ? [] : [index],
    );
    expect(changed).toEqual([1]);
    expect(encoded.bytes.slice(42)).toEqual(bytes.slice(42));
  });

  test("UC zero repeat and all-zero frames carry stop semantics", () => {
    const decoded = decodeRawPayload(
      "uc-zero",
      uc8179Profile,
      Array(60).fill(0),
      {
        format: "binaryBlob",
        controllerModeId: "uc8179-kw-old-new-ddx00",
        layoutId: "uc8179.lutkw",
      },
    );
    assertNoErrors(decoded.diagnostics);
    expect(decoded.waveform?.tracks[0]?.states?.[0]?.repeat).toEqual({
      raw: 0,
      semantic: 0,
      special: "stop",
    });
    expect(
      encodeWaveformPayload(
        "uc-zero-out",
        decoded.waveform!,
        uc8179Profile,
        "uc8179.lutkw",
        {
          controllerModeId: "uc8179-kw-old-new-ddx00",
          baseArtifact: decoded.rawArtifact,
        },
      ).bytes,
    ).toEqual(Array(60).fill(0));
  });

  test("new encodes zero-initialize bytes that have no active field", () => {
    const decoded = decodeRawPayload("kw", uc8179Profile, ucPayload(10, 7), {
      format: "binaryBlob",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      layoutId: "uc8179.lutkw",
    });
    const encoded = encodeWaveformPayload(
      "kw-new",
      decoded.waveform!,
      uc8179Profile,
      "uc8179.lutkw",
      { controllerModeId: "uc8179-kw-old-new-ddx00" },
    );
    expect(encoded.bytes.slice(42)).toEqual(Array(18).fill(0));
  });

  test("manual level packing decodes four palette entries", () => {
    const decoded = decodeRawPayload("ssd", ssd1677Profile, ssdPayload(), {
      format: "cArray",
      controllerModeId: "ssd1677-bwr-target",
      layoutId: "ssd1677.writeLutRegister",
    });
    expect(
      decoded.waveform?.tracks[0]?.phaseLevels
        ?.slice(0, 4)
        .map((level) => [level.rawCode, level.displayName]),
    ).toEqual([
      [0, "VSS"],
      [1, "VSH1"],
      [2, "VSL"],
      [3, "VSH2"],
    ]);
  });
});
