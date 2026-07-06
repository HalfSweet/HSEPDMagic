import {
  decodeRawPayload,
  encodeRawPayload,
  encodeWaveformPayload,
  formatCArray,
} from "./codecs.js";
import {
  inspectRawArtifactRoundTrip,
  renderSelectorContextView,
  renderWaveformTimeline,
} from "./renderers.js";
import {
  assertNoErrors,
  findPayloadLayout,
  validateProjectWithProfile,
  ValidationError,
} from "./validators.js";
import type {
  ByteDifference,
  SelectorContextView,
  WaveformTimeline,
} from "./renderers.js";
import type {
  CodecTrace,
  ControllerProfile,
  EpdLutProject,
  PayloadKind,
  PayloadLayout,
  RawArtifact,
  ValidationDiagnostic,
  WaveformIR,
  WaveformSet,
} from "./schema.js";

export interface ProjectPayloadInput {
  readonly id: string;
  readonly bytes: Iterable<number>;
  readonly payloadKind?: PayloadKind;
  readonly layoutId?: string;
  readonly waveformSetId?: string;
  readonly displayName?: string;
  readonly selectorContextId?: string;
}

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
  readonly layoutId?: string;
  readonly payloadKind: PayloadKind;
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
  readonly diagnostics: readonly ValidationDiagnostic[];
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

function assertProjectJsonShape(
  value: unknown,
): asserts value is EpdLutProject {
  if (!isRecord(value)) {
    throw new Error("project JSON must be an object");
  }

  if (
    value.schemaVersion !== 1 ||
    typeof value.profileId !== "string" ||
    !Array.isArray(value.selectorContexts) ||
    !Array.isArray(value.waveformSets) ||
    !Array.isArray(value.rawArtifacts)
  ) {
    throw new Error("project JSON is missing required top-level fields");
  }
}

const optionalWaveformFields = (waveform: WaveformIR): Partial<WaveformIR> => ({
  ...(waveform.sharedTiming ? { sharedTiming: waveform.sharedTiming } : {}),
  ...(waveform.globalFields ? { globalFields: waveform.globalFields } : {}),
  ...(waveform.rawBindings ? { rawBindings: waveform.rawBindings } : {}),
});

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

  const trackIds = new Set(left.tracks.map((track) => track.id));
  right.tracks.forEach((track) => {
    if (trackIds.has(track.id)) {
      throw new Error(`duplicate waveform track ${track.id}`);
    }
  });

  return {
    id,
    storageModel: left.storageModel,
    tracks: [...left.tracks, ...right.tracks],
    levelPalettes: left.levelPalettes,
    ...optionalWaveformFields({
      ...left,
      rawBindings: {
        ...(left.rawBindings ?? {}),
        ...(right.rawBindings ?? {}),
      },
    }),
  };
};

const matchingLayouts = (
  set: WaveformSet,
  profile: ControllerProfile,
  layoutIds: readonly string[] | undefined,
): PayloadLayout[] => {
  const layouts =
    layoutIds?.map((layoutId) => {
      const layout = findPayloadLayout(profile, layoutId);

      if (!layout) {
        throw new Error(
          `profile ${profile.id} does not define payload layout ${layoutId}`,
        );
      }

      return layout;
    }) ??
    profile.payloadLayouts ??
    [];
  const trackIds = new Set(set.waveform.tracks.map((track) => track.id));

  return layouts.filter(
    (layout) => !layout.trackId || trackIds.has(layout.trackId),
  );
};

const cIdentifierFromId = (id: string): string => {
  const normalized = id.replace(/\W/g, "_").replace(/_+/g, "_");
  const identifier = normalized.length > 0 ? normalized : "lut";

  return /^[A-Za-z_]/.test(identifier) ? identifier : `lut_${identifier}`;
};

export const projectFromPayloads = (
  profile: ControllerProfile,
  inputs: readonly ProjectPayloadInput[],
): EpdLutProject => {
  const rawArtifacts: RawArtifact[] = [];
  const waveformSetsById = new Map<string, WaveformSet>();

  inputs.forEach((input) => {
    const decoded = decodeRawPayload(
      input.id,
      profile,
      input.bytes,
      input.payloadKind ?? "registerPayload",
      input.layoutId,
    );

    assertNoErrors(decoded.diagnostics);
    rawArtifacts.push(decoded.rawArtifact);

    if (!decoded.waveform) {
      return;
    }

    const setId = input.waveformSetId ?? `${input.id}.set`;
    const waveform = { ...decoded.waveform, id: `${setId}.waveform` };
    const existing = waveformSetsById.get(setId);
    const nextWaveform = existing
      ? mergeWaveforms(`${setId}.waveform`, existing.waveform, waveform)
      : waveform;

    waveformSetsById.set(setId, {
      id: setId,
      displayName: input.displayName ?? setId,
      ...(input.selectorContextId
        ? { selectorContextId: input.selectorContextId }
        : {}),
      storageModel: nextWaveform.storageModel,
      waveform: nextWaveform,
    });
  });

  const project: EpdLutProject = {
    schemaVersion: 1,
    profileId: profile.id,
    selectorContexts: [],
    waveformSets: [...waveformSetsById.values()],
    rawArtifacts,
  };

  assertNoErrors(validateProjectWithProfile(project, profile));

  return project;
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
      throw new Error(`waveform set ${set.id} has no matching payload layouts`);
    }

    return layouts.map((layout) =>
      encodeWaveformPayload(
        `${options.artifactIdPrefix ?? set.id}.${layout.id}`,
        set.waveform,
        profile,
        layout.id,
      ),
    );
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

export const exportRawArtifact = (
  artifact: RawArtifact,
  profile: ControllerProfile,
  options: ExportRawArtifactOptions = {},
): RawArtifactExport => {
  const bytes = [...encodeRawPayload(artifact, profile)];
  const layout = artifact.layoutId
    ? findPayloadLayout(profile, artifact.layoutId)
    : undefined;
  const cIdentifier = options.cIdentifier ?? cIdentifierFromId(artifact.id);

  return {
    id: artifact.id,
    profileId: artifact.profileId,
    ...(artifact.layoutId ? { layoutId: artifact.layoutId } : {}),
    payloadKind: artifact.payloadKind,
    ...(layout?.commandByte !== undefined
      ? { commandByte: layout.commandByte }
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
      diagnostics: inspection.diagnostics,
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
): readonly ProjectTimelineReport[] =>
  project.waveformSets.map((set) => ({
    waveformSetId: set.id,
    ...renderWaveformTimeline(set.waveform),
  }));

const renderProjectSelectorViews = (
  project: EpdLutProject,
  profile: ControllerProfile,
): readonly SelectorContextView[] =>
  [...(profile.selectorContexts ?? []), ...project.selectorContexts].map(
    renderSelectorContextView,
  );

export const compileProjectInspectionResult = (
  project: EpdLutProject,
  profile: ControllerProfile,
  options: CompileProjectExportOptions = {},
): CompileProjectInspectionResult => {
  const imports = inspectProjectImports(project, profile);
  const compileResult = compileProjectExportsResult(project, profile, options);

  return {
    imports,
    timelines: renderProjectTimelines(project),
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

  assertProjectJsonShape(parsed);
  assertNoErrors(validateProjectWithProfile(parsed, profile));

  return parsed;
};
