"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  Play,
  RefreshCcw,
  Table2,
  Upload,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

export interface CompileLayoutOption {
  readonly id: string;
  readonly displayName: string;
  readonly commandByte?: number;
  readonly payloadLength?: number;
}

export interface CompileProfileOption {
  readonly id: string;
  readonly vendor: string;
  readonly family: string;
  readonly selectorContextId?: string;
  readonly layouts: readonly CompileLayoutOption[];
}

interface CompileArtifactExport {
  readonly id: string;
  readonly profileId: string;
  readonly layoutId?: string;
  readonly payloadKind: string;
  readonly commandByte?: number;
  readonly bytes: readonly number[];
  readonly cIdentifier: string;
  readonly cArray: string;
}

type CompileProjectDocument = Record<string, unknown>;

interface LoadedPayloadFile {
  readonly content: string;
  readonly profileId?: string;
  readonly layoutId?: string;
}

interface CompileDiagnostic {
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

interface CompileTrace {
  readonly path: string;
  readonly byteOffset: number;
  readonly bitRange?: readonly [number, number];
}

interface CompileByteDifference {
  readonly byteOffset: number;
  readonly before?: number;
  readonly after?: number;
  readonly traces: readonly CompileTrace[];
}

interface CompileRoundTrip {
  readonly waveformRoundTrip: boolean;
  readonly originalLength: number;
  readonly encodedLength: number;
  readonly differences: readonly CompileByteDifference[];
}

interface CompileImportReport {
  readonly id: string;
  readonly layoutId?: string;
  readonly traces: readonly CompileTrace[];
  readonly roundTrip: CompileRoundTrip;
}

interface CompileLevelRef {
  readonly rawCode: number;
  readonly displayName: string;
  readonly kind: string;
}

interface CompileEncodedNumber {
  readonly raw: number;
  readonly semantic?: number;
  readonly special: string;
}

interface CompileTimelineEntry {
  readonly path: string;
  readonly phaseIndex: number;
  readonly stateIndex?: number;
  readonly groupIndex?: number;
  readonly level: CompileLevelRef;
  readonly frames: CompileEncodedNumber;
  readonly repeat: CompileEncodedNumber;
}

interface CompileTimelineTrack {
  readonly id: string;
  readonly rawName: string;
  readonly role: string;
  readonly entries: readonly CompileTimelineEntry[];
}

interface CompileTimelineReport {
  readonly waveformSetId: string;
  readonly waveformId: string;
  readonly storageModel: string;
  readonly tracks: readonly CompileTimelineTrack[];
}

interface CompileSelectorClass {
  readonly classId: string;
  readonly displayLabel: string;
  readonly semanticTag?: string;
  readonly effectiveBits: readonly number[];
  readonly inputValues: Readonly<Record<string, number>>;
  readonly trackId?: string;
  readonly rawTrackName?: string;
  readonly aliasOf?: string;
}

interface CompileSelectorCell {
  readonly rowValue: number;
  readonly columnValue: number;
  readonly classId: string;
  readonly displayLabel: string;
  readonly trackId?: string;
  readonly rawTrackName?: string;
}

interface CompileSelectorMatrix {
  readonly rowInputId: string;
  readonly columnInputId: string;
  readonly rows: readonly (readonly CompileSelectorCell[])[];
}

interface CompileSelectorView {
  readonly id: string;
  readonly kind: string;
  readonly bitOrder: readonly string[];
  readonly classes: readonly CompileSelectorClass[];
  readonly transitionMatrix?: CompileSelectorMatrix;
}

interface CompileWorkspaceProps {
  readonly profiles: readonly CompileProfileOption[];
}

const byteLiteral = (byte: number): string =>
  `0x${byte.toString(16).padStart(2, "0")}`;

const cArrayFromBytes = (
  name: string,
  bytes: readonly number[],
  columns = 12,
): string => {
  const rows: string[] = [];

  for (let offset = 0; offset < bytes.length; offset += columns) {
    rows.push(
      bytes
        .slice(offset, offset + columns)
        .map(byteLiteral)
        .join(", "),
    );
  }

  return `const unsigned char ${name}[${bytes.length}] = {\n${rows
    .map((row) => `  ${row}`)
    .join(",\n")}\n};`;
};

const sampleBytes = (
  profileId: string,
  layout: CompileLayoutOption | undefined,
): readonly number[] => {
  const length = layout?.payloadLength ?? 0;

  if (profileId === "uc8179" && length % 6 === 0) {
    return Array.from({ length: length / 6 }, (_, state) => [
      0b00011011,
      (state + 1) & 0xff,
      (state + 2) & 0xff,
      (state + 3) & 0xff,
      (state + 4) & 0xff,
      (state + 5) & 0xff,
    ]).flat();
  }

  if (profileId === "ssd1677" && length === 105) {
    const bytes = Array(105).fill(0) as number[];

    for (let lut = 0; lut < 5; lut += 1) {
      for (let group = 0; group < 10; group += 1) {
        bytes[lut * 10 + group] = 0b00011011;
      }
    }
    for (let group = 0; group < 10; group += 1) {
      const offset = 50 + group * 5;
      bytes[offset] = group + 1;
      bytes[offset + 1] = group + 2;
      bytes[offset + 2] = group + 3;
      bytes[offset + 3] = group + 4;
      bytes[offset + 4] = group + 5;
    }
    for (let index = 0; index < 5; index += 1) {
      bytes[100 + index] = index + 1;
    }

    return bytes;
  }

  return Array(length).fill(0) as number[];
};

const samplePayload = (
  profile: CompileProfileOption,
  layout: CompileLayoutOption | undefined,
): string => cArrayFromBytes("input_lut", sampleBytes(profile.id, layout), 12);

const formatJson = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

const downloadBlob = (filename: string, blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

const downloadText = (filename: string, content: string, type: string) => {
  if (content.length === 0) {
    return;
  }

  downloadBlob(filename, new Blob([content], { type }));
};

const downloadBytes = (filename: string, bytes: readonly number[]) => {
  if (bytes.length === 0) {
    return;
  }

  const data = Uint8Array.from(bytes);

  downloadBlob(
    filename,
    new Blob(
      [data.buffer.slice(data.byteOffset, data.byteOffset + data.length)],
      {
        type: "application/octet-stream",
      },
    ),
  );
};

const artifactJson = (artifact: CompileArtifactExport): string =>
  formatJson({
    id: artifact.id,
    profileId: artifact.profileId,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    payloadKind: artifact.payloadKind,
    ...(artifact.commandByte !== undefined
      ? { commandByte: artifact.commandByte }
      : {}),
    bytes: artifact.bytes,
  });

const artifactCHeader = (artifact: CompileArtifactExport): string => {
  const lines = [
    `/* ${artifact.profileId}${artifact.layoutId ? ` ${artifact.layoutId}` : ""} */`,
    ...(artifact.commandByte !== undefined
      ? [
          `#define ${artifact.cIdentifier.toUpperCase()}_COMMAND ${byteLiteral(
            artifact.commandByte,
          )}`,
          "",
        ]
      : []),
    artifact.cArray,
  ];

  return `${lines.join("\n")}\n`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optionalString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }

  return typeof value === "string" ? value : undefined;
};

const optionalNumber = (
  record: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }

  return typeof value === "number" ? value : undefined;
};

const optionalBoolean = (
  record: Record<string, unknown>,
  key: string,
): boolean | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }

  return typeof value === "boolean" ? value : undefined;
};

const bitRangeFromUnknown = (
  value: unknown,
): readonly [number, number] | undefined => {
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((entry) => typeof entry === "number")
  ) {
    return [value[0], value[1]];
  }

  return undefined;
};

const compileTraceFromUnknown = (value: unknown): CompileTrace => {
  if (!isRecord(value)) {
    throw new Error("compile trace must be an object");
  }

  const path = optionalString(value, "path");
  const byteOffset = optionalNumber(value, "byteOffset");
  const bitRange = bitRangeFromUnknown(value.bitRange);

  if (!path || byteOffset === undefined) {
    throw new Error("compile trace is missing required fields");
  }

  return {
    path,
    byteOffset,
    ...(bitRange ? { bitRange } : {}),
  };
};

const compileRoundTripFromUnknown = (value: unknown): CompileRoundTrip => {
  if (!isRecord(value)) {
    throw new Error("round-trip report must be an object");
  }

  const waveformRoundTrip = optionalBoolean(value, "waveformRoundTrip");
  const originalLength = optionalNumber(value, "originalLength");
  const encodedLength = optionalNumber(value, "encodedLength");
  const differences = value.differences;

  if (
    waveformRoundTrip === undefined ||
    originalLength === undefined ||
    encodedLength === undefined ||
    !Array.isArray(differences)
  ) {
    throw new Error("round-trip report is missing required fields");
  }

  return {
    waveformRoundTrip,
    originalLength,
    encodedLength,
    differences: differences as readonly CompileByteDifference[],
  };
};

const compileImportFromUnknown = (value: unknown): CompileImportReport => {
  if (!isRecord(value)) {
    throw new Error("compile import must be an object");
  }

  const id = optionalString(value, "id");
  const traces = value.traces;

  if (!id || !Array.isArray(traces)) {
    throw new Error("compile import is missing required fields");
  }

  return {
    id,
    ...(optionalString(value, "layoutId") !== undefined
      ? { layoutId: optionalString(value, "layoutId") }
      : {}),
    traces: traces.map(compileTraceFromUnknown),
    roundTrip: compileRoundTripFromUnknown(value.roundTrip),
  };
};

const compileExportFromUnknown = (value: unknown): CompileArtifactExport => {
  if (!isRecord(value)) {
    throw new Error("compile export must be an object");
  }

  const id = optionalString(value, "id");
  const profileId = optionalString(value, "profileId");
  const payloadKind = optionalString(value, "payloadKind");
  const bytes = value.bytes;
  const cIdentifier = optionalString(value, "cIdentifier");
  const cArray = optionalString(value, "cArray");

  if (
    !id ||
    !profileId ||
    !payloadKind ||
    !cIdentifier ||
    !cArray ||
    !Array.isArray(bytes) ||
    bytes.some((byte) => typeof byte !== "number")
  ) {
    throw new Error("compile export is missing required fields");
  }

  return {
    id,
    profileId,
    ...(optionalString(value, "layoutId") !== undefined
      ? { layoutId: optionalString(value, "layoutId") }
      : {}),
    payloadKind,
    ...(optionalNumber(value, "commandByte") !== undefined
      ? { commandByte: optionalNumber(value, "commandByte") }
      : {}),
    bytes,
    cIdentifier,
    cArray,
  };
};

