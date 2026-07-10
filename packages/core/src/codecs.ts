import {
  assertNoErrors,
  findControllerMode,
  findPayloadLayout,
  findPayloadLayoutByCommand,
  validateControllerProfile,
  validateRawArtifactWithProfile,
  validateWaveformWithProfile,
} from "./validators.js";
import type {
  ArtifactFormat,
  CodecDecodeResult,
  CodecTrace,
  ControllerMode,
  ControllerProfile,
  EncodedNumber,
  EncodedNumberRule,
  LevelRef,
  PayloadLayout,
  RawArtifact,
  RawByteRange,
  SsdTimingGroup,
  UcState,
  WaveformIR,
  WaveformTrack,
} from "./schema.js";

export interface DecodeRawPayloadOptions {
  readonly format: ArtifactFormat;
  readonly controllerModeId: string;
  readonly layoutId?: string;
  readonly commandByte?: number;
  readonly provenance?: string;
}

export interface EncodeWaveformOptions {
  readonly controllerModeId: string;
  readonly baseArtifact?: RawArtifact;
}

export const normalizeBytes = (bytes: Iterable<number>): number[] =>
  Array.from(bytes, (byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RangeError(`byte must be an integer from 0 to 255: ${byte}`);
    }
    return byte;
  });

export const bytesFromRawArtifact = (artifact: RawArtifact): Uint8Array => {
  return Uint8Array.from(normalizeBytes(artifact.bytes));
};

export const parseCArray = (source: string): number[] => {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  const open = withoutComments.indexOf("{");
  const close = withoutComments.lastIndexOf("}");
  const body =
    open >= 0 && close > open
      ? withoutComments.slice(open + 1, close)
      : withoutComments;
  const numberPattern = /[+-]?0x[\da-f]+|[+-]?\d+/gi;
  const tokens: string[] = [];
  let previousEnd = 0;

  for (const match of body.matchAll(numberPattern)) {
    const token = match[0];
    const start = match.index ?? 0;
    const separator = body.slice(previousEnd, start).replace(/\s/g, "");
    if (tokens.length === 0) {
      if (separator.length > 0) {
        throw new Error(`invalid C array token: ${separator}`);
      }
    } else if (separator !== ",") {
      throw new Error(
        separator.length === 0
          ? `missing C array comma before ${token}`
          : `invalid C array token: ${separator}`,
      );
    }
    tokens.push(token);
    previousEnd = start + token.length;
  }

  const trailing = body.slice(previousEnd).replace(/\s/g, "");
  if (
    (tokens.length === 0 && trailing.length > 0) ||
    (tokens.length > 0 && trailing !== "" && trailing !== ",")
  ) {
    throw new Error(`invalid C array token: ${trailing}`);
  }

  return normalizeBytes(
    tokens.map((token) => {
      const sign = token.startsWith("-") ? -1 : 1;
      const unsigned = token.replace(/^[+-]/, "");
      return unsigned.toLowerCase().startsWith("0x")
        ? sign * Number.parseInt(unsigned.slice(2), 16)
        : sign * Number.parseInt(unsigned, 10);
    }),
  );
};

export const formatCArray = (
  name: string,
  bytes: Iterable<number>,
  columns = 12,
): string => {
  if (!/^[A-Za-z_]\w*$/.test(name)) {
    throw new Error(`invalid C identifier: ${name}`);
  }
  if (!Number.isInteger(columns) || columns <= 0) {
    throw new RangeError(`columns must be a positive integer: ${columns}`);
  }
  const normalized = normalizeBytes(bytes);
  const rows: string[] = [];
  for (let offset = 0; offset < normalized.length; offset += columns) {
    rows.push(
      normalized
        .slice(offset, offset + columns)
        .map((byte) => `0x${byte.toString(16).padStart(2, "0")}`)
        .join(", "),
    );
  }
  const body = rows.map((row) => `  ${row}`).join(",\n");
  return `static const unsigned char ${name}[${normalized.length}] = {\n${body}\n};\n`;
};

const decodeNumber = (raw: number, rule: EncodedNumberRule): EncodedNumber => ({
  raw,
  semantic: raw + rule.semanticOffset,
  special: raw === 0 ? (rule.zeroSpecial ?? "none") : "none",
});

