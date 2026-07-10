import type {
  ControllerMode,
  ControllerProfile,
  EncodedNumber,
  EncodedNumberRule,
  EpdLutProject,
  LevelPalette,
  LevelRef,
  PayloadLayout,
  RawArtifact,
  RawByteLayout,
  SelectorContext,
  ValidationDiagnostic,
  WaveformIR,
  WaveformTrack,
} from "./schema.js";

const error = (
  code: string,
  message: string,
  path?: string,
): ValidationDiagnostic => ({
  severity: "error",
  code,
  message,
  ...(path ? { path } : {}),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

const storageModels = new Set(["ssdSharedTiming", "ucPerTrackStateTable"]);
const trackRoles = new Set(["source", "vcom", "border", "vendorDefined"]);
const levelKinds = new Set([
  "rail",
  "relativeToVcom",
  "floating",
  "zero",
  "notAvailable",
  "vendorDefined",
]);
const selectorKinds = new Set([
  "targetColor",
  "oldNewTransition",
  "vendorDefined",
]);
const inputRoles = new Set([
  "targetBW",
  "targetRed",
  "old",
  "new",
  "kw",
  "red",
  "vendorDefined",
]);
const inputPolarities = new Set(["normal", "inverted", "vendorDefined"]);
const encodedSpecials = new Set([
  "none",
  "skip",
  "repeatOne",
  "stop",
  "reserved",
  "profileDefined",
]);
const artifactFormats = new Set(["cArray", "binaryBlob", "registerPayload"]);

const allBitKeys = (width: number): string[] =>
  Array.from({ length: 2 ** width }, (_, value) =>
    value.toString(2).padStart(width, "0"),
  );

const uniqueStrings = (
  values: readonly string[],
  code: string,
  label: string,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const seen = new Set<string>();

  values.forEach((value, index) => {
    if (!isNonEmptyString(value)) {
      diagnostics.push(
        error(code, `${label} must not be empty`, `${path}.${index}`),
      );
    } else if (seen.has(value)) {
      diagnostics.push(
        error(code, `duplicate ${label}: ${value}`, `${path}.${index}`),
      );
    }
    seen.add(value);
  });

  return diagnostics;
};

const validateByteLayout = (
  layout: RawByteLayout,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const length = layout.payloadLength;

  if (length !== undefined && (!Number.isInteger(length) || length < 0)) {
    diagnostics.push(
      error(
        "profile.invalidPayloadLength",
        `payload length must be a non-negative integer: ${String(length)}`,
        `${path}.payloadLength`,
      ),
    );
  }

  const labels = new Set<string>();
  const occupied = new Map<number, string>();
  layout.byteRanges?.forEach((range, index) => {
    const rangePath = `${path}.byteRanges.${index}`;
    if (!isNonEmptyString(range.label)) {
      diagnostics.push(
        error(
          "profile.emptyByteRangeLabel",
          "byte range label is required",
          rangePath,
        ),
      );
    } else if (labels.has(range.label)) {
      diagnostics.push(
        error(
          "profile.duplicateByteRangeLabel",
          `duplicate byte range label: ${range.label}`,
          `${rangePath}.label`,
        ),
      );
    }
    labels.add(range.label);

    if (
      !Number.isInteger(range.offset) ||
      !Number.isInteger(range.length) ||
      range.offset < 0 ||
      range.length <= 0
    ) {
      diagnostics.push(
        error(
          "profile.invalidByteRange",
          `byte range ${range.label} must have a non-negative offset and positive length`,
          rangePath,
        ),
      );
      return;
    }
    if (length !== undefined && range.offset + range.length > length) {
      diagnostics.push(
        error(
          "profile.byteRangeOutOfBounds",
          `byte range ${range.label} exceeds payload length ${length}`,
          rangePath,
        ),
      );
    }
    for (
      let offset = range.offset;
      offset < range.offset + range.length;
      offset += 1
    ) {
      const previous = occupied.get(offset);
      if (previous) {
        diagnostics.push(
          error(
            "profile.overlappingByteRange",
            `byte ${offset} is covered by ${previous} and ${range.label}`,
            rangePath,
          ),
        );
      } else {
        occupied.set(offset, range.label);
      }
    }
  });

  Object.entries(layout.reservedMaskByOffset ?? {}).forEach(
    ([offsetText, mask]) => {
      const offset = Number(offsetText);
      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Number.isInteger(mask) ||
        mask < 0 ||
        mask > 0xff
      ) {
        diagnostics.push(
          error(
            "profile.invalidReservedMask",
            `reserved mask at ${offsetText} must be a byte mask`,
            `${path}.reservedMaskByOffset.${offsetText}`,
          ),
        );
      } else if (length !== undefined && offset >= length) {
        diagnostics.push(
          error(
            "profile.reservedMaskOutOfBounds",
            `reserved mask at byte ${offset} exceeds payload length ${length}`,
            `${path}.reservedMaskByOffset.${offsetText}`,
          ),
        );
      }
    },
  );

  return diagnostics;
};

const expectedEncodedSpecial = (
  value: Pick<EncodedNumber, "raw">,
  rule: EncodedNumberRule,
): EncodedNumber["special"] =>
  value.raw === 0 ? (rule.zeroSpecial ?? "none") : "none";

const validateEncodedNumber = (
  value: unknown,
  rule: EncodedNumberRule,
  path: string,
): ValidationDiagnostic[] => {
  if (!isRecord(value)) {
    return [
      error(
        "waveform.invalidEncodedNumber",
        "encoded number must be an object",
        path,
      ),
    ];
  }

  const diagnostics: ValidationDiagnostic[] = [];
  const raw = value.raw;
  const semantic = value.semantic;
  const special = value.special;

  if (!Number.isInteger(raw) || (raw as number) < 0 || (raw as number) > 0xff) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedByte",
        `encoded raw value must be 0..255: ${String(raw)}`,
        `${path}.raw`,
      ),
    );
  }
  if (typeof semantic !== "number" || !Number.isFinite(semantic)) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedSemantic",
        `encoded semantic value must be finite: ${String(semantic)}`,
        `${path}.semantic`,
      ),
    );
  } else if (
    Number.isInteger(raw) &&
    semantic !== (raw as number) + rule.semanticOffset
  ) {
    diagnostics.push(
      error(
        "waveform.encodedSemanticMismatch",
        `semantic ${semantic} does not match raw ${String(raw)} with offset ${rule.semanticOffset}`,
        `${path}.semantic`,
      ),
    );
  }
  if (!encodedSpecials.has(special as string)) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedSpecial",
        `unsupported encoded special: ${String(special)}`,
        `${path}.special`,
      ),
    );
  } else if (Number.isInteger(raw)) {
    const expected = expectedEncodedSpecial({ raw: raw as number }, rule);
    if (special !== expected) {
      diagnostics.push(
        error(
          "waveform.encodedSpecialMismatch",
          `special ${String(special)} does not match raw ${String(raw)}; expected ${expected}`,
          `${path}.special`,
        ),
      );
    }
  }

  return diagnostics;
};

