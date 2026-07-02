import { NextResponse } from "next/server";

import {
  compileProjectExportsResult,
  getProfile,
  inspectRawArtifactRoundTrip,
  parseCArray,
  parseProjectJson,
  projectFromPayloads,
  renderSelectorContextView,
  renderWaveformTimeline,
  ValidationError,
} from "@hsepdmagic/core";
import type {
  CompileProjectExportOptions,
  ControllerProfile,
  EpdLutProject,
  PayloadKind,
  ProjectPayloadInput,
  ValidationDiagnostic,
} from "@hsepdmagic/core";

export const runtime = "nodejs";

const payloadKinds = new Set<PayloadKind>([
  "rawBytes",
  "cArray",
  "registerPayload",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasDiagnosticErrors = (
  diagnostics: readonly ValidationDiagnostic[],
): boolean => diagnostics.some((diagnostic) => diagnostic.severity === "error");

class CompileApiError extends Error {
  readonly diagnostic: ValidationDiagnostic;

  constructor(code: string, message: string, path?: string) {
    super(message);
    this.name = "CompileApiError";
    this.diagnostic = {
      severity: "error",
      code,
      message,
      ...(path ? { path } : {}),
    };
  }
}

const optionalString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new CompileApiError(
      "request.invalidString",
      `${key} must be a string`,
      key,
    );
  }

  return value;
};

const optionalStringArray = (
  record: Record<string, unknown>,
  key: string,
): readonly string[] | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== "string")
  ) {
    throw new CompileApiError(
      "request.invalidStringArray",
      `${key} must be a string array`,
      key,
    );
  }

  return value;
};

const optionalPositiveInteger = (
  record: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = record[key];

  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new CompileApiError(
      "request.invalidPositiveInteger",
      `${key} must be a positive integer`,
      key,
    );
  }

  return value;
};

const payloadKind = (
  record: Record<string, unknown>,
): PayloadKind | undefined => {
  const value = record.payloadKind;

  if (value === undefined) {
    return undefined;
  }
  if (payloadKinds.has(value as PayloadKind)) {
    return value as PayloadKind;
  }

  throw new CompileApiError(
    "request.unsupportedPayloadKind",
    `payloadKind is not supported: ${String(value)}`,
    "payloadKind",
  );
};

const payloadBytes = (record: Record<string, unknown>): readonly number[] => {
  if (typeof record.cArray === "string") {
    return parseCArray(record.cArray);
  }
  if (
    Array.isArray(record.bytes) &&
    record.bytes.every((byte) => typeof byte === "number")
  ) {
    return record.bytes;
  }

  throw new CompileApiError(
    "request.missingPayloadBytes",
    "payload must include bytes or cArray",
  );
};

const payloadInput = (value: unknown): ProjectPayloadInput => {
  if (!isRecord(value)) {
    throw new CompileApiError(
      "request.invalidPayload",
      "payload must be an object",
    );
  }

  const id = optionalString(value, "id");
  const layoutId = optionalString(value, "layoutId");
  const waveformSetId = optionalString(value, "waveformSetId");
  const displayName = optionalString(value, "displayName");
  const selectorContextId = optionalString(value, "selectorContextId");
  if (!id) {
    throw new CompileApiError(
      "request.missingPayloadId",
      "payload id is required",
      "id",
    );
  }

  const kind = payloadKind(value);

  return {
    id,
    bytes: payloadBytes(value),
    ...(kind !== undefined ? { payloadKind: kind } : {}),
    ...(layoutId !== undefined ? { layoutId } : {}),
    ...(waveformSetId !== undefined ? { waveformSetId } : {}),
    ...(displayName !== undefined ? { displayName } : {}),
    ...(selectorContextId !== undefined ? { selectorContextId } : {}),
  };
};

