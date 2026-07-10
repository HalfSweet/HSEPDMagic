"use client";

import type {
  ControllerProfile,
  EncodedNumber,
  EncodedNumberRule,
  EpdLutProject,
  LevelRef,
  WaveformIR,
  WaveformTrack,
} from "@hsepdmagic/core";

interface WaveformEditorProps {
  readonly project: EpdLutProject;
  readonly profile: ControllerProfile;
  readonly selectedLayoutId: string;
  readonly onChange: (project: EpdLutProject) => void;
}

export const encodedNumberForRaw = (
  raw: number,
  rule: EncodedNumberRule,
): EncodedNumber => ({
  raw,
  semantic: raw + rule.semanticOffset,
  special: raw === 0 ? (rule.zeroSpecial ?? "none") : "none",
});

const cloneProject = (project: EpdLutProject): EpdLutProject =>
  JSON.parse(JSON.stringify(project)) as EpdLutProject;

const firstWaveform = (project: EpdLutProject): WaveformIR | undefined =>
  project.waveformSets[0]?.waveform;

const updateProject = (
  project: EpdLutProject,
  update: (waveform: WaveformIR) => void,
): EpdLutProject => {
  const next = cloneProject(project);
  const waveform = firstWaveform(next);
  if (!waveform) {
    throw new Error("project has no waveform set");
  }
  update(waveform);
  return next;
};

