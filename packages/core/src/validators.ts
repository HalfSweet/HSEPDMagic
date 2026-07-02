import type {
  ControllerProfile,
  EncodedNumber,
  EpdLutProject,
  LevelRef,
  PayloadLayout,
  RawArtifact,
  RawByteLayout,
  SelectorContext,
  TemperatureTag,
  ValidationDiagnostic,
  WaveformIR,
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

const bitKey = (bits: readonly (0 | 1)[]): string => bits.join("");

const allBitKeys = (width: number): string[] =>
  Array.from({ length: 2 ** width }, (_, value) =>
    value.toString(2).padStart(width, "0"),
  );

const encodedSpecials = new Set([
  "none",
  "skip",
  "repeatOne",
  "stop",
  "reserved",
  "profileDefined",
]);
const selectorContextKindValues = new Set([
  "targetColor",
  "oldNewTransition",
  "vendorDefined",
]);
const selectorInputRoleValues = new Set([
  "targetBW",
  "targetRed",
  "old",
  "new",
  "kw",
  "red",
  "vendorDefined",
]);
const selectorInputPolarityValues = new Set([
  "normal",
  "inverted",
  "vendorDefined",
]);
const storageModelValues = new Set(["ssdSharedTiming", "ucPerTrackStateTable"]);
const payloadKindValues = new Set(["rawBytes", "cArray", "registerPayload"]);
const trackRoleValues = new Set(["source", "vcom", "border", "vendorDefined"]);
const levelKindValues = new Set([
  "rail",
  "relativeToVcom",
  "floating",
  "zero",
  "notAvailable",
  "vendorDefined",
]);
const rawArtifactKinds = new Set([
  "cArray",
  "binaryBlob",
  "registerPayload",
  "otpDumpReadOnly",
]);
const rawArtifactKindByPayloadKind = new Map([
  ["rawBytes", "binaryBlob"],
  ["cArray", "cArray"],
  ["registerPayload", "registerPayload"],
]);

const selectorInputRoleConflictsWithKind = (
  kind: string,
  role: string,
): boolean =>
  (kind === "targetColor" && (role === "old" || role === "new")) ||
  (kind === "oldNewTransition" &&
    (role === "targetBW" || role === "targetRed"));

const validateEncodedByte = (
  value: EncodedNumber,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (!Number.isInteger(value.raw) || value.raw < 0 || value.raw > 0xff) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedByte",
        `encoded byte raw value must be 0..255: ${value.raw}`,
        `${path}.raw`,
      ),
    );
  }

  if (!encodedSpecials.has(value.special)) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedSpecial",
        `encoded special value is not supported: ${value.special}`,
        `${path}.special`,
      ),
    );
  }

  if (value.semantic !== undefined && !Number.isFinite(value.semantic)) {
    diagnostics.push(
      error(
        "waveform.invalidEncodedSemantic",
        `encoded semantic value must be a finite number: ${value.semantic}`,
        `${path}.semantic`,
      ),
    );
  }

  return diagnostics;
};

const validateLevelRef = (
  level: LevelRef,
  paletteId: string,
  knownRawCodes: ReadonlySet<number>,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (!levelKindValues.has(level.kind)) {
    diagnostics.push(
      error(
        "waveform.invalidLevelKind",
        `level kind is not supported: ${level.kind}`,
        `${path}.kind`,
      ),
    );
  }

  if (level.paletteId !== paletteId) {
    diagnostics.push(
      error(
        "waveform.levelPaletteMismatch",
        `level ${level.displayName} belongs to ${level.paletteId}, expected ${paletteId}`,
        `${path}.paletteId`,
      ),
    );
  }

  if (!knownRawCodes.has(level.rawCode)) {
    diagnostics.push(
      error(
        "waveform.unknownLevelCode",
        `palette ${paletteId} does not define raw level ${level.rawCode}`,
        `${path}.rawCode`,
      ),
    );
  }

  return diagnostics;
};

const validateRawByteLayoutShape = (
  layout: RawByteLayout,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (
    layout.payloadLength !== undefined &&
    (!Number.isInteger(layout.payloadLength) || layout.payloadLength < 0)
  ) {
    diagnostics.push(
      error(
        "profile.invalidPayloadLength",
        `payload length must be a non-negative integer`,
        `${path}.payloadLength`,
      ),
    );
  }

  const occupiedOffsets = new Map<number, string>();
  const rangeLabels = new Set<string>();

  layout.byteRanges?.forEach((range, index) => {
    if (range.label.trim() === "") {
      diagnostics.push(
        error(
          "profile.emptyByteRangeLabel",
          "byte range label must not be empty",
          `${path}.byteRanges.${index}.label`,
        ),
      );
    }

    if (rangeLabels.has(range.label)) {
      diagnostics.push(
        error(
          "profile.duplicateByteRangeLabel",
          `duplicate byte range label: ${range.label}`,
          `${path}.byteRanges.${index}.label`,
        ),
      );
    }
    rangeLabels.add(range.label);

    if (
      !Number.isInteger(range.offset) ||
      !Number.isInteger(range.length) ||
      range.offset < 0 ||
      range.length <= 0
    ) {
      diagnostics.push(
        error(
          "profile.invalidByteRange",
          `byte range ${range.label} must use a non-negative integer offset and positive integer length`,
          `${path}.byteRanges.${index}`,
        ),
      );
      return;
    }

    if (
      layout.payloadLength !== undefined &&
      range.offset + range.length > layout.payloadLength
    ) {
      diagnostics.push(
        error(
          "profile.byteRangeOutOfBounds",
          `byte range ${range.label} exceeds payload length ${layout.payloadLength}`,
          `${path}.byteRanges.${index}`,
        ),
      );
    }

    for (
      let offset = range.offset;
      offset < range.offset + range.length;
      offset += 1
    ) {
      const previous = occupiedOffsets.get(offset);

      if (previous) {
        diagnostics.push(
          error(
            "profile.overlappingByteRange",
            `byte ${offset} is covered by both ${previous} and ${range.label}`,
            `${path}.byteRanges.${index}`,
          ),
        );
        continue;
      }

      occupiedOffsets.set(offset, range.label);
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
            `reserved mask at byte ${offsetText} must use a byte offset and 0..255 mask`,
            `${path}.reservedMaskByOffset.${offsetText}`,
          ),
        );
      } else if (
        layout.payloadLength !== undefined &&
        offset >= layout.payloadLength
      ) {
        diagnostics.push(
          error(
            "profile.reservedMaskOutOfBounds",
            `reserved mask points outside payload at byte ${offset}`,
            `${path}.reservedMaskByOffset.${offsetText}`,
          ),
        );
      }
    },
  );

  return diagnostics;
};

