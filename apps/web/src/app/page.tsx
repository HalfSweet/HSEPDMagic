import {
  Activity,
  Braces,
  CircuitBoard,
  Cpu,
  FileCode2,
  GitBranch,
  Table2,
} from "lucide-react";

import {
  builtInProfiles,
  validateControllerProfile,
  validateSelectorContext,
  validateWaveformWithProfile,
} from "@hsepdmagic/core";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  CompileWorkspace,
  type CompileProfileOption,
} from "./compile-workspace";

const pipeline = [
  "Selector Context",
  "Waveform IR",
  "Controller Profile",
  "LUT Artifact",
] as const;

const profileReports = builtInProfiles.map((profile) => {
  const profileDiagnostics = validateControllerProfile(profile);
  const selectorDiagnostics =
    profile.selectorContexts?.flatMap(validateSelectorContext) ?? [];
  const waveformDiagnostics = validateWaveformWithProfile(
    {
      id: `${profile.id}-empty-workspace`,
      storageModel: profile.storageModels[0],
      tracks: profile.trackDefinitions.map((track) => ({
        id: track.id,
        rawName: track.rawName,
        role: track.role,
        levelPaletteId: track.paletteId,
      })),
      levelPalettes: profile.levelPalettes,
    },
    profile,
  );

  return {
    profile,
    profileDiagnostics,
    selectorDiagnostics,
    waveformDiagnostics,
  };
});

const compileProfiles: CompileProfileOption[] = builtInProfiles.map(
  (profile) => {
    const selectorContext = profile.selectorContexts?.[0];

    return {
      id: profile.id,
      vendor: profile.vendor,
      family: profile.family,
      ...(selectorContext ? { selectorContextId: selectorContext.id } : {}),
      layouts:
        profile.payloadLayouts?.map((layout) => ({
          id: layout.id,
          displayName: layout.displayName,
          ...(layout.commandByte !== undefined
            ? { commandByte: layout.commandByte }
            : {}),
          ...(layout.payloadLength !== undefined
            ? { payloadLength: layout.payloadLength }
            : {}),
        })) ?? [],
    };
  },
);

