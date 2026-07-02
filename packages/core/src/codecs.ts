import {
  assertNoErrors,
  findPayloadLayout,
  validateControllerProfile,
  validateRawArtifactWithProfile,
  validateWaveformWithProfile,
} from "./validators.js";
import type {
  CodecDecodeResult,
  CodecTrace,
  ControllerProfile,
  EncodedNumber,
  LevelRef,
  PayloadLayout,
  PayloadKind,
  RawByteLayout,
  RawByteRange,
  RawArtifact,
  RawArtifactKind,
  SsdTimingGroup,
  UcState,
  WaveformIR,
  WaveformTrack,
} from "./schema.js";

export const normalizeBytes = (bytes: Iterable<number>): number[] =>
  Array.from(bytes, (byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RangeError(`byte must be an integer from 0 to 255: ${byte}`);
    }

    return byte;
  });

export const rawArtifactFromBytes = (
  id: string,
  profileId: string,
  bytes: Iterable<number>,
): RawArtifact => ({
  id,
  kind: "binaryBlob",
  profileId,
  payloadKind: "rawBytes",
  bytes: normalizeBytes(bytes),
});

export const bytesFromRawArtifact = (artifact: RawArtifact): Uint8Array => {
  if (artifact.kind === "otpDumpReadOnly") {
    throw new Error(`raw artifact ${artifact.id} is read-only`);
  }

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
    } else if (separator.length === 0) {
      throw new Error(`missing C array comma before ${token}`);
    } else if (separator !== ",") {
      throw new Error(`invalid C array token: ${separator}`);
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

  return `const unsigned char ${name}[${normalized.length}] = {\n${body}\n};\n`;
};

const artifactKindForPayload = (payloadKind: PayloadKind): RawArtifactKind => {
  if (payloadKind === "cArray") {
    return "cArray";
  }

  if (payloadKind === "registerPayload") {
    return "registerPayload";
  }

  return "binaryBlob";
};

const traceRawBytes = (
  layout: RawByteLayout | undefined,
  bytes: readonly number[],
): CodecTrace[] => {
  const ranges = layout?.byteRanges ?? [];

  if (ranges.length === 0) {
    return bytes.map((_, byteOffset) => ({
      path: `bytes.${byteOffset}`,
      byteOffset,
    }));
  }

  return bytes.map((_, byteOffset) => {
    const range = ranges.find(
      (candidate) =>
        byteOffset >= candidate.offset &&
        byteOffset < candidate.offset + candidate.length,
    );

    if (range) {
      return {
        path: `${range.label}.${byteOffset - range.offset}`,
        byteOffset,
      };
    }

    return {
      path: `bytes.${byteOffset}`,
      byteOffset,
    };
  });
};

const rawByteLayoutForDecode = (
  profile: ControllerProfile,
  layoutId: string | undefined,
): RawByteLayout | undefined => {
  if (layoutId) {
    return findPayloadLayout(profile, layoutId);
  }

  if (profile.rawByteLayout) {
    return profile.rawByteLayout;
  }

  return profile.payloadLayouts?.length === 1
    ? profile.payloadLayouts[0]
    : undefined;
};

const encodedByte = (raw: number): EncodedNumber => ({
  raw,
  semantic: raw,
  special: "none",
});

