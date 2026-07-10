import {
  decodeRawPayload,
  encodeRawPayload,
  encodeWaveformPayload,
  formatCArray,
  parseCArray,
} from "./codecs.js";
import {
  inspectRawArtifactRoundTrip,
  renderSelectorContextView,
  renderWaveformTimeline,
} from "./renderers.js";
import {
  assertNoErrors,
  findControllerMode,
  findPayloadLayout,
  findPayloadLayoutByCommand,
  validateProjectWithProfile,
  ValidationError,
} from "./validators.js";
import type {
  ByteDifference,
  SelectorContextView,
  WaveformTimeline,
} from "./renderers.js";
import type {
  ArtifactFormat,
  CodecTrace,
  ControllerProfile,
  EpdLutProject,
  PayloadLayout,
  RawArtifact,
  ValidationDiagnostic,
  WaveformIR,
  WaveformSet,
} from "./schema.js";

interface ProjectPayloadBase {
  readonly id: string;
  readonly controllerModeId: string;
  readonly layoutId?: string;
  readonly commandByte?: number;
  readonly waveformSetId?: string;
  readonly displayName?: string;
  readonly provenance?: string;
}

export type ProjectPayloadInput =
  | (ProjectPayloadBase & {
      readonly format: "cArray";
      readonly source: string;
    })
  | (ProjectPayloadBase & {
      readonly format: "binaryBlob" | "registerPayload";
      readonly bytes: Iterable<number>;
    });

export interface CompileProjectOptions {
  readonly waveformSetId?: string;
  readonly layoutIds?: readonly string[];
  readonly artifactIdPrefix?: string;
}

export interface ExportRawArtifactOptions {
  readonly cIdentifier?: string;
  readonly cColumns?: number;
}

export interface CompileProjectExportOptions extends CompileProjectOptions {
  readonly cIdentifierPrefix?: string;
  readonly cColumns?: number;
}

export interface RawArtifactExport {
  readonly id: string;
  readonly profileId: string;
  readonly controllerModeId: string;
  readonly format: ArtifactFormat;
  readonly layoutId?: string;
  readonly commandByte?: number;
  readonly bytes: readonly number[];
  readonly cIdentifier: string;
  readonly cArray: string;
}

export interface CompileProjectArtifactsResult {
  readonly artifacts: readonly RawArtifact[];
  readonly diagnostics: readonly ValidationDiagnostic[];
}

export interface CompileProjectExportsResult {
  readonly exports: readonly RawArtifactExport[];
  readonly diagnostics: readonly ValidationDiagnostic[];
}

export interface ProjectImportInspection {
  readonly id: string;
  readonly layoutId?: string;
  readonly format: ArtifactFormat;
  readonly commandByte?: number;
  readonly diagnostics: readonly ValidationDiagnostic[];
  readonly bytes: readonly number[];
  readonly traces: readonly CodecTrace[];
  readonly roundTrip: {
    readonly waveformRoundTrip: boolean;
    readonly originalLength: number;
    readonly encodedLength: number;
    readonly differences: readonly ByteDifference[];
  };
}

export interface ProjectTimelineReport extends WaveformTimeline {
  readonly waveformSetId: string;
  readonly controllerModeId: string;
}