const compileDiagnosticFromUnknown = (value: unknown): CompileDiagnostic => {
  if (!isRecord(value)) {
    throw new Error("compile diagnostic must be an object");
  }

  const severity = optionalString(value, "severity");
  const code = optionalString(value, "code");
  const message = optionalString(value, "message");

  if (!severity || !code || !message) {
    throw new Error("compile diagnostic is missing required fields");
  }

  return {
    severity,
    code,
    message,
    ...(optionalString(value, "path") !== undefined
      ? { path: optionalString(value, "path") }
      : {}),
  };
};

const commandLabel = (commandByte: number | undefined): string =>
  commandByte === undefined
    ? "-"
    : `0x${commandByte.toString(16).padStart(2, "0").toUpperCase()}`;

const byteOffsetLabel = (byteOffset: number): string =>
  `0x${byteOffset.toString(16).padStart(2, "0")}`;

const bitRangeLabel = (bitRange: readonly [number, number] | undefined) =>
  bitRange ? `${bitRange[0]}..${bitRange[1]}` : "-";

const byteValueLabel = (byte: number | undefined): string =>
  byte === undefined ? "-" : byteLiteral(byte);

const levelLabel = (level: CompileLevelRef): string =>
  `${level.displayName} (${level.rawCode})`;

const diagnosticTone = (severity: string): string => {
  if (severity === "error") {
    return "border-rose-200 bg-rose-50 text-rose-800";
  }
  if (severity === "warning") {
    return "border-amber-200 bg-amber-50 text-amber-800";
  }

  return "border-cyan-200 bg-cyan-50 text-cyan-800";
};

const waveformFromProject = (
  project: CompileProjectDocument,
  waveformSetId: string | undefined,
): Record<string, unknown> | undefined => {
  const sets = project.waveformSets;

  if (!Array.isArray(sets)) {
    return undefined;
  }

  const set =
    sets.find(
      (candidate) => isRecord(candidate) && candidate.id === waveformSetId,
    ) ?? sets[0];

  return isRecord(set) && isRecord(set.waveform) ? set.waveform : undefined;
};

const trackIdFromPath = (entry: CompileTimelineEntry, marker: string): string =>
  entry.path.split(marker)[0]?.slice("tracks.".length) ?? "";

const encodedPath =
  (
    waveformSetId: string | undefined,
    entry: CompileTimelineEntry,
    field: "frames" | "repeat",
  ) =>
  (project: CompileProjectDocument): Record<string, unknown> | undefined => {
    const waveform = waveformFromProject(project, waveformSetId);

    if (!waveform) {
      return undefined;
    }

    const storageModel = optionalString(waveform, "storageModel");

    if (storageModel === "ucPerTrackStateTable") {
      const tracks = waveform.tracks;

      if (!Array.isArray(tracks) || entry.stateIndex === undefined) {
        return undefined;
      }

      const trackId = trackIdFromPath(entry, ".states.");
      const track = tracks.find(
        (candidate) => isRecord(candidate) && candidate.id === trackId,
      );

      if (!isRecord(track) || !Array.isArray(track.states)) {
        return undefined;
      }

      const state = track.states.find(
        (candidate) =>
          isRecord(candidate) && candidate.index === entry.stateIndex,
      );

      if (!isRecord(state)) {
        return undefined;
      }

      if (field === "repeat") {
        return isRecord(state.repeat) ? state.repeat : undefined;
      }

      return Array.isArray(state.frames) &&
        isRecord(state.frames[entry.phaseIndex])
        ? state.frames[entry.phaseIndex]
        : undefined;
    }

    if (storageModel === "ssdSharedTiming") {
      const groups = waveform.sharedTiming;

      if (!Array.isArray(groups) || entry.groupIndex === undefined) {
        return undefined;
      }

      const group = groups.find(
        (candidate) =>
          isRecord(candidate) && candidate.index === entry.groupIndex,
      );

      if (!isRecord(group)) {
        return undefined;
      }

      if (field === "repeat") {
        return isRecord(group.repeat) ? group.repeat : undefined;
      }

      return Array.isArray(group.phases) &&
        isRecord(group.phases[entry.phaseIndex]) &&
        isRecord(group.phases[entry.phaseIndex].frames)
        ? group.phases[entry.phaseIndex].frames
        : undefined;
    }

    return undefined;
  };