const compileOptions = (
  value: unknown,
): CompileProjectExportOptions | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new CompileApiError(
      "request.invalidOptions",
      "options must be an object",
    );
  }

  const waveformSetId = optionalString(value, "waveformSetId");
  const layoutIds = optionalStringArray(value, "layoutIds");
  const artifactIdPrefix = optionalString(value, "artifactIdPrefix");
  const cIdentifierPrefix = optionalString(value, "cIdentifierPrefix");
  const cColumns = optionalPositiveInteger(value, "cColumns");

  return {
    ...(waveformSetId !== undefined ? { waveformSetId } : {}),
    ...(layoutIds !== undefined ? { layoutIds } : {}),
    ...(artifactIdPrefix !== undefined ? { artifactIdPrefix } : {}),
    ...(cIdentifierPrefix !== undefined ? { cIdentifierPrefix } : {}),
    ...(cColumns !== undefined ? { cColumns } : {}),
  };
};

const timelineReports = (project: EpdLutProject) =>
  project.waveformSets.map((set) => ({
    waveformSetId: set.id,
    ...renderWaveformTimeline(set.waveform),
  }));

const selectorViewReports = (
  project: EpdLutProject,
  profile: ControllerProfile,
) =>
  [...(profile.selectorContexts ?? []), ...project.selectorContexts].map(
    renderSelectorContextView,
  );

const importReports = (project: EpdLutProject, profile: ControllerProfile) =>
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

export const POST = async (request: Request) => {
  try {
    const body: unknown = await request.json();

    if (!isRecord(body)) {
      throw new CompileApiError(
        "request.invalidBody",
        "request body must be an object",
      );
    }

    const profileId = optionalString(body, "profileId");
    if (!profileId) {
      throw new CompileApiError(
        "request.missingProfileId",
        "profileId is required",
        "profileId",
      );
    }

    const profile = getProfile(profileId);
    if (!profile) {
      throw new CompileApiError(
        "request.unknownProfile",
        `unknown profile: ${profileId}`,
        "profileId",
      );
    }

    const payloadInputs = Array.isArray(body.payloads)
      ? body.payloads.map(payloadInput)
      : undefined;
    const project =
      typeof body.projectJson === "string"
        ? parseProjectJson(body.projectJson, profile)
        : body.project !== undefined
          ? parseProjectJson(JSON.stringify(body.project), profile)
          : payloadInputs
            ? projectFromPayloads(profile, payloadInputs)
            : undefined;

    if (!project) {
      throw new CompileApiError(
        "request.missingCompileInput",
        "request must include projectJson, project, or payloads",
      );
    }

    const imports = importReports(project, profile);
    const timelines = timelineReports(project);
    const selectorViews = selectorViewReports(project, profile);
    const compileResult = compileProjectExportsResult(
      project,
      profile,
      compileOptions(body.options),
    );
    const diagnostics = [
      ...imports.flatMap((entry) => entry.diagnostics),
      ...compileResult.diagnostics,
    ];

    if (hasDiagnosticErrors(diagnostics)) {
      return NextResponse.json(
        {
          error: diagnostics[0]?.message ?? "compile failed",
          profileId: profile.id,
          project,
          diagnostics,
          imports,
          timelines,
          selectorViews,
          exports: compileResult.exports,
        },
        { status: 400 },
      );
    }

    return NextResponse.json({
      profileId: profile.id,
      project,
      diagnostics,
      imports,
      timelines,
      selectorViews,
      exports: compileResult.exports,
    });
  } catch (caught) {
    const diagnostics =
      caught instanceof ValidationError
        ? caught.diagnostics
        : caught instanceof CompileApiError
          ? [caught.diagnostic]
          : [
              {
                severity: "error" as const,
                code: "compile.failed",
                message:
                  caught instanceof Error ? caught.message : "compile failed",
              },
            ];

    return NextResponse.json(
      {
        error: diagnostics[0]?.message ?? "compile failed",
        diagnostics,
      },
      { status: 400 },
    );
  }
};
