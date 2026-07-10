import type {
  ControllerMode,
  ControllerProfile,
  LevelKind,
  LevelPalette,
  PayloadLayout,
  SelectorContext,
  SelectorInput,
  TrackBinding,
  TrackRole,
} from "./schema.js";

const palette = (
  id: string,
  displayName: string,
  roles: readonly TrackRole[],
  levels: readonly [displayName: string, kind: LevelKind][],
): LevelPalette => ({
  id,
  displayName,
  roles,
  levels: levels.map(([levelDisplayName, kind], rawCode) => ({
    rawCode,
    paletteId: id,
    displayName: levelDisplayName,
    kind,
  })),
});

const mode = (
  id: string,
  displayName: string,
  activeTrackIds: readonly string[],
  activeStateCountByTrack: Readonly<Record<string, number>> = {},
): ControllerMode => ({
  id,
  displayName,
  selectorContextId: id,
  activeTrackIds,
  activeStateCountByTrack,
});

const selectorInputs = (
  entries: readonly [
    id: string,
    logicalRole: SelectorInput["logicalRole"],
    polarity?: SelectorInput["polarity"],
  ][],
): readonly SelectorInput[] =>
  entries.map(([id, logicalRole, polarity = "normal"]) => ({
    id,
    logicalRole,
    polarity,
  }));

const binding = (
  classId: string,
  trackId: string,
  rawTrackName: string,
  aliasOf?: string,
): TrackBinding => ({
  classId,
  trackId,
  rawTrackName,
  ...(aliasOf ? { aliasOf } : {}),
});

export const ssdBwrTargetColorContext: SelectorContext = {
  id: "ssd1677-bwr-target",
  displayName: "3-color target (R + B/W RAM)",
  kind: "targetColor",
  inputs: selectorInputs([
    ["targetRed", "targetRed"],
    ["targetBW", "targetBW"],
  ]),
  bitOrder: ["targetRed", "targetBW"],
  classes: [
    {
      id: "class00",
      effectiveBits: [0, 0],
      displayLabel: "target black",
      semanticTag: "targetBlack",
    },
    {
      id: "class01",
      effectiveBits: [0, 1],
      displayLabel: "target white",
      semanticTag: "targetWhite",
    },
    {
      id: "class10",
      effectiveBits: [1, 0],
      displayLabel: "target red",
      semanticTag: "targetRed",
    },
    {
      id: "class11",
      effectiveBits: [1, 1],
      displayLabel: "target red",
      semanticTag: "targetRed",
    },
  ],
  trackBindings: [
    binding("class00", "ssd1677.lut0", "LUT0"),
    binding("class01", "ssd1677.lut1", "LUT1"),
    binding("class10", "ssd1677.lut2", "LUT2"),
    binding("class11", "ssd1677.lut3", "LUT3", "ssd1677.lut2"),
  ],
};

export const ssdBwTargetColorContext: SelectorContext = {
  ...ssdBwrTargetColorContext,
  id: "ssd1677-bw-target",
  displayName: "Black/white target (R + B/W RAM)",
  classes: [
    {
      id: "class00",
      effectiveBits: [0, 0],
      displayLabel: "target black",
      semanticTag: "targetBlack",
    },
    {
      id: "class01",
      effectiveBits: [0, 1],
      displayLabel: "target white",
      semanticTag: "targetWhite",
    },
    {
      id: "class10",
      effectiveBits: [1, 0],
      displayLabel: "target black",
      semanticTag: "targetBlack",
    },
    {
      id: "class11",
      effectiveBits: [1, 1],
      displayLabel: "target white",
      semanticTag: "targetWhite",
    },
  ],
  trackBindings: [
    binding("class00", "ssd1677.lut0", "LUT0"),
    binding("class01", "ssd1677.lut1", "LUT1"),
    binding("class10", "ssd1677.lut2", "LUT2", "ssd1677.lut0"),
    binding("class11", "ssd1677.lut3", "LUT3", "ssd1677.lut1"),
  ],
};

const ssdSourcePalette = palette(
  "ssd1677.source",
  "SSD1677 source voltage",
  ["source"],
  [
    ["VSS", "zero"],
    ["VSH1", "rail"],
    ["VSL", "rail"],
    ["VSH2", "rail"],
  ],
);

const ssdVcomPalette = palette(
  "ssd1677.vcom",
  "SSD1677 VCOM-relative voltage",
  ["vcom"],
  [
    ["DCVCOM", "relativeToVcom"],
    ["VSH1 + DCVCOM", "relativeToVcom"],
    ["VSL + DCVCOM", "relativeToVcom"],
    ["N/A", "notAvailable"],
  ],
);

