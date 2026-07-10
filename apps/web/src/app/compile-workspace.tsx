"use client";

import {
  AlertTriangle,
  Braces,
  CheckCircle2,
  Download,
  FileCode2,
  Gauge,
  Play,
  RefreshCcw,
  Table2,
  Upload,
  Waves,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";

import type {
  CompileProjectInspectionResult,
  ControllerMode,
  ControllerProfile,
  EpdLutProject,
  PayloadLayout,
  ProjectImportInspection,
  ProjectTimelineReport,
  RawArtifactExport,
  SelectorContextView,
  ValidationDiagnostic,
} from "@hsepdmagic/core";

import { Button } from "@/components/ui/button";

import { WaveformEditor } from "./waveform-editor";

interface CompileWorkspaceProps {
  readonly profiles: readonly [ControllerProfile, ...ControllerProfile[]];
}

type PayloadDraft =
  | {
      readonly format: "cArray";
      readonly source: string;
      readonly provenance?: string;
    }
  | {
      readonly format: "binaryBlob" | "registerPayload";
      readonly bytes: readonly number[];
      readonly provenance?: string;
    };

interface CompileResponse extends CompileProjectInspectionResult {
  readonly project?: EpdLutProject;
  readonly error?: string;
}

const emptyResult: CompileProjectInspectionResult = {
  imports: [],
  timelines: [],
  selectorViews: [],
  exports: [],
  diagnostics: [],
};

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
  return `static const unsigned char ${name}[${bytes.length}] = {\n${rows
    .map((row) => `  ${row}`)
    .join(",\n")}\n};\n`;
};

const sampleBytes = (
  profile: ControllerProfile,
  layout: PayloadLayout,
  mode: ControllerMode,
): readonly number[] => {
  const length = layout.payloadLength ?? 0;
  if (profile.storageModels.includes("ssdSharedTiming") && length === 105) {
    const bytes = Array(105).fill(0) as number[];
    for (let track = 0; track < 5; track += 1) {
      for (let group = 0; group < 10; group += 1) {
        bytes[track * 10 + group] = 0b00011011;
      }
    }
    for (let group = 0; group < 10; group += 1) {
      const offset = 50 + group * 5;
      bytes[offset] = group + 1;
      bytes[offset + 1] = group + 2;
      bytes[offset + 2] = group + 3;
      bytes[offset + 3] = group + 4;
      bytes[offset + 4] = group;
    }
    return bytes;
  }
  if (layout.trackId && layout.encodedStateCount) {
    const active = mode.activeStateCountByTrack[layout.trackId] ?? 0;
    return Array.from({ length: layout.encodedStateCount }, (_, state) =>
      state < active
        ? [0b00011011, state + 1, state + 2, state + 3, state + 4, 1]
        : [0, 0, 0, 0, 0, 0],
    ).flat();
  }
  return Array(length).fill(0) as number[];
};

const modeFor = (profile: ControllerProfile, modeId: string): ControllerMode =>
  profile.controllerModes.find((mode) => mode.id === modeId) ??
  profile.controllerModes[0] ??
  (() => {
    throw new Error(`profile ${profile.id} has no controller modes`);
  })();

const activeLayouts = (
  profile: ControllerProfile,
  mode: ControllerMode,
): readonly PayloadLayout[] =>
  profile.payloadLayouts.filter(
    (layout) => !layout.trackId || mode.activeTrackIds.includes(layout.trackId),
  );

const initialDrafts = (
  profile: ControllerProfile,
  mode: ControllerMode,
): Readonly<Record<string, PayloadDraft>> =>
  Object.fromEntries(
    activeLayouts(profile, mode).map((layout) => [
      layout.id,
      {
        format: "cArray" as const,
        source: cArrayFromBytes(
          "input_lut",
          sampleBytes(profile, layout, mode),
        ),
      },
    ]),
  );

const draftText = (draft: PayloadDraft | undefined): string => {
  if (!draft) {
    return "";
  }
  return draft.format === "cArray"
    ? draft.source
    : cArrayFromBytes("input_lut", draft.bytes);
};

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
  if (content.length > 0) {
    downloadBlob(filename, new Blob([content], { type }));
  }
};

