import {
  decodeRawPayload,
  encodeRawPayload,
  encodeWaveformPayload,
} from "./codecs.js";
import type {
  CodecTrace,
  ControllerProfile,
  DiagnosticSeverity,
  EncodedNumber,
  LevelRef,
  RawArtifact,
  SelectorContext,
  StorageModel,
  TrackBinding,
  TrackRole,
  ValidationDiagnostic,
  WaveformIR,
} from "./schema.js";

export interface TimelinePhase {
  readonly path: string;
  readonly phaseIndex: number;
  readonly level: LevelRef;
  readonly frames: EncodedNumber;
  readonly offsetFrames: number;
  readonly status: "active" | "skip";
}

export interface TimelineBlock {
  readonly path: string;
  readonly index: number;
  readonly startFrame: number;
  readonly cycleFrames: number;
  readonly repeatCount: number;
  readonly totalFrames: number;
  readonly status: "active" | "stop";
  readonly phases: readonly TimelinePhase[];
}

export interface TimelineTrack {
  readonly id: string;
  readonly rawName: string;
  readonly role: TrackRole;
  readonly totalFrames: number;
  readonly blocks: readonly TimelineBlock[];
}

export interface WaveformTimeline {
  readonly waveformId: string;
  readonly storageModel: StorageModel;
  readonly tracks: readonly TimelineTrack[];
}

export interface ByteDifference {
  readonly byteOffset: number;
  readonly before?: number;
  readonly after?: number;
  readonly traces: readonly CodecTrace[];
}

export interface RawArtifactRoundTripInspection {
  readonly id: string;
  readonly layoutId?: string;
  readonly format: RawArtifact["format"];
  readonly commandByte?: number;
  readonly waveformRoundTrip: boolean;
  readonly originalLength: number;
  readonly encodedLength: number;
  readonly bytes: readonly number[];
  readonly traces: readonly CodecTrace[];
  readonly differences: readonly ByteDifference[];
  readonly diagnostics: readonly ValidationDiagnostic[];
}

export interface SelectorClassBindingView {
  readonly classId: string;
  readonly displayLabel: string;
  readonly semanticTag?: string;
  readonly effectiveBits: readonly (0 | 1)[];
  readonly inputValues: Readonly<Record<string, 0 | 1>>;
  readonly trackId?: string;
  readonly rawTrackName?: string;
  readonly aliasOf?: string;
  readonly condition?: string;
}

export interface SelectorTransitionCell {
  readonly rowValue: 0 | 1;
  readonly columnValue: 0 | 1;
  readonly classId: string;
  readonly displayLabel: string;
  readonly trackId?: string;
  readonly rawTrackName?: string;
  readonly aliasOf?: string;
}

export interface SelectorTransitionMatrix {
  readonly rowInputId: string;
  readonly columnInputId: string;
  readonly rows: readonly (readonly SelectorTransitionCell[])[];
}

export interface SelectorContextView {
  readonly id: string;
  readonly displayName: string;
  readonly kind: SelectorContext["kind"];
  readonly bitOrder: readonly string[];
  readonly classes: readonly SelectorClassBindingView[];
  readonly transitionMatrix?: SelectorTransitionMatrix;
}

