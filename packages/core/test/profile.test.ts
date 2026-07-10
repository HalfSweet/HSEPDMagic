import { describe, expect, test } from "vitest";

import {
  builtInProfiles,
  ssd1677Profile,
  uc8179Profile,
} from "../src/profiles.js";
import {
  validateControllerProfile,
  validateSelectorContext,
} from "../src/validators.js";

describe("built-in controller profiles", () => {
  test.each(builtInProfiles)("$family profile is valid", (profile) => {
    expect(validateControllerProfile(profile)).toEqual([]);
    expect(profile.selectorContexts.flatMap(validateSelectorContext)).toEqual(
      [],
    );
  });

  test("SSD1677 exposes the manual palettes and both selector modes", () => {
    expect(
      ssd1677Profile.levelPalettes.map((palette) =>
        palette.levels.map((level) => [level.displayName, level.kind]),
      ),
    ).toEqual([
      [
        ["VSS", "zero"],
        ["VSH1", "rail"],
        ["VSL", "rail"],
        ["VSH2", "rail"],
      ],
      [
        ["DCVCOM", "relativeToVcom"],
        ["VSH1 + DCVCOM", "relativeToVcom"],
        ["VSL + DCVCOM", "relativeToVcom"],
        ["N/A", "notAvailable"],
      ],
    ]);
    expect(ssd1677Profile.controllerModes.map((mode) => mode.id)).toEqual([
      "ssd1677-bwr-target",
      "ssd1677-bw-target",
    ]);
    expect(ssd1677Profile.payloadLayouts[0]).toMatchObject({
      commandByte: 0x32,
      payloadLength: 105,
    });
  });

  test("UC8179 exposes manual command lengths, aliases, and active states", () => {
    expect(
      uc8179Profile.payloadLayouts.map((layout) => [
        layout.commandByte,
        layout.payloadLength,
        layout.encodedStateCount,
      ]),
    ).toEqual([
      [0x20, 60, 10],
      [0x21, 42, 7],
      [0x22, 60, 10],
      [0x23, 60, 10],
      [0x24, 60, 10],
      [0x25, 42, 7],
    ]);
    expect(
      uc8179Profile.trackDefinitions.map((track) => [
        track.rawName,
        track.rawAliases ?? [],
      ]),
    ).toContainEqual(["LUTKW", ["LUTR"]]);

    const kw = uc8179Profile.controllerModes.find(
      (mode) => mode.id === "uc8179-kw-old-new-ddx00",
    );
    const kwr = uc8179Profile.controllerModes.find(
      (mode) => mode.id === "uc8179-kwr-ddx00",
    );
    expect(kw?.activeStateCountByTrack["uc8179.lutkw"]).toBe(7);
    expect(kwr?.activeStateCountByTrack["uc8179.lutkw"]).toBe(10);
    expect(kwr?.activeStateCountByTrack["uc8179.lutbd"]).toBe(7);
  });

  test("all eight UC8179 DDX selector contexts match the manual LUT table", () => {
    const rawNames = Object.fromEntries(
      uc8179Profile.selectorContexts.map((context) => [
        context.id,
        context.trackBindings.map((binding) => binding.rawTrackName),
      ]),
    );
    expect(rawNames).toEqual({
      "uc8179-kw-old-new-ddx00": ["LUTWW", "LUTKW", "LUTWK", "LUTKK"],
      "uc8179-kw-old-new-ddx01": ["LUTKK", "LUTWK", "LUTKW", "LUTWW"],
      "uc8179-kw-new-only-ddx10": ["LUTKW", "LUTWK"],
      "uc8179-kw-new-only-ddx11": ["LUTWK", "LUTKW"],
      "uc8179-kwr-ddx00": ["LUTW", "LUTK", "LUTR", "LUTR"],
      "uc8179-kwr-ddx01": ["LUTK", "LUTW", "LUTR", "LUTR"],
      "uc8179-kwr-ddx10": ["LUTR", "LUTR", "LUTW", "LUTK"],
      "uc8179-kwr-ddx11": ["LUTR", "LUTR", "LUTK", "LUTW"],
    });
  });
});