const paletteLevel = (
  palette: LevelPalette,
  rawCode: number,
): LevelRef | undefined =>
  palette.levels.find((candidate) => candidate.rawCode === rawCode);

const validateLevelRef = (
  value: unknown,
  palette: LevelPalette,
  path: string,
): ValidationDiagnostic[] => {
  if (!isRecord(value)) {
    return [error("waveform.invalidLevel", "level must be an object", path)];
  }

  const rawCode = value.rawCode;
  if (!Number.isInteger(rawCode)) {
    return [
      error(
        "waveform.invalidLevelRawCode",
        `level raw code must be an integer: ${String(rawCode)}`,
        `${path}.rawCode`,
      ),
    ];
  }

  const canonical = paletteLevel(palette, rawCode as number);
  if (!canonical) {
    return [
      error(
        "waveform.unknownLevelCode",
        `palette ${palette.id} does not define raw code ${String(rawCode)}`,
        `${path}.rawCode`,
      ),
    ];
  }

  const diagnostics: ValidationDiagnostic[] = [];
  if (value.paletteId !== canonical.paletteId) {
    diagnostics.push(
      error(
        "waveform.levelPaletteMismatch",
        `level must use palette ${canonical.paletteId}`,
        `${path}.paletteId`,
      ),
    );
  }
  if (
    value.displayName !== canonical.displayName ||
    value.kind !== canonical.kind
  ) {
    diagnostics.push(
      error(
        "waveform.levelMetadataMismatch",
        `raw code ${String(rawCode)} must use profile metadata ${canonical.displayName}/${canonical.kind}`,
        path,
      ),
    );
  }

  return diagnostics;
};

export const findPayloadLayout = (
  profile: ControllerProfile,
  id: string,
): PayloadLayout | undefined =>
  profile.payloadLayouts.find((layout) => layout.id === id);

export const findPayloadLayoutByCommand = (
  profile: ControllerProfile,
  commandByte: number,
): PayloadLayout | undefined => {
  const layouts = profile.payloadLayouts.filter(
    (layout) => layout.commandByte === commandByte,
  );
  return layouts.length === 1 ? layouts[0] : undefined;
};

export const findControllerMode = (
  profile: ControllerProfile,
  id: string,
): ControllerMode | undefined =>
  profile.controllerModes.find((mode) => mode.id === id);

export const validateSelectorContext = (
  context: SelectorContext,
): ValidationDiagnostic[] => {
  if (!isRecord(context)) {
    return [
      error("selector.invalidContext", "selector context must be an object"),
    ];
  }

  const diagnostics: ValidationDiagnostic[] = [];
  if (!isNonEmptyString(context.id)) {
    diagnostics.push(
      error("selector.emptyId", "selector id is required", "id"),
    );
  }
  if (!isNonEmptyString(context.displayName)) {
    diagnostics.push(
      error(
        "selector.emptyDisplayName",
        "selector display name is required",
        "displayName",
      ),
    );
  }
  if (!selectorKinds.has(context.kind)) {
    diagnostics.push(
      error(
        "selector.invalidKind",
        `unsupported selector kind: ${String(context.kind)}`,
        "kind",
      ),
    );
  }
  if (!Array.isArray(context.inputs) || context.inputs.length === 0) {
    diagnostics.push(
      error("selector.missingInputs", "selector inputs are required", "inputs"),
    );
    return diagnostics;
  }
  if (!Array.isArray(context.bitOrder)) {
    diagnostics.push(
      error(
        "selector.invalidBitOrder",
        "bitOrder must be an array",
        "bitOrder",
      ),
    );
    return diagnostics;
  }
  if (
    !Array.isArray(context.classes) ||
    !Array.isArray(context.trackBindings)
  ) {
    diagnostics.push(
      error(
        "selector.invalidClasses",
        "classes and trackBindings must be arrays",
      ),
    );
    return diagnostics;
  }

  const inputIds = new Set<string>();
  context.inputs.forEach((input, index) => {
    if (!isRecord(input)) {
      diagnostics.push(
        error(
          "selector.invalidInput",
          "selector input must be an object",
          `inputs.${index}`,
        ),
      );
      return;
    }
    if (!isNonEmptyString(input.id)) {
      diagnostics.push(
        error(
          "selector.emptyInputId",
          "input id is required",
          `inputs.${index}.id`,
        ),
      );
    } else if (inputIds.has(input.id)) {
      diagnostics.push(
        error(
          "selector.duplicateInputId",
          `duplicate input id: ${input.id}`,
          `inputs.${index}.id`,
        ),
      );
    }
    inputIds.add(String(input.id));
    if (!inputRoles.has(input.logicalRole as string)) {
      diagnostics.push(
        error(
          "selector.invalidInputRole",
          `unsupported input role: ${String(input.logicalRole)}`,
          `inputs.${index}.logicalRole`,
        ),
      );
    }
    if (!inputPolarities.has(input.polarity as string)) {
      diagnostics.push(
        error(
          "selector.invalidInputPolarity",
          `unsupported input polarity: ${String(input.polarity)}`,
          `inputs.${index}.polarity`,
        ),
      );
    }
    if (
      context.kind === "targetColor" &&
      (input.logicalRole === "old" || input.logicalRole === "new")
    ) {
      diagnostics.push(
        error(
          "selector.inputRoleKindMismatch",
          `${input.logicalRole} is not valid for targetColor`,
          `inputs.${index}.logicalRole`,
        ),
      );
    }
    if (
      context.kind === "oldNewTransition" &&
      !["old", "new", "vendorDefined"].includes(String(input.logicalRole))
    ) {
      diagnostics.push(
        error(
          "selector.inputRoleKindMismatch",
          `${String(input.logicalRole)} is not valid for oldNewTransition`,
          `inputs.${index}.logicalRole`,
        ),
      );
    }
  });

  diagnostics.push(
    ...uniqueStrings(
      context.bitOrder,
      "selector.duplicateBitOrderInput",
      "bitOrder input",
      "bitOrder",
    ),
  );
  context.bitOrder.forEach((inputId, index) => {
    if (!inputIds.has(inputId)) {
      diagnostics.push(
        error(
          "selector.unknownBitOrderInput",
          `bitOrder references unknown input ${inputId}`,
          `bitOrder.${index}`,
        ),
      );
    }
  });
  inputIds.forEach((inputId) => {
    if (!context.bitOrder.includes(inputId)) {
      diagnostics.push(
        error(
          "selector.missingBitOrderInput",
          `bitOrder omits input ${inputId}`,
          "bitOrder",
        ),
      );
    }
  });

  const classIds = new Set<string>();
  const bitKeys = new Set<string>();
  context.classes.forEach((selectorClass, index) => {
    if (!isRecord(selectorClass)) {
      diagnostics.push(
        error(
          "selector.invalidClass",
          "selector class must be an object",
          `classes.${index}`,
        ),
      );
      return;
    }
    if (!isNonEmptyString(selectorClass.id)) {
      diagnostics.push(
        error(
          "selector.emptyClassId",
          "class id is required",
          `classes.${index}.id`,
        ),
      );
    } else if (classIds.has(selectorClass.id)) {
      diagnostics.push(
        error(
          "selector.duplicateClassId",
          `duplicate selector class: ${selectorClass.id}`,
          `classes.${index}.id`,
        ),
      );
    }
    classIds.add(String(selectorClass.id));
    if (!Array.isArray(selectorClass.effectiveBits)) {
      diagnostics.push(
        error(
          "selector.invalidEffectiveBits",
          "effectiveBits must be an array",
          `classes.${index}.effectiveBits`,
        ),
      );
      return;
    }
    if (selectorClass.effectiveBits.length !== context.bitOrder.length) {
      diagnostics.push(
        error(
          "selector.bitWidthMismatch",
          `class ${String(selectorClass.id)} has ${selectorClass.effectiveBits.length} bits, expected ${context.bitOrder.length}`,
          `classes.${index}.effectiveBits`,
        ),
      );
    }
    selectorClass.effectiveBits.forEach((bit, bitIndex) => {
      if (bit !== 0 && bit !== 1) {
        diagnostics.push(
          error(
            "selector.invalidBit",
            `selector bit must be 0 or 1: ${String(bit)}`,
            `classes.${index}.effectiveBits.${bitIndex}`,
          ),
        );
      }
    });
    const key = selectorClass.effectiveBits.join("");
    if (bitKeys.has(key)) {
      diagnostics.push(
        error(
          "selector.duplicateClass",
          `duplicate selector class bits: ${key}`,
          `classes.${index}`,
        ),
      );
    }
    bitKeys.add(key);
    if (!isNonEmptyString(selectorClass.displayLabel)) {
      diagnostics.push(
        error(
          "selector.emptyDisplayLabel",
          "selector class display label is required",
          `classes.${index}.displayLabel`,
        ),
      );
    }
  });

  allBitKeys(context.bitOrder.length).forEach((key) => {
    if (!bitKeys.has(key)) {
      diagnostics.push(
        error(
          "selector.missingClass",
          `missing selector class ${key}`,
          "classes",
        ),
      );
    }
  });

  const bindingClassIds = new Set<string>();
  const boundTrackIds = new Set(
    context.trackBindings
      .filter(isRecord)
      .map((trackBinding) => String(trackBinding.trackId)),
  );
  context.trackBindings.forEach((trackBinding, index) => {
    if (!isRecord(trackBinding)) {
      diagnostics.push(
        error(
          "selector.invalidBinding",
          "track binding must be an object",
          `trackBindings.${index}`,
        ),
      );
      return;
    }
    if (!classIds.has(String(trackBinding.classId))) {
      diagnostics.push(
        error(
          "selector.unknownBindingClass",
          `binding references unknown class ${String(trackBinding.classId)}`,
          `trackBindings.${index}.classId`,
        ),
      );
    }
    if (bindingClassIds.has(String(trackBinding.classId))) {
      diagnostics.push(
        error(
          "selector.duplicateTrackBindingClass",
          `class ${String(trackBinding.classId)} has multiple bindings`,
          `trackBindings.${index}.classId`,
        ),
      );
    }
    bindingClassIds.add(String(trackBinding.classId));
    if (
      !isNonEmptyString(trackBinding.trackId) ||
      !isNonEmptyString(trackBinding.rawTrackName)
    ) {
      diagnostics.push(
        error(
          "selector.invalidTrackBinding",
          "binding trackId and rawTrackName are required",
          `trackBindings.${index}`,
        ),
      );
    }
    if (
      trackBinding.aliasOf !== undefined &&
      (!isNonEmptyString(trackBinding.aliasOf) ||
        !boundTrackIds.has(trackBinding.aliasOf) ||
        trackBinding.aliasOf === trackBinding.trackId)
    ) {
      diagnostics.push(
        error(
          "selector.invalidAliasTarget",
          `binding alias target is invalid: ${String(trackBinding.aliasOf)}`,
          `trackBindings.${index}.aliasOf`,
        ),
      );
    }
  });
  classIds.forEach((classId) => {
    if (!bindingClassIds.has(classId)) {
      diagnostics.push(
        error(
          "selector.missingTrackBinding",
          `class ${classId} has no track binding`,
          "trackBindings",
        ),
      );
    }
  });

  return diagnostics;
};