const NumberField = ({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) => (
  <input
    aria-label={label}
    type="number"
    min={0}
    max={255}
    value={value}
    onChange={(event) => {
      if (event.currentTarget.value === "") {
        return;
      }
      const next = Number(event.currentTarget.value);
      if (Number.isInteger(next) && next >= 0 && next <= 255) {
        onChange(next);
      }
    }}
    className="h-8 w-16 rounded border border-zinc-700 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20"
  />
);

const LevelField = ({
  label,
  value,
  levels,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly levels: readonly LevelRef[];
  readonly onChange: (value: LevelRef) => void;
}) => (
  <select
    aria-label={label}
    value={value}
    onChange={(event) => {
      const next = levels.find(
        (candidate) => candidate.rawCode === Number(event.currentTarget.value),
      );
      if (next) {
        onChange(next);
      }
    }}
    className="h-8 min-w-20 rounded border border-zinc-700 bg-zinc-950 px-2 font-mono text-xs text-zinc-100 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
  >
    {levels.map((level) => (
      <option key={level.rawCode} value={level.rawCode}>
        {level.rawCode} · {level.displayName}
      </option>
    ))}
  </select>
);

const paletteLevels = (
  waveform: WaveformIR,
  track: WaveformTrack,
): readonly LevelRef[] =>
  waveform.levelPalettes.find(
    (candidate) => candidate.id === track.levelPaletteId,
  )?.levels ?? [];

function SsdEditor({
  project,
  profile,
  onChange,
}: Omit<WaveformEditorProps, "selectedLayoutId">) {
  const waveform = firstWaveform(project);
  if (!waveform?.sharedTiming) {
    return (
      <EmptyEditor message="Compile an SSD payload to create the matrix." />
    );
  }

  const updateTiming = (
    groupIndex: number,
    phaseIndex: number | undefined,
    raw: number,
  ) => {
    onChange(
      updateProject(project, (nextWaveform) => {
        const group = nextWaveform.sharedTiming?.[groupIndex];
        if (!group) {
          return;
        }
        if (phaseIndex === undefined) {
          (group as { repeat: EncodedNumber }).repeat = encodedNumberForRaw(
            raw,
            profile.timingEncoding.repeat,
          );
          return;
        }
        const phase = group.phases[phaseIndex];
        if (phase) {
          (phase as { frames: EncodedNumber }).frames = encodedNumberForRaw(
            raw,
            profile.timingEncoding.frames,
          );
        }
      }),
    );
  };

  const updateLevel = (
    trackIndex: number,
    levelIndex: number,
    level: LevelRef,
  ) => {
    onChange(
      updateProject(project, (nextWaveform) => {
        const track = nextWaveform.tracks[trackIndex];
        if (track?.phaseLevels) {
          (track.phaseLevels as LevelRef[])[levelIndex] = level;
        }
      }),
    );
  };

  return (
    <div className="grid gap-5">
      <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70">
        <div className="border-b border-zinc-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-zinc-100">Shared timing</h3>
          <p className="mt-1 text-xs text-zinc-500">
            TP=0 is skip. RP=0 is one cycle.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-xs">
            <thead className="bg-zinc-900 text-zinc-500">
              <tr>
                <th className="px-3 py-2 font-medium">Group</th>
                {waveform.sharedTiming[0]?.phases.map((phase) => (
                  <th key={phase.label} className="px-3 py-2 font-medium">
                    {phase.label}
                  </th>
                ))}
                <th className="px-3 py-2 font-medium">Repeat raw</th>
                <th className="px-3 py-2 font-medium">Semantic</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {waveform.sharedTiming.map((group, groupIndex) => (
                <tr key={group.index}>
                  <td className="px-3 py-2 font-mono text-amber-300">
                    G{group.index}
                  </td>
                  {group.phases.map((phase, phaseIndex) => (
                    <td key={phase.label} className="px-3 py-2">
                      <NumberField
                        label={`group ${group.index} phase ${phaseIndex} frames`}
                        value={phase.frames.raw}
                        onChange={(raw) =>
                          updateTiming(groupIndex, phaseIndex, raw)
                        }
                      />
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    <NumberField
                      label={`group ${group.index} repeat`}
                      value={group.repeat.raw}
                      onChange={(raw) =>
                        updateTiming(groupIndex, undefined, raw)
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    ×{group.repeat.semantic}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70">
        <div className="border-b border-zinc-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-zinc-100">Level matrix</h3>
          <p className="mt-1 text-xs text-zinc-500">
            Five tracks × forty phases. Scroll horizontally for all groups.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-max text-left text-xs">
            <thead className="bg-zinc-900 text-zinc-500">
              <tr>
                <th className="sticky left-0 z-10 bg-zinc-900 px-3 py-2 font-medium">
                  Track
                </th>
                {waveform.sharedTiming.flatMap((group) =>
                  group.phases.map((_, phaseIndex) => (
                    <th
                      key={`${group.index}-${phaseIndex}`}
                      className="px-2 py-2 text-center font-medium"
                    >
                      {group.index}.{phaseIndex}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800">
              {waveform.tracks.map((track, trackIndex) => {
                const levels = paletteLevels(waveform, track);
                return (
                  <tr key={track.id}>
                    <th className="sticky left-0 z-10 whitespace-nowrap bg-zinc-950 px-3 py-2 font-mono font-medium text-cyan-300">
                      {track.rawName}
                      <span className="ml-2 text-[10px] text-zinc-600">
                        {track.role}
                      </span>
                    </th>
                    {track.phaseLevels?.map((level, levelIndex) => (
                      <td key={levelIndex} className="px-1.5 py-2">
                        <LevelField
                          label={`${track.rawName} phase ${levelIndex} level`}
                          value={level.rawCode}
                          levels={levels}
                          onChange={(next) =>
                            updateLevel(trackIndex, levelIndex, next)
                          }
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function UcEditor({
  project,
  profile,
  selectedLayoutId,
  onChange,
}: WaveformEditorProps) {
  const waveform = firstWaveform(project);
  const layout = profile.payloadLayouts.find(
    (candidate) => candidate.id === selectedLayoutId,
  );
  const trackIndex = waveform?.tracks.findIndex(
    (candidate) => candidate.id === layout?.trackId,
  );
  const track =
    waveform && trackIndex !== undefined && trackIndex >= 0
      ? waveform.tracks[trackIndex]
      : undefined;
  if (
    !waveform ||
    !track?.states ||
    trackIndex === undefined ||
    trackIndex < 0
  ) {
    return (
      <EmptyEditor message="This mode has no editable track for the selected layout." />
    );
  }
  const levels = paletteLevels(waveform, track);

  const updateStateNumber = (
    stateIndex: number,
    frameIndex: number | undefined,
    raw: number,
  ) => {
    onChange(
      updateProject(project, (nextWaveform) => {
        const state = nextWaveform.tracks[trackIndex]?.states?.[stateIndex];
        if (!state) {
          return;
        }
        if (frameIndex === undefined) {
          (state as { repeat: EncodedNumber }).repeat = encodedNumberForRaw(
            raw,
            profile.timingEncoding.repeat,
          );
          return;
        }
        const frame = state.frames[frameIndex];
        if (frame) {
          (state.frames as EncodedNumber[])[frameIndex] = encodedNumberForRaw(
            raw,
            profile.timingEncoding.frames,
          );
        }
      }),
    );
  };

  const updateStateLevel = (
    stateIndex: number,
    phaseIndex: number,
    level: LevelRef,
  ) => {
    onChange(
      updateProject(project, (nextWaveform) => {
        const state = nextWaveform.tracks[trackIndex]?.states?.[stateIndex];
        if (state) {
          (state.levelSelection as LevelRef[])[phaseIndex] = level;
        }
      }),
    );
  };

  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">
            {track.rawName} state table
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            {track.states.length} active states · repeat 0 or all-zero frames
            stop the waveform
          </p>
        </div>
        <span className="rounded border border-cyan-800 bg-cyan-950/40 px-2 py-1 font-mono text-[11px] text-cyan-300">
          {layout?.displayName}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-[76rem] w-full text-left text-xs">
          <thead className="bg-zinc-900 text-zinc-500">
            <tr>
              <th className="px-3 py-2 font-medium">State</th>
              {[0, 1, 2, 3].map((index) => (
                <th key={`level-${index}`} className="px-3 py-2 font-medium">
                  L{index}
                </th>
              ))}
              {[0, 1, 2, 3].map((index) => (
                <th key={`frame-${index}`} className="px-3 py-2 font-medium">
                  F{index}
                </th>
              ))}
              <th className="px-3 py-2 font-medium">Repeat</th>
              <th className="px-3 py-2 font-medium">Meaning</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {track.states.map((state, stateIndex) => {
              const allFramesZero = state.frames.every(
                (frame) => frame.semantic === 0,
              );
              const stops = state.repeat.special === "stop" || allFramesZero;
              return (
                <tr key={state.index}>
                  <td className="px-3 py-2 font-mono text-amber-300">
                    S{state.index}
                  </td>
                  {state.levelSelection.map((level, phaseIndex) => (
                    <td key={`level-${phaseIndex}`} className="px-2 py-2">
                      <LevelField
                        label={`${track.rawName} state ${state.index} phase ${phaseIndex} level`}
                        value={level.rawCode}
                        levels={levels}
                        onChange={(next) =>
                          updateStateLevel(stateIndex, phaseIndex, next)
                        }
                      />
                    </td>
                  ))}
                  {state.frames.map((frame, frameIndex) => (
                    <td key={`frame-${frameIndex}`} className="px-2 py-2">
                      <NumberField
                        label={`${track.rawName} state ${state.index} frame ${frameIndex}`}
                        value={frame.raw}
                        onChange={(raw) =>
                          updateStateNumber(stateIndex, frameIndex, raw)
                        }
                      />
                    </td>
                  ))}
                  <td className="px-2 py-2">
                    <NumberField
                      label={`${track.rawName} state ${state.index} repeat`}
                      value={state.repeat.raw}
                      onChange={(raw) =>
                        updateStateNumber(stateIndex, undefined, raw)
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-mono">
                    <span className={stops ? "text-rose-300" : "text-zinc-400"}>
                      {stops ? "STOP" : `×${state.repeat.semantic}`}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EmptyEditor({ message }: { readonly message: string }) {
  return (
    <div className="rounded-lg border border-dashed border-zinc-700 bg-zinc-950/40 p-8 text-center font-mono text-xs text-zinc-500">
      {message}
    </div>
  );
}

export function WaveformEditor(props: WaveformEditorProps) {
  const waveform = firstWaveform(props.project);
  if (!waveform) {
    return <EmptyEditor message="Compile payloads to create a waveform." />;
  }
  return waveform.storageModel === "ssdSharedTiming" ? (
    <SsdEditor
      project={props.project}
      profile={props.profile}
      onChange={props.onChange}
    />
  ) : (
    <UcEditor {...props} />
  );
}