const levelPath =
  (waveformSetId: string | undefined, entry: CompileTimelineEntry) =>
  (project: CompileProjectDocument): Record<string, unknown> | undefined => {
    const waveform = waveformFromProject(project, waveformSetId);

    if (!waveform) {
      return undefined;
    }

    const storageModel = optionalString(waveform, "storageModel");
    const tracks = waveform.tracks;

    if (!Array.isArray(tracks)) {
      return undefined;
    }

    if (storageModel === "ucPerTrackStateTable") {
      const trackId = trackIdFromPath(entry, ".states.");
      const track = tracks.find(
        (candidate) => isRecord(candidate) && candidate.id === trackId,
      );

      if (
        !isRecord(track) ||
        !Array.isArray(track.states) ||
        entry.stateIndex === undefined
      ) {
        return undefined;
      }

      const state = track.states.find(
        (candidate) =>
          isRecord(candidate) && candidate.index === entry.stateIndex,
      );

      return isRecord(state) &&
        Array.isArray(state.levelSelection) &&
        isRecord(state.levelSelection[entry.phaseIndex])
        ? state.levelSelection[entry.phaseIndex]
        : undefined;
    }

    if (storageModel === "ssdSharedTiming") {
      const trackId = trackIdFromPath(entry, ".sharedTiming.");
      const track = tracks.find(
        (candidate) => isRecord(candidate) && candidate.id === trackId,
      );
      const groups = waveform.sharedTiming;

      if (
        !isRecord(track) ||
        !Array.isArray(track.phaseLevels) ||
        !Array.isArray(groups) ||
        entry.groupIndex === undefined
      ) {
        return undefined;
      }

      const groupPosition = groups.findIndex(
        (candidate) =>
          isRecord(candidate) && candidate.index === entry.groupIndex,
      );
      const group = groups[groupPosition];

      if (
        groupPosition < 0 ||
        !isRecord(group) ||
        !Array.isArray(group.phases)
      ) {
        return undefined;
      }

      const levelIndex = groupPosition * group.phases.length + entry.phaseIndex;

      return isRecord(track.phaseLevels[levelIndex])
        ? track.phaseLevels[levelIndex]
        : undefined;
    }

    return undefined;
  };