const downloadBytes = (filename: string, bytes: readonly number[]) => {
  if (bytes.length === 0) {
    return;
  }
  const value = Uint8Array.from(bytes);
  downloadBlob(
    filename,
    new Blob([value.buffer.slice(0)], { type: "application/octet-stream" }),
  );
};

export const artifactJson = (artifact: RawArtifactExport): string =>
  `${JSON.stringify(
    {
      schemaVersion: 2,
      id: artifact.id,
      profileId: artifact.profileId,
      controllerModeId: artifact.controllerModeId,
      format: "registerPayload",
      payloadKind: "registerLutPayload",
      ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
      ...(artifact.commandByte !== undefined
        ? { commandByte: artifact.commandByte }
        : {}),
      bytes: artifact.bytes,
    },
    null,
    2,
  )}\n`;

export const artifactCHeader = (artifact: RawArtifactExport): string => {
  const guard = `${artifact.cIdentifier.toUpperCase()}_H`.replace(/\W/g, "_");
  const command =
    artifact.commandByte === undefined
      ? ""
      : `#define ${artifact.cIdentifier.toUpperCase()}_COMMAND ${byteLiteral(
          artifact.commandByte,
        )}\n\n`;
  return `#ifndef ${guard}\n#define ${guard}\n\n${command}${artifact.cArray}\n#endif /* ${guard} */\n`;
};

export const resolveRegisterArtifactLayout = (
  profile: ControllerProfile,
  artifact: Readonly<Record<string, unknown>>,
): PayloadLayout => {
  const layoutId = artifact.layoutId;
  const commandByte = artifact.commandByte;
  if (layoutId !== undefined && typeof layoutId !== "string") {
    throw new Error("register artifact layoutId must be a string");
  }
  if (
    commandByte !== undefined &&
    (typeof commandByte !== "number" ||
      !Number.isInteger(commandByte) ||
      commandByte < 0 ||
      commandByte > 0xff)
  ) {
    throw new Error("register artifact commandByte must be a byte");
  }
  const byId =
    typeof layoutId === "string"
      ? profile.payloadLayouts.find((candidate) => candidate.id === layoutId)
      : undefined;
  const byCommand =
    typeof commandByte === "number"
      ? profile.payloadLayouts.find(
          (candidate) => candidate.commandByte === commandByte,
        )
      : undefined;
  if (layoutId !== undefined && !byId) {
    throw new Error(`unknown register artifact layout: ${layoutId}`);
  }
  if (commandByte !== undefined && !byCommand) {
    throw new Error(
      `unknown register command: ${byteLiteral(commandByte as number)}`,
    );
  }
  if (byId && byCommand && byId.id !== byCommand.id) {
    throw new Error(
      `register artifact layout ${byId.id} conflicts with command ${byteLiteral(
        commandByte as number,
      )}`,
    );
  }
  const layout = byId ?? byCommand;
  if (!layout) {
    throw new Error("register artifact requires layoutId or commandByte");
  }
  return layout;
};

const parsedProject = (source: string): EpdLutProject | undefined => {
  try {
    const parsed: unknown = JSON.parse(source);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as EpdLutProject)
      : undefined;
  } catch {
    return undefined;
  }
};

const diagnosticTone = (severity: string): string =>
  severity === "error"
    ? "border-rose-900/70 bg-rose-950/40 text-rose-200"
    : "border-amber-900/70 bg-amber-950/40 text-amber-200";