const validatePalette = (
  palette: LevelPalette,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  if (!isNonEmptyString(palette.id)) {
    diagnostics.push(
      error(
        "profile.emptyLevelPaletteId",
        "palette id is required",
        `${path}.id`,
      ),
    );
  }
  if (palette.roles.length === 0) {
    diagnostics.push(
      error(
        "profile.paletteWithoutRoles",
        "palette roles are required",
        `${path}.roles`,
      ),
    );
  }
  diagnostics.push(
    ...uniqueStrings(
      palette.roles,
      "profile.duplicatePaletteRole",
      "palette role",
      `${path}.roles`,
    ),
  );
  palette.roles.forEach((role, index) => {
    if (!trackRoles.has(role)) {
      diagnostics.push(
        error(
          "profile.invalidPaletteRole",
          `unsupported palette role: ${role}`,
          `${path}.roles.${index}`,
        ),
      );
    }
  });
  const rawCodes = new Set<number>();
  palette.levels.forEach((level, index) => {
    if (
      !Number.isInteger(level.rawCode) ||
      level.rawCode < 0 ||
      level.rawCode > 3
    ) {
      diagnostics.push(
        error(
          "profile.invalidLevelRawCode",
          `level raw code must be 0..3: ${level.rawCode}`,
          `${path}.levels.${index}.rawCode`,
        ),
      );
    } else if (rawCodes.has(level.rawCode)) {
      diagnostics.push(
        error(
          "profile.duplicateLevelRawCode",
          `duplicate level raw code: ${level.rawCode}`,
          `${path}.levels.${index}.rawCode`,
        ),
      );
    }
    rawCodes.add(level.rawCode);
    if (level.paletteId !== palette.id) {
      diagnostics.push(
        error(
          "profile.levelPaletteMismatch",
          `level ${level.displayName} must reference palette ${palette.id}`,
          `${path}.levels.${index}.paletteId`,
        ),
      );
    }
    if (!levelKinds.has(level.kind)) {
      diagnostics.push(
        error(
          "profile.invalidLevelKind",
          `unsupported level kind: ${String(level.kind)}`,
          `${path}.levels.${index}.kind`,
        ),
      );
    }
  });
  [0, 1, 2, 3].forEach((rawCode) => {
    if (!rawCodes.has(rawCode)) {
      diagnostics.push(
        error(
          "profile.missingLevelRawCode",
          `palette ${palette.id} lacks raw code ${rawCode}`,
          `${path}.levels`,
        ),
      );
    }
  });
  return diagnostics;
};