const encodeNumber = (
  value: EncodedNumber,
  rule: EncodedNumberRule,
  path: string,
): number => {
  if (!Number.isInteger(value.raw) || value.raw < 0 || value.raw > 0xff) {
    throw new Error(`${path}.raw must be an integer from 0 to 255`);
  }
  const expectedSemantic = value.raw + rule.semanticOffset;
  const expectedSpecial =
    value.raw === 0 ? (rule.zeroSpecial ?? "none") : "none";
  if (
    value.semantic !== expectedSemantic ||
    value.special !== expectedSpecial
  ) {
    throw new Error(
      `${path} must encode raw=${value.raw}, semantic=${expectedSemantic}, special=${expectedSpecial}`,
    );
  }
  return value.raw;
};

const levelRefByRawCode = (
  profile: ControllerProfile,
  paletteId: string,
  rawCode: number,
): LevelRef => {
  const level = profile.levelPalettes
    .find((candidate) => candidate.id === paletteId)
    ?.levels.find((candidate) => candidate.rawCode === rawCode);
  if (!level) {
    throw new Error(
      `profile ${profile.id} lacks level ${rawCode} in ${paletteId}`,
    );
  }
  return level;
};

const decodeUcLevelSelection = (
  profile: ControllerProfile,
  paletteId: string,
  packed: number,
): readonly LevelRef[] =>
  [6, 4, 2, 0].map((shift) =>
    levelRefByRawCode(profile, paletteId, (packed >> shift) & 0b11),
  );

const packUcLevelSelection = (levels: readonly LevelRef[]): number => {
  if (levels.length !== 4) {
    throw new Error("UC state levelSelection must contain four levels");
  }
  return levels.reduce((packed, level, index) => {
    if (
      !Number.isInteger(level.rawCode) ||
      level.rawCode < 0 ||
      level.rawCode > 3
    ) {
      throw new Error(`UC level raw code must be 0..3: ${level.rawCode}`);
    }
    return packed | (level.rawCode << (6 - index * 2));
  }, 0);
};

const numberedRange = (
  ranges: readonly RawByteRange[],
  prefix: string,
): readonly RawByteRange[] =>
  ranges
    .map((range) => {
      const match = new RegExp(`^${prefix}(\\d+)\\.`).exec(range.label);
      return match ? { index: Number(match[1]), range } : undefined;
    })
    .filter((entry): entry is { index: number; range: RawByteRange } =>
      Boolean(entry),
    )
    .sort((left, right) => left.index - right.index)
    .map((entry) => entry.range);

interface SsdShape {
  readonly groupRanges: readonly RawByteRange[];
  readonly trackRanges: readonly RawByteRange[];
  readonly frameRateRange?: RawByteRange;
  readonly groupCount: number;
  readonly phasesPerGroup: number;
  readonly payloadLength: number;
}

const ssdShape = (
  profile: ControllerProfile,
  layout: PayloadLayout,
): SsdShape | undefined => {
  const declared = profile.ssdWaveformShape;
  const ranges = layout.byteRanges;
  if (!declared || !ranges || layout.trackId) {
    return undefined;
  }
  const groupRanges = numberedRange(ranges, "group");
  const trackRanges = numberedRange(ranges, "lut");
  if (
    groupRanges.length !== declared.groupCount ||
    trackRanges.length !== profile.trackDefinitions.length ||
    groupRanges.some((range) => range.length !== declared.phasesPerGroup + 1) ||
    trackRanges.some((range) => range.length !== declared.groupCount)
  ) {
    return undefined;
  }
  const frameRateRange = ranges.find((range) => range.label === "frameRate");
  return {
    groupRanges,
    trackRanges,
    ...(frameRateRange ? { frameRateRange } : {}),
    groupCount: declared.groupCount,
    phasesPerGroup: declared.phasesPerGroup,
    payloadLength:
      layout.payloadLength ??
      Math.max(...ranges.map((range) => range.offset + range.length)),
  };
};

const decodeSsdLevels = (
  profile: ControllerProfile,
  paletteId: string,
  packed: number,
  phasesPerGroup: number,
): readonly LevelRef[] =>
  [6, 4, 2, 0]
    .slice(0, phasesPerGroup)
    .map((shift) =>
      levelRefByRawCode(profile, paletteId, (packed >> shift) & 0b11),
    );

