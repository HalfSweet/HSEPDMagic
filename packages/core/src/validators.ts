import type {
  ControllerProfile,
  RawArtifact,
  SelectorContext,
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

export const validateSelectorContext = (
  context: SelectorContext,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const classIds = new Set<string>();
  const classKeys = new Set<string>();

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

  if (!profile.storageModels.includes(waveform.storageModel)) {
    diagnostics.push(
      error(
        "waveform.unsupportedStorageModel",
        `profile ${profile.id} does not support ${waveform.storageModel}`,
        "storageModel",
      ),
    );
  }

  waveform.tracks.forEach((track, index) => {
    const definition = profileTracks.get(track.id);
    const palette = palettes.get(track.levelPaletteId);

    if (definition && definition.role !== track.role) {
      diagnostics.push(
        error(
          "waveform.trackRoleMismatch",
          `track ${track.id} role ${track.role} does not match profile role ${definition.role}`,
          `tracks.${index}.role`,
        ),
      );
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

    if (!palette.roles.includes(track.role)) {
      diagnostics.push(
        error(
          "waveform.paletteRoleMismatch",
          `palette ${palette.id} is not valid for ${track.role} tracks`,
          `tracks.${index}.levelPaletteId`,
        ),
      );
    }
  });

  return diagnostics;
};

export const validateControllerProfile = (
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];
  const trackIds = new Set<string>();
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

  if (profile.payloadKinds.length === 0) {
    diagnostics.push(
      error(
        "profile.noPayloadKinds",
        `profile ${profile.id} must support at least one payload kind`,
        "payloadKinds",
      ),
    );
  }

  profile.trackDefinitions.forEach((track, index) => {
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

  profile.levelPalettes.forEach((palette, index) => {
    if (palette.roles.length === 0) {
      diagnostics.push(
        error(
          "profile.paletteWithoutRoles",
          `palette ${palette.id} must declare at least one track role`,
          `levelPalettes.${index}.roles`,
        ),
      );
    }

    palette.levels.forEach((level, levelIndex) => {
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

  profile.selectorContexts?.forEach((context, contextIndex) => {
    diagnostics.push(...validateSelectorContext(context));

    context.trackBindings.forEach((binding, bindingIndex) => {
      if (!trackIds.has(binding.trackId)) {
        diagnostics.push(
          error(
            "profile.unknownBindingTrack",
            `selector binding references unknown track: ${binding.trackId}`,
            `selectorContexts.${contextIndex}.trackBindings.${bindingIndex}.trackId`,
          ),
        );
      }

      if (binding.aliasOf && !trackIds.has(binding.aliasOf)) {
        diagnostics.push(
          error(
            "profile.unknownAliasTrack",
            `selector binding aliases unknown track: ${binding.aliasOf}`,
            `selectorContexts.${contextIndex}.trackBindings.${bindingIndex}.aliasOf`,
          ),
        );
      }
    });
  });

  const layout = profile.rawByteLayout;

  if (!layout) {
    return diagnostics;
  }

  if (
    layout.payloadLength !== undefined &&
    (!Number.isInteger(layout.payloadLength) || layout.payloadLength < 0)
  ) {
    diagnostics.push(
      error(
        "profile.invalidPayloadLength",
        `payload length must be a non-negative integer`,
        "rawByteLayout.payloadLength",
      ),
    );
  }

  const occupiedOffsets = new Map<number, string>();

  layout.byteRanges?.forEach((range, index) => {
    if (
      !Number.isInteger(range.offset) ||
      !Number.isInteger(range.length) ||
      range.offset < 0 ||
      range.length < 0
    ) {
      diagnostics.push(
        error(
          "profile.invalidByteRange",
          `byte range ${range.label} must use non-negative integer offset and length`,
          `rawByteLayout.byteRanges.${index}`,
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
          `rawByteLayout.byteRanges.${index}`,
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
            `rawByteLayout.byteRanges.${index}`,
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
            `rawByteLayout.reservedMaskByOffset.${offsetText}`,
          ),
        );
      }
    },
  );

  return diagnostics;
};

export const validateRawArtifactWithProfile = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): ValidationDiagnostic[] => {
  const diagnostics: ValidationDiagnostic[] = [];

  if (artifact.profileId !== profile.id) {
    diagnostics.push(
      error(
        "codec.profileMismatch",
        `artifact profile ${artifact.profileId} does not match ${profile.id}`,
        "profileId",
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

  const layout = profile.rawByteLayout;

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

  layout.byteRanges?.forEach((range, index) => {
    if (range.offset < 0 || range.length < 0) {
      diagnostics.push(
        error(
          "codec.invalidByteRange",
          `byte range ${range.label} has negative offset or length`,
          `rawByteLayout.byteRanges.${index}`,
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
          "codec.byteRangeOutOfBounds",
          `byte range ${range.label} exceeds payload length ${layout.payloadLength}`,
          `rawByteLayout.byteRanges.${index}`,
        ),
      );
    }
  });

  Object.entries(layout.reservedMaskByOffset ?? {}).forEach(
    ([offsetText, mask]) => {
      const offset = Number(offsetText);
      const byte = artifact.bytes[offset];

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

export const assertNoErrors = (
  diagnostics: readonly ValidationDiagnostic[],
): void => {
  const firstError = diagnostics.find(
    (diagnostic) => diagnostic.severity === "error",
  );

  if (firstError) {
    throw new Error(`${firstError.code}: ${firstError.message}`);
  }
};