const levelRefByRawCode = (
  profile: ControllerProfile,
  paletteId: string,
  rawCode: number,
): LevelRef => {
  const palette = profile.levelPalettes.find(
    (candidate) => candidate.id === paletteId,
  );
  const level = palette?.levels.find(
    (candidate) => candidate.rawCode === rawCode,
  );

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

const ucLayoutStateCount = (layout: PayloadLayout): number | undefined => {
  if (layout.payloadLength === undefined || layout.payloadLength % 6 !== 0) {
    return undefined;
  }

  return layout.payloadLength / 6;
};

const traceUcStateTableFields = (
  profile: ControllerProfile,
  layout: PayloadLayout,
): CodecTrace[] | undefined => {
  if (
    !profile.storageModels.includes("ucPerTrackStateTable") ||
    !layout.trackId
  ) {
    return undefined;
  }

  const stateCount = ucLayoutStateCount(layout);
  if (stateCount === undefined) {
    return undefined;
  }

  const levelBitRanges = [
    [6, 7],
    [4, 5],
    [2, 3],
    [0, 1],
  ] as const;
  const traces: CodecTrace[] = [];

  for (let state = 0; state < stateCount; state += 1) {
    const offset = state * 6;

    levelBitRanges.forEach((bitRange, level) => {
      traces.push({
        path: `waveform.tracks.0.states.${state}.levelSelection.${level}`,
        byteOffset: offset,
        bitRange,
      });
    });

    for (let frame = 0; frame < 4; frame += 1) {
      traces.push({
        path: `waveform.tracks.0.states.${state}.frames.${frame}`,
        byteOffset: offset + 1 + frame,
      });
    }

    traces.push({
      path: `waveform.tracks.0.states.${state}.repeat`,
      byteOffset: offset + 5,
    });
  }

  return traces;
};

interface SsdSharedTimingShape {
  readonly groupRanges: readonly RawByteRange[];
  readonly trackRanges: readonly RawByteRange[];
  readonly frameRateRange?: RawByteRange;
  readonly phasesPerGroup: number;
  readonly payloadLength: number;
}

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

const ssdSharedTimingShape = (
  profile: ControllerProfile,
  layout: PayloadLayout,
): SsdSharedTimingShape | undefined => {
  if (
    !profile.storageModels.includes("ssdSharedTiming") ||
    layout.trackId ||
    !layout.byteRanges
  ) {
    return undefined;
  }

  const groupRanges = numberedRange(layout.byteRanges, "group");
  const trackRanges = numberedRange(layout.byteRanges, "lut");
  const firstGroupRange = groupRanges[0];

  if (
    !firstGroupRange ||
    groupRanges.length === 0 ||
    trackRanges.length !== profile.trackDefinitions.length ||
    firstGroupRange.length < 2 ||
    groupRanges.some((range) => range.length !== firstGroupRange.length) ||
    trackRanges.some((range) => range.length !== groupRanges.length)
  ) {
    return undefined;
  }

  const frameRateRange = layout.byteRanges.find(
    (range) => range.label === "frameRate",
  );

  return {
    groupRanges,
    trackRanges,
    ...(frameRateRange ? { frameRateRange } : {}),
    phasesPerGroup: firstGroupRange.length - 1,
    payloadLength:
      layout.payloadLength ??
      Math.max(
        ...layout.byteRanges.map((range) => range.offset + range.length),
      ),
  };
};

const traceSsdSharedTimingFields = (
  profile: ControllerProfile,
  layout: PayloadLayout,
): CodecTrace[] | undefined => {
  const shape = ssdSharedTimingShape(profile, layout);

  if (!shape || shape.phasesPerGroup > 4) {
    return undefined;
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
      for (let phase = 0; phase < shape.phasesPerGroup; phase += 1) {
        const bitRange = bitRanges[phase];

        if (!bitRange) {
          continue;
        }

        traces.push({
          path: `waveform.tracks.${trackIndex}.phaseLevels.${
            groupIndex * shape.phasesPerGroup + phase
          }`,
          byteOffset: range.offset + groupIndex,
          bitRange,
        });
      }
    });
  });

  shape.groupRanges.forEach((range, groupIndex) => {
    for (let phase = 0; phase < shape.phasesPerGroup; phase += 1) {
      traces.push({
        path: `waveform.sharedTiming.${groupIndex}.phases.${phase}.frames`,
        byteOffset: range.offset + phase,
      });
    }

    traces.push({
      path: `waveform.sharedTiming.${groupIndex}.repeat`,
      byteOffset: range.offset + shape.phasesPerGroup,
    });
  });

  if (shape.frameRateRange) {
    for (let index = 0; index < shape.frameRateRange.length; index += 1) {
      traces.push({
        path: `waveform.globalFields.frameRate.${index}`,
        byteOffset: shape.frameRateRange.offset + index,
      });
    }
  }

  return traces;
};