export const validateControllerProfile = (
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  if (!isRecord(profile)) {
    return [
      error("profile.invalidProfile", "controller profile must be an object"),
    ];
  }
  const diagnostics: ValidationDiagnostic[] = [];
  if (!isNonEmptyString(profile.id)) {
    diagnostics.push(error("profile.emptyId", "profile id is required", "id"));
  }
  if (
    !Array.isArray(profile.storageModels) ||
    profile.storageModels.length !== 1
  ) {
    diagnostics.push(
      error(
        "profile.storageModelCount",
        "MVP profiles must define one storage model",
        "storageModels",
      ),
    );
  } else if (!storageModels.has(profile.storageModels[0] as string)) {
    diagnostics.push(
      error(
        "profile.invalidStorageModel",
        `unsupported storage model: ${String(profile.storageModels[0])}`,
        "storageModels.0",
      ),
    );
  }

  if (
    !Array.isArray(profile.trackDefinitions) ||
    !Array.isArray(profile.levelPalettes) ||
    !Array.isArray(profile.payloadLayouts) ||
    !Array.isArray(profile.selectorContexts) ||
    !Array.isArray(profile.controllerModes)
  ) {
    diagnostics.push(
      error("profile.invalidCollections", "profile collections must be arrays"),
    );
    return diagnostics;
  }

  const paletteIds = new Set(profile.levelPalettes.map((entry) => entry.id));
  diagnostics.push(
    ...uniqueStrings(
      profile.levelPalettes.map((entry) => entry.id),
      "profile.duplicateLevelPaletteId",
      "palette id",
      "levelPalettes",
    ),
  );
  profile.levelPalettes.forEach((entry, index) => {
    diagnostics.push(...validatePalette(entry, `levelPalettes.${index}`));
  });

  const trackIds = new Set<string>();
  const rawNames = new Set<string>();
  profile.trackDefinitions.forEach((track, index) => {
    const path = `trackDefinitions.${index}`;
    if (!isNonEmptyString(track.id)) {
      diagnostics.push(
        error("profile.emptyTrackId", "track id is required", `${path}.id`),
      );
    } else if (trackIds.has(track.id)) {
      diagnostics.push(
        error(
          "profile.duplicateTrackId",
          `duplicate track ${track.id}`,
          `${path}.id`,
        ),
      );
    }
    trackIds.add(track.id);
    [track.rawName, ...(track.rawAliases ?? [])].forEach((rawName) => {
      if (rawNames.has(rawName)) {
        diagnostics.push(
          error(
            "profile.duplicateTrackRawName",
            `duplicate raw track name ${rawName}`,
            path,
          ),
        );
      }
      rawNames.add(rawName);
    });
    if (!trackRoles.has(track.role)) {
      diagnostics.push(
        error(
          "profile.invalidTrackRole",
          `unsupported track role ${track.role}`,
          `${path}.role`,
        ),
      );
    }
    const trackPalette = profile.levelPalettes.find(
      (entry) => entry.id === track.paletteId,
    );
    if (!paletteIds.has(track.paletteId) || !trackPalette) {
      diagnostics.push(
        error(
          "profile.unknownTrackPalette",
          `unknown palette ${track.paletteId}`,
          `${path}.paletteId`,
        ),
      );
    } else if (!trackPalette.roles.includes(track.role)) {
      diagnostics.push(
        error(
          "profile.trackPaletteRoleMismatch",
          `palette ${track.paletteId} does not support ${track.role}`,
          `${path}.paletteId`,
        ),
      );
    }
  });

  diagnostics.push(
    ...uniqueStrings(
      profile.payloadLayouts.map((entry) => entry.id),
      "profile.duplicatePayloadLayoutId",
      "payload layout id",
      "payloadLayouts",
    ),
  );
  const commands = new Set<number>();
  const layoutsByTrack = new Map<string, PayloadLayout>();
  profile.payloadLayouts.forEach((layout, index) => {
    const path = `payloadLayouts.${index}`;
    diagnostics.push(...validateByteLayout(layout, path));
    if (layout.payloadKind !== "registerLutPayload") {
      diagnostics.push(
        error(
          "profile.invalidPayloadLayoutKind",
          `layout ${layout.id} must use registerLutPayload`,
          `${path}.payloadKind`,
        ),
      );
    }
    if (
      layout.commandByte === undefined ||
      !Number.isInteger(layout.commandByte) ||
      layout.commandByte < 0 ||
      layout.commandByte > 0xff
    ) {
      diagnostics.push(
        error(
          "profile.invalidCommandByte",
          `layout ${layout.id} requires a command byte`,
          `${path}.commandByte`,
        ),
      );
    } else if (commands.has(layout.commandByte)) {
      diagnostics.push(
        error(
          "profile.duplicatePayloadLayoutCommandByte",
          `duplicate command byte 0x${layout.commandByte.toString(16)}`,
          `${path}.commandByte`,
        ),
      );
    } else {
      commands.add(layout.commandByte);
    }
    if (layout.trackId) {
      if (!trackIds.has(layout.trackId)) {
        diagnostics.push(
          error(
            "profile.unknownLayoutTrack",
            `unknown layout track ${layout.trackId}`,
            `${path}.trackId`,
          ),
        );
      }
      if (layoutsByTrack.has(layout.trackId)) {
        diagnostics.push(
          error(
            "profile.duplicatePayloadLayoutTrack",
            `multiple layouts target ${layout.trackId}`,
            `${path}.trackId`,
          ),
        );
      }
      layoutsByTrack.set(layout.trackId, layout);
      if (
        layout.encodedStateCount === undefined ||
        !Number.isInteger(layout.encodedStateCount) ||
        layout.encodedStateCount <= 0 ||
        layout.payloadLength !== layout.encodedStateCount * 6
      ) {
        diagnostics.push(
          error(
            "profile.invalidEncodedStateCount",
            `layout ${layout.id} state count must match its 6-byte states`,
            `${path}.encodedStateCount`,
          ),
        );
      }
    }
  });

  if (profile.storageModels.includes("ssdSharedTiming")) {
    if (
      !profile.ssdWaveformShape ||
      !Number.isInteger(profile.ssdWaveformShape.groupCount) ||
      !Number.isInteger(profile.ssdWaveformShape.phasesPerGroup) ||
      profile.ssdWaveformShape.groupCount <= 0 ||
      profile.ssdWaveformShape.phasesPerGroup <= 0
    ) {
      diagnostics.push(
        error(
          "profile.invalidSsdShape",
          "SSD profile requires a valid waveform shape",
          "ssdWaveformShape",
        ),
      );
    }
  }

  if (
    !isRecord(profile.timingEncoding) ||
    !isRecord(profile.timingEncoding.frames) ||
    !isRecord(profile.timingEncoding.repeat)
  ) {
    diagnostics.push(
      error(
        "profile.invalidTimingEncoding",
        "timing encoding is required",
        "timingEncoding",
      ),
    );
  } else {
    [
      ["frames", profile.timingEncoding.frames],
      ["repeat", profile.timingEncoding.repeat],
    ].forEach(([name, rule]) => {
      const encodedRule = rule as EncodedNumberRule;
      if (!Number.isInteger(encodedRule.semanticOffset)) {
        diagnostics.push(
          error(
            "profile.invalidSemanticOffset",
            `${String(name)} semanticOffset must be an integer`,
            `timingEncoding.${String(name)}.semanticOffset`,
          ),
        );
      }
      if (
        encodedRule.zeroSpecial !== undefined &&
        !encodedSpecials.has(encodedRule.zeroSpecial)
      ) {
        diagnostics.push(
          error(
            "profile.invalidZeroSpecial",
            `${String(name)} zeroSpecial is invalid`,
            `timingEncoding.${String(name)}.zeroSpecial`,
          ),
        );
      }
    });
  }

  const selectorContexts =
    profile.selectorContexts as readonly SelectorContext[];
  const contextIds = new Set<string>();
  selectorContexts.forEach((context, index) => {
    if (contextIds.has(context.id)) {
      diagnostics.push(
        error(
          "profile.duplicateSelectorContextId",
          `duplicate selector context ${context.id}`,
          `selectorContexts.${index}.id`,
        ),
      );
    }
    contextIds.add(context.id);
    diagnostics.push(
      ...validateSelectorContext(context).map((diagnostic) => ({
        ...diagnostic,
        ...(diagnostic.path
          ? { path: `selectorContexts.${index}.${diagnostic.path}` }
          : { path: `selectorContexts.${index}` }),
      })),
    );
    context.trackBindings.forEach((trackBinding, bindingIndex) => {
      const definition = profile.trackDefinitions.find(
        (track) => track.id === trackBinding.trackId,
      );
      if (!definition) {
        diagnostics.push(
          error(
            "profile.unknownBindingTrack",
            `selector binding references unknown track ${trackBinding.trackId}`,
            `selectorContexts.${index}.trackBindings.${bindingIndex}.trackId`,
          ),
        );
      } else if (
        trackBinding.rawTrackName !== definition.rawName &&
        !definition.rawAliases?.includes(trackBinding.rawTrackName)
      ) {
        diagnostics.push(
          error(
            "profile.bindingRawNameMismatch",
            `${trackBinding.rawTrackName} is not a raw name or alias for ${definition.id}`,
            `selectorContexts.${index}.trackBindings.${bindingIndex}.rawTrackName`,
          ),
        );
      }
    });
  });

  const controllerModes = profile.controllerModes as readonly ControllerMode[];
  const modeIds = new Set<string>();
  controllerModes.forEach((mode, index) => {
    const path = `controllerModes.${index}`;
    if (!isNonEmptyString(mode.id)) {
      diagnostics.push(
        error(
          "profile.emptyModeId",
          "controller mode id is required",
          `${path}.id`,
        ),
      );
    } else if (modeIds.has(mode.id)) {
      diagnostics.push(
        error(
          "profile.duplicateModeId",
          `duplicate mode ${mode.id}`,
          `${path}.id`,
        ),
      );
    }
    modeIds.add(mode.id);
    if (!contextIds.has(mode.selectorContextId)) {
      diagnostics.push(
        error(
          "profile.unknownModeSelector",
          `mode ${mode.id} references unknown selector ${mode.selectorContextId}`,
          `${path}.selectorContextId`,
        ),
      );
    }
    diagnostics.push(
      ...uniqueStrings(
        mode.activeTrackIds,
        "profile.duplicateModeTrack",
        "mode track",
        `${path}.activeTrackIds`,
      ),
    );
    mode.activeTrackIds.forEach((trackId) => {
      if (!trackIds.has(trackId)) {
        diagnostics.push(
          error(
            "profile.unknownModeTrack",
            `mode ${mode.id} references ${trackId}`,
            `${path}.activeTrackIds`,
          ),
        );
      }
      const count = mode.activeStateCountByTrack[trackId];
      if (profile.storageModels.includes("ucPerTrackStateTable")) {
        const layout = layoutsByTrack.get(trackId);
        if (
          !layout ||
          count === undefined ||
          !Number.isInteger(count) ||
          count <= 0 ||
          count > (layout.encodedStateCount ?? 0)
        ) {
          diagnostics.push(
            error(
              "profile.invalidActiveStateCount",
              `mode ${mode.id} has invalid state count for ${trackId}`,
              `${path}.activeStateCountByTrack.${trackId}`,
            ),
          );
        }
      }
    });
  });
  if (!modeIds.has(profile.defaultModeId)) {
    diagnostics.push(
      error(
        "profile.unknownDefaultMode",
        `unknown default mode ${profile.defaultModeId}`,
        "defaultModeId",
      ),
    );
  }

  return diagnostics;
};

