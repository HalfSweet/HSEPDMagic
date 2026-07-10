import { describe, expect, test } from "vitest";

import { formatCArray } from "../src/codecs.js";
import { uc8179Profile } from "../src/profiles.js";
import {
  compileProjectArtifacts,
  exportRawArtifact,
  formatProjectJson,
  parseProjectJson,
  projectFromPayloads,
} from "../src/projects.js";
import { ucPayload } from "./fixtures.js";

const modeId = "uc8179-kw-old-new-ddx00";
const layoutId = "uc8179.lutkw";

describe("project workflow", () => {
  test("binary, C array, and register imports decode identically", () => {
    const bytes = ucPayload(10, 7, 0xa5);
    const projects = [
      projectFromPayloads(uc8179Profile, [
        {
          id: "c",
          format: "cArray",
          source: formatCArray("lut", bytes),
          controllerModeId: modeId,
          layoutId,
        },
      ]),
      projectFromPayloads(uc8179Profile, [
        {
          id: "bin",
          format: "binaryBlob",
          bytes,
          controllerModeId: modeId,
          layoutId,
          provenance: "input.bin",
        },
      ]),
      projectFromPayloads(uc8179Profile, [
        {
          id: "reg",
          format: "registerPayload",
          bytes,
          controllerModeId: modeId,
          commandByte: 0x22,
        },
      ]),
    ];
    const waveforms = projects.map((project) => {
      const waveform = structuredClone(project.waveformSets[0]!.waveform);
      waveform.id = "same";
      waveform.rawBindings = {};
      return waveform;
    });
    expect(waveforms[1]).toEqual(waveforms[0]);
    expect(waveforms[2]).toEqual(waveforms[0]);
    expect(projects.map((project) => project.rawArtifacts[0]!.format)).toEqual([
      "cArray",
      "binaryBlob",
      "registerPayload",
    ]);
    expect(projects[1]!.rawArtifacts[0]!.provenance).toBe("input.bin");
  });

  test("multi-artifact imports merge tracks in one waveform set", () => {
    const project = projectFromPayloads(uc8179Profile, [
      {
        id: "kw",
        format: "binaryBlob",
        bytes: ucPayload(10, 7),
        controllerModeId: modeId,
        layoutId: "uc8179.lutkw",
      },
      {
        id: "wk",
        format: "binaryBlob",
        bytes: ucPayload(10, 7),
        controllerModeId: modeId,
        layoutId: "uc8179.lutwk",
      },
    ]);
    expect(project.waveformSets).toHaveLength(1);
    expect(
      project.waveformSets[0]!.waveform.tracks.map((track) => track.id),
    ).toEqual(["uc8179.lutkw", "uc8179.lutwk"]);
    expect(compileProjectArtifacts(project, uc8179Profile)).toHaveLength(2);
  });

  test("project JSON keeps schema, layout, command, format, and provenance", () => {
    const project = projectFromPayloads(uc8179Profile, [
      {
        id: "kw",
        format: "binaryBlob",
        bytes: ucPayload(10, 7),
        controllerModeId: modeId,
        layoutId,
        provenance: "source.bin",
      },
    ]);
    const parsed = parseProjectJson(formatProjectJson(project), uc8179Profile);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.rawArtifacts[0]).toMatchObject({
      format: "binaryBlob",
      payloadKind: "registerLutPayload",
      layoutId,
      commandByte: 0x22,
      provenance: "source.bin",
    });
  });

  test("C exports use static const so two translation units can include them", () => {
    const project = projectFromPayloads(uc8179Profile, [
      {
        id: "kw",
        format: "binaryBlob",
        bytes: ucPayload(10, 7),
        controllerModeId: modeId,
        layoutId,
      },
    ]);
    const artifact = compileProjectArtifacts(project, uc8179Profile)[0]!;
    const exported = exportRawArtifact(artifact, uc8179Profile);
    expect(exported.cArray).toMatch(/^static const unsigned char/);
  });
});
