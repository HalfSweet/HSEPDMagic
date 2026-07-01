import {
  decodeRawPayload,
  encodeRawPayload,
  formatCArray,
  parseCArray,
} from "./codecs.js";
import { ssd1677Profile, ssdBwrTargetColorContext } from "./profiles.js";
import type { SelectorContext, WaveformIR } from "./schema.js";
import {
  assertNoErrors,
  validateControllerProfile,
  validateSelectorContext,
  validateWaveformWithProfile,
} from "./validators.js";

const assert = (condition: boolean, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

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
      parseCArray("{ -1 }");
      return false;
    } catch {
      return true;
    }
  })(),
  "C array parser rejects negative bytes",
);

assertNoErrors(validateSelectorContext(ssdBwrTargetColorContext));
assertNoErrors(validateControllerProfile(ssd1677Profile));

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

const firstSsdTrack = ssd1677Profile.trackDefinitions[0];
if (!firstSsdTrack) {
  throw new Error("SSD1677 profile has at least one track");
}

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
assert(
  decodeRawPayload(
    "bad-payload",
    layoutProfile,
    [0x01, 0xff, 0x02],
  ).diagnostics.some((diagnostic) => diagnostic.code === "codec.reservedBits"),
  "raw payload validator catches reserved bits",
);