export const validateRawArtifactWithProfile = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  if (!isRecord(artifact)) {
    return [error("codec.invalidArtifact", "raw artifact must be an object")];
  }
  const diagnostics: ValidationDiagnostic[] = [];
  if (!isNonEmptyString(artifact.id)) {
    diagnostics.push(
      error("codec.emptyArtifactId", "artifact id is required", "id"),
    );
  }
  if (artifact.profileId !== profile.id) {
    diagnostics.push(
      error(
        "codec.profileMismatch",
        `artifact profile ${String(artifact.profileId)} does not match ${profile.id}`,
        "profileId",
      ),
    );
  }
  if (!artifactFormats.has(artifact.format)) {
    diagnostics.push(
      error(
        "codec.invalidArtifactFormat",
        `unsupported artifact format ${String(artifact.format)}`,
        "format",
      ),
    );
  }
  if (artifact.payloadKind !== "registerLutPayload") {
    diagnostics.push(
      error(
        "codec.invalidPayloadKind",
        `unsupported payload kind ${String(artifact.payloadKind)}`,
        "payloadKind",
      ),
    );
  }
  const mode = findControllerMode(profile, artifact.controllerModeId);
  if (!mode) {
    diagnostics.push(
      error(
        "codec.unknownControllerMode",
        `unknown controller mode ${String(artifact.controllerModeId)}`,
        "controllerModeId",
      ),
    );
  }
  if (!Array.isArray(artifact.bytes)) {
    diagnostics.push(
      error("codec.invalidBytes", "artifact bytes must be an array", "bytes"),
    );
    return diagnostics;
  }
  artifact.bytes.forEach((byte, index) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      diagnostics.push(
        error(
          "codec.invalidByte",
          `byte must be 0..255: ${String(byte)}`,
          `bytes.${index}`,
        ),
      );
    }
  });

  const layout = artifact.layoutId
    ? findPayloadLayout(profile, artifact.layoutId)
    : artifact.commandByte !== undefined
      ? findPayloadLayoutByCommand(profile, artifact.commandByte)
      : undefined;
  if (!layout) {
    diagnostics.push(
      error(
        "codec.unknownPayloadLayout",
        "artifact requires a known layoutId or commandByte",
        "layoutId",
      ),
    );
    return diagnostics;
  }
  if (artifact.layoutId !== layout.id) {
    diagnostics.push(
      error(
        "codec.layoutMismatch",
        `artifact layout must be ${layout.id}`,
        "layoutId",
      ),
    );
  }
  if (artifact.commandByte !== layout.commandByte) {
    diagnostics.push(
      error(
        "codec.commandLayoutMismatch",
        `command ${String(artifact.commandByte)} does not match layout ${layout.id}`,
        "commandByte",
      ),
    );
  }
  if (
    layout.payloadLength !== undefined &&
    artifact.bytes.length !== layout.payloadLength
  ) {
    diagnostics.push(
      error(
        "codec.payloadLength",
        `payload has ${artifact.bytes.length} bytes, expected ${layout.payloadLength}`,
        "bytes",
      ),
    );
  }
  if (layout.trackId && mode && !mode.activeTrackIds.includes(layout.trackId)) {
    diagnostics.push(
      error(
        "codec.layoutInactiveInMode",
        `layout ${layout.id} is not active in mode ${mode.id}`,
        "layoutId",
      ),
    );
  }

  Object.entries(layout.reservedMaskByOffset ?? {}).forEach(
    ([offsetText, mask]) => {
      const offset = Number(offsetText);
      const byte = artifact.bytes[offset];
      if (byte !== undefined && (byte & mask) !== 0) {
        diagnostics.push(
          error(
            "codec.reservedBits",
            `reserved bits 0x${mask.toString(16)} are set at byte ${offset}`,
            `bytes.${offset}`,
          ),
        );
      }
    },
  );

  return diagnostics;
};

