import { formatCArray, parseCArray } from "./codecs.js";
import { ssd1677Profile, ssdBwrTargetColorContext } from "./profiles.js";
import type { SelectorContext, WaveformIR } from "./schema.js";
import {
  assertNoErrors,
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

assertNoErrors(validateSelectorContext(ssdBwrTargetColorContext));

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