export default function Home() {
  return (
    <main className="min-h-screen bg-[oklch(0.985_0.004_95)] text-zinc-950">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-4 sm:px-6 lg:px-8">
        <header className="grid gap-4 border-b border-zinc-200 pb-4 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-zinc-500">
              <CircuitBoard className="size-4 text-cyan-700" />
              E-paper LUT compiler workspace
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold tracking-normal text-zinc-950 sm:text-4xl">
                HSEPDMagic
              </h1>
              <p className="max-w-3xl text-sm leading-6 text-zinc-600">
                只设计 LUT：selector class 解释 track，Waveform IR 描述波形，
                profile codec 负责 payload 布局。
              </p>
            </div>
          </div>
          <nav className="flex flex-wrap gap-2" aria-label="Profile shortcuts">
            {profileReports.map(({ profile }) => (
              <a
                key={profile.id}
                href={`#${profile.id}`}
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                )}
              >
                <Cpu className="size-3.5" />
                {profile.family}
              </a>
            ))}
          </nav>
        </header>

        <section className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-3 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-800">
            <GitBranch className="size-4 text-amber-700" />
            Core pipeline
          </div>
          <ol className="grid gap-2 md:grid-cols-4">
            {pipeline.map((step, index) => (
              <li
                key={step}
                className="flex min-h-16 items-center justify-between rounded-md border border-zinc-200 bg-zinc-50 px-3 text-sm"
              >
                <span className="font-medium text-zinc-900">{step}</span>
                <span className="font-mono text-xs text-zinc-500">
                  {String(index + 1).padStart(2, "0")}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <CompileWorkspace profiles={compileProfiles} />

        <section className="grid gap-4 lg:grid-cols-2">
          {profileReports.map(
            ({
              profile,
              profileDiagnostics,
              selectorDiagnostics,
              waveformDiagnostics,
            }) => {
              const diagnostics = [
                ...profileDiagnostics,
                ...selectorDiagnostics,
                ...waveformDiagnostics,
              ];
              const hasErrors = diagnostics.some(
                (diagnostic) => diagnostic.severity === "error",
              );

              return (
                <article
                  id={profile.id}
                  key={profile.id}
                  className="grid gap-4 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-500">
                        {profile.vendor}
                      </div>
                      <h2 className="mt-1 text-xl font-semibold tracking-normal">
                        {profile.family}
                      </h2>
                    </div>
                    <span
                      className={cn(
                        "rounded-md border px-2 py-1 text-xs font-medium",
                        hasErrors
                          ? "border-rose-200 bg-rose-50 text-rose-700"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700",
                      )}
                    >
                      {hasErrors ? "has diagnostics" : "validated"}
                    </span>
                  </div>

                  <div className="grid divide-y divide-zinc-200 border-y border-zinc-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                    <Metric
                      icon={Table2}
                      label="Tracks"
                      value={profile.trackDefinitions.length}
                    />
                    <Metric
                      icon={Braces}
                      label="Palettes"
                      value={profile.levelPalettes.length}
                    />
                    <Metric
                      icon={FileCode2}
                      label="Payloads"
                      value={
                        profile.payloadLayouts?.length ??
                        profile.payloadKinds.length
                      }
                    />
                  </div>

                  <div className="overflow-hidden rounded-md border border-zinc-200">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-zinc-50 text-xs uppercase text-zinc-500">
                        <tr>
                          <th className="px-3 py-2 font-medium">Raw track</th>
                          <th className="px-3 py-2 font-medium">Role</th>
                          <th className="px-3 py-2 font-medium">Palette</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {profile.trackDefinitions.map((track) => (
                          <tr key={track.id}>
                            <td className="px-3 py-2 font-mono text-xs">
                              {track.rawName}
                            </td>
                            <td className="px-3 py-2">{track.role}</td>
                            <td className="px-3 py-2 text-zinc-600">
                              {track.paletteId}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {profile.payloadLayouts?.length ? (
                    <div className="grid gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <FileCode2 className="size-4 text-amber-700" />
                        Payload layouts
                      </div>
                      <div className="overflow-hidden rounded-md border border-zinc-200">
                        <table className="w-full text-left text-sm">
                          <thead className="bg-zinc-50 text-xs uppercase text-zinc-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">Layout</th>
                              <th className="px-3 py-2 font-medium">Cmd</th>
                              <th className="px-3 py-2 font-medium">Bytes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {profile.payloadLayouts.map((layout) => (
                              <tr key={layout.id}>
                                <td className="px-3 py-2 text-zinc-700">
                                  {layout.displayName}
                                </td>
                                <td className="px-3 py-2 font-mono text-xs">
                                  {layout.commandByte === undefined
                                    ? "-"
                                    : `0x${layout.commandByte
                                        .toString(16)
                                        .padStart(2, "0")
                                        .toUpperCase()}`}
                                </td>
                                <td className="px-3 py-2 font-mono text-xs">
                                  {layout.payloadLength ?? "var"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  <div className="grid gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Activity className="size-4 text-cyan-700" />
                      Selector contexts
                    </div>
                    <div className="grid gap-2">
                      {profile.selectorContexts?.map((context) => (
                        <div
                          key={context.id}
                          className="rounded-md border border-zinc-200 bg-zinc-50 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-xs text-zinc-700">
                              {context.id}
                            </span>
                            <span className="text-xs text-zinc-500">
                              {context.kind}
                            </span>
                          </div>
                          <div className="mt-3 grid gap-2">
                            {context.trackBindings.map((binding) => (
                              <div
                                key={`${binding.classId}-${binding.trackId}`}
                                className="grid grid-cols-[5rem_1fr_auto] items-center gap-2 text-xs"
                              >
                                <span className="font-mono text-zinc-500">
                                  {binding.classId}
                                </span>
                                <span className="font-mono text-zinc-900">
                                  {binding.rawTrackName}
                                </span>
                                {binding.aliasOf ? (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                                    alias
                                  </span>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </article>
              );
            },
          )}
        </section>
      </div>
    </main>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
}) {
  return (
    <div className="p-3">
      <div className="flex items-center gap-2 text-xs text-zinc-500">
        <Icon className="size-3.5 text-zinc-700" />
        {label}
      </div>
      <div className="mt-2 font-mono text-2xl text-zinc-950">{value}</div>
    </div>
  );
}