const decodeUcStateTableWaveform = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  layout: PayloadLayout,
): WaveformIR | undefined => {
  if (
    !profile.storageModels.includes("ucPerTrackStateTable") ||
    !layout.trackId
  ) {
    return undefined;
  }

  const stateCount = ucLayoutStateCount(layout);
  const track = profile.trackDefinitions.find(
    (candidate) => candidate.id === layout.trackId,
  );

  if (stateCount === undefined || !track) {
    return undefined;
  }

  const states: UcState[] = Array.from({ length: stateCount }, (_, index) => {
    const offset = index * 6;
    const levelByte = artifact.bytes[offset];
    const frame0 = artifact.bytes[offset + 1];
    const frame1 = artifact.bytes[offset + 2];
    const frame2 = artifact.bytes[offset + 3];
    const frame3 = artifact.bytes[offset + 4];
    const repeat = artifact.bytes[offset + 5];

    if (
      levelByte === undefined ||
      frame0 === undefined ||
      frame1 === undefined ||
      frame2 === undefined ||
      frame3 === undefined ||
      repeat === undefined
    ) {
      throw new Error(`payload ${artifact.id} is shorter than ${layout.id}`);
    }

    return {
      index,
      levelSelection: decodeUcLevelSelection(
        profile,
        track.paletteId,
        levelByte,
      ),
      frames: [
        encodedByte(frame0),
        encodedByte(frame1),
        encodedByte(frame2),
        encodedByte(frame3),
      ],
      repeat: encodedByte(repeat),
    };
  });

  return {
    id: `${artifact.id}.waveform`,
    storageModel: "ucPerTrackStateTable",
    tracks: [
      {
        id: track.id,
        rawName: track.rawName,
        role: track.role,
        levelPaletteId: track.paletteId,
        states,
      },
    ],
    levelPalettes: profile.levelPalettes,
    rawBindings: { [track.id]: artifact.id },
  };
};

const decodeSsdPhaseLevels = (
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

const decodeSsdSharedTimingWaveform = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  layout: PayloadLayout,
): WaveformIR | undefined => {
  const shape = ssdSharedTimingShape(profile, layout);

  if (!shape || shape.phasesPerGroup > 4) {
    return undefined;
  }

  const sharedTiming: SsdTimingGroup[] = shape.groupRanges.map(
    (range, index) => ({
      index,
      repeat: encodedByte(
        artifact.bytes[range.offset + shape.phasesPerGroup] ?? 0,
      ),
      phases: Array.from({ length: shape.phasesPerGroup }, (_, phase) => ({
        label: `phase${phase}`,
        frames: encodedByte(artifact.bytes[range.offset + phase] ?? 0),
      })),
    }),
  );
  const tracks: WaveformTrack[] = profile.trackDefinitions.map(
    (track, index) => {
      const range = shape.trackRanges[index];

      if (!range) {
        throw new Error(`layout ${layout.id} lacks range for ${track.id}`);
      }

      return {
        id: track.id,
        rawName: track.rawName,
        role: track.role,
        levelPaletteId: track.paletteId,
        phaseLevels: shape.groupRanges.flatMap((_, groupIndex) =>
          decodeSsdPhaseLevels(
            profile,
            track.paletteId,
            artifact.bytes[range.offset + groupIndex] ?? 0,
            shape.phasesPerGroup,
          ),
        ),
      };
    },
  );
  const rawBindings = Object.fromEntries(
    profile.trackDefinitions.map((track) => [track.id, artifact.id]),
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
    rawBindings,
  };
};

const decodeWaveform = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): WaveformIR | undefined => {
  const layout = artifact.layoutId
    ? findPayloadLayout(profile, artifact.layoutId)
    : undefined;

  if (!layout) {
    return undefined;
  }

  return (
    decodeUcStateTableWaveform(artifact, profile, layout) ??
    decodeSsdSharedTimingWaveform(artifact, profile, layout)
  );
};

export const decodeRawPayload = (
  id: string,
  profile: ControllerProfile,
  bytes: Iterable<number>,
  payloadKind: PayloadKind = "registerPayload",
  layoutId?: string,
): CodecDecodeResult => {
  const normalized = normalizeBytes(bytes);
  const layout = rawByteLayoutForDecode(profile, layoutId);
  const payloadLayout = layoutId
    ? findPayloadLayout(profile, layoutId)
    : undefined;
  const rawArtifact: RawArtifact = {
    id,
    kind: artifactKindForPayload(payloadKind),
    profileId: profile.id,
    ...(layoutId ? { layoutId } : {}),
    payloadKind,
    bytes: normalized,
    ...(layout?.byteRanges ? { byteRanges: layout.byteRanges } : {}),
  };
  const diagnostics = [
    ...validateControllerProfile(profile),
    ...validateRawArtifactWithProfile(rawArtifact, profile),
  ];
  const hasErrors = diagnostics.some(
    (diagnostic) => diagnostic.severity === "error",
  );
  const waveform = hasErrors ? undefined : decodeWaveform(rawArtifact, profile);
  const traces =
    payloadLayout && waveform
      ? (traceUcStateTableFields(profile, payloadLayout) ??
        traceSsdSharedTimingFields(profile, payloadLayout) ??
        traceRawBytes(layout, normalized))
      : traceRawBytes(layout, normalized);

  return {
    ...(waveform ? { waveform } : {}),
    rawArtifact,
    traces,
    diagnostics,
  };
};