export function CompileWorkspace({ profiles }: CompileWorkspaceProps) {
  const payloadFileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const firstProfile = profiles[0];
  const firstLayout = firstProfile?.layouts[0];
  const [profileId, setProfileId] = useState(firstProfile?.id ?? "");
  const [layoutId, setLayoutId] = useState(firstLayout?.id ?? "");
  const [payloadSource, setPayloadSource] = useState(() =>
    firstProfile ? samplePayload(firstProfile, firstLayout) : "",
  );
  const [exports, setExports] = useState<readonly CompileArtifactExport[]>([]);
  const [imports, setImports] = useState<readonly CompileImportReport[]>([]);
  const [diagnostics, setDiagnostics] = useState<readonly CompileDiagnostic[]>(
    [],
  );
  const [projectSource, setProjectSource] = useState("");
  const [timelines, setTimelines] = useState<readonly CompileTimelineReport[]>(
    [],
  );
  const [selectorViews, setSelectorViews] = useState<
    readonly CompileSelectorView[]
  >([]);
  const [error, setError] = useState<string | undefined>();
  const [isCompiling, setIsCompiling] = useState(false);

  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === profileId) ?? firstProfile,
    [firstProfile, profileId, profiles],
  );
  const selectedLayout = useMemo(
    () =>
      selectedProfile?.layouts.find((layout) => layout.id === layoutId) ??
      selectedProfile?.layouts[0],
    [layoutId, selectedProfile],
  );
  const selectedExport = exports[0];
  const selectedImport = imports[0];
  const selectedTimeline = timelines[0];
  const selectedSelectorView = selectorViews[0];
  const outputBaseName =
    selectedExport?.cIdentifier ?? `${selectedProfile?.id ?? "profile"}-lut`;
  const visibleTraces = selectedImport?.traces.slice(0, 64) ?? [];
  const visibleDifferences =
    selectedImport?.roundTrip.differences.slice(0, 32) ?? [];
  const visibleDiagnostics = diagnostics.slice(0, 12);
  const visibleTimelineEntries =
    selectedTimeline?.tracks
      .flatMap((track) =>
        track.entries.map((entry) => ({
          track,
          entry,
        })),
      )
      .slice(0, 96) ?? [];

  if (!selectedProfile || !selectedLayout) {
    return null;
  }

  const resetSample = (profile = selectedProfile, layout = selectedLayout) => {
    setPayloadSource(samplePayload(profile, layout));
    setExports([]);
    setImports([]);
    setDiagnostics([]);
    setProjectSource("");
    setTimelines([]);
    setSelectorViews([]);
    setError(undefined);
  };

  const changeProfile = (nextProfileId: string) => {
    const nextProfile =
      profiles.find((profile) => profile.id === nextProfileId) ??
      selectedProfile;
    const nextLayout = nextProfile.layouts[0];

    setProfileId(nextProfile.id);
    setLayoutId(nextLayout?.id ?? "");
    resetSample(nextProfile, nextLayout);
  };

  const changeLayout = (nextLayoutId: string) => {
    const nextLayout =
      selectedProfile.layouts.find((layout) => layout.id === nextLayoutId) ??
      selectedLayout;

    setLayoutId(nextLayout.id);
    resetSample(selectedProfile, nextLayout);
  };

  const compileRequest = async (body: CompileProjectDocument) => {
    setIsCompiling(true);
    setError(undefined);
    setExports([]);
    setImports([]);
    setDiagnostics([]);
    setTimelines([]);
    setSelectorViews([]);

    try {
      const response = await fetch("/api/compile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json: unknown = await response.json();

      if (!isRecord(json)) {
        throw new Error("compile response must be an object");
      }
      const nextDiagnostics = json.diagnostics;
      if (nextDiagnostics !== undefined && !Array.isArray(nextDiagnostics)) {
        throw new Error("compile response diagnostics must be an array");
      }

      setDiagnostics(nextDiagnostics?.map(compileDiagnosticFromUnknown) ?? []);

      if (!response.ok) {
        throw new Error(optionalString(json, "error") ?? "compile failed");
      }

      const nextExports = json.exports;
      if (!Array.isArray(nextExports)) {
        throw new Error("compile response is missing exports");
      }

      const nextImports = json.imports;
      if (!Array.isArray(nextImports)) {
        throw new Error("compile response is missing imports");
      }

      const nextTimelines = json.timelines;
      if (!Array.isArray(nextTimelines)) {
        throw new Error("compile response is missing timelines");
      }

      const nextSelectorViews = json.selectorViews;
      if (!Array.isArray(nextSelectorViews)) {
        throw new Error("compile response is missing selector views");
      }

      setProjectSource(formatJson(json.project));
      setExports(nextExports.map(compileExportFromUnknown));
      setImports(nextImports.map(compileImportFromUnknown));
      setTimelines(nextTimelines as readonly CompileTimelineReport[]);
      setSelectorViews(nextSelectorViews as readonly CompileSelectorView[]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "compile failed");
    } finally {
      setIsCompiling(false);
    }
  };

  const compile = async () => {
    setProjectSource("");

    await compileRequest({
      profileId: selectedProfile.id,
      payloads: [
        {
          id: `${selectedProfile.id}-${selectedLayout.id}`,
          cArray: payloadSource,
          payloadKind: "registerPayload",
          layoutId: selectedLayout.id,
          waveformSetId: `${selectedProfile.id}-workspace`,
          ...(selectedProfile.selectorContextId
            ? { selectorContextId: selectedProfile.selectorContextId }
            : {}),
        },
      ],
      options: {
        layoutIds: [selectedLayout.id],
        cIdentifierPrefix: "workspace-",
        cColumns: 12,
      },
    });
  };

  const compileProject = async () => {
    try {
      const project = JSON.parse(projectSource) as CompileProjectDocument;

      await compileRequest({
        profileId: selectedProfile.id,
        project,
        options: {
          layoutIds: [selectedLayout.id],
          cIdentifierPrefix: "workspace-",
          cColumns: 12,
        },
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "compile failed");
    }
  };

  const updateTimelineRaw = (
    entry: CompileTimelineEntry,
    field: "frames" | "repeat",
    value: string,
  ) => {
    const nextRaw = Number(value);

    if (!Number.isInteger(nextRaw) || nextRaw < 0 || nextRaw > 255) {
      setError("raw value must be an integer from 0 to 255");
      return;
    }

    try {
      const project = JSON.parse(projectSource) as CompileProjectDocument;
      const target = encodedPath(
        selectedTimeline?.waveformSetId,
        entry,
        field,
      )(project);

      if (!target) {
        throw new Error(`cannot locate ${field} in project JSON`);
      }

      target.raw = nextRaw;
      if (typeof target.semantic === "number") {
        target.semantic = nextRaw;
      }

      setProjectSource(formatJson(project));
      setExports([]);
      setImports([]);
      setDiagnostics([]);
      setError(undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "edit failed");
    }
  };

  const updateTimelineLevel = (entry: CompileTimelineEntry, value: string) => {
    const nextRaw = Number(value);

    if (!Number.isInteger(nextRaw) || nextRaw < 0 || nextRaw > 3) {
      setError("level raw code must be an integer from 0 to 3");
      return;
    }

    try {
      const project = JSON.parse(projectSource) as CompileProjectDocument;
      const target = levelPath(selectedTimeline?.waveformSetId, entry)(project);

      if (!target) {
        throw new Error("cannot locate level in project JSON");
      }

      target.rawCode = nextRaw;
      if (typeof target.displayName === "string") {
        target.displayName = target.displayName.replace(
          / code \d+$/,
          ` code ${nextRaw}`,
        );
      }

      setProjectSource(formatJson(project));
      setExports([]);
      setImports([]);
      setDiagnostics([]);
      setError(undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "edit failed");
    }
  };

  const loadPayloadFile = (input: HTMLInputElement) => {
    const file = input.files?.[0];

    input.value = "";

    if (!file) {
      return;
    }

    const lowerName = file.name.toLowerCase();
    const source: Promise<LoadedPayloadFile> | null =
      lowerName.endsWith(".json") || file.type === "application/json"
        ? file.text().then((text) => {
            const artifact: unknown = JSON.parse(text);

            if (
              !isRecord(artifact) ||
              !Array.isArray(artifact.bytes) ||
              artifact.bytes.some((byte) => typeof byte !== "number")
            ) {
              throw new Error("artifact JSON must include bytes");
            }

            return {
              content: cArrayFromBytes("input_lut", artifact.bytes, 12),
              profileId: optionalString(artifact, "profileId"),
              layoutId: optionalString(artifact, "layoutId"),
            };
          })
        : null;
    const payload: Promise<LoadedPayloadFile> =
      source ??
      (lowerName.endsWith(".bin") || file.type === "application/octet-stream"
        ? file.arrayBuffer().then((buffer) => ({
            content: cArrayFromBytes(
              "input_lut",
              [...new Uint8Array(buffer)],
              12,
            ),
          }))
        : file.text().then((content) => ({ content })));

    void payload
      .then(({ content, layoutId: nextLayoutId, profileId: nextProfileId }) => {
        const nextProfile = nextProfileId
          ? profiles.find((profile) => profile.id === nextProfileId)
          : undefined;
        const nextLayout = nextProfile?.layouts.find(
          (layout) => layout.id === nextLayoutId,
        );

        if (nextProfile) {
          setProfileId(nextProfile.id);
          setLayoutId(nextLayout?.id ?? nextProfile.layouts[0]?.id ?? "");
        } else if (
          nextLayoutId &&
          selectedProfile.layouts.some((layout) => layout.id === nextLayoutId)
        ) {
          setLayoutId(nextLayoutId);
        }

        setPayloadSource(content);
        setExports([]);
        setImports([]);
        setDiagnostics([]);
        setProjectSource("");
        setTimelines([]);
        setSelectorViews([]);
        setError(undefined);
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "file load failed");
      });
  };

  const loadTextFile = (
    input: HTMLInputElement,
    onLoad: (content: string) => void,
  ) => {
    const file = input.files?.[0];

    input.value = "";

    if (!file) {
      return;
    }

    void file
      .text()
      .then(onLoad)
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "file load failed");
      });
  };

  return (
    <section className="grid gap-4 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <FileCode2 className="size-4 text-cyan-700" />
            Compile workspace
          </div>
          <div className="mt-1 font-mono text-xs text-zinc-500">
            {selectedProfile.vendor} / {selectedProfile.family}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => resetSample()}
          >
            <RefreshCcw className="size-3.5" />
            Sample
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              void compile();
            }}
            disabled={isCompiling}
          >
            <Play className="size-3.5" />
            {isCompiling ? "Compiling" : "Compile"}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(24rem,0.8fr)]">
        <div className="grid gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium text-zinc-700">
              Profile
              <select
                value={selectedProfile.id}
                onChange={(event) => changeProfile(event.target.value)}
                className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-cyan-700 focus:ring-3 focus:ring-cyan-700/15"
              >
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.family}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1.5 text-sm font-medium text-zinc-700">
              Layout
              <select
                value={selectedLayout.id}
                onChange={(event) => changeLayout(event.target.value)}
                className="h-9 rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none transition focus:border-cyan-700 focus:ring-3 focus:ring-cyan-700/15"
              >
                {selectedProfile.layouts.map((layout) => (
                  <option key={layout.id} value={layout.id}>
                    {layout.displayName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="payload-source"
                className="text-sm font-medium text-zinc-700"
              >
                Payload
              </label>
              <input
                ref={payloadFileInputRef}
                type="file"
                accept=".bin,.c,.h,.json,.txt,application/json,application/octet-stream,text/plain,text/x-c"
                className="hidden"
                onChange={(event) => loadPayloadFile(event.currentTarget)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => payloadFileInputRef.current?.click()}
              >
                <Upload className="size-3.5" />
                Load
              </Button>
            </div>
            <textarea
              id="payload-source"
              value={payloadSource}
              onChange={(event) => {
                setPayloadSource(event.target.value);
                setExports([]);
                setImports([]);
                setDiagnostics([]);
                setProjectSource("");
                setTimelines([]);
                setSelectorViews([]);
                setError(undefined);
              }}
              spellCheck={false}
              className="min-h-80 resize-y rounded-md border border-zinc-300 bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-50 outline-none transition focus:border-cyan-600 focus:ring-3 focus:ring-cyan-600/20"
            />
          </div>

          <div className="grid gap-2 rounded-md border border-zinc-200 bg-zinc-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
                <FileCode2 className="size-4 text-emerald-700" />
                Waveform Editor
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={projectFileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(event) =>
                    loadTextFile(event.currentTarget, (content) => {
                      setProjectSource(content);
                      setExports([]);
                      setImports([]);
                      setDiagnostics([]);
                      setTimelines([]);
                      setSelectorViews([]);
                      setError(undefined);
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => projectFileInputRef.current?.click()}
                >
                  <Upload className="size-3.5" />
                  Load
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    downloadText(
                      `${selectedProfile.id}-${selectedLayout.id}-project.json`,
                      projectSource,
                      "application/json",
                    )
                  }
                  disabled={projectSource.length === 0}
                >
                  <Download className="size-3.5" />
                  Save
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void compileProject();
                  }}
                  disabled={isCompiling || projectSource.length === 0}
                >
                  <Play className="size-3.5" />
                  Compile IR
                </Button>
              </div>
            </div>
            <textarea
              value={projectSource}
              onChange={(event) => {
                setProjectSource(event.target.value);
                setExports([]);
                setImports([]);
                setDiagnostics([]);
                setTimelines([]);
                setSelectorViews([]);
                setError(undefined);
              }}
              spellCheck={false}
              className="min-h-80 resize-y rounded-md border border-zinc-300 bg-white p-3 font-mono text-xs leading-5 text-zinc-900 outline-none transition focus:border-emerald-600 focus:ring-3 focus:ring-emerald-600/20"
            />
          </div>
        </div>

        <div className="grid gap-3">
          <div className="grid grid-cols-3 divide-x divide-zinc-200 overflow-hidden rounded-md border border-zinc-200">
            <OutputMetric
              label="Command"
              value={commandLabel(
                selectedExport?.commandByte ?? selectedLayout.commandByte,
              )}
            />
            <OutputMetric
              label="Bytes"
              value={String(
                selectedExport?.bytes.length ??
                  selectedLayout.payloadLength ??
                  0,
              )}
            />
            <OutputMetric label="Layout" value={selectedLayout.id} />
          </div>

          {selectedImport ? (
            <div className="grid grid-cols-3 divide-x divide-zinc-200 overflow-hidden rounded-md border border-zinc-200">
              <OutputMetric
                label="Round-trip"
                value={
                  selectedImport.roundTrip.differences.length === 0
                    ? "clean"
                    : `${selectedImport.roundTrip.differences.length} diff`
                }
              />
              <OutputMetric
                label="Decoded"
                value={String(selectedImport.roundTrip.originalLength)}
              />
              <OutputMetric
                label="Encoded"
                value={String(selectedImport.roundTrip.encodedLength)}
              />
            </div>
          ) : null}

          {error ? (
            <div className="flex min-h-16 items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : selectedExport ? (
            <div className="flex min-h-16 items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              <span>{selectedExport.id}</span>
            </div>
          ) : (
            <div className="min-h-16 rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs text-zinc-500">
              idle
            </div>
          )}

          {visibleDiagnostics.length > 0 ? (
            <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
              <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
                  <AlertTriangle className="size-4 text-amber-700" />
                  Diagnostics
                </div>
                <span className="font-mono text-xs text-zinc-500">
                  {diagnostics.length}
                </span>
              </div>
              <div className="grid gap-2 p-3">
                {visibleDiagnostics.map((diagnostic, index) => (
                  <div
                    key={`${diagnostic.code}-${diagnostic.path ?? index}`}
                    className={`rounded-md border p-2 text-xs ${diagnosticTone(
                      diagnostic.severity,
                    )}`}
                  >
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span>{diagnostic.severity}</span>
                      <span>{diagnostic.code}</span>
                      {diagnostic.path ? <span>{diagnostic.path}</span> : null}
                    </div>
                    <div className="mt-1 text-sm">{diagnostic.message}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="grid gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="c-array-output"
                className="text-sm font-medium text-zinc-700"
              >
                C array
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    downloadBytes(
                      `${outputBaseName}.bin`,
                      selectedExport?.bytes ?? [],
                    )
                  }
                  disabled={!selectedExport}
                >
                  <Download className="size-3.5" />
                  Raw
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    selectedExport
                      ? downloadText(
                          `${outputBaseName}.lut.json`,
                          artifactJson(selectedExport),
                          "application/json",
                        )
                      : undefined
                  }
                  disabled={!selectedExport}
                >
                  <Download className="size-3.5" />
                  JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    downloadText(
                      `${outputBaseName}.h`,
                      selectedExport ? artifactCHeader(selectedExport) : "",
                      "text/x-c",
                    )
                  }
                  disabled={!selectedExport}
                >
                  <Download className="size-3.5" />C
                </Button>
              </div>
            </div>
            <textarea
              id="c-array-output"
              value={selectedExport?.cArray ?? ""}
              readOnly
              spellCheck={false}
              className="min-h-80 resize-y rounded-md border border-zinc-300 bg-zinc-50 p-3 font-mono text-xs leading-5 text-zinc-900 outline-none"
            />
          </div>

          <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
                <Table2 className="size-4 text-amber-700" />
                Byte Inspector
              </div>
              <span className="font-mono text-xs text-zinc-500">
                {selectedImport
                  ? `${selectedImport.traces.length} traces`
                  : "idle"}
              </span>
            </div>
            <div className="max-h-72 overflow-auto">
              {visibleTraces.length > 0 ? (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white text-zinc-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Byte</th>
                      <th className="px-3 py-2 font-medium">Bits</th>
                      <th className="px-3 py-2 font-medium">IR path</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono">
                    {visibleTraces.map((trace, index) => (
                      <tr key={`${trace.path}-${trace.byteOffset}-${index}`}>
                        <td className="whitespace-nowrap px-3 py-2 text-zinc-950">
                          {byteOffsetLabel(trace.byteOffset)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-zinc-600">
                          {bitRangeLabel(trace.bitRange)}
                        </td>
                        <td className="px-3 py-2 text-zinc-700">
                          {trace.path}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="p-3 font-mono text-xs text-zinc-500">
                  compile to inspect decoded byte mappings
                </div>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
            <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
                <Table2 className="size-4 text-rose-700" />
                Round-trip Diff
              </div>
              <span className="font-mono text-xs text-zinc-500">
                {selectedImport
                  ? `${selectedImport.roundTrip.differences.length} diffs`
                  : "idle"}
              </span>
            </div>
            <div className="max-h-52 overflow-auto">
              {visibleDifferences.length > 0 ? (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white text-zinc-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Byte</th>
                      <th className="px-3 py-2 font-medium">Before</th>
                      <th className="px-3 py-2 font-medium">After</th>
                      <th className="px-3 py-2 font-medium">Trace</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono">
                    {visibleDifferences.map((difference) => (
                      <tr key={difference.byteOffset}>
                        <td className="whitespace-nowrap px-3 py-2 text-zinc-950">
                          {byteOffsetLabel(difference.byteOffset)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-zinc-600">
                          {byteValueLabel(difference.before)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-zinc-600">
                          {byteValueLabel(difference.after)}
                        </td>
                        <td className="px-3 py-2 text-zinc-700">
                          {difference.traces[0]?.path ?? "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="p-3 font-mono text-xs text-zinc-500">
                  {selectedImport ? "clean" : "idle"}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
              <Table2 className="size-4 text-cyan-700" />
              Selector Context
            </div>
            <span className="font-mono text-xs text-zinc-500">
              {selectedSelectorView
                ? `${selectedSelectorView.classes.length} classes`
                : "idle"}
            </span>
          </div>
          <div className="max-h-80 overflow-auto">
            {selectedSelectorView ? (
              <div className="grid gap-3 p-3">
                {selectedSelectorView.transitionMatrix ? (
                  <table className="w-full text-left text-xs">
                    <thead className="text-zinc-500">
                      <tr>
                        <th className="px-2 py-1 font-medium">
                          {selectedSelectorView.transitionMatrix.rowInputId} /
                          {selectedSelectorView.transitionMatrix.columnInputId}
                        </th>
                        <th className="px-2 py-1 font-medium">0</th>
                        <th className="px-2 py-1 font-medium">1</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 font-mono">
                      {selectedSelectorView.transitionMatrix.rows.map(
                        (row, rowIndex) => (
                          <tr key={rowIndex}>
                            <td className="px-2 py-1 text-zinc-500">
                              {rowIndex}
                            </td>
                            {[0, 1].map((columnIndex) => {
                              const cell = row[columnIndex];

                              return (
                                <td
                                  key={columnIndex}
                                  className="px-2 py-1 text-zinc-800"
                                >
                                  {cell?.rawTrackName ?? cell?.trackId ?? "-"}
                                </td>
                              );
                            })}
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                ) : null}

                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white text-zinc-500">
                    <tr>
                      <th className="px-2 py-1 font-medium">Class</th>
                      <th className="px-2 py-1 font-medium">Bits</th>
                      <th className="px-2 py-1 font-medium">Track</th>
                      <th className="px-2 py-1 font-medium">Alias</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono">
                    {selectedSelectorView.classes.map((entry) => (
                      <tr key={entry.classId}>
                        <td className="px-2 py-1 text-zinc-950">
                          {entry.displayLabel}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-zinc-600">
                          {entry.effectiveBits.join("")}
                        </td>
                        <td className="px-2 py-1 text-zinc-700">
                          {entry.rawTrackName ?? entry.trackId ?? "-"}
                        </td>
                        <td className="px-2 py-1 text-zinc-500">
                          {entry.aliasOf ?? "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-3 font-mono text-xs text-zinc-500">idle</div>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
          <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 py-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
              <Table2 className="size-4 text-emerald-700" />
              Timeline Viewer
            </div>
            <span className="font-mono text-xs text-zinc-500">
              {selectedTimeline
                ? `${visibleTimelineEntries.length} entries`
                : "idle"}
            </span>
          </div>
          <div className="max-h-80 overflow-auto">
            {visibleTimelineEntries.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-white text-zinc-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Track</th>
                    <th className="px-3 py-2 font-medium">Phase</th>
                    <th className="px-3 py-2 font-medium">Level</th>
                    <th className="px-3 py-2 font-medium">Frames</th>
                    <th className="px-3 py-2 font-medium">Repeat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 font-mono">
                  {visibleTimelineEntries.map(({ track, entry }, index) => (
                    <tr key={`${track.id}-${entry.path}-${index}`}>
                      <td className="whitespace-nowrap px-3 py-2 text-zinc-950">
                        {track.rawName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-zinc-600">
                        {entry.groupIndex ?? entry.stateIndex ?? "-"}.
                        {entry.phaseIndex}
                      </td>
                      <td className="px-3 py-2 text-zinc-700">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            max={3}
                            defaultValue={entry.level.rawCode}
                            aria-label={`${entry.path} level`}
                            onBlur={(event) =>
                              updateTimelineLevel(
                                entry,
                                event.currentTarget.value,
                              )
                            }
                            className="h-7 w-14 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs text-zinc-900 outline-none transition focus:border-emerald-600 focus:ring-3 focus:ring-emerald-600/20"
                          />
                          <span>{levelLabel(entry.level)}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-zinc-700">
                        <input
                          type="number"
                          min={0}
                          max={255}
                          defaultValue={entry.frames.raw}
                          aria-label={`${entry.path} frames`}
                          onBlur={(event) =>
                            updateTimelineRaw(
                              entry,
                              "frames",
                              event.currentTarget.value,
                            )
                          }
                          className="h-7 w-16 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs text-zinc-900 outline-none transition focus:border-emerald-600 focus:ring-3 focus:ring-emerald-600/20"
                        />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-zinc-700">
                        <input
                          type="number"
                          min={0}
                          max={255}
                          defaultValue={entry.repeat.raw}
                          aria-label={`${entry.path} repeat`}
                          onBlur={(event) =>
                            updateTimelineRaw(
                              entry,
                              "repeat",
                              event.currentTarget.value,
                            )
                          }
                          className="h-7 w-16 rounded-md border border-zinc-300 bg-white px-2 font-mono text-xs text-zinc-900 outline-none transition focus:border-emerald-600 focus:ring-3 focus:ring-emerald-600/20"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="p-3 font-mono text-xs text-zinc-500">idle</div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function OutputMetric({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) {
  return (
    <div className="min-w-0 bg-zinc-50 p-3">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 truncate font-mono text-sm text-zinc-950">
        {value}
      </div>
    </div>
  );
}
