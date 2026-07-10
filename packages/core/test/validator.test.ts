import { describe, expect, test } from "vitest";

import { decodeRawPayload } from "../src/codecs.js";
import { ssd1677Profile, uc8179Profile } from "../src/profiles.js";
import { parseProjectJson, projectFromPayloads } from "../src/projects.js";
import type { EpdLutProject } from "../src/schema.js";
import {
  validateProjectWithProfile,
  validateWaveformWithProfile,
  ValidationError,
} from "../src/validators.js";
import { ssdPayload, ucPayload } from "./fixtures.js";

describe("structured validation", () => {
  test("SSD shape errors identify missing groups, phases, tracks, and levels", () => {
    const decoded = decodeRawPayload("ssd", ssd1677Profile, ssdPayload(), {
      format: "binaryBlob",
      controllerModeId: "ssd1677-bwr-target",
      layoutId: "ssd1677.writeLutRegister",
    });
    const waveform = structuredClone(decoded.waveform!);
    waveform.sharedTiming!.pop();
    waveform.sharedTiming![0]!.phases.pop();
    waveform.tracks.pop();
    waveform.tracks[0]!.phaseLevels!.pop();
    expect(
      validateWaveformWithProfile(
        waveform,
        ssd1677Profile,
        "ssd1677-bwr-target",
      ).map((diagnostic) => diagnostic.code),
    ).toEqual(
      expect.arrayContaining([
        "waveform.ssdTimingGroupCount",
        "waveform.missingTrack",
        "waveform.ssdPhaseLevelCount",
      ]),
    );
  });

  test("UC active state count and EncodedNumber triples are exact", () => {
    const decoded = decodeRawPayload("kw", uc8179Profile, ucPayload(10, 7), {
      format: "registerPayload",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      layoutId: "uc8179.lutkw",
    });
    const waveform = structuredClone(decoded.waveform!);
    waveform.tracks[0]!.states!.pop();
    waveform.tracks[0]!.states![0]!.repeat = {
      raw: 1,
      semantic: 9,
      special: "stop",
    };
    const codes = validateWaveformWithProfile(
      waveform,
      uc8179Profile,
      "uc8179-kw-old-new-ddx00",
    ).map((diagnostic) => diagnostic.code);
    expect(codes).toContain("waveform.ucStateCount");

    waveform.tracks[0]!.states!.push(
      structuredClone(decoded.waveform!.tracks[0]!.states![6]!),
    );
    const tripleCodes = validateWaveformWithProfile(
      waveform,
      uc8179Profile,
      "uc8179-kw-old-new-ddx00",
    ).map((diagnostic) => diagnostic.code);
    expect(tripleCodes).toContain("waveform.encodedSemanticMismatch");
    expect(tripleCodes).toContain("waveform.encodedSpecialMismatch");
  });

  test("command-only register inputs resolve a unique layout", () => {
    const project = projectFromPayloads(uc8179Profile, [
      {
        id: "command-only",
        format: "registerPayload",
        bytes: ucPayload(10, 7),
        controllerModeId: "uc8179-kw-old-new-ddx00",
        commandByte: 0x22,
      },
    ]);
    expect(project.rawArtifacts[0]?.layoutId).toBe("uc8179.lutkw");
  });

  test("layout and command conflicts are rejected before compilation", () => {
    expect(() =>
      projectFromPayloads(uc8179Profile, [
        {
          id: "conflict",
          format: "registerPayload",
          bytes: ucPayload(10, 7),
          controllerModeId: "uc8179-kw-old-new-ddx00",
          layoutId: "uc8179.lutkw",
          commandByte: 0x23,
        },
      ]),
    ).toThrow(/does not match command/);
  });

  test("v1 and malformed nested project JSON return diagnostics", () => {
    expect(() =>
      parseProjectJson(
        JSON.stringify({
          schemaVersion: 1,
          profileId: "ssd1677",
          selectorContexts: [],
          waveformSets: [],
          rawArtifacts: [],
        }),
        ssd1677Profile,
      ),
    ).toThrowError(ValidationError);
    try {
      parseProjectJson(
        JSON.stringify({
          schemaVersion: 2,
          profileId: "ssd1677",
          selectorContexts: [],
          waveformSets: [{ id: "broken", waveform: null }],
          rawArtifacts: [{ id: "broken", bytes: "not-an-array" }],
        }),
        ssd1677Profile,
      );
      throw new Error("expected validation failure");
    } catch (caught) {
      expect(caught).toBeInstanceOf(ValidationError);
      expect((caught as ValidationError).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "codec.invalidBytes" }),
          expect.objectContaining({ code: "project.invalidWaveform" }),
        ]),
      );
    }
  });

  test("project validator checks selector, mode, and artifact bindings", () => {
    const project = projectFromPayloads(uc8179Profile, [
      {
        id: "kw",
        format: "binaryBlob",
        bytes: ucPayload(10, 7),
        controllerModeId: "uc8179-kw-old-new-ddx00",
        layoutId: "uc8179.lutkw",
      },
    ]);
    const broken = structuredClone(project);
    broken.waveformSets[0]!.controllerModeId = "uc8179-kwr-ddx00";
    const codes = validateProjectWithProfile(broken, uc8179Profile).map(
      (diagnostic) => diagnostic.code,
    );
    expect(codes).toContain("project.rawBindingModeMismatch");
    expect(codes).toContain("waveform.ucStateCount");
  });

  test("deeply malformed project fields never escape as runtime errors", () => {
    const project = projectFromPayloads(ssd1677Profile, [
      {
        id: "ssd",
        format: "binaryBlob",
        bytes: ssdPayload(),
        controllerModeId: "ssd1677-bwr-target",
        layoutId: "ssd1677.writeLutRegister",
      },
    ]);
    const malformed = structuredClone(project) as unknown as {
      metadata: unknown;
      waveformSets: Array<{
        waveform: {
          levelPalettes: unknown[];
          rawBindings: unknown;
          sharedTiming: Array<{ phases: unknown[] }>;
        };
      }>;
    };
    malformed.metadata = [];
    malformed.waveformSets[0]!.waveform.levelPalettes = [null];
    malformed.waveformSets[0]!.waveform.rawBindings = [];
    malformed.waveformSets[0]!.waveform.sharedTiming[0]!.phases[0] = null;

    const diagnostics = validateProjectWithProfile(
      malformed as unknown as EpdLutProject,
      ssd1677Profile,
    );
    expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual(
      expect.arrayContaining([
        "project.invalidMetadata",
        "waveform.invalidLevelPalette",
        "waveform.invalidRawBindings",
        "waveform.invalidTimingPhase",
      ]),
    );
  });
});