export const encodeRawPayload = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): Uint8Array => {
  assertNoErrors(validateControllerProfile(profile));
  assertNoErrors(validateRawArtifactWithProfile(artifact, profile));

  return bytesFromRawArtifact(artifact);
};

const packUcLevelSelection = (levels: readonly LevelRef[]): number => {
  if (levels.length !== 4) {
    throw new Error(`UC state levelSelection must contain 4 levels`);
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

const codegenRawByte = (value: EncodedNumber, path: string): number => {
  if (value.special !== "none") {
    throw new Error(
      `${path} special ${value.special} is not codegen-ready for raw byte output`,
    );
  }

  return value.raw;
};

const encodeUcStateTablePayload = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layout: PayloadLayout,
): RawArtifact => {
  if (waveform.storageModel !== "ucPerTrackStateTable" || !layout.trackId) {
    throw new Error(
      `layout ${layout.id} cannot encode ${waveform.storageModel}`,
    );
  }

  const track = waveform.tracks.find(
    (candidate) => candidate.id === layout.trackId,
  );
  const stateCount = ucLayoutStateCount(layout);

  if (!track?.states || stateCount === undefined) {
    throw new Error(`waveform lacks state table for ${layout.trackId}`);
  }

  if (track.states.length !== stateCount) {
    throw new Error(
      `track ${track.id} has ${track.states.length} states, expected ${stateCount}`,
    );
  }

  const bytes: number[] = [];

  track.states.forEach((state, index) => {
    if (state.index !== index) {
      throw new Error(`state index ${state.index} does not match ${index}`);
    }

    if (state.frames.length !== 4) {
      throw new Error(`UC state ${index} must contain 4 frame fields`);
    }

    if ((state.flags?.length ?? 0) > 0) {
      throw new Error(
        `tracks.${track.id}.states.${index}.flags are not codegen-ready for raw byte output`,
      );
    }

    bytes.push(
      packUcLevelSelection(state.levelSelection),
      ...state.frames.map((frame, frameIndex) =>
        codegenRawByte(
          frame,
          `tracks.${track.id}.states.${index}.frames.${frameIndex}`,
        ),
      ),
      codegenRawByte(state.repeat, `tracks.${track.id}.states.${index}.repeat`),
    );
  });

  const rawArtifact: RawArtifact = {
    id,
    kind: artifactKindForPayload(layout.payloadKind),
    profileId: profile.id,
    layoutId: layout.id,
    payloadKind: layout.payloadKind,
    bytes: normalizeBytes(bytes),
    ...(layout.byteRanges ? { byteRanges: layout.byteRanges } : {}),
  };

  assertNoErrors(validateRawArtifactWithProfile(rawArtifact, profile));

  return rawArtifact;
};

const packSsdPhaseLevels = (
  levels: readonly LevelRef[],
  trackId: string,
  groupIndex: number,
): number => {
  if (levels.length === 0 || levels.length > 4) {
    throw new Error(
      `track ${trackId} group ${groupIndex} must contain 1..4 phase levels`,
    );
  }

  return levels.reduce((packed, level, index) => {
    if (
      !Number.isInteger(level.rawCode) ||
      level.rawCode < 0 ||
      level.rawCode > 3
    ) {
      throw new Error(`SSD level raw code must fit 2 bits: ${level.rawCode}`);
    }

    return packed | (level.rawCode << (6 - index * 2));
  }, 0);
};

const globalByteArray = (
  fields: Readonly<Record<string, unknown>> | undefined,
  key: string,
  length: number,
): number[] => {
  const value = fields?.[key];

  if (value === undefined) {
    return Array(length).fill(0);
  }

  if (!Array.isArray(value) || value.length !== length) {
    throw new Error(`globalFields.${key} must contain ${length} bytes`);
  }

  return normalizeBytes(value.map((byte) => Number(byte)));
};

const encodeSsdSharedTimingPayload = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layout: PayloadLayout,
): RawArtifact => {
  if (waveform.storageModel !== "ssdSharedTiming") {
    throw new Error(
      `layout ${layout.id} cannot encode ${waveform.storageModel}`,
    );
  }

  const shape = ssdSharedTimingShape(profile, layout);

  if (!shape || shape.phasesPerGroup > 4) {
    throw new Error(`layout ${layout.id} is not an SSD shared timing layout`);
  }

  if (
    !waveform.sharedTiming ||
    waveform.sharedTiming.length !== shape.groupRanges.length
  ) {
    throw new Error(
      `waveform sharedTiming must contain ${shape.groupRanges.length} groups`,
    );
  }

  const bytes = Array(shape.payloadLength).fill(0);

  profile.trackDefinitions.forEach((definition, trackIndex) => {
    const track = waveform.tracks.find(
      (candidate) => candidate.id === definition.id,
    );
    const range = shape.trackRanges[trackIndex];

    if (!track?.phaseLevels || !range) {
      throw new Error(`waveform lacks phase levels for ${definition.id}`);
    }

    const expectedLevels = shape.groupRanges.length * shape.phasesPerGroup;
    if (track.phaseLevels.length !== expectedLevels) {
      throw new Error(
        `track ${track.id} has ${track.phaseLevels.length} phase levels, expected ${expectedLevels}`,
      );
    }

    shape.groupRanges.forEach((_, groupIndex) => {
      const offset = groupIndex * shape.phasesPerGroup;
      bytes[range.offset + groupIndex] = packSsdPhaseLevels(
        track.phaseLevels?.slice(offset, offset + shape.phasesPerGroup) ?? [],
        track.id,
        groupIndex,
      );
    });
  });

  waveform.sharedTiming.forEach((group, groupIndex) => {
    const range = shape.groupRanges[groupIndex];

    if (!range) {
      throw new Error(`layout ${layout.id} lacks timing group ${groupIndex}`);
    }

    if (group.index !== groupIndex) {
      throw new Error(
        `timing group index ${group.index} does not match ${groupIndex}`,
      );
    }

    if (group.phases.length !== shape.phasesPerGroup) {
      throw new Error(
        `timing group ${groupIndex} has ${group.phases.length} phases, expected ${shape.phasesPerGroup}`,
      );
    }

    group.phases.forEach((phase, phaseIndex) => {
      bytes[range.offset + phaseIndex] = codegenRawByte(
        phase.frames,
        `sharedTiming.${groupIndex}.phases.${phaseIndex}.frames`,
      );
    });
    bytes[range.offset + shape.phasesPerGroup] = codegenRawByte(
      group.repeat,
      `sharedTiming.${groupIndex}.repeat`,
    );
  });

  if (shape.frameRateRange) {
    const frameRateRange = shape.frameRateRange;

    globalByteArray(
      waveform.globalFields,
      "frameRate",
      frameRateRange.length,
    ).forEach((byte, index) => {
      bytes[frameRateRange.offset + index] = byte;
    });
  }

  const rawArtifact: RawArtifact = {
    id,
    kind: artifactKindForPayload(layout.payloadKind),
    profileId: profile.id,
    layoutId: layout.id,
    payloadKind: layout.payloadKind,
    bytes: normalizeBytes(bytes),
    ...(layout.byteRanges ? { byteRanges: layout.byteRanges } : {}),
  };

  assertNoErrors(validateRawArtifactWithProfile(rawArtifact, profile));

  return rawArtifact;
};

export const encodeWaveformPayload = (
  id: string,
  waveform: WaveformIR,
  profile: ControllerProfile,
  layoutId: string,
): RawArtifact => {
  assertNoErrors(validateControllerProfile(profile));

  const layout = findPayloadLayout(profile, layoutId);

  if (!layout) {
    throw new Error(
      `profile ${profile.id} does not define payload layout ${layoutId}`,
    );
  }

  assertNoErrors(validateWaveformWithProfile(waveform, profile));

  if (waveform.storageModel === "ucPerTrackStateTable") {
    return encodeUcStateTablePayload(id, waveform, profile, layout);
  }

  return encodeSsdSharedTimingPayload(id, waveform, profile, layout);
};