export interface CompileProjectInspectionResult extends CompileProjectExportsResult {
  readonly imports: readonly ProjectImportInspection[];
  readonly timelines: readonly ProjectTimelineReport[];
  readonly selectorViews: readonly SelectorContextView[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasErrors = (diagnostics: readonly ValidationDiagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");

const caughtDiagnostics = (
  caught: unknown,
): readonly ValidationDiagnostic[] => {
  if (caught instanceof ValidationError) {
    return caught.diagnostics;
  }
  return [
    {
      severity: "error",
      code: "compile.failed",
      message: caught instanceof Error ? caught.message : "compile failed",
    },
  ];
};

const bytesFromInput = (input: ProjectPayloadInput): readonly number[] =>
  input.format === "cArray" ? parseCArray(input.source) : [...input.bytes];

const inputValidationError = (
  code: string,
  message: string,
  path: string,
): ValidationError =>
  new ValidationError([{ severity: "error", code, message, path }]);

const resolveInputLayout = (
  profile: ControllerProfile,
  input: ProjectPayloadInput,
): PayloadLayout => {
  const byId = input.layoutId
    ? findPayloadLayout(profile, input.layoutId)
    : undefined;
  const byCommand =
    input.commandByte !== undefined
      ? findPayloadLayoutByCommand(profile, input.commandByte)
      : undefined;
  if (input.layoutId && !byId) {
    throw inputValidationError(
      "project.inputUnknownLayout",
      `profile ${profile.id} does not define ${input.layoutId}`,
      `payloads.${input.id}.layoutId`,
    );
  }
  if (input.commandByte !== undefined && !byCommand) {
    throw inputValidationError(
      "project.inputUnknownCommand",
      `profile ${profile.id} does not define command 0x${input.commandByte
        .toString(16)
        .padStart(2, "0")}`,
      `payloads.${input.id}.commandByte`,
    );
  }
  if (byId && byCommand && byId.id !== byCommand.id) {
    throw inputValidationError(
      "project.inputLayoutCommandMismatch",
      `layout ${byId.id} does not match command 0x${input.commandByte
        ?.toString(16)
        .padStart(2, "0")}`,
      `payloads.${input.id}.commandByte`,
    );
  }
  const layout = byId ?? byCommand;
  if (!layout) {
    throw inputValidationError(
      "project.inputMissingLayoutSelector",
      `payload ${input.id} requires layoutId or commandByte`,
      `payloads.${input.id}`,
    );
  }
  return layout;
};

const mergeWaveforms = (
  id: string,
  left: WaveformIR,
  right: WaveformIR,
): WaveformIR => {
  if (left.storageModel !== right.storageModel) {
    throw new Error(
      `cannot merge ${left.storageModel} with ${right.storageModel}`,
    );
  }
  const ids = new Set(left.tracks.map((track) => track.id));
  right.tracks.forEach((track) => {
    if (ids.has(track.id)) {
      throw new Error(`duplicate waveform track ${track.id}`);
    }
  });
  return {
    id,
    storageModel: left.storageModel,
    tracks: [...left.tracks, ...right.tracks],
    levelPalettes: left.levelPalettes,
    ...(left.sharedTiming ? { sharedTiming: left.sharedTiming } : {}),
    ...(left.globalFields ? { globalFields: left.globalFields } : {}),
    rawBindings: {
      ...(left.rawBindings ?? {}),
      ...(right.rawBindings ?? {}),
    },
  };
};

export const projectFromPayloads = (
  profile: ControllerProfile,
  inputs: readonly ProjectPayloadInput[],
): EpdLutProject => {
  if (inputs.length === 0) {
    throw new Error("at least one payload is required");
  }
  const rawArtifacts: RawArtifact[] = [];
  const waveformSets = new Map<string, WaveformSet>();

  inputs.forEach((input) => {
    const layout = resolveInputLayout(profile, input);
    const decoded = decodeRawPayload(input.id, profile, bytesFromInput(input), {
      format: input.format,
      controllerModeId: input.controllerModeId,
      layoutId: layout.id,
      ...(input.commandByte !== undefined
        ? { commandByte: input.commandByte }
        : layout.commandByte !== undefined
          ? { commandByte: layout.commandByte }
          : {}),
      ...(input.provenance ? { provenance: input.provenance } : {}),
    });
    assertNoErrors(decoded.diagnostics);
    rawArtifacts.push(decoded.rawArtifact);
    if (!decoded.waveform) {
      throw new Error(`payload ${input.id} did not decode to a waveform`);
    }

    const setId = input.waveformSetId ?? `${input.controllerModeId}.set`;
    const existing = waveformSets.get(setId);
    if (existing && existing.controllerModeId !== input.controllerModeId) {
      throw new Error(`waveform set ${setId} mixes controller modes`);
    }
    const waveform = {
      ...decoded.waveform,
      id: `${setId}.waveform`,
    };
    const nextWaveform = existing
      ? mergeWaveforms(`${setId}.waveform`, existing.waveform, waveform)
      : waveform;
    waveformSets.set(setId, {
      id: setId,
      displayName: input.displayName ?? existing?.displayName ?? setId,
      controllerModeId: input.controllerModeId,
      storageModel: nextWaveform.storageModel,
      waveform: nextWaveform,
    });
  });

  const project: EpdLutProject = {
    schemaVersion: 2,
    profileId: profile.id,
    selectorContexts: [],
    waveformSets: [...waveformSets.values()],
    rawArtifacts,
  };
  assertNoErrors(validateProjectWithProfile(project, profile));
  return project;
};

const matchingLayouts = (
  set: WaveformSet,
  profile: ControllerProfile,
  layoutIds: readonly string[] | undefined,
): PayloadLayout[] => {
  const mode = findControllerMode(profile, set.controllerModeId);
  if (!mode) {
    throw new Error(`unknown controller mode ${set.controllerModeId}`);
  }
  const layouts =
    layoutIds?.map((layoutId) => {
      const layout = findPayloadLayout(profile, layoutId);
      if (!layout) {
        throw new Error(`profile ${profile.id} does not define ${layoutId}`);
      }
      return layout;
    }) ?? profile.payloadLayouts;
  const trackIds = new Set(set.waveform.tracks.map((track) => track.id));
  return layouts.filter(
    (layout) =>
      !layout.trackId ||
      (mode.activeTrackIds.includes(layout.trackId) &&
        trackIds.has(layout.trackId)),
  );
};

const baseArtifactForLayout = (
  project: EpdLutProject,
  set: WaveformSet,
  profile: ControllerProfile,
  layout: PayloadLayout,
): RawArtifact | undefined => {
  const bindings = set.waveform.rawBindings ?? {};
  const artifactIds = layout.trackId
    ? [bindings[layout.trackId]].filter(
        (value): value is string => value !== undefined,
      )
    : [
        ...new Set(
          profile.trackDefinitions.flatMap((track) => {
            const artifactId = bindings[track.id];
            return artifactId ? [artifactId] : [];
          }),
        ),
      ];
  if (artifactIds.length === 0) {
    return undefined;
  }
  if (artifactIds.length !== 1) {
    throw new Error(`layout ${layout.id} maps to multiple base artifacts`);
  }
  const artifact = project.rawArtifacts.find(
    (candidate) => candidate.id === artifactIds[0],
  );
  if (!artifact) {
    throw new Error(`missing base artifact ${artifactIds[0]}`);
  }
  return artifact;
};

export const compileProjectArtifacts = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectOptions = {},
): RawArtifact[] => {
  assertNoErrors(validateProjectWithProfile(project, profile));
  const sets = options.waveformSetId
    ? project.waveformSets.filter((set) => set.id === options.waveformSetId)
    : project.waveformSets;
  if (options.waveformSetId && sets.length === 0) {
    throw new Error(
      `project does not contain waveform set ${options.waveformSetId}`,
    );
  }
  return sets.flatMap((set) => {
    const layouts = matchingLayouts(set, profile, options.layoutIds);
    if (layouts.length === 0) {
      throw new Error(`waveform set ${set.id} has no matching layouts`);
    }
    return layouts.map((layout) => {
      const baseArtifact = baseArtifactForLayout(project, set, profile, layout);
      return encodeWaveformPayload(
        `${options.artifactIdPrefix ?? set.id}.${layout.id}`,
        set.waveform,
        profile,
        layout.id,
        {
          controllerModeId: set.controllerModeId,
          ...(baseArtifact ? { baseArtifact } : {}),
        },
      );
    });
  });
};

export const compileProjectArtifactsResult = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectOptions = {},
): CompileProjectArtifactsResult => {
  const diagnostics = validateProjectWithProfile(project, profile);
  if (hasErrors(diagnostics)) {
    return { artifacts: [], diagnostics };
  }
  try {
    return {
      artifacts: compileProjectArtifacts(project, profile, options),
      diagnostics,
    };
  } catch (caught) {
    return {
      artifacts: [],
      diagnostics: [...diagnostics, ...caughtDiagnostics(caught)],
    };
  }
};

const cIdentifierFromId = (id: string): string => {
  const normalized = id.replace(/\W/g, "_").replace(/_+/g, "_");
  const identifier = normalized.length > 0 ? normalized : "lut";
  return /^[A-Za-z_]/.test(identifier) ? identifier : `lut_${identifier}`;
};

export const exportRawArtifact = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  options: ExportRawArtifactOptions = {},
): RawArtifactExport => {
  const bytes = [...encodeRawPayload(artifact, profile)];
  const cIdentifier = options.cIdentifier ?? cIdentifierFromId(artifact.id);
  return {
    id: artifact.id,
    profileId: artifact.profileId,
    controllerModeId: artifact.controllerModeId,
    format: artifact.format,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    ...(artifact.commandByte !== undefined
      ? { commandByte: artifact.commandByte }
      : {}),
    bytes,
    cIdentifier,
    cArray: formatCArray(cIdentifier, bytes, options.cColumns),
  };
};