export const findPayloadLayout = (
  profile: ControllerProfile,
  layoutId: string,
): PayloadLayout | undefined =>
  profile.payloadLayouts?.find((layout) => layout.id === layoutId);

const ucStateCountForTrack = (
  profile: ControllerProfile,
  trackId: string,
): number | undefined => {
  const layout = profile.payloadLayouts?.find(
    (candidate) => candidate.trackId === trackId,
  );

  if (layout?.payloadLength === undefined || layout.payloadLength % 6 !== 0) {
    return undefined;
  }

  return layout.payloadLength / 6;
};

const rawByteLayoutForArtifact = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): RawByteLayout | undefined => {
  if (artifact.layoutId) {
    return findPayloadLayout(profile, artifact.layoutId);
  }

  if (profile.rawByteLayout) {
    return profile.rawByteLayout;
  }

  const matchingLayouts =
    profile.payloadLayouts?.filter(
      (layout) => layout.payloadKind === artifact.payloadKind,
    ) ?? [];

  if (matchingLayouts.length === 1) {
    return matchingLayouts[0];
  }

  return undefined;
};

const validateTemperatureTag = (
  tag: TemperatureTag,
  path: string,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (tag.label.trim() === "") {
    diagnostics.push(
      error(
        "project.emptyTemperatureLabel",
        "temperature tag label must not be empty",
        `${path}.label`,
      ),
    );
  }

  if (tag.lower !== undefined && !Number.isFinite(tag.lower)) {
    diagnostics.push(
      error(
        "project.invalidTemperatureBound",
        `temperature lower bound must be finite: ${tag.lower}`,
        `${path}.lower`,
      ),
    );
  }

  if (tag.upper !== undefined && !Number.isFinite(tag.upper)) {
    diagnostics.push(
      error(
        "project.invalidTemperatureBound",
        `temperature upper bound must be finite: ${tag.upper}`,
        `${path}.upper`,
      ),
    );
  }

  if (
    tag.lower !== undefined &&
    tag.upper !== undefined &&
    Number.isFinite(tag.lower) &&
    Number.isFinite(tag.upper) &&
    tag.lower > tag.upper
  ) {
    diagnostics.push(
      error(
        "project.temperatureRangeOrder",
        `temperature lower bound ${tag.lower} exceeds upper bound ${tag.upper}`,
        path,
      ),
    );
  }

  return diagnostics;
};

export const validateSelectorContext = (
  context: SelectorContext,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const inputIds = new Set<string>();
  const bitOrderIds = new Set<string>();
  const classIds = new Set<string>();
  const classKeys = new Set<string>();
  const boundClassIds = new Set<string>();
  const boundTrackIds = new Set<string>();
  const bindingTrackIds = new Set(
    context.trackBindings.map((binding) => binding.trackId),
  );

  if (!selectorContextKindValues.has(context.kind)) {
    diagnostics.push(
      error(
        "selector.invalidKind",
        `selector kind is not supported: ${context.kind}`,
        "kind",
      ),
    );
  }

  context.inputs.forEach((input, index) => {
    if (!selectorInputRoleValues.has(input.logicalRole)) {
      diagnostics.push(
        error(
          "selector.invalidInputRole",
          `selector input role is not supported: ${input.logicalRole}`,
          `inputs.${index}.logicalRole`,
        ),
      );
    }

    if (selectorInputRoleConflictsWithKind(context.kind, input.logicalRole)) {
      diagnostics.push(
        error(
          "selector.inputRoleKindMismatch",
          `selector ${context.kind} does not support input role ${input.logicalRole}`,
          `inputs.${index}.logicalRole`,
        ),
      );
    }

    if (!selectorInputPolarityValues.has(input.polarity)) {
      diagnostics.push(
        error(
          "selector.invalidInputPolarity",
          `selector input polarity is not supported: ${input.polarity}`,
          `inputs.${index}.polarity`,
        ),
      );
    }

    if (inputIds.has(input.id)) {
      diagnostics.push(
        error(
          "selector.duplicateInputId",
          `duplicate selector input id: ${input.id}`,
          `inputs.${index}.id`,
        ),
      );
    }
    inputIds.add(input.id);
  });

  context.bitOrder.forEach((inputId, index) => {
    if (bitOrderIds.has(inputId)) {
      diagnostics.push(
        error(
          "selector.duplicateBitOrderInput",
          `selector bitOrder repeats input: ${inputId}`,
          `bitOrder.${index}`,
        ),
      );
    }
    bitOrderIds.add(inputId);

    if (!inputIds.has(inputId)) {
      diagnostics.push(
        error(
          "selector.unknownBitOrderInput",
          `selector bitOrder references unknown input: ${inputId}`,
          `bitOrder.${index}`,
        ),
      );
    }
  });

  context.inputs.forEach((input) => {
    if (!bitOrderIds.has(input.id)) {
      diagnostics.push(
        error(
          "selector.missingBitOrderInput",
          `selector bitOrder is missing input: ${input.id}`,
          "bitOrder",
        ),
      );
    }
  });

  context.classes.forEach((selectorClass, index) => {
    if (classIds.has(selectorClass.id)) {
      diagnostics.push(
        error(
          "selector.duplicateClassId",
          `duplicate selector class id: ${selectorClass.id}`,
          `classes.${index}.id`,
        ),
      );
    }
    classIds.add(selectorClass.id);

    if (selectorClass.effectiveBits.length !== context.inputs.length) {
      diagnostics.push(
        error(
          "selector.bitWidth",
          `selector class ${selectorClass.id} has ${selectorClass.effectiveBits.length} bits, expected ${context.inputs.length}`,
          `classes.${index}.effectiveBits`,
        ),
      );
      return;
    }

    selectorClass.effectiveBits.forEach((rawBit, bitIndex) => {
      const bit = Number(rawBit);

      if (bit !== 0 && bit !== 1) {
        diagnostics.push(
          error(
            "selector.invalidBit",
            `selector class ${selectorClass.id} bit must be 0 or 1: ${rawBit}`,
            `classes.${index}.effectiveBits.${bitIndex}`,
          ),
        );
      }
    });

    const key = bitKey(selectorClass.effectiveBits);
    if (classKeys.has(key)) {
      diagnostics.push(
        error(
          "selector.duplicateBits",
          `duplicate selector bit pattern: ${key}`,
          `classes.${index}.effectiveBits`,
        ),
      );
    }
    classKeys.add(key);
  });

  for (const expectedKey of allBitKeys(context.inputs.length)) {
    if (!classKeys.has(expectedKey)) {
      diagnostics.push(
        error(
          "selector.missingClass",
          `missing selector class for bit pattern ${expectedKey}`,
          "classes",
        ),
      );
    }
  }

  context.trackBindings.forEach((binding, index) => {
    if (!classIds.has(binding.classId)) {
      diagnostics.push(
        error(
          "selector.unknownBindingClass",
          `track binding references unknown class: ${binding.classId}`,
          `trackBindings.${index}.classId`,
        ),
      );
    }
    if (boundClassIds.has(binding.classId)) {
      diagnostics.push(
        error(
          "selector.duplicateTrackBindingClass",
          `selector class ${binding.classId} has multiple track bindings`,
          `trackBindings.${index}.classId`,
        ),
      );
    }
    boundClassIds.add(binding.classId);

    if (boundTrackIds.has(binding.trackId)) {
      diagnostics.push(
        error(
          "selector.duplicateTrackBindingTrack",
          `track ${binding.trackId} is bound to multiple selector classes`,
          `trackBindings.${index}.trackId`,
        ),
      );
    }
    boundTrackIds.add(binding.trackId);

    if (binding.aliasOf && !bindingTrackIds.has(binding.aliasOf)) {
      diagnostics.push(
        error(
          "selector.unknownAliasTarget",
          `track binding aliases unbound track: ${binding.aliasOf}`,
          `trackBindings.${index}.aliasOf`,
        ),
      );
    }
  });

  context.classes.forEach((selectorClass) => {
    if (!boundClassIds.has(selectorClass.id)) {
      diagnostics.push(
        error(
          "selector.missingTrackBinding",
          `selector class ${selectorClass.id} has no track binding`,
          "trackBindings",
        ),
      );
    }
  });

  const aliases = new Map(
    context.trackBindings
      .filter((binding) => binding.aliasOf)
      .map((binding) => [binding.trackId, binding.aliasOf as string]),
  );

  for (const trackId of aliases.keys()) {
    const seen = new Set<string>();
    let current: string | undefined = trackId;

    while (current) {
      if (seen.has(current)) {
        diagnostics.push(
          error("selector.aliasCycle", `track alias cycle at ${current}`),
        );
        break;
      }
      seen.add(current);
      current = aliases.get(current);
    }
  }

  return diagnostics;
};