const packSsdLevels = (
  levels: readonly LevelRef[],
  phasesPerGroup: number,
): number => {
  if (levels.length !== phasesPerGroup || phasesPerGroup > 4) {
    throw new Error(
      `SSD phase level group must contain ${phasesPerGroup} levels`,
    );
  }
  return levels.reduce((packed, level, index) => {
    if (
      !Number.isInteger(level.rawCode) ||
      level.rawCode < 0 ||
      level.rawCode > 3
    ) {
      throw new Error(`SSD level raw code must be 0..3: ${level.rawCode}`);
    }
    return packed | (level.rawCode << (6 - index * 2));
  }, 0);
};

const decodeUcWaveform = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  layout: PayloadLayout,
  mode: ControllerMode,
): WaveformIR | undefined => {
  if (!layout.trackId || layout.encodedStateCount === undefined) {
    return undefined;
  }
  const definition = profile.trackDefinitions.find(
    (candidate) => candidate.id === layout.trackId,
  );
  const activeStateCount = mode.activeStateCountByTrack[layout.trackId];
  if (!definition || activeStateCount === undefined) {
    return undefined;
  }
  const states: UcState[] = Array.from(
    { length: activeStateCount },
    (_, index) => {
      const offset = index * 6;
      const bytes = artifact.bytes.slice(offset, offset + 6);
      if (bytes.length !== 6) {
        throw new Error(`payload ${artifact.id} lacks UC state ${index}`);
      }
      const [levelByte, frame0, frame1, frame2, frame3, repeat] = bytes;
      if (
        levelByte === undefined ||
        frame0 === undefined ||
        frame1 === undefined ||
        frame2 === undefined ||
        frame3 === undefined ||
        repeat === undefined
      ) {
        throw new Error(`payload ${artifact.id} lacks UC state ${index}`);
      }
      return {
        index,
        levelSelection: decodeUcLevelSelection(
          profile,
          definition.paletteId,
          levelByte,
        ),
        frames: [frame0, frame1, frame2, frame3].map((raw) =>
          decodeNumber(raw, profile.timingEncoding.frames),
        ),
        repeat: decodeNumber(repeat, profile.timingEncoding.repeat),
      };
    },
  );

  return {
    id: `${artifact.id}.waveform`,
    storageModel: "ucPerTrackStateTable",
    tracks: [
      {
        id: definition.id,
        rawName: definition.rawName,
        role: definition.role,
        levelPaletteId: definition.paletteId,
        states,
      },
    ],
    levelPalettes: profile.levelPalettes,
    rawBindings: { [definition.id]: artifact.id },
  };
};

const decodeSsdWaveform = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  layout: PayloadLayout,
): WaveformIR | undefined => {
  const shape = ssdShape(profile, layout);
  if (!shape) {
    return undefined;
  }
  const sharedTiming: SsdTimingGroup[] = shape.groupRanges.map(
    (range, index) => ({
      index,
      repeat: decodeNumber(
        artifact.bytes[range.offset + shape.phasesPerGroup] ?? 0,
        profile.timingEncoding.repeat,
      ),
      phases: Array.from({ length: shape.phasesPerGroup }, (_, phaseIndex) => ({
        label: `phase${phaseIndex}`,
        frames: decodeNumber(
          artifact.bytes[range.offset + phaseIndex] ?? 0,
          profile.timingEncoding.frames,
        ),
      })),
    }),
  );
  const tracks: WaveformTrack[] = profile.trackDefinitions.map(
    (definition, trackIndex) => {
      const range = shape.trackRanges[trackIndex];
      if (!range) {
        throw new Error(`layout ${layout.id} lacks ${definition.id}`);
      }
      return {
        id: definition.id,
        rawName: definition.rawName,
        role: definition.role,
        levelPaletteId: definition.paletteId,
        phaseLevels: shape.groupRanges.flatMap((_, groupIndex) =>
          decodeSsdLevels(
            profile,
            definition.paletteId,
            artifact.bytes[range.offset + groupIndex] ?? 0,
            shape.phasesPerGroup,
          ),
        ),
      };
    },
  );
  return {
    id: `${artifact.id}.waveform`,
    storageModel: "ssdSharedTiming",
    tracks,
    levelPalettes: profile.levelPalettes,
    sharedTiming,
    ...(shape.frameRateRange
      ? {
          globalFields: {
            frameRate: artifact.bytes.slice(
              shape.frameRateRange.offset,
              shape.frameRateRange.offset + shape.frameRateRange.length,
            ),
          },
        }
      : {}),
    rawBindings: Object.fromEntries(
      profile.trackDefinitions.map((definition) => [
        definition.id,
        artifact.id,
      ]),
    ),
  };
};

