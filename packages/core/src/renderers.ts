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
  StorageModel,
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

const hasErrors = (diagnostics: readonly ValidationDiagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const errorDiagnostic = (message: string): ValidationDiagnostic => ({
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

    return {
      ...base,
      waveformRoundTrip: Boolean(decoded.waveform && artifact.layoutId),
      encodedLength: encoded.length,
      differences: diffBytes(original, encoded, decoded.traces),
      diagnostics: decoded.diagnostics,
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