const validateSelectorBindingsWithProfile = (
  context: SelectorContext,
  profile: ControllerProfile,
  path: string,
  codeScope: "profile" | "project",
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const profileTracks = new Map(
    profile.trackDefinitions.map((track) => [track.id, track]),
  );

  context.trackBindings.forEach((binding, bindingIndex) => {
    const bindingTrack = profileTracks.get(binding.trackId);
    if (!bindingTrack) {
      diagnostics.push(
        error(
          `${codeScope}.unknownBindingTrack`,
          `selector binding references unknown track: ${binding.trackId}`,
          `${path}.trackBindings.${bindingIndex}.trackId`,
        ),
      );
    } else if (binding.rawTrackName !== bindingTrack.rawName) {
      diagnostics.push(
        error(
          `${codeScope}.bindingRawNameMismatch`,
          `selector binding ${binding.classId} raw name ${binding.rawTrackName} does not match profile raw name ${bindingTrack.rawName}`,
          `${path}.trackBindings.${bindingIndex}.rawTrackName`,
        ),
      );
    }

    if (binding.aliasOf && !profileTracks.has(binding.aliasOf)) {
      diagnostics.push(
        error(
          `${codeScope}.unknownAliasTrack`,
          `selector binding aliases unknown track: ${binding.aliasOf}`,
          `${path}.trackBindings.${bindingIndex}.aliasOf`,
        ),
      );
    }
  });

  return diagnostics;
};