const traceUc = (
  layout: PayloadLayout,
  activeStateCount: number,
): CodecTrace[] => {
  const traces: CodecTrace[] = [];
  const ranges = [
    [6, 7],
    [4, 5],
    [2, 3],
    [0, 1],
  ] as const;
  for (let state = 0; state < activeStateCount; state += 1) {
    const offset = state * 6;
    ranges.forEach((bitRange, level) => {
      traces.push({
        path: `waveform.tracks.0.states.${state}.levelSelection.${level}`,
        byteOffset: offset,
        bitRange,
        kind: "field",
      });
    });
    for (let frame = 0; frame < 4; frame += 1) {
      traces.push({
        path: `waveform.tracks.0.states.${state}.frames.${frame}`,
        byteOffset: offset + 1 + frame,
        kind: "field",
      });
    }
    traces.push({
      path: `waveform.tracks.0.states.${state}.repeat`,
      byteOffset: offset + 5,
      kind: "field",
    });
  }
  for (
    let state = activeStateCount;
    state < (layout.encodedStateCount ?? activeStateCount);
    state += 1
  ) {
    for (let byteIndex = 0; byteIndex < 6; byteIndex += 1) {
      traces.push({
        path: `inactiveStates.${state}.bytes.${byteIndex}`,
        byteOffset: state * 6 + byteIndex,
        kind: "inactive",
      });
    }
  }
  return traces;
};

const traceSsd = (
  profile: ControllerProfile,
  layout: PayloadLayout,
): CodecTrace[] => {
  const shape = ssdShape(profile, layout);
  if (!shape) {
    return [];
  }
  const bitRanges = [
    [6, 7],
    [4, 5],
    [2, 3],
    [0, 1],
  ] as const;
  const traces: CodecTrace[] = [];
  shape.trackRanges.forEach((range, trackIndex) => {
    shape.groupRanges.forEach((_, groupIndex) => {
      for (
        let phaseIndex = 0;
        phaseIndex < shape.phasesPerGroup;
        phaseIndex += 1
      ) {
        const bitRange = bitRanges[phaseIndex];
        if (!bitRange) {
          continue;
        }
        traces.push({
          path: `waveform.tracks.${trackIndex}.phaseLevels.${
            groupIndex * shape.phasesPerGroup + phaseIndex
          }`,
          byteOffset: range.offset + groupIndex,
          bitRange,
          kind: "field",
        });
      }
    });
  });
  shape.groupRanges.forEach((range, groupIndex) => {
    for (
      let phaseIndex = 0;
      phaseIndex < shape.phasesPerGroup;
      phaseIndex += 1
    ) {
      traces.push({
        path: `waveform.sharedTiming.${groupIndex}.phases.${phaseIndex}.frames`,
        byteOffset: range.offset + phaseIndex,
        kind: "field",
      });
    }
    traces.push({
      path: `waveform.sharedTiming.${groupIndex}.repeat`,
      byteOffset: range.offset + shape.phasesPerGroup,
      kind: "field",
    });
  });
  if (shape.frameRateRange) {
    for (let index = 0; index < shape.frameRateRange.length; index += 1) {
      traces.push({
        path: `waveform.globalFields.frameRate.${index}`,
        byteOffset: shape.frameRateRange.offset + index,
        kind: "field",
      });
    }
  }
  return traces;
};

const traceCoverage = (
  bytes: readonly number[],
  layout: PayloadLayout | undefined,
  traces: readonly CodecTrace[],
): CodecTrace[] => {
  const result = [...traces];
  const covered = new Set(traces.map((trace) => trace.byteOffset));
  for (let byteOffset = 0; byteOffset < bytes.length; byteOffset += 1) {
    if (covered.has(byteOffset)) {
      continue;
    }
    const reservedMask = layout?.reservedMaskByOffset?.[byteOffset];
    result.push({
      path:
        reservedMask === undefined
          ? `unknownBytes.${byteOffset}`
          : `reservedBytes.${byteOffset}`,
      byteOffset,
      kind: reservedMask === undefined ? "unknown" : "reserved",
    });
  }
  return result;
};

