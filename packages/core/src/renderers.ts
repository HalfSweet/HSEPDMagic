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
  PayloadKind,
  RawArtifact,
  SelectorContext,
  StorageModel,
  TrackBinding,
  TrackRole,
  ValidationDiagnostic,
  WaveformIR,
} from "./schema.js";

export interface TimelineEntry {
  readonly path: string;
  readonly phaseIndex: number;
  readonly stateIndex?: number;
  readonly groupIndex?: number;
  readonly level: LevelRef;
  readonly frames: EncodedNumber;
  readonly repeat: EncodedNumber;
}

export interface TimelineTrack {
  readonly id: string;
  readonly rawName: string;
  readonly role: TrackRole;
  readonly entries: readonly TimelineEntry[];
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
  readonly payloadKind: PayloadKind;
  readonly waveformRoundTrip: boolean;
  readonly originalLength: number;
  readonly encodedLength: number;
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
  readonly kind: SelectorContext["kind"];
  readonly bitOrder: readonly string[];
  readonly classes: readonly SelectorClassBindingView[];
  readonly transitionMatrix?: SelectorTransitionMatrix;
}

const hasErrors = (diagnostics: readonly ValidationDiagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const errorDiagnostic = (message: string): ValidationDiagnostic => ({
  severity: "error" satisfies DiagnosticSeverity,
  code: "roundTrip.failed",
  message,
});

const roundTripDifferenceDiagnostic = (
  differences: readonly ByteDifference[],
): ValidationDiagnostic => {
  const firstDifference = differences[0];

  return {
    severity: "error" satisfies DiagnosticSeverity,
    code: "roundTrip.byteMismatch",
    message: `round-trip changed ${differences.length} byte${
      differences.length === 1 ? "" : "s"
    }`,
    ...(firstDifference ? { path: `bytes.${firstDifference.byteOffset}` } : {}),
  };
};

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
  binding: TrackBinding | undefined,
):
  | Pick<
      SelectorClassBindingView,
      "trackId" | "rawTrackName" | "aliasOf" | "condition"
    >
  | undefined =>
  binding
    ? {
        trackId: binding.trackId,
        rawTrackName: binding.rawTrackName,
        ...(binding.aliasOf ? { aliasOf: binding.aliasOf } : {}),
        ...(binding.condition ? { condition: binding.condition } : {}),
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

const transitionCellFromClass = (
  classView: SelectorClassBindingView,
  rowInputId: string,
  columnInputId: string,
): SelectorTransitionCell | undefined => {
  const rowValue = classView.inputValues[rowInputId];
  const columnValue = classView.inputValues[columnInputId];

  if (rowValue === undefined || columnValue === undefined) {
    return undefined;
  }

  return {
    rowValue,
    columnValue,
    classId: classView.classId,
    displayLabel: classView.displayLabel,
    ...(classView.trackId ? { trackId: classView.trackId } : {}),
    ...(classView.rawTrackName ? { rawTrackName: classView.rawTrackName } : {}),
    ...(classView.aliasOf ? { aliasOf: classView.aliasOf } : {}),
  };
};

const renderOldNewTransitionMatrix = (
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
        const cell = classes
          .map((classView) =>
            transitionCellFromClass(classView, rowInputId, columnInputId),
          )
          .find(
            (candidate) =>
              candidate?.rowValue === rowValue &&
              candidate.columnValue === columnValue,
          );

        return cell ? [cell] : [];
      }),
    ),
  };
};

export const renderSelectorContextView = (
  context: SelectorContext,
): SelectorContextView => {
  const bindingsByClassId = new Map(
    context.trackBindings.map((binding) => [binding.classId, binding]),
  );
  const classes = context.classes.map((selectorClass) => {
    const binding = bindingFields(bindingsByClassId.get(selectorClass.id));

    return {
      classId: selectorClass.id,
      displayLabel: selectorClass.displayLabel,
      ...(selectorClass.semanticTag
        ? { semanticTag: selectorClass.semanticTag }
        : {}),
      effectiveBits: selectorClass.effectiveBits,
      inputValues: inputValuesForClass(context, selectorClass.effectiveBits),
      ...(binding ?? {}),
    };
  });
  const transitionMatrix = renderOldNewTransitionMatrix(context, classes);

  return {
    id: context.id,
    kind: context.kind,
    bitOrder: context.bitOrder,
    classes,
    ...(transitionMatrix ? { transitionMatrix } : {}),
  };
};

const renderUcTimelineTrack = (
  track: WaveformIR["tracks"][number],
): TimelineTrack => ({
  id: track.id,
  rawName: track.rawName,
  role: track.role,
  entries: (track.states ?? []).flatMap((state) =>
    state.levelSelection.flatMap((level, phaseIndex) => {
      const frames = state.frames[phaseIndex];

      return frames
        ? [
            {
              path: `tracks.${track.id}.states.${state.index}.phases.${phaseIndex}`,
              stateIndex: state.index,
              phaseIndex,
              level,
              frames,
              repeat: state.repeat,
            },
          ]
        : [];
    }),
  ),
});

const renderSsdTimelineTrack = (
  track: WaveformIR["tracks"][number],
  waveform: WaveformIR,
): TimelineTrack => ({
  id: track.id,
  rawName: track.rawName,
  role: track.role,
  entries: (waveform.sharedTiming ?? []).flatMap((group, groupPosition) =>
    group.phases.flatMap((phase, phaseIndex) => {
      const level =
        track.phaseLevels?.[groupPosition * group.phases.length + phaseIndex];

      return level
        ? [
            {
              path: `tracks.${track.id}.sharedTiming.${group.index}.phases.${phaseIndex}`,
              groupIndex: group.index,
              phaseIndex,
              level,
              frames: phase.frames,
              repeat: group.repeat,
            },
          ]
        : [];
    }),
  ),
});

export const renderWaveformTimeline = (
  waveform: WaveformIR,
): WaveformTimeline => ({
  waveformId: waveform.id,
  storageModel: waveform.storageModel,
  tracks:
    waveform.storageModel === "ucPerTrackStateTable"
      ? waveform.tracks.map(renderUcTimelineTrack)
      : waveform.tracks.map((track) => renderSsdTimelineTrack(track, waveform)),
});

export const inspectRawArtifactRoundTrip = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): RawArtifactRoundTripInspection => {
  const decoded = decodeRawPayload(
    artifact.id,
    profile,
    artifact.bytes,
    artifact.payloadKind,
    artifact.layoutId,
  );
  const original = decoded.rawArtifact.bytes;
  const base = {
    id: artifact.id,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    payloadKind: artifact.payloadKind,
    originalLength: original.length,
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
          ).bytes
        : [...encodeRawPayload(decoded.rawArtifact, profile)];
    const differences = diffBytes(original, encoded, decoded.traces);

    return {
      ...base,
      waveformRoundTrip: Boolean(decoded.waveform && artifact.layoutId),
      encodedLength: encoded.length,
      differences,
      diagnostics:
        differences.length > 0
          ? [...decoded.diagnostics, roundTripDifferenceDiagnostic(differences)]
          : decoded.diagnostics,
    };
  } catch (caught) {
    return {
      ...base,
      waveformRoundTrip: Boolean(decoded.waveform && artifact.layoutId),
      encodedLength: 0,
      differences: [],
      diagnostics: [
        ...decoded.diagnostics,
        errorDiagnostic(
          caught instanceof Error ? caught.message : "round trip failed",
        ),
      ],
    };
  }
};
