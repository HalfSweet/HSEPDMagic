"use client";

import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Play,
  RefreshCcw,
  Table2,
} from "lucide-react";
import { useMemo, useState } from "react";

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
  readonly layoutId?: string;
  readonly commandByte?: number;
  readonly bytes: readonly number[];
  readonly cIdentifier: string;
  readonly cArray: string;
}

interface CompileTrace {
  readonly path: string;
  readonly byteOffset: number;
  readonly bitRange?: readonly [number, number];
}

interface CompileImportReport {
  readonly id: string;
  readonly layoutId?: string;
  readonly traces: readonly CompileTrace[];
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
  };
};

const compileExportFromUnknown = (value: unknown): CompileArtifactExport => {
  if (!isRecord(value)) {
    throw new Error("compile export must be an object");
  }

  const id = optionalString(value, "id");
  const bytes = value.bytes;
  const cIdentifier = optionalString(value, "cIdentifier");
  const cArray = optionalString(value, "cArray");

  if (
    !id ||
    !cIdentifier ||
    !cArray ||
    !Array.isArray(bytes) ||
    bytes.some((byte) => typeof byte !== "number")
  ) {
    throw new Error("compile export is missing required fields");
  }

  return {
    id,
    ...(optionalString(value, "layoutId") !== undefined
      ? { layoutId: optionalString(value, "layoutId") }
      : {}),
    ...(optionalNumber(value, "commandByte") !== undefined
      ? { commandByte: optionalNumber(value, "commandByte") }
      : {}),
    bytes,
    cIdentifier,
    cArray,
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

export function CompileWorkspace({ profiles }: CompileWorkspaceProps) {
  const firstProfile = profiles[0];
  const firstLayout = firstProfile?.layouts[0];
  const [profileId, setProfileId] = useState(firstProfile?.id ?? "");
  const [layoutId, setLayoutId] = useState(firstLayout?.id ?? "");
  const [payloadSource, setPayloadSource] = useState(() =>
    firstProfile ? samplePayload(firstProfile, firstLayout) : "",
  );
  const [exports, setExports] = useState<readonly CompileArtifactExport[]>([]);
  const [imports, setImports] = useState<readonly CompileImportReport[]>([]);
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
  const visibleTraces = selectedImport?.traces.slice(0, 64) ?? [];

  if (!selectedProfile || !selectedLayout) {
    return null;
  }

  const resetSample = (profile = selectedProfile, layout = selectedLayout) => {
    setPayloadSource(samplePayload(profile, layout));
    setExports([]);
    setImports([]);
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

  const compile = async () => {
    setIsCompiling(true);
    setError(undefined);
    setExports([]);
    setImports([]);

    try {
      const response = await fetch("/api/compile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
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
        }),
      });
      const json: unknown = await response.json();

      if (!isRecord(json)) {
        throw new Error("compile response must be an object");
      }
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

      setExports(nextExports.map(compileExportFromUnknown));
      setImports(nextImports.map(compileImportFromUnknown));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "compile failed");
    } finally {
      setIsCompiling(false);
    }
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

          <label className="grid gap-1.5 text-sm font-medium text-zinc-700">
            Payload
            <textarea
              value={payloadSource}
              onChange={(event) => {
                setPayloadSource(event.target.value);
                setExports([]);
                setImports([]);
                setError(undefined);
              }}
              spellCheck={false}
              className="min-h-80 resize-y rounded-md border border-zinc-300 bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-50 outline-none transition focus:border-cyan-600 focus:ring-3 focus:ring-cyan-600/20"
            />
          </label>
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

          <label className="grid gap-1.5 text-sm font-medium text-zinc-700">
            C array
            <textarea
              value={selectedExport?.cArray ?? ""}
              readOnly
              spellCheck={false}
              className="min-h-80 resize-y rounded-md border border-zinc-300 bg-zinc-50 p-3 font-mono text-xs leading-5 text-zinc-900 outline-none"
            />
          </label>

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