export const decodeRawPayload = (
  id: string,
  profile: ControllerProfile,
  bytes: Iterable<number>,
  options: DecodeRawPayloadOptions,
): CodecDecodeResult => {
  const normalized = normalizeBytes(bytes);
  const layoutById = options.layoutId
    ? findPayloadLayout(profile, options.layoutId)
    : undefined;
  const layoutByCommand =
    options.commandByte !== undefined
      ? findPayloadLayoutByCommand(profile, options.commandByte)
      : undefined;
  const layout = layoutById ?? layoutByCommand;
  const artifact: RawArtifact = {
    id,
    format: options.format,
    profileId: profile.id,
    controllerModeId: options.controllerModeId,
    ...(options.layoutId
      ? { layoutId: options.layoutId }
      : layout
        ? { layoutId: layout.id }
        : {}),
    payloadKind: "registerLutPayload",
    ...(options.commandByte !== undefined
      ? { commandByte: options.commandByte }
      : layout?.commandByte !== undefined
        ? { commandByte: layout.commandByte }
        : {}),
    bytes: normalized,
    ...(layout?.byteRanges ? { byteRanges: layout.byteRanges } : {}),
    ...(options.provenance ? { provenance: options.provenance } : {}),
  };
  const diagnostics = [
    ...validateControllerProfile(profile),
    ...validateRawArtifactWithProfile(artifact, profile),
  ];
  const mode = findControllerMode(profile, options.controllerModeId);
  const hasErrors = diagnostics.some(
    (diagnostic) => diagnostic.severity === "error",
  );
  const waveform =
    !hasErrors && layout && mode
      ? profile.storageModels.includes("ssdSharedTiming")
        ? decodeSsdWaveform(artifact, profile, layout)
        : decodeUcWaveform(artifact, profile, layout, mode)
      : undefined;
  const fieldTraces =
    waveform && layout && mode
      ? profile.storageModels.includes("ssdSharedTiming")
        ? traceSsd(profile, layout)
        : traceUc(
            layout,
            layout.trackId
              ? (mode.activeStateCountByTrack[layout.trackId] ?? 0)
              : 0,
          )
      : [];

  return {
    ...(waveform ? { waveform } : {}),
    rawArtifact: artifact,
    traces: traceCoverage(normalized, layout, fieldTraces),
    diagnostics,
  };
};

const basePayload = (
  layout: PayloadLayout,
  mode: ControllerMode,
  baseArtifact: RawArtifact | undefined,
): number[] => {
  const length = layout.payloadLength ?? 0;
  if (!baseArtifact) {
    return Array(length).fill(0) as number[];
  }
  if (
    baseArtifact.layoutId !== layout.id ||
    baseArtifact.controllerModeId !== mode.id ||
    baseArtifact.bytes.length !== length
  ) {
    throw new Error(
      `base artifact ${baseArtifact.id} does not match ${layout.id}/${mode.id}`,
    );
  }
  return normalizeBytes(baseArtifact.bytes);
};

const encodedArtifact = (
  id: string,
  profile: ControllerProfile,
  mode: ControllerMode,
  layout: PayloadLayout,
  bytes: readonly number[],
): RawArtifact => ({
  id,
  format: "registerPayload",
  profileId: profile.id,
  controllerModeId: mode.id,
  layoutId: layout.id,
  payloadKind: "registerLutPayload",
  ...(layout.commandByte !== undefined
    ? { commandByte: layout.commandByte }
    : {}),
  bytes: normalizeBytes(bytes),
  ...(layout.byteRanges ? { byteRanges: layout.byteRanges } : {}),
});

const encodeUcWaveform = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layout: PayloadLayout,
  mode: ControllerMode,
  baseArtifact: RawArtifact | undefined,
): RawArtifact => {
  if (!layout.trackId) {
    throw new Error(`layout ${layout.id} has no UC track`);
  }
  const track = waveform.tracks.find(
    (candidate) => candidate.id === layout.trackId,
  );
  const activeStateCount = mode.activeStateCountByTrack[layout.trackId];
  if (!track?.states || activeStateCount === undefined) {
    throw new Error(`waveform lacks active state table for ${layout.trackId}`);
  }
  if (track.states.length !== activeStateCount) {
    throw new Error(
      `track ${track.id} has ${track.states.length} states, expected ${activeStateCount}`,
    );
  }
  const bytes = basePayload(layout, mode, baseArtifact);
  track.states.forEach((state, index) => {
    if (state.index !== index || state.frames.length !== 4) {
      throw new Error(`UC state ${index} has an invalid shape`);
    }
    const offset = index * 6;
    bytes[offset] = packUcLevelSelection(state.levelSelection);
    state.frames.forEach((frame, frameIndex) => {
      bytes[offset + 1 + frameIndex] = encodeNumber(
        frame,
        profile.timingEncoding.frames,
        `tracks.${track.id}.states.${index}.frames.${frameIndex}`,
      );
    });
    bytes[offset + 5] = encodeNumber(
      state.repeat,
      profile.timingEncoding.repeat,
      `tracks.${track.id}.states.${index}.repeat`,
    );
  });
  return encodedArtifact(id, profile, mode, layout, bytes);
};