const ssd1677WriteLutLayout: PayloadLayout = {
  id: "ssd1677.writeLutRegister",
  displayName: "Write LUT register (0x32)",
  payloadKind: "registerLutPayload",
  commandByte: 0x32,
  payloadLength: 105,
  byteRanges: [
    ...Array.from({ length: 5 }, (_, lut) => ({
      label: `lut${lut}.levels`,
      offset: lut * 10,
      length: 10,
    })),
    ...Array.from({ length: 10 }, (_, group) => ({
      label: `group${group}.timing`,
      offset: 50 + group * 5,
      length: 5,
    })),
    { label: "frameRate", offset: 100, length: 5 },
  ],
};

const ssdTrackIds = [
  "ssd1677.lut0",
  "ssd1677.lut1",
  "ssd1677.lut2",
  "ssd1677.lut3",
  "ssd1677.lut4",
] as const;

export const ssd1677Profile: ControllerProfile = {
  id: "ssd1677",
  vendor: "Solomon Systech",
  family: "SSD1677",
  datasheetRevision: "Rev 1.0, Nov 2018",
  storageModels: ["ssdSharedTiming"],
  trackDefinitions: [
    {
      id: "ssd1677.lut0",
      rawName: "LUT0",
      role: "source",
      paletteId: "ssd1677.source",
    },
    {
      id: "ssd1677.lut1",
      rawName: "LUT1",
      role: "source",
      paletteId: "ssd1677.source",
    },
    {
      id: "ssd1677.lut2",
      rawName: "LUT2",
      role: "source",
      paletteId: "ssd1677.source",
    },
    {
      id: "ssd1677.lut3",
      rawName: "LUT3",
      role: "source",
      paletteId: "ssd1677.source",
    },
    {
      id: "ssd1677.lut4",
      rawName: "LUT4",
      rawAliases: ["VCOM"],
      role: "vcom",
      paletteId: "ssd1677.vcom",
    },
  ],
  levelPalettes: [ssdSourcePalette, ssdVcomPalette],
  timingEncoding: {
    frames: { semanticOffset: 0, zeroSpecial: "skip" },
    repeat: { semanticOffset: 1, zeroSpecial: "repeatOne" },
  },
  ssdWaveformShape: { groupCount: 10, phasesPerGroup: 4 },
  rawByteLayout: ssd1677WriteLutLayout,
  payloadLayouts: [ssd1677WriteLutLayout],
  payloadKinds: ["registerLutPayload"],
  selectorContexts: [ssdBwrTargetColorContext, ssdBwTargetColorContext],
  controllerModes: [
    mode(
      ssdBwrTargetColorContext.id,
      ssdBwrTargetColorContext.displayName,
      ssdTrackIds,
    ),
    mode(
      ssdBwTargetColorContext.id,
      ssdBwTargetColorContext.displayName,
      ssdTrackIds,
    ),
  ],
  defaultModeId: ssdBwrTargetColorContext.id,
};

const ucSourcePalette = palette(
  "uc8179.source",
  "UC8179 source voltage",
  ["source"],
  [
    ["GND", "zero"],
    ["VDH", "rail"],
    ["VDL", "rail"],
    ["VDHR", "rail"],
  ],
);

const ucVcomPalette = palette(
  "uc8179.vcom",
  "UC8179 VCOM-relative voltage",
  ["vcom"],
  [
    ["VCOM_DC", "relativeToVcom"],
    ["VDH + VCOM_DC", "relativeToVcom"],
    ["VDL + VCOM_DC", "relativeToVcom"],
    ["Floating", "floating"],
  ],
);

const ucBorderPalette = palette(
  "uc8179.border",
  "UC8179 border voltage",
  ["border"],
  [
    ["VCOM", "relativeToVcom"],
    ["VDH / VBH (BD_EN)", "vendorDefined"],
    ["VDL / VBL (BD_EN)", "vendorDefined"],
    ["VDHR", "rail"],
  ],
);

const ucTrack = {
  lutc: "uc8179.lutc",
  lutww: "uc8179.lutww",
  lutkw: "uc8179.lutkw",
  lutwk: "uc8179.lutwk",
  lutkk: "uc8179.lutkk",
  lutbd: "uc8179.lutbd",
} as const;