export const validateWaveformWithProfile = (
  waveform: WaveformIR,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const profileTracks = new Map(
    profile.trackDefinitions.map((track) => [track.id, track]),
  );
  const palettes = new Map(
    [...profile.levelPalettes, ...waveform.levelPalettes].map((palette) => [
      palette.id,
      palette,
    ]),
  );

  if (!storageModelValues.has(waveform.storageModel)) {
    diagnostics.push(
      error(
        "waveform.invalidStorageModel",
        `waveform storage model is not supported: ${waveform.storageModel}`,
        "storageModel",
      ),
    );
  }

  if (!profile.storageModels.includes(waveform.storageModel)) {
    diagnostics.push(
      error(
        "waveform.unsupportedStorageModel",
        `profile ${profile.id} does not support ${waveform.storageModel}`,
        "storageModel",
      ),
    );
  }
  if (
    waveform.storageModel !== "ssdSharedTiming" &&
    waveform.sharedTiming !== undefined
  ) {
    diagnostics.push(
      error(
        "waveform.unexpectedSharedTiming",
        `${waveform.storageModel} waveforms must not contain shared timing`,
        "sharedTiming",
      ),
    );
  }

  const waveformPaletteIds = new Set<string>();
  waveform.levelPalettes.forEach((palette, index) => {
    if (palette.id.trim() === "") {
      diagnostics.push(
        error(
          "waveform.emptyLevelPaletteId",
          "level palette id must not be empty",
          `levelPalettes.${index}.id`,
        ),
      );
    }

    if (waveformPaletteIds.has(palette.id)) {
      diagnostics.push(
        error(
          "waveform.duplicateLevelPaletteId",
          `duplicate waveform level palette id: ${palette.id}`,
          `levelPalettes.${index}.id`,
        ),
      );
    }
    waveformPaletteIds.add(palette.id);

    if (palette.roles.length === 0) {
      diagnostics.push(
        error(
          "waveform.paletteWithoutRoles",
          `palette ${palette.id} must declare at least one track role`,
          `levelPalettes.${index}.roles`,
        ),
      );
    }

    const paletteRoles = new Set<string>();
    palette.roles.forEach((role, roleIndex) => {
      if (!trackRoleValues.has(role)) {
        diagnostics.push(
          error(
            "waveform.invalidPaletteRole",
            `palette role is not supported: ${role}`,
            `levelPalettes.${index}.roles.${roleIndex}`,
          ),
        );
      }

      if (paletteRoles.has(role)) {
        diagnostics.push(
          error(
            "waveform.duplicatePaletteRole",
            `palette ${palette.id} has duplicate role ${role}`,
            `levelPalettes.${index}.roles.${roleIndex}`,
          ),
        );
      }
      paletteRoles.add(role);
    });

    const rawCodes = new Set<number>();
    palette.levels.forEach((level, levelIndex) => {
      if (
        !Number.isInteger(level.rawCode) ||
        level.rawCode < 0 ||
        level.rawCode > 0xff
      ) {
        diagnostics.push(
          error(
            "waveform.invalidLevelRawCode",
            `level raw code must be 0..255: ${level.rawCode}`,
            `levelPalettes.${index}.levels.${levelIndex}.rawCode`,
          ),
        );
      }

      if (rawCodes.has(level.rawCode)) {
        diagnostics.push(
          error(
            "waveform.duplicateLevelRawCode",
            `palette ${palette.id} has duplicate raw level ${level.rawCode}`,
            `levelPalettes.${index}.levels.${levelIndex}.rawCode`,
          ),
        );
      }
      rawCodes.add(level.rawCode);

      if (!levelKindValues.has(level.kind)) {
        diagnostics.push(
          error(
            "waveform.invalidLevelKind",
            `level kind is not supported: ${level.kind}`,
            `levelPalettes.${index}.levels.${levelIndex}.kind`,
          ),
        );
      }

      if (level.paletteId !== palette.id) {
        diagnostics.push(
          error(
            "waveform.levelPaletteMismatch",
            `level ${level.displayName} belongs to ${level.paletteId}, expected ${palette.id}`,
            `levelPalettes.${index}.levels.${levelIndex}.paletteId`,
          ),
        );
      }
    });
  });

  const waveformTrackIds = new Set<string>();
  waveform.tracks.forEach((track, index) => {
    const definition = profileTracks.get(track.id);
    const palette = palettes.get(track.levelPaletteId);

    if (waveformTrackIds.has(track.id)) {
      diagnostics.push(
        error(
          "waveform.duplicateTrackId",
          `duplicate waveform track id: ${track.id}`,
          `tracks.${index}.id`,
        ),
      );
    }
    waveformTrackIds.add(track.id);

    if (!trackRoleValues.has(track.role)) {
      diagnostics.push(
        error(
          "waveform.invalidTrackRole",
          `track role is not supported: ${track.role}`,
          `tracks.${index}.role`,
        ),
      );
    }

    if (!definition) {
      diagnostics.push(
        error(
          "waveform.unknownTrack",
          `profile ${profile.id} does not define track ${track.id}`,
          `tracks.${index}.id`,
        ),
      );
    } else {
      if (definition.rawName !== track.rawName) {
        diagnostics.push(
          error(
            "waveform.trackRawNameMismatch",
            `track ${track.id} raw name ${track.rawName} does not match profile raw name ${definition.rawName}`,
            `tracks.${index}.rawName`,
          ),
        );
      }

      if (definition.role !== track.role) {
        diagnostics.push(
          error(
            "waveform.trackRoleMismatch",
            `track ${track.id} role ${track.role} does not match profile role ${definition.role}`,
            `tracks.${index}.role`,
          ),
        );
      }

      if (definition.paletteId !== track.levelPaletteId) {
        diagnostics.push(
          error(
            "waveform.trackPaletteMismatch",
            `track ${track.id} palette ${track.levelPaletteId} does not match profile palette ${definition.paletteId}`,
            `tracks.${index}.levelPaletteId`,
          ),
        );
      }
    }

    if (!palette) {
      diagnostics.push(
        error(
          "waveform.unknownPalette",
          `track ${track.id} references unknown palette ${track.levelPaletteId}`,
          `tracks.${index}.levelPaletteId`,
        ),
      );
      return;
    }

    const knownRawCodes = new Set(palette.levels.map((level) => level.rawCode));

    if (!palette.roles.includes(track.role)) {
      diagnostics.push(
        error(
          "waveform.paletteRoleMismatch",
          `palette ${palette.id} is not valid for ${track.role} tracks`,
          `tracks.${index}.levelPaletteId`,
        ),
      );
    }

    if (
      waveform.storageModel !== "ssdSharedTiming" &&
      track.phaseLevels !== undefined
    ) {
      diagnostics.push(
        error(
          "waveform.unexpectedPhaseLevels",
          `${waveform.storageModel} tracks must not contain phase levels`,
          `tracks.${index}.phaseLevels`,
        ),
      );
    }
    track.phaseLevels?.forEach((level, levelIndex) => {
      diagnostics.push(
        ...validateLevelRef(
          level,
          track.levelPaletteId,
          knownRawCodes,
          `tracks.${index}.phaseLevels.${levelIndex}`,
        ),
      );
    });

    if (
      waveform.storageModel !== "ucPerTrackStateTable" &&
      track.states !== undefined
    ) {
      diagnostics.push(
        error(
          "waveform.unexpectedTrackStates",
          `${waveform.storageModel} tracks must not contain UC states`,
          `tracks.${index}.states`,
        ),
      );
    }
    if (waveform.storageModel === "ucPerTrackStateTable") {
      if (track.states === undefined) {
        diagnostics.push(
          error(
            "waveform.missingTrackStates",
            `UC track ${track.id} must contain states`,
            `tracks.${index}.states`,
          ),
        );
      } else {
        const stateCount = ucStateCountForTrack(profile, track.id);

        if (stateCount !== undefined && track.states.length !== stateCount) {
          diagnostics.push(
            error(
              "waveform.ucStateCount",
              `UC track ${track.id} has ${track.states.length} states, expected ${stateCount}`,
              `tracks.${index}.states`,
            ),
          );
        }
      }
    }
    track.states?.forEach((state, stateIndex) => {
      if (state.index !== stateIndex) {
        diagnostics.push(
          error(
            "waveform.stateIndexMismatch",
            `state index ${state.index} does not match position ${stateIndex}`,
            `tracks.${index}.states.${stateIndex}.index`,
          ),
        );
      }

      if (
        waveform.storageModel === "ucPerTrackStateTable" &&
        state.levelSelection.length !== 4
      ) {
        diagnostics.push(
          error(
            "waveform.ucLevelSelectionWidth",
            `UC state ${stateIndex} must contain 4 level selections`,
            `tracks.${index}.states.${stateIndex}.levelSelection`,
          ),
        );
      }

      state.levelSelection.forEach((level, levelIndex) => {
        diagnostics.push(
          ...validateLevelRef(
            level,
            track.levelPaletteId,
            knownRawCodes,
            `tracks.${index}.states.${stateIndex}.levelSelection.${levelIndex}`,
          ),
        );
        if (
          waveform.storageModel === "ucPerTrackStateTable" &&
          (!Number.isInteger(level.rawCode) ||
            level.rawCode < 0 ||
            level.rawCode > 3)
        ) {
          diagnostics.push(
            error(
              "waveform.ucLevelRawCode",
              `UC state ${stateIndex} level ${levelIndex} raw code must fit 2 bits: ${level.rawCode}`,
              `tracks.${index}.states.${stateIndex}.levelSelection.${levelIndex}.rawCode`,
            ),
          );
        }
      });

      if (
        waveform.storageModel === "ucPerTrackStateTable" &&
        state.frames.length !== 4
      ) {
        diagnostics.push(
          error(
            "waveform.ucFrameFieldCount",
            `UC state ${stateIndex} must contain 4 frame fields`,
            `tracks.${index}.states.${stateIndex}.frames`,
          ),
        );
      }

      state.frames.forEach((frame, frameIndex) => {
        diagnostics.push(
          ...validateEncodedByte(
            frame,
            `tracks.${index}.states.${stateIndex}.frames.${frameIndex}`,
          ),
        );
      });
      diagnostics.push(
        ...validateEncodedByte(
          state.repeat,
          `tracks.${index}.states.${stateIndex}.repeat`,
        ),
      );
    });
  });

  Object.keys(waveform.rawBindings ?? {}).forEach((trackId) => {
    if (!waveformTrackIds.has(trackId)) {
      diagnostics.push(
        error(
          "waveform.unknownRawBindingTrack",
          `raw binding references unknown track ${trackId}`,
          `rawBindings.${trackId}`,
        ),
      );
    }
  });

  waveform.sharedTiming?.forEach((group, groupIndex) => {
    if (group.index !== groupIndex) {
      diagnostics.push(
        error(
          "waveform.timingGroupIndexMismatch",
          `timing group index ${group.index} does not match position ${groupIndex}`,
          `sharedTiming.${groupIndex}.index`,
        ),
      );
    }

    diagnostics.push(
      ...validateEncodedByte(group.repeat, `sharedTiming.${groupIndex}.repeat`),
    );
    group.phases.forEach((phase, phaseIndex) => {
      diagnostics.push(
        ...validateEncodedByte(
          phase.frames,
          `sharedTiming.${groupIndex}.phases.${phaseIndex}.frames`,
        ),
      );
    });
  });

  return diagnostics;
};