const encodeSsdWaveform = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layout: PayloadLayout,
  mode: ControllerMode,
  baseArtifact: RawArtifact | undefined,
): RawArtifact => {
  const shape = ssdShape(profile, layout);
  if (!shape || !waveform.sharedTiming) {
    throw new Error(`layout ${layout.id} cannot encode this SSD waveform`);
  }
  const bytes = basePayload(layout, mode, baseArtifact);
  profile.trackDefinitions.forEach((definition, trackIndex) => {
    const track = waveform.tracks.find(
      (candidate) => candidate.id === definition.id,
    );
    const range = shape.trackRanges[trackIndex];
    if (!track?.phaseLevels || !range) {
      throw new Error(`waveform lacks phase levels for ${definition.id}`);
    }
    shape.groupRanges.forEach((_, groupIndex) => {
      const levelOffset = groupIndex * shape.phasesPerGroup;
      bytes[range.offset + groupIndex] = packSsdLevels(
        track.phaseLevels?.slice(
          levelOffset,
          levelOffset + shape.phasesPerGroup,
        ) ?? [],
        shape.phasesPerGroup,
      );
    });
  });
  waveform.sharedTiming.forEach((group, groupIndex) => {
    const range = shape.groupRanges[groupIndex];
    if (!range) {
      throw new Error(`layout ${layout.id} lacks timing group ${groupIndex}`);
    }
    group.phases.forEach((phase, phaseIndex) => {
      bytes[range.offset + phaseIndex] = encodeNumber(
        phase.frames,
        profile.timingEncoding.frames,
        `sharedTiming.${groupIndex}.phases.${phaseIndex}.frames`,
      );
    });
    bytes[range.offset + shape.phasesPerGroup] = encodeNumber(
      group.repeat,
      profile.timingEncoding.repeat,
      `sharedTiming.${groupIndex}.repeat`,
    );
  });
  if (shape.frameRateRange) {
    const frameRateRange = shape.frameRateRange;
    const value = waveform.globalFields?.frameRate;
    if (value !== undefined) {
      if (!Array.isArray(value) || value.length !== frameRateRange.length) {
        throw new Error(
          `globalFields.frameRate must contain ${frameRateRange.length} bytes`,
        );
      }
      normalizeBytes(value.map(Number)).forEach((byte, index) => {
        bytes[frameRateRange.offset + index] = byte;
      });
    }
  }
  return encodedArtifact(id, profile, mode, layout, bytes);
};

export const encodeWaveformPayload = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layoutId: string,
  options: EncodeWaveformOptions,
): RawArtifact => {
  assertNoErrors(validateControllerProfile(profile));
  const layout = findPayloadLayout(profile, layoutId);
  const mode = findControllerMode(profile, options.controllerModeId);
  if (!layout) {
    throw new Error(`profile ${profile.id} does not define ${layoutId}`);
  }
  if (!mode) {
    throw new Error(
      `profile ${profile.id} does not define mode ${options.controllerModeId}`,
    );
  }
  assertNoErrors(
    validateWaveformWithProfile(waveform, profile, options.controllerModeId),
  );
  const artifact =
    waveform.storageModel === "ucPerTrackStateTable"
      ? encodeUcWaveform(
          id,
          waveform,
          profile,
          layout,
          mode,
          options.baseArtifact,
        )
      : encodeSsdWaveform(
          id,
          waveform,
          profile,
          layout,
          mode,
          options.baseArtifact,
        );
  assertNoErrors(validateRawArtifactWithProfile(artifact, profile));
  return artifact;
};

export const encodeRawPayload = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): Uint8Array => {
  assertNoErrors(validateControllerProfile(profile));
  assertNoErrors(validateRawArtifactWithProfile(artifact, profile));
  return bytesFromRawArtifact(artifact);
};