const hasErrors = (diagnostics: readonly ValidationDiagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const roundTripError = (message: string): ValidationDiagnostic => ({
  severity: "error" satisfies DiagnosticSeverity,
  code: "roundTrip.failed",
  message,
});

const tracesAtOffset = (
  traces: readonly CodecTrace[],
  byteOffset: number,
): readonly CodecTrace[] =>
  traces.filter((trace) => trace.byteOffset === byteOffset);

const diffBytes = (
  before: readonly number[],
  after: readonly number[],
  traces: readonly CodecTrace[],
): readonly ByteDifference[] => {
  const differences: ByteDifference[] = [];
  const length = Math.max(before.length, after.length);
  for (let byteOffset = 0; byteOffset < length; byteOffset += 1) {
    const beforeByte = before[byteOffset];
    const afterByte = after[byteOffset];
    if (beforeByte === afterByte) {
      continue;
    }
    differences.push({
      byteOffset,
      ...(beforeByte !== undefined ? { before: beforeByte } : {}),
      ...(afterByte !== undefined ? { after: afterByte } : {}),
      traces: tracesAtOffset(traces, byteOffset),
    });
  }
  return differences;
};

const bindingFields = (
  bindingValue: TrackBinding | undefined,
):
  | Pick<
      SelectorClassBindingView,
      "trackId" | "rawTrackName" | "aliasOf" | "condition"
    >
  | undefined =>
  bindingValue
    ? {
        trackId: bindingValue.trackId,
        rawTrackName: bindingValue.rawTrackName,
        ...(bindingValue.aliasOf ? { aliasOf: bindingValue.aliasOf } : {}),
        ...(bindingValue.condition
          ? { condition: bindingValue.condition }
          : {}),
      }
    : undefined;

const inputValuesForClass = (
  context: SelectorContext,
  effectiveBits: readonly (0 | 1)[],
): Readonly<Record<string, 0 | 1>> =>
  Object.fromEntries(
    context.bitOrder.flatMap((inputId, index) => {
      const bit = effectiveBits[index];
      return bit === undefined ? [] : [[inputId, bit]];
    }),
  );

const renderTransitionMatrix = (
  context: SelectorContext,
  classes: readonly SelectorClassBindingView[],
): SelectorTransitionMatrix | undefined => {
  if (context.kind !== "oldNewTransition") {
    return undefined;
  }
  const rowInputId = context.inputs.find(
    (input) => input.logicalRole === "old",
  )?.id;
  const columnInputId = context.inputs.find(
    (input) => input.logicalRole === "new",
  )?.id;
  if (!rowInputId || !columnInputId) {
    return undefined;
  }
  return {
    rowInputId,
    columnInputId,
    rows: ([0, 1] as const).map((rowValue) =>
      ([0, 1] as const).flatMap((columnValue) => {
        const entry = classes.find(
          (candidate) =>
            candidate.inputValues[rowInputId] === rowValue &&
            candidate.inputValues[columnInputId] === columnValue,
        );
        return entry
          ? [
              {
                rowValue,
                columnValue,
                classId: entry.classId,
                displayLabel: entry.displayLabel,
                ...(entry.trackId ? { trackId: entry.trackId } : {}),
                ...(entry.rawTrackName
                  ? { rawTrackName: entry.rawTrackName }
                  : {}),
                ...(entry.aliasOf ? { aliasOf: entry.aliasOf } : {}),
              },
            ]
          : [];
      }),
    ),
  };
};

export const renderSelectorContextView = (
  context: SelectorContext,
): SelectorContextView => {
  const bindings = new Map(
    context.trackBindings.map((entry) => [entry.classId, entry]),
  );
  const classes = context.classes.map((selectorClass) => ({
    classId: selectorClass.id,
    displayLabel: selectorClass.displayLabel,
    ...(selectorClass.semanticTag
      ? { semanticTag: selectorClass.semanticTag }
      : {}),
    effectiveBits: selectorClass.effectiveBits,
    inputValues: inputValuesForClass(context, selectorClass.effectiveBits),
    ...(bindingFields(bindings.get(selectorClass.id)) ?? {}),
  }));
  const transitionMatrix = renderTransitionMatrix(context, classes);
  return {
    id: context.id,
    displayName: context.displayName,
    kind: context.kind,
    bitOrder: context.bitOrder,
    classes,
    ...(transitionMatrix ? { transitionMatrix } : {}),
  };
};

const renderSsdTrack = (
  track: WaveformIR["tracks"][number],
  waveform: WaveformIR,
): TimelineTrack => {
  let startFrame = 0;
  const blocks = (waveform.sharedTiming ?? []).map((group, groupPosition) => {
    let offsetFrames = 0;
    const phases = group.phases.flatMap((phase, phaseIndex) => {
      const level =
        track.phaseLevels?.[groupPosition * group.phases.length + phaseIndex];
      if (!level) {
        return [];
      }
      const entry: TimelinePhase = {
        path: `tracks.${track.id}.groups.${group.index}.phases.${phaseIndex}`,
        phaseIndex,
        level,
        frames: phase.frames,
        offsetFrames,
        status: phase.frames.special === "skip" ? "skip" : "active",
      };
      offsetFrames += phase.frames.semantic;
      return [entry];
    });
    const cycleFrames = offsetFrames;
    const repeatCount = group.repeat.semantic;
    const totalFrames = cycleFrames * repeatCount;
    const block: TimelineBlock = {
      path: `tracks.${track.id}.groups.${group.index}`,
      index: group.index,
      startFrame,
      cycleFrames,
      repeatCount,
      totalFrames,
      status: "active",
      phases,
    };
    startFrame += totalFrames;
    return block;
  });
  return {
    id: track.id,
    rawName: track.rawName,
    role: track.role,
    totalFrames: startFrame,
    blocks,
  };
};

const renderUcTrack = (
  track: WaveformIR["tracks"][number],
  stopWhenAllFramesZero: boolean,
): TimelineTrack => {
  let startFrame = 0;
  const blocks: TimelineBlock[] = [];
  for (const state of track.states ?? []) {
    const allFramesZero = state.frames.every((frame) => frame.semantic === 0);
    const isStop =
      state.repeat.special === "stop" ||
      (stopWhenAllFramesZero && allFramesZero);
    let offsetFrames = 0;
    const phases = state.levelSelection.flatMap((level, phaseIndex) => {
      const frames = state.frames[phaseIndex];
      if (!frames) {
        return [];
      }
      const entry: TimelinePhase = {
        path: `tracks.${track.id}.states.${state.index}.phases.${phaseIndex}`,
        phaseIndex,
        level,
        frames,
        offsetFrames,
        status: frames.semantic === 0 ? "skip" : "active",
      };
      offsetFrames += frames.semantic;
      return [entry];
    });
    const cycleFrames = offsetFrames;
    const repeatCount = isStop ? 0 : state.repeat.semantic;
    const totalFrames = cycleFrames * repeatCount;
    blocks.push({
      path: `tracks.${track.id}.states.${state.index}`,
      index: state.index,
      startFrame,
      cycleFrames,
      repeatCount,
      totalFrames,
      status: isStop ? "stop" : "active",
      phases,
    });
    if (isStop) {
      break;
    }
    startFrame += totalFrames;
  }
  return {
    id: track.id,
    rawName: track.rawName,
    role: track.role,
    totalFrames: startFrame,
    blocks,
  };
};

export const renderWaveformTimeline = (
  waveform: WaveformIR,
  profile?: ControllerProfile,
): WaveformTimeline => ({
  waveformId: waveform.id,
  storageModel: waveform.storageModel,
  tracks:
    waveform.storageModel === "ssdSharedTiming"
      ? waveform.tracks.map((track) => renderSsdTrack(track, waveform))
      : waveform.tracks.map((track) =>
          renderUcTrack(
            track,
            profile?.timingEncoding.stopWhenAllFramesZero ?? true,
          ),
        ),
});

export const inspectRawArtifactRoundTrip = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): RawArtifactRoundTripInspection => {
  const decoded = decodeRawPayload(artifact.id, profile, artifact.bytes, {
    format: artifact.format,
    controllerModeId: artifact.controllerModeId,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    ...(artifact.commandByte !== undefined
      ? { commandByte: artifact.commandByte }
      : {}),
    ...(artifact.provenance ? { provenance: artifact.provenance } : {}),
  });
  const original = decoded.rawArtifact.bytes;
  const base = {
    id: artifact.id,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    format: artifact.format,
    ...(artifact.commandByte !== undefined
      ? { commandByte: artifact.commandByte }
      : {}),
    originalLength: original.length,
    bytes: original,
    traces: decoded.traces,
  };
  if (hasErrors(decoded.diagnostics)) {
    return {
      ...base,
      waveformRoundTrip: false,
      encodedLength: 0,
      differences: [],
      diagnostics: decoded.diagnostics,
    };
  }
  try {
    const encoded =
      decoded.waveform && artifact.layoutId
        ? encodeWaveformPayload(
            artifact.id,
            decoded.waveform,
            profile,
            artifact.layoutId,
            {
              controllerModeId: artifact.controllerModeId,
              baseArtifact: decoded.rawArtifact,
            },
          ).bytes
        : [...encodeRawPayload(decoded.rawArtifact, profile)];
    const differences = diffBytes(original, encoded, decoded.traces);
    return {
      ...base,
      waveformRoundTrip: Boolean(decoded.waveform && artifact.layoutId),
      encodedLength: encoded.length,
      differences,
      diagnostics:
        differences.length === 0
          ? decoded.diagnostics
          : [
              ...decoded.diagnostics,
              {
                severity: "error" as const,
                code: "roundTrip.byteMismatch",
                message: `round-trip changed ${differences.length} bytes`,
                path: `bytes.${differences[0]?.byteOffset ?? 0}`,
              },
            ],
    };
  } catch (caught) {
    return {
      ...base,
      waveformRoundTrip: Boolean(decoded.waveform && artifact.layoutId),
      encodedLength: 0,
      differences: [],
      diagnostics: [
        ...decoded.diagnostics,
        roundTripError(
          caught instanceof Error ? caught.message : "round trip failed",
        ),
      ],
    };
  }
};