export const validateControllerProfile = (
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const trackIds = new Set<string>();
  const trackRawNames = new Set<string>();
  const paletteIds = new Set(
    profile.levelPalettes.map((palette) => palette.id),
  );

  if (profile.storageModels.length === 0) {
    diagnostics.push(
      error(
        "profile.noStorageModels",
        `profile ${profile.id} must support at least one storage model`,
        "storageModels",
      ),
    );
  }
  const storageModels = new Set<string>();
  profile.storageModels.forEach((storageModel, index) => {
    if (!storageModelValues.has(storageModel)) {
      diagnostics.push(
        error(
          "profile.invalidStorageModel",
          `storage model is not supported: ${storageModel}`,
          `storageModels.${index}`,
        ),
      );
    }

    if (storageModels.has(storageModel)) {
      diagnostics.push(
        error(
          "profile.duplicateStorageModel",
          `duplicate storage model: ${storageModel}`,
          `storageModels.${index}`,
        ),
      );
    }
    storageModels.add(storageModel);
  });

  if (profile.payloadKinds.length === 0) {
    diagnostics.push(
      error(
        "profile.noPayloadKinds",
        `profile ${profile.id} must support at least one payload kind`,
        "payloadKinds",
      ),
    );
  }
  const payloadKinds = new Set<string>();
  profile.payloadKinds.forEach((payloadKind, index) => {
    if (!payloadKindValues.has(payloadKind)) {
      diagnostics.push(
        error(
          "profile.invalidPayloadKind",
          `payload kind is not supported: ${payloadKind}`,
          `payloadKinds.${index}`,
        ),
      );
    }

    if (payloadKinds.has(payloadKind)) {
      diagnostics.push(
        error(
          "profile.duplicatePayloadKind",
          `duplicate payload kind: ${payloadKind}`,
          `payloadKinds.${index}`,
        ),
      );
    }
    payloadKinds.add(payloadKind);
  });

  profile.trackDefinitions.forEach((track, index) => {
    if (track.id.trim() === "") {
      diagnostics.push(
        error(
          "profile.emptyTrackId",
          "track id must not be empty",
          `trackDefinitions.${index}.id`,
        ),
      );
    }

    if (!trackRoleValues.has(track.role)) {
      diagnostics.push(
        error(
          "profile.invalidTrackRole",
          `track role is not supported: ${track.role}`,
          `trackDefinitions.${index}.role`,
        ),
      );
    }

    if (trackIds.has(track.id)) {
      diagnostics.push(
        error(
          "profile.duplicateTrackId",
          `duplicate track id: ${track.id}`,
          `trackDefinitions.${index}.id`,
        ),
      );
    }
    trackIds.add(track.id);

    if (trackRawNames.has(track.rawName)) {
      diagnostics.push(
        error(
          "profile.duplicateTrackRawName",
          `duplicate track raw name: ${track.rawName}`,
          `trackDefinitions.${index}.rawName`,
        ),
      );
    }
    trackRawNames.add(track.rawName);

    if (!paletteIds.has(track.paletteId)) {
      diagnostics.push(
        error(
          "profile.unknownTrackPalette",
          `track ${track.id} references unknown palette ${track.paletteId}`,
          `trackDefinitions.${index}.paletteId`,
        ),
      );
    }
  });

  const levelPaletteIds = new Set<string>();
  profile.levelPalettes.forEach((palette, index) => {
    if (palette.id.trim() === "") {
      diagnostics.push(
        error(
          "profile.emptyLevelPaletteId",
          "level palette id must not be empty",
          `levelPalettes.${index}.id`,
        ),
      );
    }

    if (levelPaletteIds.has(palette.id)) {
      diagnostics.push(
        error(
          "profile.duplicateLevelPaletteId",
          `duplicate level palette id: ${palette.id}`,
          `levelPalettes.${index}.id`,
        ),
      );
    }
    levelPaletteIds.add(palette.id);

    if (palette.roles.length === 0) {
      diagnostics.push(
        error(
          "profile.paletteWithoutRoles",
          `palette ${palette.id} must declare at least one track role`,
          `levelPalettes.${index}.roles`,
        ),
      );
    }

    const paletteRoles = new Set<string>();
    palette.roles.forEach((role, roleIndex) => {
      if (!trackRoleValues.has(role)) {
        diagnostics.push(
          error(
            "profile.invalidPaletteRole",
            `palette role is not supported: ${role}`,
            `levelPalettes.${index}.roles.${roleIndex}`,
          ),
        );
      }

      if (paletteRoles.has(role)) {
        diagnostics.push(
          error(
            "profile.duplicatePaletteRole",
            `palette ${palette.id} has duplicate role ${role}`,
            `levelPalettes.${index}.roles.${roleIndex}`,
          ),
        );
      }
      paletteRoles.add(role);
    });

    const rawCodes = new Set<number>();
    palette.levels.forEach((level, levelIndex) => {
      if (
        !Number.isInteger(level.rawCode) ||
        level.rawCode < 0 ||
        level.rawCode > 0xff
      ) {
        diagnostics.push(
          error(
            "profile.invalidLevelRawCode",
            `level raw code must be 0..255: ${level.rawCode}`,
            `levelPalettes.${index}.levels.${levelIndex}.rawCode`,
          ),
        );
      }

      if (rawCodes.has(level.rawCode)) {
        diagnostics.push(
          error(
            "profile.duplicateLevelRawCode",
            `palette ${palette.id} has duplicate raw level ${level.rawCode}`,
            `levelPalettes.${index}.levels.${levelIndex}.rawCode`,
          ),
        );
      }
      rawCodes.add(level.rawCode);

      if (!levelKindValues.has(level.kind)) {
        diagnostics.push(
          error(
            "profile.invalidLevelKind",
            `level kind is not supported: ${level.kind}`,
            `levelPalettes.${index}.levels.${levelIndex}.kind`,
          ),
        );
      }

      if (level.paletteId !== palette.id) {
        diagnostics.push(
          error(
            "profile.levelPaletteMismatch",
            `level ${level.displayName} belongs to ${level.paletteId}, expected ${palette.id}`,
            `levelPalettes.${index}.levels.${levelIndex}.paletteId`,
          ),
        );
      }
    });
  });

  const selectorContextIds = new Set<string>();
  profile.selectorContexts?.forEach((context, contextIndex) => {
    if (selectorContextIds.has(context.id)) {
      diagnostics.push(
        error(
          "profile.duplicateSelectorContextId",
          `duplicate selector context id: ${context.id}`,
          `selectorContexts.${contextIndex}.id`,
        ),
      );
    }
    selectorContextIds.add(context.id);

    diagnostics.push(...validateSelectorContext(context));
    diagnostics.push(
      ...validateSelectorBindingsWithProfile(
        context,
        profile,
        `selectorContexts.${contextIndex}`,
        "profile",
      ),
    );
  });

  if (profile.rawByteLayout) {
    diagnostics.push(
      ...validateRawByteLayoutShape(profile.rawByteLayout, "rawByteLayout"),
    );
  }

  const payloadLayoutIds = new Set<string>();
  const payloadLayoutTrackIds = new Set<string>();
  const payloadLayoutCommandBytes = new Set<number>();
  profile.payloadLayouts?.forEach((layout, index) => {
    const path = `payloadLayouts.${index}`;

    if (payloadLayoutIds.has(layout.id)) {
      diagnostics.push(
        error(
          "profile.duplicatePayloadLayoutId",
          `duplicate payload layout id: ${layout.id}`,
          `${path}.id`,
        ),
      );
    }
    payloadLayoutIds.add(layout.id);

    if (!payloadKindValues.has(layout.payloadKind)) {
      diagnostics.push(
        error(
          "profile.invalidPayloadLayoutKind",
          `payload layout kind is not supported: ${layout.payloadKind}`,
          `${path}.payloadKind`,
        ),
      );
    }

    if (!profile.payloadKinds.includes(layout.payloadKind)) {
      diagnostics.push(
        error(
          "profile.unsupportedPayloadLayoutKind",
          `payload layout ${layout.id} uses unsupported kind ${layout.payloadKind}`,
          `${path}.payloadKind`,
        ),
      );
    }

    if (
      layout.commandByte !== undefined &&
      (!Number.isInteger(layout.commandByte) ||
        layout.commandByte < 0 ||
        layout.commandByte > 0xff)
    ) {
      diagnostics.push(
        error(
          "profile.invalidCommandByte",
          `payload layout ${layout.id} command byte must be 0..255`,
          `${path}.commandByte`,
        ),
      );
    }
    if (
      layout.commandByte !== undefined &&
      layout.payloadKind !== "registerPayload"
    ) {
      diagnostics.push(
        error(
          "profile.unexpectedCommandByte",
          `payload layout ${layout.id} command byte is only valid for register payloads`,
          `${path}.commandByte`,
        ),
      );
    }
    if (layout.commandByte !== undefined) {
      if (payloadLayoutCommandBytes.has(layout.commandByte)) {
        diagnostics.push(
          error(
            "profile.duplicatePayloadLayoutCommandByte",
            `duplicate payload layout command byte: ${layout.commandByte}`,
            `${path}.commandByte`,
          ),
        );
      }
      payloadLayoutCommandBytes.add(layout.commandByte);
    }

    if (layout.trackId && !trackIds.has(layout.trackId)) {
      diagnostics.push(
        error(
          "profile.unknownPayloadLayoutTrack",
          `payload layout ${layout.id} references unknown track ${layout.trackId}`,
          `${path}.trackId`,
        ),
      );
    }

    if (
      profile.storageModels.includes("ucPerTrackStateTable") &&
      layout.trackId
    ) {
      if (payloadLayoutTrackIds.has(layout.trackId)) {
        diagnostics.push(
          error(
            "profile.duplicatePayloadLayoutTrack",
            `duplicate UC state table layout for track ${layout.trackId}`,
            `${path}.trackId`,
          ),
        );
      }
      payloadLayoutTrackIds.add(layout.trackId);
    }

    if (
      profile.storageModels.includes("ucPerTrackStateTable") &&
      layout.trackId &&
      (layout.payloadLength === undefined || layout.payloadLength % 6 !== 0)
    ) {
      diagnostics.push(
        error(
          "profile.invalidUcStateTableLength",
          `UC state table layout ${layout.id} payload length must be a multiple of 6`,
          `${path}.payloadLength`,
        ),
      );
    }

    diagnostics.push(...validateRawByteLayoutShape(layout, path));
  });

  if (profile.storageModels.includes("ucPerTrackStateTable")) {
    profile.trackDefinitions.forEach((track, index) => {
      if (!payloadLayoutTrackIds.has(track.id)) {
        diagnostics.push(
          error(
            "profile.missingUcPayloadLayout",
            `UC track ${track.id} must have a payload layout`,
            `trackDefinitions.${index}.id`,
          ),
        );
      }
    });
  }

  return diagnostics;
};

