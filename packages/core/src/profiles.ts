import type {
  ControllerProfile,
  LevelPalette,
  PayloadLayout,
  SelectorContext,
  TrackRole,
} from "./schema.js";

const vendorLevels = (
  paletteId: string,
  displayName: string,
  roles: readonly TrackRole[],
): LevelPalette => ({
  id: paletteId,
  displayName,
  roles,
  levels: [0, 1, 2, 3].map((rawCode) => ({
    rawCode,
    paletteId,
    displayName: `${displayName} code ${rawCode}`,
    kind: "vendorDefined",
  })),
});

export const ssdBwrTargetColorContext: SelectorContext = {
  id: "ssd_bwr_target_color",
  kind: "targetColor",
  inputs: [
    { id: "targetRed", logicalRole: "targetRed", polarity: "normal" },
    { id: "targetBW", logicalRole: "targetBW", polarity: "normal" },
  ],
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
    { classId: "class00", trackId: "ssd1677.lut0", rawTrackName: "LUT0" },
    { classId: "class01", trackId: "ssd1677.lut1", rawTrackName: "LUT1" },
    { classId: "class10", trackId: "ssd1677.lut2", rawTrackName: "LUT2" },
    {
      classId: "class11",
      trackId: "ssd1677.lut3",
      rawTrackName: "LUT3",
      aliasOf: "ssd1677.lut2",
    },
  ],
};

export const ucKwOldNewContext: SelectorContext = {
  id: "uc_kw_old_new",
  kind: "oldNewTransition",
  inputs: [
    { id: "old", logicalRole: "old", polarity: "normal" },
    { id: "new", logicalRole: "new", polarity: "normal" },
  ],
  bitOrder: ["new", "old"],
  transforms: ["ddxPolarity"],
  classes: [
    { id: "class00", effectiveBits: [0, 0], displayLabel: "W -> W" },
    { id: "class01", effectiveBits: [0, 1], displayLabel: "K -> W" },
    { id: "class10", effectiveBits: [1, 0], displayLabel: "W -> K" },
    { id: "class11", effectiveBits: [1, 1], displayLabel: "K -> K" },
  ],
  trackBindings: [
    { classId: "class00", trackId: "uc8179.lutww", rawTrackName: "LUTWW" },
    { classId: "class01", trackId: "uc8179.lutkw", rawTrackName: "LUTKW" },
    { classId: "class10", trackId: "uc8179.lutwk", rawTrackName: "LUTWK" },
    { classId: "class11", trackId: "uc8179.lutkk", rawTrackName: "LUTKK" },
  ],
};

const ssdSourcePalette = vendorLevels("ssd1677.source", "SSD1677 source", [
  "source",
]);
const ssdVcomPalette = vendorLevels("ssd1677.vcom", "SSD1677 VCOM", ["vcom"]);

const ssd1677WriteLutLayout: PayloadLayout = {
  id: "ssd1677.writeLutRegister",
  displayName: "Write LUT register (0x32)",
  payloadKind: "registerPayload",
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

export const ssd1677Profile: ControllerProfile = {
  id: "ssd1677",
  vendor: "Solomon Systech",
  family: "SSD1677",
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
      role: "vcom",
      paletteId: "ssd1677.vcom",
    },
  ],
  levelPalettes: [ssdSourcePalette, ssdVcomPalette],
  rawByteLayout: ssd1677WriteLutLayout,
  payloadLayouts: [ssd1677WriteLutLayout],
  payloadKinds: ["rawBytes", "cArray", "registerPayload"],
  selectorContexts: [ssdBwrTargetColorContext],
};

const ucSourcePalette = vendorLevels("uc8179.source", "UC8179 source", [
  "source",
]);
const ucVcomPalette = vendorLevels("uc8179.vcom", "UC8179 VCOM", ["vcom"]);
const ucBorderPalette = vendorLevels("uc8179.border", "UC8179 border", [
  "border",
]);

const uc8179StateTableLayout = (
  id: string,
  displayName: string,
  commandByte: number,
  trackId: string,
  groups: number,
): PayloadLayout => ({
  id,
  displayName,
  payloadKind: "registerPayload",
  commandByte,
  trackId,
  payloadLength: groups * 6,
  byteRanges: Array.from({ length: groups }, (_, group) => ({
    label: `state${group}.bytes`,
    offset: group * 6,
    length: 6,
  })),
});

const uc8179PayloadLayouts = [
  uc8179StateTableLayout(
    "uc8179.lutc",
    "VCOM LUT (0x20)",
    0x20,
    "uc8179.lutc",
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutww",
    "W2W LUT (0x21)",
    0x21,
    "uc8179.lutww",
    7,
  ),
  uc8179StateTableLayout(
    "uc8179.lutkw",
    "K2W LUT (0x22)",
    0x22,
    "uc8179.lutkw",
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutwk",
    "W2K LUT (0x23)",
    0x23,
    "uc8179.lutwk",
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutkk",
    "K2K LUT (0x24)",
    0x24,
    "uc8179.lutkk",
    10,
  ),
  uc8179StateTableLayout(
    "uc8179.lutbd",
    "Border LUT (0x25)",
    0x25,
    "uc8179.lutbd",
    7,
  ),
] as const;

export const uc8179Profile: ControllerProfile = {
  id: "uc8179",
  vendor: "UltraChip",
  family: "UC8179",
  storageModels: ["ucPerTrackStateTable"],
  trackDefinitions: [
    {
      id: "uc8179.lutc",
      rawName: "LUTC",
      role: "vcom",
      paletteId: "uc8179.vcom",
    },
    {
      id: "uc8179.lutww",
      rawName: "LUTWW",
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: "uc8179.lutkw",
      rawName: "LUTKW",
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: "uc8179.lutwk",
      rawName: "LUTWK",
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: "uc8179.lutkk",
      rawName: "LUTKK",
      role: "source",
      paletteId: "uc8179.source",
    },
    {
      id: "uc8179.lutbd",
      rawName: "LUTBD",
      role: "border",
      paletteId: "uc8179.border",
    },
  ],
  levelPalettes: [ucSourcePalette, ucVcomPalette, ucBorderPalette],
  payloadLayouts: uc8179PayloadLayouts,
  payloadKinds: ["rawBytes", "cArray", "registerPayload"],
  selectorContexts: [ucKwOldNewContext],
};

export const builtInProfiles = [ssd1677Profile, uc8179Profile] as const;

export const getProfile = (id: string): ControllerProfile | undefined =>
  builtInProfiles.find((profile) => profile.id === id);