const makeUcKwOldNewContext = (ddx: "00" | "01"): SelectorContext => {
  const inverted = ddx === "01";
  const mappings: readonly (readonly [string, string, string])[] = inverted
    ? [
        [ucTrack.lutkk, "LUTKK", "K -> K"],
        [ucTrack.lutwk, "LUTWK", "W -> K"],
        [ucTrack.lutkw, "LUTKW", "K -> W"],
        [ucTrack.lutww, "LUTWW", "W -> W"],
      ]
    : [
        [ucTrack.lutww, "LUTWW", "W -> W"],
        [ucTrack.lutkw, "LUTKW", "K -> W"],
        [ucTrack.lutwk, "LUTWK", "W -> K"],
        [ucTrack.lutkk, "LUTKK", "K -> K"],
      ];

  return {
    id: `uc8179-kw-old-new-ddx${ddx}`,
    displayName: `KW old/new · DDX=${ddx}`,
    kind: "oldNewTransition",
    inputs: selectorInputs([
      ["old", "old", inverted ? "inverted" : "normal"],
      ["new", "new", inverted ? "inverted" : "normal"],
    ]),
    bitOrder: ["new", "old"],
    classes: mappings.map(([, , displayLabel], index) => ({
      id: `class${index.toString(2).padStart(2, "0")}`,
      effectiveBits: [((index >> 1) & 1) as 0 | 1, (index & 1) as 0 | 1],
      displayLabel,
    })),
    trackBindings: mappings.map(([trackId, rawTrackName], index) =>
      binding(
        `class${index.toString(2).padStart(2, "0")}`,
        trackId,
        rawTrackName,
      ),
    ),
  };
};

const makeUcKwNewOnlyContext = (ddx: "10" | "11"): SelectorContext => {
  const inverted = ddx === "11";
  const mappings: readonly (readonly [string, string, string])[] = inverted
    ? [
        [ucTrack.lutwk, "LUTWK", "NEW 0 → LUTWK"],
        [ucTrack.lutkw, "LUTKW", "NEW 1 → LUTKW"],
      ]
    : [
        [ucTrack.lutkw, "LUTKW", "NEW 0 → LUTKW"],
        [ucTrack.lutwk, "LUTWK", "NEW 1 → LUTWK"],
      ];

  return {
    id: `uc8179-kw-new-only-ddx${ddx}`,
    displayName: `KW new-only · DDX=${ddx}`,
    kind: "vendorDefined",
    inputs: selectorInputs([["new", "new", inverted ? "inverted" : "normal"]]),
    bitOrder: ["new"],
    classes: mappings.map(([, , displayLabel], index) => ({
      id: `class${index}`,
      effectiveBits: [index as 0 | 1],
      displayLabel,
    })),
    trackBindings: mappings.map(([trackId, rawTrackName], index) =>
      binding(`class${index}`, trackId, rawTrackName),
    ),
  };
};

const ucKwrContext = (ddx: "00" | "01" | "10" | "11"): SelectorContext => {
  const mappingsByDdx = {
    "00": [
      [ucTrack.lutwk, "LUTW", "target white"],
      [ucTrack.lutkk, "LUTK", "target black"],
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutkw, "LUTR", "target red"],
    ],
    "01": [
      [ucTrack.lutkk, "LUTK", "target black"],
      [ucTrack.lutwk, "LUTW", "target white"],
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutkw, "LUTR", "target red"],
    ],
    "10": [
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutwk, "LUTW", "target white"],
      [ucTrack.lutkk, "LUTK", "target black"],
    ],
    "11": [
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutkw, "LUTR", "target red"],
      [ucTrack.lutkk, "LUTK", "target black"],
      [ucTrack.lutwk, "LUTW", "target white"],
    ],
  } as const;
  const mappings = mappingsByDdx[ddx];

  return {
    id: `uc8179-kwr-ddx${ddx}`,
    displayName: `KWR target color · DDX=${ddx}`,
    kind: "targetColor",
    inputs: selectorInputs([
      ["red", "red", ddx[0] === "1" ? "inverted" : "normal"],
      ["kw", "kw", ddx[1] === "1" ? "inverted" : "normal"],
    ]),
    bitOrder: ["red", "kw"],
    classes: mappings.map(([, , displayLabel], index) => ({
      id: `class${index.toString(2).padStart(2, "0")}`,
      effectiveBits: [((index >> 1) & 1) as 0 | 1, (index & 1) as 0 | 1],
      displayLabel,
      semanticTag: displayLabel.replace("target ", "target"),
    })),
    trackBindings: mappings.map(([trackId, rawTrackName], index) =>
      binding(
        `class${index.toString(2).padStart(2, "0")}`,
        trackId,
        rawTrackName,
      ),
    ),
  };
};

export const ucKwOldNewContext = makeUcKwOldNewContext("00");
export const uc8179SelectorContexts = [
  makeUcKwOldNewContext("00"),
  makeUcKwOldNewContext("01"),
  makeUcKwNewOnlyContext("10"),
  makeUcKwNewOnlyContext("11"),
  ucKwrContext("00"),
  ucKwrContext("01"),
  ucKwrContext("10"),
  ucKwrContext("11"),
] as const;