export const validateRawArtifactWithProfile = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (artifact.id.trim() === "") {
    diagnostics.push(
      error("codec.emptyArtifactId", "raw artifact id must not be empty", "id"),
    );
  }

  if (artifact.profileId !== profile.id) {
    diagnostics.push(
      error(
        "codec.profileMismatch",
        `artifact profile ${artifact.profileId} does not match ${profile.id}`,
        "profileId",
      ),
    );
  }

  if (!rawArtifactKinds.has(artifact.kind)) {
    diagnostics.push(
      error(
        "codec.invalidArtifactKind",
        `raw artifact kind is not supported: ${artifact.kind}`,
        "kind",
      ),
    );
  }

  if (!payloadKindValues.has(artifact.payloadKind)) {
    diagnostics.push(
      error(
        "codec.invalidPayloadKind",
        `payload kind is not supported: ${artifact.payloadKind}`,
        "payloadKind",
      ),
    );
  }

  if (!profile.payloadKinds.includes(artifact.payloadKind)) {
    diagnostics.push(
      error(
        "codec.unsupportedPayloadKind",
        `profile ${profile.id} does not support ${artifact.payloadKind}`,
        "payloadKind",
      ),
    );
  }

  const expectedArtifactKind = rawArtifactKindByPayloadKind.get(
    artifact.payloadKind,
  );
  if (
    rawArtifactKinds.has(artifact.kind) &&
    expectedArtifactKind &&
    artifact.kind !== "otpDumpReadOnly" &&
    artifact.kind !== expectedArtifactKind
  ) {
    diagnostics.push(
      error(
        "codec.artifactKindPayloadMismatch",
        `artifact kind ${artifact.kind} does not match payload kind ${artifact.payloadKind}`,
        "kind",
      ),
    );
  }

  artifact.bytes.forEach((byte, index) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      diagnostics.push(
        error(
          "codec.invalidByte",
          `byte must be an integer from 0 to 255: ${byte}`,
          `bytes.${index}`,
        ),
      );
    }
  });

  const artifactRangeLabels = new Set<string>();
  const artifactRangeOffsets = new Map<number, string>();
  artifact.byteRanges?.forEach((range, index) => {
    if (range.label.trim() === "") {
      diagnostics.push(
        error(
          "codec.emptyByteRangeLabel",
          "byte range label must not be empty",
          `byteRanges.${index}.label`,
        ),
      );
    }

    if (artifactRangeLabels.has(range.label)) {
      diagnostics.push(
        error(
          "codec.duplicateByteRangeLabel",
          `duplicate byte range label: ${range.label}`,
          `byteRanges.${index}.label`,
        ),
      );
    }
    artifactRangeLabels.add(range.label);

    if (
      !Number.isInteger(range.offset) ||
      !Number.isInteger(range.length) ||
      range.offset < 0 ||
      range.length <= 0
    ) {
      diagnostics.push(
        error(
          "codec.invalidByteRange",
          `byte range ${range.label} must use a non-negative integer offset and positive integer length`,
          `byteRanges.${index}`,
        ),
      );
      return;
    }

    if (range.offset + range.length > artifact.bytes.length) {
      diagnostics.push(
        error(
          "codec.byteRangeOutOfBounds",
          `byte range ${range.label} exceeds payload length ${artifact.bytes.length}`,
          `byteRanges.${index}`,
        ),
      );
    }

    for (
      let offset = range.offset;
      offset < range.offset + range.length;
      offset += 1
    ) {
      const previous = artifactRangeOffsets.get(offset);

      if (previous) {
        diagnostics.push(
          error(
            "codec.overlappingByteRange",
            `byte ${offset} is covered by both ${previous} and ${range.label}`,
            `byteRanges.${index}`,
          ),
        );
        continue;
      }

      artifactRangeOffsets.set(offset, range.label);
    }
  });

  const explicitLayout = artifact.layoutId
    ? findPayloadLayout(profile, artifact.layoutId)
    : undefined;

  if (artifact.layoutId && !explicitLayout) {
    diagnostics.push(
      error(
        "codec.unknownPayloadLayout",
        `profile ${profile.id} does not define payload layout ${artifact.layoutId}`,
        "layoutId",
      ),
    );
  }

  if (explicitLayout && explicitLayout.payloadKind !== artifact.payloadKind) {
    diagnostics.push(
      error(
        "codec.payloadLayoutKindMismatch",
        `payload layout ${explicitLayout.id} expects ${explicitLayout.payloadKind}, got ${artifact.payloadKind}`,
        "payloadKind",
      ),
    );
  }

  if (
    !artifact.layoutId &&
    !profile.rawByteLayout &&
    (profile.payloadLayouts?.filter(
      (layout) => layout.payloadKind === artifact.payloadKind,
    ).length ?? 0) > 1
  ) {
    diagnostics.push(
      error(
        "codec.ambiguousPayloadLayout",
        `profile ${profile.id} has multiple ${artifact.payloadKind} layouts; layoutId is required`,
        "layoutId",
      ),
    );
  }

  const layout = rawByteLayoutForArtifact(artifact, profile);

  if (!layout) {
    return diagnostics;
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

  const layoutRangeLabels = new Set<string>();
  const layoutRangeOffsets = new Map<number, string>();
  const layoutRangeLimit = layout.payloadLength ?? artifact.bytes.length;
  layout.byteRanges?.forEach((range, index) => {
    if (range.label.trim() === "") {
      diagnostics.push(
        error(
          "codec.emptyByteRangeLabel",
          "byte range label must not be empty",
          `rawByteLayout.byteRanges.${index}.label`,
        ),
      );
    }

    if (layoutRangeLabels.has(range.label)) {
      diagnostics.push(
        error(
          "codec.duplicateByteRangeLabel",
          `duplicate byte range label: ${range.label}`,
          `rawByteLayout.byteRanges.${index}.label`,
        ),
      );
    }
    layoutRangeLabels.add(range.label);

    if (
      !Number.isInteger(range.offset) ||
      !Number.isInteger(range.length) ||
      range.offset < 0 ||
      range.length <= 0
    ) {
      diagnostics.push(
        error(
          "codec.invalidByteRange",
          `byte range ${range.label} must use a non-negative integer offset and positive integer length`,
          `rawByteLayout.byteRanges.${index}`,
        ),
      );
      return;
    }

    if (range.offset + range.length > layoutRangeLimit) {
      diagnostics.push(
        error(
          "codec.byteRangeOutOfBounds",
          `byte range ${range.label} exceeds payload length ${layoutRangeLimit}`,
          `rawByteLayout.byteRanges.${index}`,
        ),
      );
    }

    for (
      let offset = range.offset;
      offset < range.offset + range.length;
      offset += 1
    ) {
      const previous = layoutRangeOffsets.get(offset);

      if (previous) {
        diagnostics.push(
          error(
            "codec.overlappingByteRange",
            `byte ${offset} is covered by both ${previous} and ${range.label}`,
            `rawByteLayout.byteRanges.${index}`,
          ),
        );
        continue;
      }

      layoutRangeOffsets.set(offset, range.label);
    }
  });

  Object.entries(layout.reservedMaskByOffset ?? {}).forEach(
    ([offsetText, mask]) => {
      const offset = Number(offsetText);
      const byte = artifact.bytes[offset];

      if (
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Number.isInteger(mask) ||
        mask < 0 ||
        mask > 0xff
      ) {
        diagnostics.push(
          error(
            "codec.invalidReservedMask",
            `reserved mask at byte ${offsetText} must use a byte offset and 0..255 mask`,
            `rawByteLayout.reservedMaskByOffset.${offsetText}`,
          ),
        );
        return;
      }

      if (byte === undefined) {
        diagnostics.push(
          error(
            "codec.reservedMaskOutOfBounds",
            `reserved mask points outside payload at byte ${offset}`,
            `rawByteLayout.reservedMaskByOffset.${offset}`,
          ),
        );
        return;
      }

      if ((byte & mask) !== 0) {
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

export const validateProjectWithProfile = (
  project: EpdLutProject,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] =
    validateControllerProfile(profile);

  if (project.schemaVersion !== 1) {
    diagnostics.push(
      error(
        "project.unsupportedSchemaVersion",
        `project schemaVersion ${project.schemaVersion} is not supported`,
        "schemaVersion",
      ),
    );
  }

  if (project.profileId !== profile.id) {
    diagnostics.push(
      error(
        "project.profileMismatch",
        `project profile ${project.profileId} does not match ${profile.id}`,
        "profileId",
      ),
    );
  }

  const selectorContextIds = new Set(
    profile.selectorContexts?.map((context) => context.id) ?? [],
  );
  project.selectorContexts.forEach((context, index) => {
    if (selectorContextIds.has(context.id)) {
      diagnostics.push(
        error(
          "project.duplicateSelectorContextId",
          `duplicate selector context id: ${context.id}`,
          `selectorContexts.${index}.id`,
        ),
      );
    }
    selectorContextIds.add(context.id);
    diagnostics.push(...validateSelectorContext(context));
    diagnostics.push(
      ...validateSelectorBindingsWithProfile(
        context,
        profile,
        `selectorContexts.${index}`,
        "project",
      ),
    );
  });

  const rawArtifactsById = new Map(
    project.rawArtifacts.map((artifact) => [artifact.id, artifact]),
  );
  const waveformSetIds = new Set<string>();
  project.waveformSets.forEach((set, index) => {
    if (waveformSetIds.has(set.id)) {
      diagnostics.push(
        error(
          "project.duplicateWaveformSetId",
          `duplicate waveform set id: ${set.id}`,
          `waveformSets.${index}.id`,
        ),
      );
    }
    waveformSetIds.add(set.id);

    if (set.temperatureTag) {
      diagnostics.push(
        ...validateTemperatureTag(
          set.temperatureTag,
          `waveformSets.${index}.temperatureTag`,
        ),
      );
    }

    if (!storageModelValues.has(set.storageModel)) {
      diagnostics.push(
        error(
          "project.invalidStorageModel",
          `waveform set ${set.id} storage model is not supported: ${set.storageModel}`,
          `waveformSets.${index}.storageModel`,
        ),
      );
    }

    if (
      set.selectorContextId !== undefined &&
      !selectorContextIds.has(set.selectorContextId)
    ) {
      diagnostics.push(
        error(
          "project.unknownSelectorContext",
          `waveform set ${set.id} references unknown selector context ${set.selectorContextId}`,
          `waveformSets.${index}.selectorContextId`,
        ),
      );
    }

    if (set.storageModel !== set.waveform.storageModel) {
      diagnostics.push(
        error(
          "project.storageModelMismatch",
          `waveform set ${set.id} storage model ${set.storageModel} does not match waveform ${set.waveform.storageModel}`,
          `waveformSets.${index}.storageModel`,
        ),
      );
    }

    diagnostics.push(...validateWaveformWithProfile(set.waveform, profile));

    const waveformTrackIds = new Set(
      set.waveform.tracks.map((track) => track.id),
    );
    Object.entries(set.waveform.rawBindings ?? {}).forEach(
      ([trackId, artifactId]) => {
        if (!waveformTrackIds.has(trackId)) {
          diagnostics.push(
            error(
              "project.unknownRawBindingTrack",
              `waveform set ${set.id} raw binding references unknown track ${trackId}`,
              `waveformSets.${index}.waveform.rawBindings.${trackId}`,
            ),
          );
        }

        const artifact = rawArtifactsById.get(artifactId);

        if (!artifact) {
          diagnostics.push(
            error(
              "project.unknownRawBindingArtifact",
              `waveform set ${set.id} raw binding references unknown raw artifact ${artifactId}`,
              `waveformSets.${index}.waveform.rawBindings.${trackId}`,
            ),
          );
        }

        const layout = artifact?.layoutId
          ? findPayloadLayout(profile, artifact.layoutId)
          : undefined;

        if (layout?.trackId && layout.trackId !== trackId) {
          diagnostics.push(
            error(
              "project.rawBindingTrackMismatch",
              `waveform set ${set.id} binds track ${trackId} to layout ${layout.id} for ${layout.trackId}`,
              `waveformSets.${index}.waveform.rawBindings.${trackId}`,
            ),
          );
        }
      },
    );
  });

  const seenRawArtifactIds = new Set<string>();
  project.rawArtifacts.forEach((artifact, index) => {
    if (seenRawArtifactIds.has(artifact.id)) {
      diagnostics.push(
        error(
          "project.duplicateRawArtifactId",
          `duplicate raw artifact id: ${artifact.id}`,
          `rawArtifacts.${index}.id`,
        ),
      );
    }
    seenRawArtifactIds.add(artifact.id);
    diagnostics.push(...validateRawArtifactWithProfile(artifact, profile));
  });

  return diagnostics;
};

export class ValidationError extends Error {
  readonly diagnostics: readonly ValidationDiagnostic[];

  constructor(diagnostics: readonly ValidationDiagnostic[]) {
    const firstError = diagnostics.find(
      (diagnostic) => diagnostic.severity === "error",
    );

    super(
      firstError
        ? `${firstError.code}: ${firstError.message}`
        : "validation failed",
    );
    this.name = "ValidationError";
    this.diagnostics = diagnostics;
  }
}

export const assertNoErrors = (
  diagnostics: readonly ValidationDiagnostic[],
): void => {
  const firstError = diagnostics.find(
    (diagnostic) => diagnostic.severity === "error",
  );

  if (firstError) {
    throw new ValidationError(diagnostics);
  }
};