export const validateWaveformWithProfile = (
  waveform: WaveformIR,
  profile: ControllerProfile,
  controllerModeId = profile.defaultModeId,
): ValidationDiagnostic[] => {
  if (!isRecord(waveform)) {
    return [error("waveform.invalidWaveform", "waveform must be an object")];
  }
  const diagnostics: ValidationDiagnostic[] = [];
  if (!isNonEmptyString(waveform.id)) {
    diagnostics.push(
      error("waveform.emptyId", "waveform id is required", "id"),
    );
  }
  const mode = findControllerMode(profile, controllerModeId);
  if (!mode) {
    return [
      error(
        "waveform.unknownControllerMode",
        `unknown controller mode ${controllerModeId}`,
        "controllerModeId",
      ),
    ];
  }
  if (!storageModels.has(waveform.storageModel)) {
    diagnostics.push(
      error(
        "waveform.invalidStorageModel",
        `unsupported storage model ${String(waveform.storageModel)}`,
        "storageModel",
      ),
    );
  } else if (!profile.storageModels.includes(waveform.storageModel)) {
    diagnostics.push(
      error(
        "waveform.unsupportedStorageModel",
        `profile ${profile.id} does not support ${waveform.storageModel}`,
        "storageModel",
      ),
    );
  }
  if (
    !Array.isArray(waveform.tracks) ||
    !Array.isArray(waveform.levelPalettes)
  ) {
    diagnostics.push(
      error(
        "waveform.invalidCollections",
        "waveform tracks and palettes must be arrays",
      ),
    );
    return diagnostics;
  }

  const profilePalettes = new Map(
    profile.levelPalettes.map((entry) => [entry.id, entry]),
  );
  const waveformPaletteIds = new Set<string>();
  waveform.levelPalettes.forEach((entry, index) => {
    const path = `levelPalettes.${index}`;
    if (!isRecord(entry) || !isNonEmptyString(entry.id)) {
      diagnostics.push(
        error(
          "waveform.invalidLevelPalette",
          "level palette must be an object with an id",
          path,
        ),
      );
      return;
    }
    if (waveformPaletteIds.has(entry.id)) {
      diagnostics.push(
        error(
          "waveform.duplicateLevelPaletteId",
          `duplicate palette ${entry.id}`,
          `${path}.id`,
        ),
      );
    }
    waveformPaletteIds.add(entry.id);
    const canonical = profilePalettes.get(entry.id);
    if (!canonical || JSON.stringify(entry) !== JSON.stringify(canonical)) {
      diagnostics.push(
        error(
          "waveform.paletteDefinitionMismatch",
          `waveform palette ${entry.id} must match the profile definition`,
          path,
        ),
      );
    }
  });
  profile.levelPalettes.forEach((palette) => {
    if (!waveformPaletteIds.has(palette.id)) {
      diagnostics.push(
        error(
          "waveform.missingLevelPalette",
          `waveform lacks profile palette ${palette.id}`,
          "levelPalettes",
        ),
      );
    }
  });

  const waveformTracks = waveform.tracks as readonly WaveformTrack[];
  const trackIds = new Set<string>();
  waveformTracks.forEach((track, trackIndex) => {
    const path = `tracks.${trackIndex}`;
    if (!isRecord(track)) {
      diagnostics.push(
        error(
          "waveform.invalidTrack",
          "waveform track must be an object",
          path,
        ),
      );
      return;
    }
    if (!isNonEmptyString(track.id)) {
      diagnostics.push(
        error("waveform.emptyTrackId", "track id is required", `${path}.id`),
      );
      return;
    }
    if (trackIds.has(track.id)) {
      diagnostics.push(
        error(
          "waveform.duplicateTrackId",
          `duplicate track ${track.id}`,
          `${path}.id`,
        ),
      );
    }
    trackIds.add(track.id);
    const definition = profile.trackDefinitions.find(
      (entry) => entry.id === track.id,
    );
    if (!definition) {
      diagnostics.push(
        error(
          "waveform.unknownTrack",
          `unknown track ${track.id}`,
          `${path}.id`,
        ),
      );
      return;
    }
    if (!mode.activeTrackIds.includes(track.id)) {
      diagnostics.push(
        error(
          "waveform.trackInactiveInMode",
          `track ${track.id} is not active in mode ${mode.id}`,
          `${path}.id`,
        ),
      );
    }
    if (
      track.rawName !== definition.rawName ||
      track.role !== definition.role
    ) {
      diagnostics.push(
        error(
          "waveform.trackDefinitionMismatch",
          `track ${track.id} does not match its profile definition`,
          path,
        ),
      );
    }
    if (track.levelPaletteId !== definition.paletteId) {
      diagnostics.push(
        error(
          "waveform.trackPaletteMismatch",
          `track ${track.id} must use ${definition.paletteId}`,
          `${path}.levelPaletteId`,
        ),
      );
    }
    const trackPalette = profilePalettes.get(definition.paletteId);
    if (!trackPalette) {
      return;
    }

    if (waveform.storageModel === "ssdSharedTiming") {
      const shape = profile.ssdWaveformShape;
      const expectedLevels = shape
        ? shape.groupCount * shape.phasesPerGroup
        : 0;
      if (
        !Array.isArray(track.phaseLevels) ||
        track.phaseLevels.length !== expectedLevels
      ) {
        diagnostics.push(
          error(
            "waveform.ssdPhaseLevelCount",
            `track ${track.id} must contain ${expectedLevels} phase levels`,
            `${path}.phaseLevels`,
          ),
        );
      } else {
        track.phaseLevels.forEach((level, index) => {
          diagnostics.push(
            ...validateLevelRef(
              level,
              trackPalette,
              `${path}.phaseLevels.${index}`,
            ),
          );
        });
      }
      if (track.states !== undefined) {
        diagnostics.push(
          error(
            "waveform.unexpectedTrackStates",
            "SSD tracks cannot contain states",
            `${path}.states`,
          ),
        );
      }
    } else {
      const expectedStates = mode.activeStateCountByTrack[track.id];
      if (
        !Array.isArray(track.states) ||
        track.states.length !== expectedStates
      ) {
        diagnostics.push(
          error(
            "waveform.ucStateCount",
            `track ${track.id} must contain ${String(expectedStates)} active states`,
            `${path}.states`,
          ),
        );
      } else {
        track.states.forEach((state, stateIndex) => {
          const statePath = `${path}.states.${stateIndex}`;
          if (!isRecord(state)) {
            diagnostics.push(
              error(
                "waveform.invalidState",
                "UC state must be an object",
                statePath,
              ),
            );
            return;
          }
          if (state.index !== stateIndex) {
            diagnostics.push(
              error(
                "waveform.stateIndexMismatch",
                `state index ${String(state.index)} must equal ${stateIndex}`,
                `${statePath}.index`,
              ),
            );
          }
          if (
            !Array.isArray(state.levelSelection) ||
            state.levelSelection.length !== 4
          ) {
            diagnostics.push(
              error(
                "waveform.ucLevelSelectionWidth",
                "UC state requires four levels",
                `${statePath}.levelSelection`,
              ),
            );
          } else {
            state.levelSelection.forEach((level, index) => {
              diagnostics.push(
                ...validateLevelRef(
                  level,
                  trackPalette,
                  `${statePath}.levelSelection.${index}`,
                ),
              );
            });
          }
          if (!Array.isArray(state.frames) || state.frames.length !== 4) {
            diagnostics.push(
              error(
                "waveform.ucFrameFieldCount",
                "UC state requires four frame fields",
                `${statePath}.frames`,
              ),
            );
          } else {
            state.frames.forEach((frame, index) => {
              diagnostics.push(
                ...validateEncodedNumber(
                  frame,
                  profile.timingEncoding.frames,
                  `${statePath}.frames.${index}`,
                ),
              );
            });
          }
          diagnostics.push(
            ...validateEncodedNumber(
              state.repeat,
              profile.timingEncoding.repeat,
              `${statePath}.repeat`,
            ),
          );
        });
      }
      if (track.phaseLevels !== undefined) {
        diagnostics.push(
          error(
            "waveform.unexpectedPhaseLevels",
            "UC tracks cannot contain phaseLevels",
            `${path}.phaseLevels`,
          ),
        );
      }
    }
  });

  if (waveform.storageModel === "ssdSharedTiming") {
    const shape = profile.ssdWaveformShape;
    mode.activeTrackIds.forEach((trackId) => {
      if (!trackIds.has(trackId)) {
        diagnostics.push(
          error(
            "waveform.missingTrack",
            `SSD waveform lacks ${trackId}`,
            "tracks",
          ),
        );
      }
    });
    if (
      !shape ||
      !Array.isArray(waveform.sharedTiming) ||
      waveform.sharedTiming.length !== shape.groupCount
    ) {
      diagnostics.push(
        error(
          "waveform.ssdTimingGroupCount",
          `SSD waveform must contain ${shape?.groupCount ?? 0} timing groups`,
          "sharedTiming",
        ),
      );
    } else {
      waveform.sharedTiming.forEach((group, groupIndex) => {
        const path = `sharedTiming.${groupIndex}`;
        if (!isRecord(group)) {
          diagnostics.push(
            error(
              "waveform.invalidTimingGroup",
              "timing group must be an object",
              path,
            ),
          );
          return;
        }
        if (group.index !== groupIndex) {
          diagnostics.push(
            error(
              "waveform.timingGroupIndexMismatch",
              `group index ${String(group.index)} must equal ${groupIndex}`,
              `${path}.index`,
            ),
          );
        }
        diagnostics.push(
          ...validateEncodedNumber(
            group.repeat,
            profile.timingEncoding.repeat,
            `${path}.repeat`,
          ),
        );
        if (
          !Array.isArray(group.phases) ||
          group.phases.length !== shape.phasesPerGroup
        ) {
          diagnostics.push(
            error(
              "waveform.ssdPhaseCount",
              `timing group ${groupIndex} must contain ${shape.phasesPerGroup} phases`,
              `${path}.phases`,
            ),
          );
        } else {
          group.phases.forEach((phase, phaseIndex) => {
            const phasePath = `${path}.phases.${phaseIndex}`;
            if (!isRecord(phase)) {
              diagnostics.push(
                error(
                  "waveform.invalidTimingPhase",
                  "timing phase must be an object",
                  phasePath,
                ),
              );
              return;
            }
            diagnostics.push(
              ...validateEncodedNumber(
                phase.frames,
                profile.timingEncoding.frames,
                `${phasePath}.frames`,
              ),
            );
          });
        }
      });
    }
  } else if (waveform.sharedTiming !== undefined) {
    diagnostics.push(
      error(
        "waveform.unexpectedSharedTiming",
        "UC waveform cannot contain sharedTiming",
        "sharedTiming",
      ),
    );
  }

  const rawBindings =
    waveform.rawBindings === undefined
      ? {}
      : isRecord(waveform.rawBindings)
        ? waveform.rawBindings
        : undefined;
  if (!rawBindings) {
    diagnostics.push(
      error(
        "waveform.invalidRawBindings",
        "rawBindings must be an object",
        "rawBindings",
      ),
    );
  }
  Object.entries(rawBindings ?? {}).forEach(([trackId, artifactId]) => {
    if (!trackIds.has(trackId)) {
      diagnostics.push(
        error(
          "waveform.unknownRawBindingTrack",
          `raw binding references unknown track ${trackId}`,
          `rawBindings.${trackId}`,
        ),
      );
    }
    if (!isNonEmptyString(artifactId)) {
      diagnostics.push(
        error(
          "waveform.invalidRawBindingArtifact",
          "raw binding artifact id must be a non-empty string",
          `rawBindings.${trackId}`,
        ),
      );
    }
  });

  return diagnostics;
};

