import { test } from "vitest";
import {
  bytesFromRawArtifact,
  decodeRawPayload,
  encodeRawPayload,
  encodeWaveformPayload,
  formatCArray,
  parseCArray,
} from "../src/codecs.js";
import {
  ssd1677Profile,
  ssdBwrTargetColorContext,
  ucKwOldNewContext,
  uc8179Profile,
} from "../src/profiles.js";
import {
  compileProjectArtifacts,
  compileProjectArtifactsResult,
  compileProjectExports,
  compileProjectExportsResult,
  compileProjectInspectionResult,
  exportRawArtifact,
  formatProjectJson,
  parseProjectJson,
  projectFromPayloads,
} from "../src/projects.js";
import type {
  EpdLutProject,
  SelectorContext,
  WaveformIR,
} from "../src/schema.js";
import {
  assertNoErrors,
  validateControllerProfile,
  validateProjectWithProfile,
  validateRawArtifactWithProfile,
  validateSelectorContext,
  validateWaveformWithProfile,
  ValidationError,
} from "../src/validators.js";

const assert: (condition: boolean, message: string) => asserts condition = (
  condition,
  message,
) => {
  if (!condition) {
    throw new Error(message);
  }
};

test("core public API contract covers codecs, validators, and project workflow", () => {
  const bytes = parseCArray(`
  const unsigned char lut[3] = {
    0x00, 17, 255 // comment
  };
`);

  assert(bytes.join(",") === "0,17,255", "C array parser keeps byte order");
  assert(
    parseCArray(formatCArray("lut", bytes)).join(",") === bytes.join(","),
    "C array formatter round-trips",
  );
  assert(
    (() => {
      try {
        formatCArray("lut", bytes, 0);
        return false;
      } catch {
        return true;
      }
    })(),
    "C array formatter rejects invalid columns",
  );

  assert(
    (() => {
      try {
        parseCArray("{ -1 }");
        return false;
      } catch {
        return true;
      }
    })(),
    "C array parser rejects negative bytes",
  );
  assert(
    (() => {
      try {
        parseCArray("{ 0xgg }");
        return false;
      } catch {
        return true;
      }
    })(),
    "C array parser rejects malformed hex tokens",
  );
  assert(
    (() => {
      try {
        parseCArray("{ 1 2 }");
        return false;
      } catch {
        return true;
      }
    })(),
    "C array parser rejects missing separators",
  );

  assertNoErrors(validateSelectorContext(ssdBwrTargetColorContext));
  assertNoErrors(validateControllerProfile(ssd1677Profile));
  assertNoErrors(validateControllerProfile(uc8179Profile));
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      kind: "bogus" as unknown as "targetColor",
    }).some((diagnostic) => diagnostic.code === "selector.invalidKind"),
    "selector validator catches invalid context kinds",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      storageModels: ["ssdSharedTiming", "ssdSharedTiming"],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateStorageModel",
    ),
    "profile validator catches duplicate storage models",
  );
  assert(
    (() => {
      try {
        assertNoErrors(
          validateControllerProfile({
            ...ssd1677Profile,
            storageModels: ["ssdSharedTiming", "ssdSharedTiming"],
          }),
        );
        return false;
      } catch (caught) {
        return (
          caught instanceof ValidationError &&
          caught.diagnostics.some(
            (diagnostic) => diagnostic.code === "profile.duplicateStorageModel",
          )
        );
      }
    })(),
    "validation errors expose structured diagnostics",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      storageModels: ["bogus" as unknown as "ssdSharedTiming"],
    }).some((diagnostic) => diagnostic.code === "profile.invalidStorageModel"),
    "profile validator catches invalid storage models",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      payloadKinds: ["rawBytes", "rawBytes"],
    }).some((diagnostic) => diagnostic.code === "profile.duplicatePayloadKind"),
    "profile validator catches duplicate payload kinds",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      payloadKinds: ["bogus" as unknown as "rawBytes"],
    }).some((diagnostic) => diagnostic.code === "profile.invalidPayloadKind"),
    "profile validator catches invalid payload kinds",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      selectorContexts: [ssdBwrTargetColorContext, ssdBwrTargetColorContext],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateSelectorContextId",
    ),
    "profile validator catches duplicate selector contexts",
  );

  const brokenContext: SelectorContext = {
    ...ssdBwrTargetColorContext,
    classes: ssdBwrTargetColorContext.classes.slice(0, 3),
  };

  assert(
    validateSelectorContext(brokenContext).some(
      (diagnostic) => diagnostic.code === "selector.missingClass",
    ),
    "selector validator catches missing coverage",
  );

  const firstSelectorInput = ssdBwrTargetColorContext.inputs[0];
  assert(firstSelectorInput !== undefined, "SSD selector has inputs");
  const firstUcSelectorInput = ucKwOldNewContext.inputs[0];
  assert(firstUcSelectorInput !== undefined, "UC selector has inputs");
  const firstSelectorClass = ssdBwrTargetColorContext.classes[0];
  assert(firstSelectorClass !== undefined, "SSD selector has classes");
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      inputs: [firstSelectorInput, firstSelectorInput],
    }).some((diagnostic) => diagnostic.code === "selector.duplicateInputId"),
    "selector validator catches duplicate inputs",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      inputs: [
        {
          ...firstSelectorInput,
          logicalRole: "bogus" as unknown as "targetRed",
        },
        ...ssdBwrTargetColorContext.inputs.slice(1),
      ],
    }).some((diagnostic) => diagnostic.code === "selector.invalidInputRole"),
    "selector validator catches invalid input roles",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      inputs: [
        {
          ...firstSelectorInput,
          logicalRole: "old",
        },
        ...ssdBwrTargetColorContext.inputs.slice(1),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "selector.inputRoleKindMismatch",
    ),
    "selector validator catches target-color input role conflicts",
  );
  assert(
    validateSelectorContext({
      ...ucKwOldNewContext,
      inputs: [
        {
          ...firstUcSelectorInput,
          logicalRole: "targetBW",
        },
        ...ucKwOldNewContext.inputs.slice(1),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "selector.inputRoleKindMismatch",
    ),
    "selector validator catches old/new input role conflicts",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      inputs: [
        {
          ...firstSelectorInput,
          polarity: "bogus" as unknown as "normal",
        },
        ...ssdBwrTargetColorContext.inputs.slice(1),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "selector.invalidInputPolarity",
    ),
    "selector validator catches invalid input polarities",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      bitOrder: ["targetRed", "missingInput"],
    }).some(
      (diagnostic) => diagnostic.code === "selector.unknownBitOrderInput",
    ),
    "selector validator catches unknown bitOrder inputs",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      bitOrder: ["targetRed"],
    }).some(
      (diagnostic) => diagnostic.code === "selector.missingBitOrderInput",
    ),
    "selector validator catches missing bitOrder inputs",
  );
  const firstSelectorBinding = ssdBwrTargetColorContext.trackBindings[0];
  assert(firstSelectorBinding !== undefined, "SSD selector has bindings");
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      trackBindings: ssdBwrTargetColorContext.trackBindings.slice(0, 3),
    }).some((diagnostic) => diagnostic.code === "selector.missingTrackBinding"),
    "selector validator catches unbound classes",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      trackBindings: [
        firstSelectorBinding,
        ...ssdBwrTargetColorContext.trackBindings,
      ],
    }).some(
      (diagnostic) => diagnostic.code === "selector.duplicateTrackBindingClass",
    ),
    "selector validator catches duplicate class bindings",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      trackBindings: ssdBwrTargetColorContext.trackBindings.map(
        (binding, index) =>
          index === 1
            ? {
                ...binding,
                trackId: firstSelectorBinding.trackId,
                rawTrackName: firstSelectorBinding.rawTrackName,
              }
            : binding,
      ),
    }).some(
      (diagnostic) => diagnostic.code === "selector.duplicateTrackBindingTrack",
    ),
    "selector validator catches duplicate track bindings",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      classes: [
        {
          ...firstSelectorClass,
          effectiveBits: [2, 0] as unknown as readonly (0 | 1)[],
        },
        ...ssdBwrTargetColorContext.classes.slice(1),
      ],
    }).some((diagnostic) => diagnostic.code === "selector.invalidBit"),
    "selector validator catches invalid bit values",
  );
  assert(
    validateSelectorContext({
      ...ssdBwrTargetColorContext,
      trackBindings: ssdBwrTargetColorContext.trackBindings.map((binding) =>
        binding.aliasOf ? { ...binding, aliasOf: "missing.track" } : binding,
      ),
    }).some((diagnostic) => diagnostic.code === "selector.unknownAliasTarget"),
    "selector validator catches unbound alias targets",
  );

  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      selectorContexts: [
        {
          ...ssdBwrTargetColorContext,
          trackBindings: [
            {
              ...firstSelectorBinding,
              rawTrackName: "wrong.raw.track",
            },
            ...ssdBwrTargetColorContext.trackBindings.slice(1),
          ],
        },
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.bindingRawNameMismatch",
    ),
    "profile validator catches selector binding raw name mismatches",
  );

  const firstSsdTrack = ssd1677Profile.trackDefinitions[0];
  if (!firstSsdTrack) {
    throw new Error("SSD1677 profile has at least one track");
  }
  const secondSsdTrack = ssd1677Profile.trackDefinitions[1];
  if (!secondSsdTrack) {
    throw new Error("SSD1677 profile has at least two tracks");
  }

  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      trackDefinitions: [
        {
          ...firstSsdTrack,
          id: "",
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.emptyTrackId"),
    "profile validator catches empty track ids",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      trackDefinitions: [
        {
          ...firstSsdTrack,
          role: "bogus" as unknown as "source",
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.invalidTrackRole"),
    "profile validator catches invalid track roles",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      trackDefinitions: [
        firstSsdTrack,
        { ...secondSsdTrack, rawName: firstSsdTrack.rawName },
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateTrackRawName",
    ),
    "profile validator catches duplicate track raw names",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      trackDefinitions: [
        {
          ...firstSsdTrack,
          paletteId: "missing.palette",
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.unknownTrackPalette"),
    "profile validator catches unknown track palettes",
  );

  const firstSsdPalette = ssd1677Profile.levelPalettes[0];
  assert(firstSsdPalette !== undefined, "SSD1677 profile has a palette");
  const firstSsdLevel = firstSsdPalette.levels[0];
  assert(firstSsdLevel !== undefined, "SSD1677 palette has a level");
  const ssdRawLayout = ssd1677Profile.rawByteLayout;
  assert(ssdRawLayout !== undefined, "SSD1677 profile has a raw layout");
  const ssdPayloadLayout = ssd1677Profile.payloadLayouts?.[0];
  assert(
    ssdPayloadLayout !== undefined,
    "SSD1677 profile has a payload layout",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          id: "",
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.emptyLevelPaletteId"),
    "profile validator catches empty palette ids",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          roles: ["bogus" as unknown as "source"],
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.invalidPaletteRole"),
    "profile validator catches invalid palette roles",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          roles: ["source", "source"],
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.duplicatePaletteRole"),
    "profile validator catches duplicate palette roles",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [firstSsdPalette, firstSsdPalette],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateLevelPaletteId",
    ),
    "profile validator catches duplicate palette ids",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          levels: [firstSsdLevel, firstSsdLevel],
        },
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateLevelRawCode",
    ),
    "profile validator catches duplicate level raw codes",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          levels: [
            {
              ...firstSsdLevel,
              kind: "bogus" as unknown as typeof firstSsdLevel.kind,
            },
          ],
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.invalidLevelKind"),
    "profile validator catches invalid level kinds",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      levelPalettes: [
        {
          ...firstSsdPalette,
          levels: [{ ...firstSsdLevel, rawCode: 256 }],
        },
      ],
    }).some((diagnostic) => diagnostic.code === "profile.invalidLevelRawCode"),
    "profile validator catches invalid level raw codes",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      rawByteLayout: {
        ...ssdRawLayout,
        reservedMaskByOffset: { 105: 0xff },
      },
    }).some(
      (diagnostic) => diagnostic.code === "profile.reservedMaskOutOfBounds",
    ),
    "profile validator catches reserved masks outside payloads",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      rawByteLayout: {
        ...ssdRawLayout,
        byteRanges: [
          { label: "duplicate", offset: 0, length: 1 },
          { label: "duplicate", offset: 1, length: 1 },
        ],
      },
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicateByteRangeLabel",
    ),
    "profile validator catches duplicate byte range labels",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      rawByteLayout: {
        ...ssdRawLayout,
        byteRanges: [{ label: "", offset: 0, length: 1 }],
      },
    }).some((diagnostic) => diagnostic.code === "profile.emptyByteRangeLabel"),
    "profile validator catches empty byte range labels",
  );
  assert(
    validateControllerProfile({
      ...ssd1677Profile,
      rawByteLayout: {
        ...ssdRawLayout,
        byteRanges: [{ label: "empty", offset: 0, length: 0 }],
      },
    }).some((diagnostic) => diagnostic.code === "profile.invalidByteRange"),
    "profile validator catches empty byte ranges",
  );
  const firstUcLayout = uc8179Profile.payloadLayouts?.[0];
  assert(firstUcLayout !== undefined, "UC8179 profile has payload layouts");
  const secondUcLayout = uc8179Profile.payloadLayouts?.[1];
  assert(secondUcLayout !== undefined, "UC8179 profile has multiple layouts");
  const firstUcLayoutTrackId = firstUcLayout.trackId;
  assert(firstUcLayoutTrackId !== undefined, "UC8179 layout has a track");
  const firstUcLayoutCommandByte = firstUcLayout.commandByte;
  assert(firstUcLayoutCommandByte !== undefined, "UC8179 layout has a command");
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadKinds: ["bogus" as unknown as "rawBytes"],
      payloadLayouts: [
        {
          ...firstUcLayout,
          payloadKind: "bogus" as unknown as "registerPayload",
        },
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.invalidPayloadLayoutKind",
    ),
    "profile validator catches invalid payload layout kinds",
  );
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadLayouts: [
        {
          ...firstUcLayout,
          payloadKind: "rawBytes",
        },
        ...(uc8179Profile.payloadLayouts?.slice(1) ?? []),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.unexpectedCommandByte",
    ),
    "profile validator catches command bytes outside register payloads",
  );
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadLayouts: [
        {
          ...firstUcLayout,
          payloadLength: 61,
        },
        ...(uc8179Profile.payloadLayouts?.slice(1) ?? []),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.invalidUcStateTableLength",
    ),
    "profile validator catches invalid UC state table lengths",
  );
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadLayouts: [
        firstUcLayout,
        {
          ...secondUcLayout,
          trackId: firstUcLayoutTrackId,
        },
        ...(uc8179Profile.payloadLayouts?.slice(2) ?? []),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.duplicatePayloadLayoutTrack",
    ),
    "profile validator catches duplicate UC layout tracks",
  );
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadLayouts: [
        firstUcLayout,
        {
          ...secondUcLayout,
          commandByte: firstUcLayoutCommandByte,
        },
        ...(uc8179Profile.payloadLayouts?.slice(2) ?? []),
      ],
    }).some(
      (diagnostic) =>
        diagnostic.code === "profile.duplicatePayloadLayoutCommandByte",
    ),
    "profile validator catches duplicate payload layout commands",
  );
  assert(
    validateControllerProfile({
      ...uc8179Profile,
      payloadLayouts: [
        secondUcLayout,
        ...(uc8179Profile.payloadLayouts?.slice(2) ?? []),
      ],
    }).some(
      (diagnostic) => diagnostic.code === "profile.missingUcPayloadLayout",
    ),
    "profile validator catches missing UC layout tracks",
  );

  const waveform: WaveformIR = {
    id: "minimal-ssd1677",
    storageModel: "ssdSharedTiming",
    tracks: ssd1677Profile.trackDefinitions.map((track) => ({
      id: track.id,
      rawName: track.rawName,
      role: track.role,
      levelPaletteId: track.paletteId,
    })),
    levelPalettes: ssd1677Profile.levelPalettes,
  };

  assertNoErrors(validateWaveformWithProfile(waveform, ssd1677Profile));
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [firstSsdPalette, firstSsdPalette],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.duplicateLevelPaletteId",
    ),
    "waveform validator catches duplicate palette ids",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            id: "",
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.emptyLevelPaletteId"),
    "waveform validator catches empty palette ids",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            levels: [firstSsdLevel, firstSsdLevel],
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.duplicateLevelRawCode",
    ),
    "waveform validator catches duplicate level raw codes",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            levels: [{ ...firstSsdLevel, rawCode: 256 }],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidLevelRawCode"),
    "waveform validator catches invalid level raw codes",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            levels: [
              {
                ...firstSsdLevel,
                kind: "bogus" as unknown as typeof firstSsdLevel.kind,
              },
            ],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidLevelKind"),
    "waveform validator catches invalid palette level kinds",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            levels: [{ ...firstSsdLevel, paletteId: "wrong.palette" }],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.levelPaletteMismatch"),
    "waveform validator catches palette definition mismatches",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            roles: ["source", "bogus" as unknown as "source"],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidPaletteRole"),
    "waveform validator catches invalid palette roles",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            roles: ["source", "source"],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.duplicatePaletteRole"),
    "waveform validator catches duplicate palette roles",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [
          {
            ...firstSsdPalette,
            roles: [],
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.paletteWithoutRoles"),
    "waveform validator catches palettes without roles",
  );
  const firstWaveformTrack = waveform.tracks[0];
  assert(firstWaveformTrack !== undefined, "minimal waveform has a track");
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        storageModel: "bogus" as unknown as typeof waveform.storageModel,
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidStorageModel"),
    "waveform validator catches invalid storage models",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        tracks: [{ ...firstWaveformTrack, id: "missing.track" }],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.unknownTrack"),
    "waveform validator catches unknown tracks",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        tracks: [firstWaveformTrack, firstWaveformTrack],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.duplicateTrackId"),
    "waveform validator catches duplicate tracks",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        tracks: [{ ...firstWaveformTrack, rawName: "WRONG" }],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.trackRawNameMismatch"),
    "waveform validator catches raw track name mismatches",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        tracks: [
          {
            ...firstWaveformTrack,
            role: "bogus" as unknown as typeof firstWaveformTrack.role,
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidTrackRole"),
    "waveform validator catches invalid track roles",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        rawBindings: { "missing-track": "raw-artifact" },
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.unknownRawBindingTrack",
    ),
    "waveform validator catches unknown raw binding tracks",
  );
  const customSourcePalette = {
    ...firstSsdPalette,
    id: "custom.source",
    levels: firstSsdPalette.levels.map((level) => ({
      ...level,
      paletteId: "custom.source",
    })),
  };
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        levelPalettes: [...waveform.levelPalettes, customSourcePalette],
        tracks: [
          {
            ...firstWaveformTrack,
            levelPaletteId: "custom.source",
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.trackPaletteMismatch"),
    "waveform validator catches track palette mismatches",
  );
  const badSsdTimingWaveform: WaveformIR = {
    ...waveform,
    sharedTiming: [
      {
        index: 1,
        repeat: { raw: 256, special: "none" },
        phases: [{ label: "phase0", frames: { raw: 1, special: "none" } }],
      },
    ],
  };
  assert(
    validateWaveformWithProfile(badSsdTimingWaveform, ssd1677Profile).some(
      (diagnostic) => diagnostic.code === "waveform.timingGroupIndexMismatch",
    ),
    "waveform validator catches SSD timing group index mismatches",
  );
  assert(
    validateWaveformWithProfile(badSsdTimingWaveform, ssd1677Profile).some(
      (diagnostic) => diagnostic.code === "waveform.invalidEncodedByte",
    ),
    "waveform validator catches out-of-range SSD timing fields",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        sharedTiming: [
          {
            index: 0,
            repeat: {
              raw: 1,
              special: "bogus" as unknown as "none",
            },
            phases: [],
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.invalidEncodedSpecial",
    ),
    "waveform validator catches invalid encoded special values",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        sharedTiming: [
          {
            index: 0,
            repeat: { raw: 1, special: "none" },
            phases: [
              {
                label: "phase0",
                frames: { raw: 1, semantic: Number.NaN, special: "none" },
              },
            ],
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.invalidEncodedSemantic",
    ),
    "waveform validator catches invalid encoded semantic values",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...waveform,
        tracks: [{ ...firstWaveformTrack, states: [] }],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.unexpectedTrackStates",
    ),
    "waveform validator rejects UC state fields on SSD waveforms",
  );

  const project: EpdLutProject = {
    schemaVersion: 1,
    profileId: ssd1677Profile.id,
    selectorContexts: [],
    waveformSets: [
      {
        id: "minimal-ssd1677-set",
        displayName: "Minimal SSD1677 set",
        selectorContextId: ssdBwrTargetColorContext.id,
        storageModel: waveform.storageModel,
        waveform,
      },
    ],
    rawArtifacts: [],
  };

  assertNoErrors(validateProjectWithProfile(project, ssd1677Profile));
  const firstProjectSet = project.waveformSets[0];
  assert(firstProjectSet !== undefined, "project has a waveform set");
  assert(
    validateProjectWithProfile(project, {
      ...ssd1677Profile,
      payloadLayouts: [
        ssdPayloadLayout,
        {
          ...ssdPayloadLayout,
          id: "ssd1677.writeLutRegister.copy",
        },
      ],
    }).some(
      (diagnostic) =>
        diagnostic.code === "profile.duplicatePayloadLayoutCommandByte",
    ),
    "project validator reports invalid profiles",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        profileId: "other-profile",
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "project.profileMismatch"),
    "project validator catches profile mismatch",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        waveformSets: [
          {
            ...firstProjectSet,
            selectorContextId: "missing-selector",
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "project.unknownSelectorContext",
    ),
    "project validator catches unknown selector references",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        waveformSets: [
          {
            ...firstProjectSet,
            temperatureTag: { label: "hot-to-cold", lower: 10, upper: 0 },
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "project.temperatureRangeOrder"),
    "project validator catches inverted temperature ranges",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        waveformSets: [
          {
            ...firstProjectSet,
            storageModel:
              "bogus" as unknown as typeof firstProjectSet.storageModel,
          },
        ],
      },
      ssd1677Profile,
    ).some((diagnostic) => diagnostic.code === "project.invalidStorageModel"),
    "project validator catches invalid set storage models",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        selectorContexts: [
          {
            ...ssdBwrTargetColorContext,
            id: "local-target-color",
            trackBindings: [
              {
                ...firstSelectorBinding,
                rawTrackName: "wrong.raw.track",
              },
              ...ssdBwrTargetColorContext.trackBindings.slice(1),
            ],
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "project.bindingRawNameMismatch",
    ),
    "project validator catches selector binding raw name mismatches",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        waveformSets: [
          {
            ...firstProjectSet,
            waveform: {
              ...firstProjectSet.waveform,
              rawBindings: {
                [firstWaveformTrack.id]: "missing-artifact",
              },
            },
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "project.unknownRawBindingArtifact",
    ),
    "project validator catches unknown raw binding artifacts",
  );
  assert(
    validateProjectWithProfile(
      {
        ...project,
        rawArtifacts: [
          {
            id: "ssd-raw",
            kind: "registerPayload",
            profileId: ssd1677Profile.id,
            layoutId: "ssd1677.writeLutRegister",
            payloadKind: "registerPayload",
            bytes: Array(105).fill(0),
          },
        ],
        waveformSets: [
          {
            ...firstProjectSet,
            waveform: {
              ...firstProjectSet.waveform,
              rawBindings: {
                "missing-track": "ssd-raw",
              },
            },
          },
        ],
      },
      ssd1677Profile,
    ).some(
      (diagnostic) => diagnostic.code === "project.unknownRawBindingTrack",
    ),
    "project validator catches unknown raw binding tracks",
  );

  assertNoErrors(
    decodeRawPayload(
      "ssd1677-lut",
      ssd1677Profile,
      Array(105).fill(0),
      "registerPayload",
      "ssd1677.writeLutRegister",
    ).diagnostics,
  );

  const ssd1677Bytes = Array(105).fill(0);
  for (let lut = 0; lut < 5; lut += 1) {
    for (let group = 0; group < 10; group += 1) {
      ssd1677Bytes[lut * 10 + group] = 0b00011011;
    }
  }
  for (let group = 0; group < 10; group += 1) {
    const offset = 50 + group * 5;
    ssd1677Bytes[offset] = group + 1;
    ssd1677Bytes[offset + 1] = group + 2;
    ssd1677Bytes[offset + 2] = group + 3;
    ssd1677Bytes[offset + 3] = group + 4;
    ssd1677Bytes[offset + 4] = group + 5;
  }
  for (let index = 0; index < 5; index += 1) {
    ssd1677Bytes[100 + index] = index + 1;
  }

  const ssd1677Payload = decodeRawPayload(
    "ssd1677-lut",
    ssd1677Profile,
    ssd1677Bytes,
    "registerPayload",
    "ssd1677.writeLutRegister",
  );
  assertNoErrors(ssd1677Payload.diagnostics);
  assert(
    ssd1677Payload.waveform !== undefined,
    "SSD1677 decoder emits waveform IR",
  );
  assert(
    ssd1677Payload.traces.some(
      (trace) =>
        trace.path === "waveform.tracks.0.phaseLevels.0" &&
        trace.byteOffset === 0 &&
        trace.bitRange?.join(",") === "6,7",
    ),
    "SSD1677 decoder traces packed phase levels",
  );
  assert(
    ssd1677Payload.traces.some(
      (trace) =>
        trace.path === "waveform.sharedTiming.0.repeat" &&
        trace.byteOffset === 54,
    ),
    "SSD1677 decoder traces timing repeat bytes",
  );
  const ssd1677Project = projectFromPayloads(ssd1677Profile, [
    {
      id: "ssd1677-lut",
      bytes: ssd1677Bytes,
      layoutId: "ssd1677.writeLutRegister",
      waveformSetId: "ssd1677-imported",
      selectorContextId: ssdBwrTargetColorContext.id,
    },
  ]);
  const ssd1677Compiled = compileProjectArtifacts(
    ssd1677Project,
    ssd1677Profile,
  )[0];
  const ssd1677CompileResult = compileProjectArtifactsResult(
    ssd1677Project,
    ssd1677Profile,
  );
  assert(
    ssd1677Compiled !== undefined,
    "SSD1677 project compiler emits payload",
  );
  assertNoErrors(ssd1677CompileResult.diagnostics);
  assert(
    ssd1677CompileResult.artifacts.length === 1,
    "SSD1677 project result compiler emits payload",
  );
  const missingLayoutResult = compileProjectArtifactsResult(
    ssd1677Project,
    ssd1677Profile,
    { layoutIds: ["missing.layout"] },
  );
  assert(
    missingLayoutResult.artifacts.length === 0 &&
      missingLayoutResult.diagnostics.some(
        (diagnostic) => diagnostic.code === "compile.failed",
      ),
    "project result compiler reports layout failures without throwing",
  );
  assert(
    encodeRawPayload(ssd1677Compiled, ssd1677Profile).join(",") ===
      ssd1677Bytes.join(","),
    "SSD1677 project compiler round-trips shared timing payload",
  );
  const ssd1677Export = exportRawArtifact(ssd1677Compiled, ssd1677Profile);
  assert(ssd1677Export.commandByte === 0x32, "SSD1677 export includes command");
  assert(
    parseCArray(ssd1677Export.cArray).join(",") === ssd1677Bytes.join(","),
    "SSD1677 export emits parseable C array",
  );
  assert(
    ssd1677Export.cIdentifier === "ssd1677_imported_ssd1677_writeLutRegister",
    "SSD1677 export derives a C identifier from artifact id",
  );

  const uc8179KwBytes = Array.from({ length: 10 }, (_, state) => [
    0b00011011,
    state + 1,
    state + 2,
    state + 3,
    state + 4,
    state + 5,
  ]).flat();
  const uc8179KwPayload = decodeRawPayload(
    "uc8179-lutkw",
    uc8179Profile,
    uc8179KwBytes,
    "registerPayload",
    "uc8179.lutkw",
  );

  assertNoErrors(uc8179KwPayload.diagnostics);
  assert(
    uc8179KwPayload.traces.length === 90,
    "UC8179 payload decoder emits field traces",
  );
  const firstUcLevelTrace = uc8179KwPayload.traces.find(
    (trace) => trace.path === "waveform.tracks.0.states.0.levelSelection.0",
  );
  assert(firstUcLevelTrace !== undefined, "UC8179 trace maps level fields");
  assert(
    firstUcLevelTrace.byteOffset === 0 &&
      firstUcLevelTrace.bitRange?.join(",") === "6,7",
    "UC8179 trace maps packed level bit ranges",
  );
  const firstUcRepeatTrace = uc8179KwPayload.traces.find(
    (trace) => trace.path === "waveform.tracks.0.states.0.repeat",
  );
  assert(firstUcRepeatTrace !== undefined, "UC8179 trace maps repeat fields");
  assert(
    firstUcRepeatTrace.byteOffset === 5 &&
      firstUcRepeatTrace.bitRange === undefined,
    "UC8179 trace maps repeat bytes",
  );

  const uc8179KwWaveform = uc8179KwPayload.waveform;
  assert(uc8179KwWaveform !== undefined, "UC8179 decoder emits waveform IR");
  const uc8179KwTrack = uc8179KwWaveform.tracks[0];
  assert(uc8179KwTrack !== undefined, "UC8179 waveform has a track");
  const uc8179KwStates = uc8179KwTrack.states;
  assert(uc8179KwStates !== undefined, "UC8179 waveform has states");
  const uc8179KwState = uc8179KwStates[0];
  assert(uc8179KwState !== undefined, "UC8179 waveform has states");
  const uc8179KwFrame = uc8179KwState.frames[0];
  assert(uc8179KwFrame !== undefined, "UC8179 waveform has frames");
  const uc8179KwLevel = uc8179KwState.levelSelection[0];
  assert(uc8179KwLevel !== undefined, "UC8179 waveform has levels");
  assertNoErrors(validateWaveformWithProfile(uc8179KwWaveform, uc8179Profile));
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        tracks: [
          {
            ...uc8179KwTrack,
            states: [
              {
                ...uc8179KwState,
                levelSelection: [
                  {
                    ...uc8179KwLevel,
                    kind: "bogus" as unknown as typeof uc8179KwLevel.kind,
                  },
                  ...uc8179KwState.levelSelection.slice(1),
                ],
              },
              ...uc8179KwStates.slice(1),
            ],
          },
        ],
      },
      uc8179Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.invalidLevelKind"),
    "waveform validator catches invalid level kinds",
  );
  const uc8179WideLevelProfile = {
    ...uc8179Profile,
    levelPalettes: uc8179Profile.levelPalettes.map((palette) =>
      palette.id === uc8179KwTrack.levelPaletteId
        ? {
            ...palette,
            levels: [
              ...palette.levels,
              {
                ...uc8179KwLevel,
                rawCode: 4,
                displayName: "UC8179 source code 4",
              },
            ],
          }
        : palette,
    ),
  };
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        tracks: [
          {
            ...uc8179KwTrack,
            states: [
              {
                ...uc8179KwState,
                levelSelection: [
                  {
                    ...uc8179KwLevel,
                    rawCode: 4,
                    displayName: "UC8179 source code 4",
                  },
                  ...uc8179KwState.levelSelection.slice(1),
                ],
              },
              ...uc8179KwStates.slice(1),
            ],
          },
        ],
      },
      uc8179WideLevelProfile,
    ).some((diagnostic) => diagnostic.code === "waveform.ucLevelRawCode"),
    "waveform validator catches UC level codes wider than 2 bits",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        tracks: [
          {
            id: uc8179KwTrack.id,
            rawName: uc8179KwTrack.rawName,
            role: uc8179KwTrack.role,
            levelPaletteId: uc8179KwTrack.levelPaletteId,
          },
        ],
      },
      uc8179Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.missingTrackStates"),
    "waveform validator catches missing UC state tables",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        tracks: [{ ...uc8179KwTrack, states: uc8179KwStates.slice(0, 1) }],
      },
      uc8179Profile,
    ).some((diagnostic) => diagnostic.code === "waveform.ucStateCount"),
    "waveform validator catches UC state count mismatches",
  );
  assert(
    uc8179KwState.levelSelection.map((level) => level.rawCode).join(",") ===
      "0,1,2,3",
    "UC8179 decoder unpacks level selection bit pairs",
  );
  assert(
    uc8179KwState.frames.map((frame) => frame.raw).join(",") === "1,2,3,4",
    "UC8179 decoder maps frame bytes",
  );
  assert(uc8179KwState.repeat.raw === 5, "UC8179 decoder maps repeat byte");
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        sharedTiming: [
          { index: 0, repeat: { raw: 0, special: "none" }, phases: [] },
        ],
        tracks: [{ ...uc8179KwTrack, phaseLevels: [uc8179KwLevel] }],
      },
      uc8179Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.unexpectedSharedTiming",
    ),
    "waveform validator rejects SSD timing fields on UC waveforms",
  );
  assert(
    validateWaveformWithProfile(
      {
        ...uc8179KwWaveform,
        tracks: [{ ...uc8179KwTrack, phaseLevels: [uc8179KwLevel] }],
      },
      uc8179Profile,
    ).some(
      (diagnostic) => diagnostic.code === "waveform.unexpectedPhaseLevels",
    ),
    "waveform validator rejects SSD phase fields on UC tracks",
  );
  assert(
    encodeRawPayload(
      encodeWaveformPayload(
        "uc8179-lutkw-roundtrip",
        uc8179KwWaveform,
        uc8179Profile,
        "uc8179.lutkw",
      ),
      uc8179Profile,
    ).join(",") === uc8179KwBytes.join(","),
    "UC8179 waveform encoder round-trips state table payload",
  );
  assert(
    (() => {
      try {
        encodeWaveformPayload(
          "uc8179-lutkw-bad-profile",
          uc8179KwWaveform,
          {
            ...uc8179Profile,
            payloadLayouts: [
              firstUcLayout,
              {
                ...secondUcLayout,
                commandByte: firstUcLayoutCommandByte,
              },
              ...(uc8179Profile.payloadLayouts?.slice(2) ?? []),
            ],
          },
          "uc8179.lutkw",
        );
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message.startsWith("profile.duplicatePayloadLayoutCommandByte")
        );
      }
    })(),
    "UC8179 waveform encoder rejects invalid profiles",
  );
  assert(
    (() => {
      try {
        encodeWaveformPayload(
          "uc8179-lutkw-special-frame",
          {
            ...uc8179KwWaveform,
            tracks: [
              {
                ...uc8179KwTrack,
                states: [
                  {
                    ...uc8179KwState,
                    frames: [
                      { ...uc8179KwFrame, special: "skip" },
                      ...uc8179KwState.frames.slice(1),
                    ],
                  },
                  ...uc8179KwStates.slice(1),
                ],
              },
            ],
          },
          uc8179Profile,
          "uc8179.lutkw",
        );
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message.includes("special skip is not codegen-ready")
        );
      }
    })(),
    "UC8179 waveform encoder rejects unlowered encoded specials",
  );
  assert(
    (() => {
      try {
        encodeWaveformPayload(
          "uc8179-lutkw-flagged-state",
          {
            ...uc8179KwWaveform,
            tracks: [
              {
                ...uc8179KwTrack,
                states: [
                  {
                    ...uc8179KwState,
                    flags: ["profileDefined"],
                  },
                  ...uc8179KwStates.slice(1),
                ],
              },
            ],
          },
          uc8179Profile,
          "uc8179.lutkw",
        );
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message.includes("flags are not codegen-ready")
        );
      }
    })(),
    "UC8179 waveform encoder rejects unlowered state flags",
  );

  const uc8179MismatchedBindingProject: EpdLutProject = {
    schemaVersion: 1,
    profileId: uc8179Profile.id,
    selectorContexts: [],
    waveformSets: [
      {
        id: "uc8179-mismatch",
        displayName: "UC8179 mismatch",
        storageModel: "ucPerTrackStateTable",
        waveform: {
          ...uc8179KwWaveform,
          tracks: [
            {
              ...uc8179KwTrack,
              id: "uc8179.lutww",
              rawName: "LUTWW",
            },
          ],
          rawBindings: {
            "uc8179.lutww": "uc8179-lutkw",
          },
        },
      },
    ],
    rawArtifacts: [uc8179KwPayload.rawArtifact],
  };
  assert(
    validateProjectWithProfile(
      uc8179MismatchedBindingProject,
      uc8179Profile,
    ).some(
      (diagnostic) => diagnostic.code === "project.rawBindingTrackMismatch",
    ),
    "project validator catches raw binding layout track mismatches",
  );

  const badUc8179Waveform: WaveformIR = {
    ...uc8179KwWaveform,
    tracks: [
      {
        ...uc8179KwTrack,
        states: [
          {
            ...uc8179KwState,
            frames: [{ ...uc8179KwFrame, raw: 256 }],
          },
          ...uc8179KwStates.slice(1),
        ],
      },
    ],
  };
  assert(
    validateWaveformWithProfile(badUc8179Waveform, uc8179Profile).some(
      (diagnostic) => diagnostic.code === "waveform.invalidEncodedByte",
    ),
    "waveform validator catches out-of-range UC frame fields",
  );

  const wrongPaletteUc8179Waveform: WaveformIR = {
    ...uc8179KwWaveform,
    tracks: [
      {
        ...uc8179KwTrack,
        states: [
          {
            ...uc8179KwState,
            levelSelection: [
              { ...uc8179KwLevel, paletteId: "uc8179.vcom" },
              ...uc8179KwState.levelSelection.slice(1),
            ],
          },
          ...uc8179KwStates.slice(1),
        ],
      },
    ],
  };
  assert(
    (() => {
      try {
        encodeWaveformPayload(
          "uc8179-lutkw-wrong-palette",
          wrongPaletteUc8179Waveform,
          uc8179Profile,
          "uc8179.lutkw",
        );
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message.startsWith("waveform.levelPaletteMismatch")
        );
      }
    })(),
    "UC8179 waveform encoder rejects wrong level palette",
  );

  assert(
    decodeRawPayload(
      "uc8179-lutkw-too-long",
      uc8179Profile,
      Array(61).fill(0),
      "registerPayload",
      "uc8179.lutkw",
    ).diagnostics.some(
      (diagnostic) => diagnostic.code === "codec.payloadLength",
    ),
    "UC8179 payload validator catches command/data length confusion",
  );
  const badProfileDecode = decodeRawPayload(
    "uc8179-lutkw-bad-profile",
    {
      ...uc8179Profile,
      payloadLayouts: [
        firstUcLayout,
        {
          ...secondUcLayout,
          commandByte: firstUcLayoutCommandByte,
        },
        ...(uc8179Profile.payloadLayouts?.slice(2) ?? []),
      ],
    },
    uc8179KwBytes,
    "registerPayload",
    "uc8179.lutkw",
  );
  assert(
    badProfileDecode.diagnostics.some(
      (diagnostic) =>
        diagnostic.code === "profile.duplicatePayloadLayoutCommandByte",
    ),
    "payload decoder reports invalid profiles",
  );
  assert(
    badProfileDecode.waveform === undefined,
    "payload decoder skips waveform IR for invalid profiles",
  );
  assert(
    decodeRawPayload(
      "uc8179-lutkw-wrong-kind",
      uc8179Profile,
      uc8179KwBytes,
      "rawBytes",
      "uc8179.lutkw",
    ).diagnostics.some(
      (diagnostic) => diagnostic.code === "codec.payloadLayoutKindMismatch",
    ),
    "payload validator catches layout kind mismatch",
  );
  assert(
    decodeRawPayload(
      "uc8179-ambiguous",
      uc8179Profile,
      Array(60).fill(0),
    ).diagnostics.some(
      (diagnostic) => diagnostic.code === "codec.ambiguousPayloadLayout",
    ),
    "UC8179 payload validator requires layout id",
  );

  const uc8179WkBytes = uc8179KwBytes.map((byte) => (byte + 1) & 0xff);
  const uc8179Project = projectFromPayloads(uc8179Profile, [
    {
      id: "uc8179-lutkw",
      bytes: uc8179KwBytes,
      layoutId: "uc8179.lutkw",
      waveformSetId: "uc8179-imported",
      selectorContextId: ucKwOldNewContext.id,
    },
    {
      id: "uc8179-lutwk",
      bytes: uc8179WkBytes,
      layoutId: "uc8179.lutwk",
      waveformSetId: "uc8179-imported",
      selectorContextId: ucKwOldNewContext.id,
    },
  ]);
  const uc8179ProjectSet = uc8179Project.waveformSets[0];
  assert(uc8179ProjectSet !== undefined, "project import emits a waveform set");
  assertNoErrors(validateProjectWithProfile(uc8179Project, uc8179Profile));
  assert(
    uc8179ProjectSet.waveform.tracks.length === 2,
    "project import merges decoded tracks by waveform set",
  );
  const uc8179CompiledArtifacts = compileProjectArtifacts(
    uc8179Project,
    uc8179Profile,
  );
  const uc8179CompiledKw = uc8179CompiledArtifacts.find(
    (artifact) => artifact.layoutId === "uc8179.lutkw",
  );
  const uc8179CompiledWk = uc8179CompiledArtifacts.find(
    (artifact) => artifact.layoutId === "uc8179.lutwk",
  );
  assert(
    uc8179CompiledKw !== undefined &&
      encodeRawPayload(uc8179CompiledKw, uc8179Profile).join(",") ===
        uc8179KwBytes.join(","),
    "project compiler round-trips imported KW payload",
  );
  const uc8179CompiledExports = compileProjectExports(
    uc8179Project,
    uc8179Profile,
    { cIdentifierPrefix: "demo-", cColumns: 6 },
  );
  const uc8179CompiledExportResult = compileProjectExportsResult(
    uc8179Project,
    uc8179Profile,
    { cIdentifierPrefix: "demo-", cColumns: 6 },
  );
  const uc8179InspectionResult = compileProjectInspectionResult(
    uc8179Project,
    uc8179Profile,
    { cIdentifierPrefix: "demo-", cColumns: 6 },
  );
  const uc8179KwExport = uc8179CompiledExports.find(
    (artifact) => artifact.layoutId === "uc8179.lutkw",
  );
  assertNoErrors(uc8179CompiledExportResult.diagnostics);
  assertNoErrors(uc8179InspectionResult.diagnostics);
  assert(
    uc8179CompiledExportResult.exports.length === 2,
    "project export result compiler emits exports",
  );
  assert(
    uc8179InspectionResult.exports.length === 2 &&
      uc8179InspectionResult.imports.length === 2 &&
      uc8179InspectionResult.timelines.length === 1 &&
      uc8179InspectionResult.selectorViews.length === 1,
    "project inspection compiler emits exports and renderer views",
  );
  assert(
    uc8179InspectionResult.imports.every(
      (entry) => entry.roundTrip.differences.length === 0,
    ),
    "project inspection compiler reports clean import round-trips",
  );
  assert(
    compileProjectExportsResult(
      { ...uc8179Project, profileId: "wrong-profile" },
      uc8179Profile,
    ).diagnostics.some(
      (diagnostic) => diagnostic.code === "project.profileMismatch",
    ),
    "project export result compiler returns validation diagnostics",
  );
  assert(
    uc8179KwExport !== undefined &&
      uc8179KwExport.commandByte === 0x22 &&
      uc8179KwExport.cIdentifier === "demo_uc8179_imported_uc8179_lutkw",
    "project export compiler emits command and sanitized C identifier",
  );
  assert(
    uc8179KwExport !== undefined &&
      parseCArray(uc8179KwExport.cArray).join(",") === uc8179KwBytes.join(","),
    "project export compiler emits parseable KW C array",
  );
  assert(
    uc8179CompiledWk !== undefined &&
      encodeRawPayload(uc8179CompiledWk, uc8179Profile).join(",") ===
        uc8179WkBytes.join(","),
    "project compiler round-trips imported WK payload",
  );
  assert(
    parseProjectJson(
      formatProjectJson(uc8179Project, uc8179Profile),
      uc8179Profile,
    ).rawArtifacts.length === 2,
    "project JSON formatter/parser round-trips validated projects",
  );
  assert(
    (() => {
      try {
        parseProjectJson("{}", uc8179Profile);
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message === "project JSON is missing required top-level fields"
        );
      }
    })(),
    "project JSON parser rejects missing top-level fields",
  );

  const layoutProfile = {
    ...ssd1677Profile,
    rawByteLayout: {
      payloadLength: 3,
      byteRanges: [{ label: "demo", offset: 0, length: 3 }],
      reservedMaskByOffset: { 1: 0b11110000 },
    },
  };
  const decoded = decodeRawPayload(
    "demo-payload",
    layoutProfile,
    [0x01, 0x0f, 0x02],
  );

  assertNoErrors(decoded.diagnostics);
  assert(decoded.traces.length === 3, "raw payload decoder emits byte traces");
  assert(
    encodeRawPayload(decoded.rawArtifact, layoutProfile).join(",") === "1,15,2",
    "raw payload encoder round-trips decoded bytes",
  );
  assertNoErrors(
    validateRawArtifactWithProfile(
      { ...decoded.rawArtifact, kind: "otpDumpReadOnly" },
      layoutProfile,
    ),
  );
  assert(
    (() => {
      try {
        bytesFromRawArtifact({
          ...decoded.rawArtifact,
          kind: "otpDumpReadOnly",
        });
        return false;
      } catch (caught) {
        return (
          caught instanceof Error && caught.message.includes("is read-only")
        );
      }
    })(),
    "raw artifact byte export rejects read-only OTP artifacts",
  );
  assert(
    (() => {
      try {
        encodeRawPayload(decoded.rawArtifact, {
          ...layoutProfile,
          payloadLayouts: [
            ssdPayloadLayout,
            {
              ...ssdPayloadLayout,
              id: "ssd1677.writeLutRegister.copy",
            },
          ],
        });
        return false;
      } catch (caught) {
        return (
          caught instanceof Error &&
          caught.message.startsWith("profile.duplicatePayloadLayoutCommandByte")
        );
      }
    })(),
    "raw payload encoder rejects invalid profiles",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        id: "",
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.emptyArtifactId"),
    "raw artifact validator catches empty artifact ids",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        kind: "bogus" as unknown as typeof decoded.rawArtifact.kind,
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.invalidArtifactKind"),
    "raw artifact validator catches invalid artifact kinds",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        payloadKind:
          "bogus" as unknown as typeof decoded.rawArtifact.payloadKind,
      },
      { ...layoutProfile, payloadKinds: ["bogus" as unknown as "rawBytes"] },
    ).some((diagnostic) => diagnostic.code === "codec.invalidPayloadKind"),
    "raw artifact validator catches invalid payload kinds",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        kind: "cArray",
      },
      layoutProfile,
    ).some(
      (diagnostic) => diagnostic.code === "codec.artifactKindPayloadMismatch",
    ),
    "raw artifact validator catches artifact kind/payload kind mismatches",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        byteRanges: [
          { label: "demo", offset: 0, length: 1 },
          { label: "demo", offset: 1, length: 1 },
        ],
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.duplicateByteRangeLabel"),
    "raw artifact validator catches duplicate byte range labels",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        byteRanges: [{ label: "", offset: 0, length: 1 }],
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.emptyByteRangeLabel"),
    "raw artifact validator catches empty byte range labels",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        byteRanges: [{ label: "empty", offset: 0, length: 0 }],
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.invalidByteRange"),
    "raw artifact validator catches empty byte ranges",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        byteRanges: [{ label: "tooLong", offset: 2, length: 2 }],
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.byteRangeOutOfBounds"),
    "raw artifact validator catches byte ranges outside payloads",
  );
  assert(
    validateRawArtifactWithProfile(
      {
        ...decoded.rawArtifact,
        byteRanges: [
          { label: "left", offset: 0, length: 2 },
          { label: "right", offset: 1, length: 1 },
        ],
      },
      layoutProfile,
    ).some((diagnostic) => diagnostic.code === "codec.overlappingByteRange"),
    "raw artifact validator catches overlapping byte ranges",
  );
  assert(
    validateRawArtifactWithProfile(decoded.rawArtifact, {
      ...layoutProfile,
      rawByteLayout: {
        ...layoutProfile.rawByteLayout,
        byteRanges: [{ label: "fractional", offset: 0.5, length: 1 }],
      },
    }).some((diagnostic) => diagnostic.code === "codec.invalidByteRange"),
    "raw artifact validator catches invalid layout byte ranges",
  );
  assert(
    validateRawArtifactWithProfile(decoded.rawArtifact, {
      ...layoutProfile,
      rawByteLayout: {
        byteRanges: [{ label: "tooLong", offset: 2, length: 2 }],
      },
    }).some((diagnostic) => diagnostic.code === "codec.byteRangeOutOfBounds"),
    "raw artifact validator catches variable layout ranges outside payloads",
  );
  assert(
    validateRawArtifactWithProfile(decoded.rawArtifact, {
      ...layoutProfile,
      rawByteLayout: {
        ...layoutProfile.rawByteLayout,
        byteRanges: [
          { label: "demo", offset: 0, length: 1 },
          { label: "demo", offset: 1, length: 1 },
        ],
      },
    }).some(
      (diagnostic) => diagnostic.code === "codec.duplicateByteRangeLabel",
    ),
    "raw artifact validator catches duplicate layout byte ranges",
  );
  assert(
    validateRawArtifactWithProfile(decoded.rawArtifact, {
      ...layoutProfile,
      rawByteLayout: {
        ...layoutProfile.rawByteLayout,
        byteRanges: [
          { label: "left", offset: 0, length: 2 },
          { label: "right", offset: 1, length: 1 },
        ],
      },
    }).some((diagnostic) => diagnostic.code === "codec.overlappingByteRange"),
    "raw artifact validator catches overlapping layout byte ranges",
  );
  assert(
    validateRawArtifactWithProfile(decoded.rawArtifact, {
      ...layoutProfile,
      rawByteLayout: {
        ...layoutProfile.rawByteLayout,
        reservedMaskByOffset: { 1: 0x1ff },
      },
    }).some((diagnostic) => diagnostic.code === "codec.invalidReservedMask"),
    "raw artifact validator catches invalid layout reserved masks",
  );
  assert(
    decodeRawPayload(
      "bad-payload",
      layoutProfile,
      [0x01, 0xff, 0x02],
    ).diagnostics.some(
      (diagnostic) => diagnostic.code === "codec.reservedBits",
    ),
    "raw payload validator catches reserved bits",
  );
});