export const compileProjectExports = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectExportOptions = {},
): RawArtifactExport[] =>
  compileProjectArtifacts(project, profile, options).map((artifact) =>
    exportRawArtifact(artifact, profile, {
      cIdentifier: cIdentifierFromId(
        `${options.cIdentifierPrefix ?? ""}${artifact.id}`,
      ),
      ...(options.cColumns !== undefined ? { cColumns: options.cColumns } : {}),
    }),
  );

export const compileProjectExportsResult = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectExportOptions = {},
): CompileProjectExportsResult => {
  const result = compileProjectArtifactsResult(project, profile, options);
  if (hasErrors(result.diagnostics)) {
    return { exports: [], diagnostics: result.diagnostics };
  }
  try {
    return {
      exports: result.artifacts.map((artifact) =>
        exportRawArtifact(artifact, profile, {
          cIdentifier: cIdentifierFromId(
            `${options.cIdentifierPrefix ?? ""}${artifact.id}`,
          ),
          ...(options.cColumns !== undefined
            ? { cColumns: options.cColumns }
            : {}),
        }),
      ),
      diagnostics: result.diagnostics,
    };
  } catch (caught) {
    return {
      exports: [],
      diagnostics: [...result.diagnostics, ...caughtDiagnostics(caught)],
    };
  }
};