export const validateProjectWithProfile = (
  project: EpdLutProject,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics = validateControllerProfile(profile);
  if (!isRecord(project)) {
    return [
      ...diagnostics,
      error("project.invalidProject", "project must be an object"),
    ];
  }
  if (project.schemaVersion !== 2) {
    return [
      ...diagnostics,
      error(
        "project.unsupportedSchemaVersion",
        `project schemaVersion ${String(project.schemaVersion)} is unsupported; expected 2`,
        "schemaVersion",
      ),
    ];
  }
  if (project.profileId !== profile.id) {
    diagnostics.push(
      error(
        "project.profileMismatch",
        `project profile ${String(project.profileId)} does not match ${profile.id}`,
        "profileId",
      ),
    );
  }
  if (project.metadata !== undefined && !isRecord(project.metadata)) {
    diagnostics.push(
      error(
        "project.invalidMetadata",
        "project metadata must be an object",
        "metadata",
      ),
    );
  }
  if (
    !Array.isArray(project.selectorContexts) ||
    !Array.isArray(project.waveformSets) ||
    !Array.isArray(project.rawArtifacts)
  ) {
    diagnostics.push(
      error(
        "project.invalidCollections",
        "selectorContexts, waveformSets and rawArtifacts must be arrays",
      ),
    );
    return diagnostics;
  }

  const selectorIds = new Set(
    profile.selectorContexts.map((entry) => entry.id),
  );
  project.selectorContexts.forEach((context, index) => {
    if (!isRecord(context)) {
      diagnostics.push(
        error(
          "project.invalidSelectorContext",
          "selector context must be an object",
          `selectorContexts.${index}`,
        ),
      );
      return;
    }
    if (selectorIds.has(String(context.id))) {
      diagnostics.push(
        error(
          "project.duplicateSelectorContextId",
          `selector context ${String(context.id)} conflicts with the profile`,
          `selectorContexts.${index}.id`,
        ),
      );
    }
    selectorIds.add(String(context.id));
    diagnostics.push(
      ...validateSelectorContext(context as unknown as SelectorContext).map(
        (diagnostic) => ({
          ...diagnostic,
          path: `selectorContexts.${index}${diagnostic.path ? `.${diagnostic.path}` : ""}`,
        }),
      ),
    );
  });

  const artifacts = new Map<string, RawArtifact>();
  project.rawArtifacts.forEach((artifact, index) => {
    if (!isRecord(artifact)) {
      diagnostics.push(
        error(
          "project.invalidRawArtifact",
          "raw artifact must be an object",
          `rawArtifacts.${index}`,
        ),
      );
      return;
    }
    const id = String(artifact.id);
    if (artifacts.has(id)) {
      diagnostics.push(
        error(
          "project.duplicateRawArtifactId",
          `duplicate raw artifact ${id}`,
          `rawArtifacts.${index}.id`,
        ),
      );
    }
    artifacts.set(id, artifact as unknown as RawArtifact);
    diagnostics.push(
      ...validateRawArtifactWithProfile(
        artifact as unknown as RawArtifact,
        profile,
      ).map((diagnostic) => ({
        ...diagnostic,
        path: `rawArtifacts.${index}${diagnostic.path ? `.${diagnostic.path}` : ""}`,
      })),
    );
  });

  const setIds = new Set<string>();
  project.waveformSets.forEach((set, index) => {
    const path = `waveformSets.${index}`;
    if (!isRecord(set)) {
      diagnostics.push(
        error(
          "project.invalidWaveformSet",
          "waveform set must be an object",
          path,
        ),
      );
      return;
    }
    if (!isNonEmptyString(set.id)) {
      diagnostics.push(
        error(
          "project.emptyWaveformSetId",
          "waveform set id is required",
          `${path}.id`,
        ),
      );
    } else if (setIds.has(set.id)) {
      diagnostics.push(
        error(
          "project.duplicateWaveformSetId",
          `duplicate set ${set.id}`,
          `${path}.id`,
        ),
      );
    }
    if (!isNonEmptyString(set.displayName)) {
      diagnostics.push(
        error(
          "project.emptyWaveformSetName",
          "waveform set displayName is required",
          `${path}.displayName`,
        ),
      );
    }
    setIds.add(String(set.id));
    const controllerModeId = String(set.controllerModeId);
    if (!findControllerMode(profile, controllerModeId)) {
      diagnostics.push(
        error(
          "project.unknownControllerMode",
          `unknown controller mode ${controllerModeId}`,
          `${path}.controllerModeId`,
        ),
      );
    }
    if (!isRecord(set.waveform)) {
      diagnostics.push(
        error(
          "project.invalidWaveform",
          "waveform must be an object",
          `${path}.waveform`,
        ),
      );
      return;
    }
    if (set.storageModel !== set.waveform.storageModel) {
      diagnostics.push(
        error(
          "project.storageModelMismatch",
          "waveform set and waveform storage models differ",
          `${path}.storageModel`,
        ),
      );
    }
    diagnostics.push(
      ...validateWaveformWithProfile(
        set.waveform as unknown as WaveformIR,
        profile,
        controllerModeId,
      ).map((diagnostic) => ({
        ...diagnostic,
        path: `${path}.waveform${diagnostic.path ? `.${diagnostic.path}` : ""}`,
      })),
    );

    const waveform = set.waveform as unknown as WaveformIR;
    const trackIds = new Set(
      Array.isArray(waveform.tracks)
        ? waveform.tracks
            .filter(isRecord)
            .flatMap((track) => (isNonEmptyString(track.id) ? [track.id] : []))
        : [],
    );
    const rawBindings = isRecord(waveform.rawBindings)
      ? waveform.rawBindings
      : {};
    Object.entries(rawBindings).forEach(([trackId, artifactId]) => {
      if (!trackIds.has(trackId)) {
        diagnostics.push(
          error(
            "project.unknownRawBindingTrack",
            `raw binding references unknown track ${trackId}`,
            `${path}.waveform.rawBindings.${trackId}`,
          ),
        );
      }
      if (!isNonEmptyString(artifactId)) {
        return;
      }
      const artifact = artifacts.get(artifactId);
      if (!artifact) {
        diagnostics.push(
          error(
            "project.unknownRawBindingArtifact",
            `raw binding references unknown artifact ${artifactId}`,
            `${path}.waveform.rawBindings.${trackId}`,
          ),
        );
      } else {
        const layout = artifact.layoutId
          ? findPayloadLayout(profile, artifact.layoutId)
          : undefined;
        if (layout?.trackId && layout.trackId !== trackId) {
          diagnostics.push(
            error(
              "project.rawBindingTrackMismatch",
              `artifact ${artifact.id} belongs to ${layout.trackId}, not ${trackId}`,
              `${path}.waveform.rawBindings.${trackId}`,
            ),
          );
        }
        if (artifact.controllerModeId !== controllerModeId) {
          diagnostics.push(
            error(
              "project.rawBindingModeMismatch",
              `artifact ${artifact.id} belongs to mode ${artifact.controllerModeId}`,
              `${path}.waveform.rawBindings.${trackId}`,
            ),
          );
        }
      }
    });
  });

  return diagnostics;
};

export class ValidationError extends Error {
  readonly diagnostics: readonly ValidationDiagnostic[];

  constructor(diagnostics: readonly ValidationDiagnostic[]) {
    const first = diagnostics.find(
      (diagnostic) => diagnostic.severity === "error",
    );
    super(first?.message ?? "validation failed");
    this.name = "ValidationError";
    this.diagnostics = diagnostics;
  }
}

export const assertNoErrors = (
  diagnostics: readonly ValidationDiagnostic[],
): void => {
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    throw new ValidationError(diagnostics);
  }
};