const uc8179StateTableLayout = (
  id: string,
  displayName: string,
  commandByte: number,
  trackId: string,
  encodedStateCount: number,
): PayloadLayout => ({
  id,
  displayName,
  payloadKind: "registerLutPayload",
  commandByte,
  trackId,
  encodedStateCount,
  payloadLength: encodedStateCount * 6,
  byteRanges: Array.from({ length: encodedStateCount }, (_, state) => ({
    label: `state${state}.bytes`,
    offset: state * 6,
    length: 6,
  })),
});

const uc8179PayloadLayouts = [
  uc8179StateTableLayout(
    "uc8179.lutc",
    "VCOM LUT (0x20)",
    0x20,
    ucTrack.lutc,
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutww",
    "W2W LUT (0x21)",
    0x21,
    ucTrack.lutww,
    7,
  ),
  uc8179StateTableLayout(
    "uc8179.lutkw",
    "K2W LUT / Red LUT (0x22)",
    0x22,
    ucTrack.lutkw,
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutwk",
    "W2K LUT / White LUT (0x23)",
    0x23,
    ucTrack.lutwk,
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutkk",
    "K2K LUT / Black LUT (0x24)",
    0x24,
    ucTrack.lutkk,
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutbd",
    "Border LUT (0x25)",
    0x25,
    ucTrack.lutbd,
    7,
  ),
] as const;

const ucKwAllTracks = Object.values(ucTrack);
const ucKwNewOnlyTracks = [
  ucTrack.lutc,
  ucTrack.lutkw,
  ucTrack.lutwk,
  ucTrack.lutbd,
];
const ucKwrTracks = [
  ucTrack.lutc,
  ucTrack.lutkw,
  ucTrack.lutwk,
  ucTrack.lutkk,
  ucTrack.lutbd,
];
const counts = (trackIds: readonly string[], stateCount: number) =>
  Object.fromEntries(
    trackIds.map((trackId) => [
      trackId,
      trackId === ucTrack.lutbd ? 7 : stateCount,
    ]),
  );

export const uc8179Profile: ControllerProfile = {
  id: "uc8179",
  vendor: "UltraChip",
  family: "UC8179",
  datasheetRevision: "C0.6, 2019",
  storageModels: ["ucPerTrackStateTable"],
  trackDefinitions: [
    {
      id: ucTrack.lutc,
      rawName: "LUTC",
      role: "vcom",
      paletteId: "uc8179.vcom",
    },
    {
      id: ucTrack.lutww,
      rawName: "LUTWW",
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: ucTrack.lutkw,
      rawName: "LUTKW",
      rawAliases: ["LUTR"],
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: ucTrack.lutwk,
      rawName: "LUTWK",
      rawAliases: ["LUTW"],
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: ucTrack.lutkk,
      rawName: "LUTKK",
      rawAliases: ["LUTK"],
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: ucTrack.lutbd,
      rawName: "LUTBD",
      role: "border",
      paletteId: "uc8179.border",
    },
  ],
  levelPalettes: [ucSourcePalette, ucVcomPalette, ucBorderPalette],
  timingEncoding: {
    frames: { semanticOffset: 0 },
    repeat: { semanticOffset: 0, zeroSpecial: "stop" },
    stopWhenAllFramesZero: true,
  },
  payloadLayouts: uc8179PayloadLayouts,
  payloadKinds: ["registerLutPayload"],
  selectorContexts: uc8179SelectorContexts,
  controllerModes: [
    ...uc8179SelectorContexts
      .slice(0, 2)
      .map((context) =>
        mode(
          context.id,
          context.displayName,
          ucKwAllTracks,
          counts(ucKwAllTracks, 7),
        ),
      ),
    ...uc8179SelectorContexts
      .slice(2, 4)
      .map((context) =>
        mode(
          context.id,
          context.displayName,
          ucKwNewOnlyTracks,
          counts(ucKwNewOnlyTracks, 7),
        ),
      ),
    ...uc8179SelectorContexts
      .slice(4)
      .map((context) =>
        mode(
          context.id,
          context.displayName,
          ucKwrTracks,
          counts(ucKwrTracks, 10),
        ),
      ),
  ],
  defaultModeId: ucKwOldNewContext.id,
};

export const builtInProfiles = [ssd1677Profile, uc8179Profile] as const;

export const getProfile = (id: string): ControllerProfile | undefined =>
  builtInProfiles.find((profile) => profile.id === id);

export const getControllerMode = (
  profile: ControllerProfile,
  id: string,
): ControllerMode | undefined =>
  profile.controllerModes.find((candidate) => candidate.id === id);

export const getSelectorContext = (
  profile: ControllerProfile,
  id: string,
): SelectorContext | undefined =>
  profile.selectorContexts.find((candidate) => candidate.id === id);