const inspectProjectImports = (
  project: EpdLutProject,
  profile: ControllerProfile,
): readonly ProjectImportInspection[] =>
  project.rawArtifacts.map((artifact) => {
    const inspection = inspectRawArtifactRoundTrip(artifact, profile);
    return {
      id: artifact.id,
      ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
      format: artifact.format,
      ...(artifact.commandByte !== undefined
        ? { commandByte: artifact.commandByte }
        : {}),
      diagnostics: inspection.diagnostics,
      bytes: inspection.bytes,
      traces: inspection.traces,
      roundTrip: {
        waveformRoundTrip: inspection.waveformRoundTrip,
        originalLength: inspection.originalLength,
        encodedLength: inspection.encodedLength,
        differences: inspection.differences,
      },
    };
  });

const renderProjectTimelines = (
  project: EpdLutProject,
  profile: ControllerProfile,
): readonly ProjectTimelineReport[] =>
  project.waveformSets.map((set) => ({
    waveformSetId: set.id,
    controllerModeId: set.controllerModeId,
    ...renderWaveformTimeline(set.waveform, profile),
  }));

const renderProjectSelectorViews = (
  project: EpdLutProject,
  profile: ControllerProfile,
): readonly SelectorContextView[] => {
  const contextIds = new Set(
    project.waveformSets.flatMap((set) => {
      const mode = findControllerMode(profile, set.controllerModeId);
      return mode ? [mode.selectorContextId] : [];
    }),
  );
  const contexts = [
    ...profile.selectorContexts,
    ...project.selectorContexts,
  ].filter((context) => contextIds.has(context.id));
  return contexts.map(renderSelectorContextView);
};

export const compileProjectInspectionResult = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectExportOptions = {},
): CompileProjectInspectionResult => {
  const imports = inspectProjectImports(project, profile);
  const compileResult = compileProjectExportsResult(project, profile, options);
  return {
    imports,
    timelines: renderProjectTimelines(project, profile),
    selectorViews: renderProjectSelectorViews(project, profile),
    exports: compileResult.exports,
    diagnostics: [
      ...imports.flatMap((entry) => entry.diagnostics),
      ...compileResult.diagnostics,
    ],
  };
};

export const formatProjectJson = (
  project: EpdLutProject,
  profile?: ControllerProfile,
): string => {
  if (profile) {
    assertNoErrors(validateProjectWithProfile(project, profile));
  }
  return `${JSON.stringify(project, null, 2)}\n`;
};

export const parseProjectJson = (
  source: string,
  profile: ControllerProfile,
): EpdLutProject => {
  const parsed: unknown = JSON.parse(source);
  if (!isRecord(parsed)) {
    throw new ValidationError([
      {
        severity: "error",
        code: "project.invalidProject",
        message: "project JSON must be an object",
      },
    ]);
  }
  const project = parsed as unknown as EpdLutProject;
  assertNoErrors(validateProjectWithProfile(project, profile));
  return project;
};
