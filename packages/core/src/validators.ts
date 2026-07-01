import type {
  ControllerProfile,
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