function Metric({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) {
  return (
    <div className="min-w-0 border-r border-zinc-800 px-4 py-3 last:border-r-0">
      <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-600">
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-sm text-zinc-100">
        {value}
      </div>
    </div>
  );
}

function SelectorPanel({
  view,
}: {
  readonly view: SelectorContextView | undefined;
}) {
  return (
    <Panel
      title="Selector map"
      icon={Braces}
      metric={view?.displayName ?? "idle"}
    >
      {view ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-600">
              <tr>
                <th className="px-3 py-2 font-medium">Class</th>
                <th className="px-3 py-2 font-medium">Bits</th>
                <th className="px-3 py-2 font-medium">Meaning</th>
                <th className="px-3 py-2 font-medium">Track</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {view.classes.map((entry) => (
                <tr key={entry.classId}>
                  <td className="px-3 py-2 font-mono text-cyan-300">
                    {entry.classId}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {entry.effectiveBits.join("")}
                  </td>
                  <td className="px-3 py-2 text-zinc-300">
                    {entry.displayLabel}
                  </td>
                  <td className="px-3 py-2 font-mono text-amber-300">
                    {entry.rawTrackName ?? entry.trackId ?? "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Compile a project to render the selector context.</Empty>
      )}
    </Panel>
  );
}

function TimelinePanel({
  timeline,
  trackId,
}: {
  readonly timeline: ProjectTimelineReport | undefined;
  readonly trackId: string | undefined;
}) {
  const track =
    timeline?.tracks.find((candidate) => candidate.id === trackId) ??
    timeline?.tracks[0];
  return (
    <Panel
      title="Compact timeline"
      icon={Waves}
      metric={track ? `${track.rawName} · ${track.totalFrames} frames` : "idle"}
    >
      {track ? (
        <div className="grid max-h-[30rem] gap-2 overflow-auto p-3">
          {track.blocks.map((block) => (
            <div
              key={block.path}
              className="grid gap-2 rounded border border-zinc-800 bg-zinc-950/60 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                <span
                  className={
                    block.status === "stop" ? "text-rose-300" : "text-zinc-300"
                  }
                >
                  {block.status === "stop" ? "STOP" : `B${block.index}`}
                </span>
                <span className="text-zinc-600">
                  @{block.startFrame} · cycle {block.cycleFrames} · ×
                  {block.repeatCount} · total {block.totalFrames}
                </span>
              </div>
              <div className="flex min-h-8 overflow-hidden rounded bg-zinc-900">
                {block.phases.map((phase) => (
                  <div
                    key={phase.path}
                    title={`${phase.level.displayName} · ${phase.frames.semantic} frames`}
                    style={{ flexGrow: Math.max(phase.frames.semantic, 1) }}
                    className={`grid min-w-8 place-items-center border-r border-zinc-950 px-1 font-mono text-[10px] last:border-r-0 ${
                      phase.status === "skip"
                        ? "bg-zinc-800 text-zinc-600"
                        : phase.level.rawCode === 0
                          ? "bg-zinc-700 text-zinc-200"
                          : phase.level.rawCode === 1
                            ? "bg-cyan-950 text-cyan-200"
                            : phase.level.rawCode === 2
                              ? "bg-amber-950 text-amber-200"
                              : "bg-rose-950 text-rose-200"
                    }`}
                  >
                    {phase.status === "skip" ? "skip" : phase.frames.semantic}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>Compile IR to calculate timeline blocks.</Empty>
      )}
    </Panel>
  );
}

function ByteInspector({
  report,
  output,
}: {
  readonly report: ProjectImportInspection | undefined;
  readonly output: RawArtifactExport | undefined;
}) {
  const traces = useMemo(() => {
    const grouped = new Map<number, ProjectImportInspection["traces"]>();
    report?.traces.forEach((trace) => {
      grouped.set(trace.byteOffset, [
        ...(grouped.get(trace.byteOffset) ?? []),
        trace,
      ]);
    });
    return grouped;
  }, [report]);
  const bytes = output?.bytes ?? report?.bytes ?? [];
  return (
    <Panel
      title="Byte inspector"
      icon={Table2}
      metric={`${bytes.length} bytes`}
    >
      {bytes.length > 0 ? (
        <div className="max-h-[34rem] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-zinc-900 text-zinc-600">
              <tr>
                <th className="px-3 py-2 font-medium">Offset</th>
                <th className="px-3 py-2 font-medium">Value</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Bits / IR path</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800 font-mono">
              {bytes.map((byte, offset) => {
                const entries = traces.get(offset) ?? [];
                const kind = entries[0]?.kind ?? "unknown";
                return (
                  <tr key={offset}>
                    <td className="px-3 py-2 text-zinc-500">
                      0x{offset.toString(16).padStart(3, "0")}
                    </td>
                    <td className="px-3 py-2 text-amber-300">
                      {byteLiteral(byte)}
                    </td>
                    <td className="px-3 py-2 text-cyan-400">{kind}</td>
                    <td className="px-3 py-2 text-zinc-400">
                      {entries.length > 0
                        ? entries
                            .map(
                              (entry) =>
                                `${entry.bitRange ? `[${entry.bitRange[1]}:${entry.bitRange[0]}] ` : ""}${entry.path}`,
                            )
                            .join(" · ")
                        : "unmapped"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>Compile payloads to inspect byte mappings.</Empty>
      )}
    </Panel>
  );
}

function Panel({
  title,
  icon: Icon,
  metric,
  children,
}: {
  readonly title: string;
  readonly icon: typeof Table2;
  readonly metric: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900/70 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Icon className="size-4 text-cyan-400" />
          {title}
        </div>
        <span className="max-w-[60%] truncate font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-600">
          {metric}
        </span>
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { readonly children: React.ReactNode }) {
  return (
    <div className="p-6 text-center font-mono text-xs text-zinc-600">
      {children}
    </div>
  );
}

export function CompileWorkspace({ profiles }: CompileWorkspaceProps) {
  const firstProfile = profiles[0];
  const initialMode = modeFor(firstProfile, firstProfile.defaultModeId);
  const initialLayout = activeLayouts(firstProfile, initialMode)[0];
  const payloadFileRef = useRef<HTMLInputElement>(null);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const [profileId, setProfileId] = useState(firstProfile.id);
  const [modeId, setModeId] = useState(initialMode.id);
  const [layoutId, setLayoutId] = useState(initialLayout?.id ?? "");
  const [drafts, setDrafts] = useState(() =>
    initialDrafts(firstProfile, initialMode),
  );
  const [projectSource, setProjectSource] = useState("");
  const [result, setResult] =
    useState<CompileProjectInspectionResult>(emptyResult);
  const [error, setError] = useState<string>();
  const [isCompiling, setIsCompiling] = useState(false);

  const profile =
    profiles.find((candidate) => candidate.id === profileId) ?? firstProfile;
  const mode = modeFor(profile, modeId);
  const layouts = useMemo(() => activeLayouts(profile, mode), [mode, profile]);
  const layout =
    layouts.find((candidate) => candidate.id === layoutId) ?? layouts[0];
  const project = useMemo(() => parsedProject(projectSource), [projectSource]);
  const selectedExport =
    result.exports.find((entry) => entry.layoutId === layout?.id) ??
    result.exports[0];
  const selectedImport =
    result.imports.find((entry) => entry.layoutId === layout?.id) ??
    result.imports[0];
  const timeline = result.timelines[0];
  const selectedTrackId = layout?.trackId ?? timeline?.tracks[0]?.id;
  const outputBase =
    selectedExport?.cIdentifier ?? `${profile.id}-${layout?.id ?? "lut"}`;

  const clearCompileResult = () => {
    setResult(emptyResult);
    setError(undefined);
  };

  const resetFor = (nextProfile: ControllerProfile, nextModeId: string) => {
    const nextMode = modeFor(nextProfile, nextModeId);
    const nextLayouts = activeLayouts(nextProfile, nextMode);
    setProfileId(nextProfile.id);
    setModeId(nextMode.id);
    setLayoutId(nextLayouts[0]?.id ?? "");
    setDrafts(initialDrafts(nextProfile, nextMode));
    setProjectSource("");
    clearCompileResult();
  };

  const compileRequest = async (body: Record<string, unknown>) => {
    setIsCompiling(true);
    setError(undefined);
    try {
      const response = await fetch("/api/compile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json: unknown = await response.json();
      if (typeof json !== "object" || json === null) {
        throw new Error("compile response must be an object");
      }
      const data = json as CompileResponse;
      setResult({
        imports: Array.isArray(data.imports) ? data.imports : [],
        timelines: Array.isArray(data.timelines) ? data.timelines : [],
        selectorViews: Array.isArray(data.selectorViews)
          ? data.selectorViews
          : [],
        exports: Array.isArray(data.exports) ? data.exports : [],
        diagnostics: Array.isArray(data.diagnostics) ? data.diagnostics : [],
      });
      if (data.project) {
        setProjectSource(`${JSON.stringify(data.project, null, 2)}\n`);
      }
      if (!response.ok) {
        setError(data.error ?? "compile failed");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "compile failed");
    } finally {
      setIsCompiling(false);
    }
  };

  const compilePayloads = async () => {
    const waveformSetId = `${profile.id}-${mode.id}-workspace`;
    await compileRequest({
      profileId: profile.id,
      payloads: layouts.map((candidate) => {
        const draft = drafts[candidate.id] ?? {
          format: "cArray" as const,
          source: cArrayFromBytes(
            "input_lut",
            sampleBytes(profile, candidate, mode),
          ),
        };
        return {
          id: `${profile.id}-${mode.id}-${candidate.id}`,
          controllerModeId: mode.id,
          layoutId: candidate.id,
          ...(candidate.commandByte !== undefined
            ? { commandByte: candidate.commandByte }
            : {}),
          waveformSetId,
          displayName: mode.displayName,
          format: draft.format,
          ...(draft.format === "cArray"
            ? { source: draft.source }
            : { bytes: draft.bytes }),
          ...(draft.provenance ? { provenance: draft.provenance } : {}),
        };
      }),
      options: { waveformSetId, cIdentifierPrefix: "hsepd_", cColumns: 12 },
    });
  };

  const compileProject = async () => {
    if (!project) {
      setError("project JSON is invalid");
      return;
    }
    await compileRequest({
      profileId: profile.id,
      project,
      options: { cIdentifierPrefix: "hsepd_", cColumns: 12 },
    });
  };

  const updateDraftText = (source: string) => {
    if (!layout) {
      return;
    }
    setDrafts((current) => ({
      ...current,
      [layout.id]: { format: "cArray", source },
    }));
    setProjectSource("");
    clearCompileResult();
  };

  const loadPayloadFile = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !layout) {
      return;
    }
    const lowerName = file.name.toLowerCase();
    const load = async () => {
      if (lowerName.endsWith(".json") || file.type === "application/json") {
        const value: unknown = JSON.parse(await file.text());
        if (typeof value !== "object" || value === null) {
          throw new Error("register artifact JSON must be an object");
        }
        const artifact = value as Record<string, unknown>;
        if (
          !Array.isArray(artifact.bytes) ||
          artifact.bytes.some((byte) => typeof byte !== "number")
        ) {
          throw new Error("register artifact JSON must contain bytes");
        }
        const nextProfile =
          profiles.find((candidate) => candidate.id === artifact.profileId) ??
          profile;
        const nextMode = modeFor(
          nextProfile,
          typeof artifact.controllerModeId === "string"
            ? artifact.controllerModeId
            : nextProfile.defaultModeId,
        );
        const nextLayout = resolveRegisterArtifactLayout(nextProfile, artifact);
        if (!activeLayouts(nextProfile, nextMode).includes(nextLayout)) {
          throw new Error(
            "artifact layout is not active in its controller mode",
          );
        }
        const nextDrafts = initialDrafts(nextProfile, nextMode);
        setProfileId(nextProfile.id);
        setModeId(nextMode.id);
        setLayoutId(nextLayout.id);
        setDrafts({
          ...nextDrafts,
          [nextLayout.id]: {
            format: "registerPayload",
            bytes: artifact.bytes as number[],
            provenance: file.name,
          },
        });
        setProjectSource("");
        clearCompileResult();
        return;
      }
      if (
        lowerName.endsWith(".bin") ||
        file.type === "application/octet-stream"
      ) {
        const bytes = [...new Uint8Array(await file.arrayBuffer())];
        setDrafts((current) => ({
          ...current,
          [layout.id]: {
            format: "binaryBlob",
            bytes,
            provenance: file.name,
          },
        }));
      } else {
        const source = await file.text();
        setDrafts((current) => ({
          ...current,
          [layout.id]: {
            format: "cArray",
            source,
            provenance: file.name,
          },
        }));
      }
      setProjectSource("");
      clearCompileResult();
    };
    void load().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : "file load failed");
    });
  };

  const loadProjectFile = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }
    void file
      .text()
      .then((source) => {
        const next = parsedProject(source);
        const nextProfile = profiles.find(
          (candidate) => candidate.id === next?.profileId,
        );
        const nextModeId = next?.waveformSets[0]?.controllerModeId;
        if (nextProfile && nextModeId) {
          const nextMode = modeFor(nextProfile, nextModeId);
          const nextLayouts = activeLayouts(nextProfile, nextMode);
          setProfileId(nextProfile.id);
          setModeId(nextMode.id);
          setLayoutId(nextLayouts[0]?.id ?? "");
          setDrafts(initialDrafts(nextProfile, nextMode));
        }
        setProjectSource(source);
        clearCompileResult();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "file load failed");
      });
  };

  return (
    <section className="grid min-w-0 gap-5 rounded-xl border border-zinc-800 bg-[#090b0f] p-4 text-zinc-100 shadow-2xl shadow-zinc-950/30 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-4">
        <div>
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-cyan-500">
            <Gauge className="size-3.5" /> LUT laboratory / schema v2
          </div>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-white">
            Compile workspace
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-zinc-500">
            Import every active register for a controller mode, edit the decoded
            IR, then verify the exact payload bytes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => resetFor(profile, mode.id)}
            className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
          >
            <RefreshCcw className="size-3.5" /> New mode
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void compilePayloads()}
            disabled={isCompiling}
            className="bg-cyan-500 text-zinc-950 hover:bg-cyan-400"
          >
            <Play className="size-3.5" />
            {isCompiling ? "Compiling" : "Decode payloads"}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <label className="grid gap-1.5 text-xs text-zinc-500">
          Controller
          <select
            value={profile.id}
            onChange={(event) => {
              const next =
                profiles.find(
                  (candidate) => candidate.id === event.target.value,
                ) ?? firstProfile;
              resetFor(next, next.defaultModeId);
            }}
            className="h-10 rounded border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-cyan-400"
          >
            {profiles.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.family}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-xs text-zinc-500">
          Controller mode
          <select
            value={mode.id}
            onChange={(event) => resetFor(profile, event.target.value)}
            className="h-10 rounded border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-cyan-400"
          >
            {profile.controllerModes.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-xs text-zinc-500">
          Active layout / editor track
          <select
            value={layout?.id ?? ""}
            onChange={(event) => setLayoutId(event.target.value)}
            className="h-10 rounded border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-amber-400"
          >
            {layouts.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.displayName}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-zinc-800 sm:grid-cols-4">
        <Metric
          label="command"
          value={
            layout?.commandByte === undefined
              ? "-"
              : byteLiteral(layout.commandByte)
          }
        />
        <Metric
          label="encoded bytes"
          value={String(layout?.payloadLength ?? 0)}
        />
        <Metric
          label="active tracks"
          value={String(mode.activeTrackIds.length)}
        />
        <Metric
          label="source format"
          value={drafts[layout?.id ?? ""]?.format ?? "-"}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="payload-source"
              className="text-sm font-semibold text-zinc-200"
            >
              Raw payload · {layout?.id}
            </label>
            <input
              ref={payloadFileRef}
              type="file"
              accept=".bin,.c,.h,.json,.txt,application/json,application/octet-stream,text/plain,text/x-c"
              className="hidden"
              onChange={(event) => loadPayloadFile(event.currentTarget)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => payloadFileRef.current?.click()}
              className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            >
              <Upload className="size-3.5" /> Load layout
            </Button>
          </div>
          <textarea
            id="payload-source"
            value={draftText(drafts[layout?.id ?? ""])}
            onChange={(event) => updateDraftText(event.currentTarget.value)}
            spellCheck={false}
            className="min-h-72 resize-y rounded-lg border border-zinc-800 bg-black p-4 font-mono text-xs leading-5 text-zinc-300 outline-none focus:border-cyan-500"
          />
        </div>

        <Panel
          title="Compile output"
          icon={FileCode2}
          metric={selectedExport?.id ?? "idle"}
        >
          <div className="grid gap-3 p-3">
            {error ? (
              <div className="flex items-start gap-2 rounded border border-rose-900/70 bg-rose-950/40 p-3 text-sm text-rose-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
              </div>
            ) : selectedExport ? (
              <div className="flex items-start gap-2 rounded border border-emerald-900/70 bg-emerald-950/40 p-3 text-sm text-emerald-200">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> Encoded
                without diagnostics
              </div>
            ) : (
              <Empty>Decode payloads or compile edited IR.</Empty>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!selectedExport}
                onClick={() =>
                  downloadBytes(
                    `${outputBase}.bin`,
                    selectedExport?.bytes ?? [],
                  )
                }
                className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              >
                <Download className="size-3.5" /> Raw
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!selectedExport}
                onClick={() =>
                  selectedExport
                    ? downloadText(
                        `${outputBase}.lut.json`,
                        artifactJson(selectedExport),
                        "application/json",
                      )
                    : undefined
                }
                className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              >
                <Download className="size-3.5" /> JSON
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!selectedExport}
                onClick={() =>
                  selectedExport
                    ? downloadText(
                        `${outputBase}.h`,
                        artifactCHeader(selectedExport),
                        "text/x-c",
                      )
                    : undefined
                }
                className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              >
                <Download className="size-3.5" /> Header
              </Button>
            </div>
            <textarea
              aria-label="C array output"
              value={selectedExport?.cArray ?? ""}
              readOnly
              spellCheck={false}
              className="min-h-48 resize-y rounded border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-400 outline-none"
            />
          </div>
        </Panel>
      </div>

      {result.diagnostics.length > 0 ? (
        <div className="grid max-h-72 gap-2 overflow-auto rounded-lg border border-zinc-800 p-3">
          {result.diagnostics.map((diagnostic: ValidationDiagnostic, index) => (
            <div
              key={`${diagnostic.code}-${diagnostic.path ?? index}`}
              className={`rounded border p-3 text-xs ${diagnosticTone(diagnostic.severity)}`}
            >
              <div className="font-mono">
                {diagnostic.severity} · {diagnostic.code}
                {diagnostic.path ? ` · ${diagnostic.path}` : ""}
              </div>
              <div className="mt-1 text-sm">{diagnostic.message}</div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="rounded-lg border border-zinc-800 bg-zinc-900/30 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Waveform editor
            </h3>
            <p className="mt-1 text-xs text-zinc-600">
              Changes update project JSON. Compile IR to regenerate payloads and
              inspections.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!project || isCompiling}
            onClick={() => void compileProject()}
            className="bg-amber-400 text-zinc-950 hover:bg-amber-300"
          >
            <Play className="size-3.5" /> Compile IR
          </Button>
        </div>
        {project ? (
          <WaveformEditor
            project={project}
            profile={profile}
            selectedLayoutId={layout?.id ?? ""}
            onChange={(next) => {
              setProjectSource(`${JSON.stringify(next, null, 2)}\n`);
              setResult(emptyResult);
              setError(undefined);
            }}
          />
        ) : (
          <Empty>Decode all active payloads to begin editing.</Empty>
        )}
      </div>

      <details className="rounded-lg border border-zinc-800 bg-zinc-950/50">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-zinc-300">
          Advanced project JSON
        </summary>
        <div className="grid gap-3 border-t border-zinc-800 p-3">
          <div className="flex flex-wrap gap-2">
            <input
              ref={projectFileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event) => loadProjectFile(event.currentTarget)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => projectFileRef.current?.click()}
              className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            >
              <Upload className="size-3.5" /> Load project
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!projectSource}
              onClick={() =>
                downloadText(
                  `${profile.id}-${mode.id}.project.json`,
                  projectSource,
                  "application/json",
                )
              }
              className="border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            >
              <Download className="size-3.5" /> Save project
            </Button>
          </div>
          <textarea
            aria-label="Project JSON"
            value={projectSource}
            onChange={(event) => {
              setProjectSource(event.currentTarget.value);
              setResult(emptyResult);
              setError(undefined);
            }}
            spellCheck={false}
            className="min-h-80 resize-y rounded border border-zinc-800 bg-black p-4 font-mono text-xs leading-5 text-zinc-400 outline-none focus:border-amber-400"
          />
        </div>
      </details>

      <div className="grid gap-4 xl:grid-cols-2">
        <SelectorPanel view={result.selectorViews[0]} />
        <TimelinePanel timeline={timeline} trackId={selectedTrackId} />
      </div>
      <ByteInspector report={selectedImport} output={selectedExport} />

      {selectedImport?.roundTrip.differences.length ? (
        <Panel
          title="Round-trip differences"
          icon={AlertTriangle}
          metric={`${selectedImport.roundTrip.differences.length} bytes`}
        >
          <div className="max-h-64 overflow-auto p-3 font-mono text-xs text-rose-300">
            {selectedImport.roundTrip.differences.map((difference) => (
              <div key={difference.byteOffset} className="py-1">
                0x{difference.byteOffset.toString(16).padStart(3, "0")} ·{" "}
                {String(difference.before)} → {String(difference.after)} ·{" "}
                {difference.traces[0]?.path ?? "unmapped"}
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </section>
  );
}
