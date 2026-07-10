import { NextResponse } from "next/server";

import {
  compileProjectInspectionResult,
  getProfile,
  parseProjectJson,
  projectFromPayloads,
  ValidationError,
} from "@hsepdmagic/core";
import type {
  CompileProjectExportOptions,
  ProjectPayloadInput,
  ValidationDiagnostic,
} from "@hsepdmagic/core";

export const runtime = "nodejs";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

const requiredString = (
  record: Record<string, unknown>,
  key: string,
): string => {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new CompileApiError(
      "request.invalidString",
      `${key} must be a non-empty string`,
      key,
    );
  }
  return value;
};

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

const optionalByte = (
  record: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = record[key];
  if (value === undefined) {
    return undefined;
  }
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 0xff
  ) {
    throw new CompileApiError(
      "request.invalidByte",
      `${key} must be an integer from 0 to 255`,
      key,
    );
  }
  return value;
};

const payloadInput = (value: unknown): ProjectPayloadInput => {
  if (!isRecord(value)) {
    throw new CompileApiError(
      "request.invalidPayload",
      "payload must be an object",
    );
  }
  const id = requiredString(value, "id");
  const controllerModeId = requiredString(value, "controllerModeId");
  const format = requiredString(value, "format");
  const layoutId = optionalString(value, "layoutId");
  const commandByte = optionalByte(value, "commandByte");
  const waveformSetId = optionalString(value, "waveformSetId");
  const displayName = optionalString(value, "displayName");
  const provenance = optionalString(value, "provenance");
  const common = {
    id,
    controllerModeId,
    ...(layoutId ? { layoutId } : {}),
    ...(commandByte !== undefined ? { commandByte } : {}),
    ...(waveformSetId ? { waveformSetId } : {}),
    ...(displayName ? { displayName } : {}),
    ...(provenance ? { provenance } : {}),
  };

  if (format === "cArray") {
    return {
      ...common,
      format,
      source: requiredString(value, "source"),
    };
  }
  if (format !== "binaryBlob" && format !== "registerPayload") {
    throw new CompileApiError(
      "request.unsupportedArtifactFormat",
      `unsupported artifact format: ${format}`,
      "format",
    );
  }
  if (
    !Array.isArray(value.bytes) ||
    value.bytes.some(
      (byte) =>
        typeof byte !== "number" ||
        !Number.isInteger(byte) ||
        byte < 0 ||
        byte > 0xff,
    )
  ) {
    throw new CompileApiError(
      "request.invalidPayloadBytes",
      "bytes must be an array of integers from 0 to 255",
      "bytes",
    );
  }
  return { ...common, format, bytes: value.bytes };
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
      "options",
    );
  }
  const waveformSetId = optionalString(value, "waveformSetId");
  const artifactIdPrefix = optionalString(value, "artifactIdPrefix");
  const cIdentifierPrefix = optionalString(value, "cIdentifierPrefix");
  const layoutIds = value.layoutIds;
  if (
    layoutIds !== undefined &&
    (!Array.isArray(layoutIds) ||
      layoutIds.some((entry) => typeof entry !== "string"))
  ) {
    throw new CompileApiError(
      "request.invalidLayoutIds",
      "layoutIds must be a string array",
      "options.layoutIds",
    );
  }
  const cColumns = value.cColumns;
  if (
    cColumns !== undefined &&
    (typeof cColumns !== "number" ||
      !Number.isInteger(cColumns) ||
      cColumns <= 0)
  ) {
    throw new CompileApiError(
      "request.invalidCColumns",
      "cColumns must be a positive integer",
      "options.cColumns",
    );
  }
  return {
    ...(waveformSetId ? { waveformSetId } : {}),
    ...(layoutIds ? { layoutIds: layoutIds as string[] } : {}),
    ...(artifactIdPrefix ? { artifactIdPrefix } : {}),
    ...(cIdentifierPrefix ? { cIdentifierPrefix } : {}),
    ...(typeof cColumns === "number" ? { cColumns } : {}),
  };
};

export const POST = async (request: Request) => {
  try {
    const body: unknown = await request.json();
    if (!isRecord(body)) {
      throw new CompileApiError(
        "request.invalidBody",
        "request body must be an object",
      );
    }
    const profileId = requiredString(body, "profileId");
    const profile = getProfile(profileId);
    if (!profile) {
      throw new CompileApiError(
        "request.unknownProfile",
        `unknown profile: ${profileId}`,
        "profileId",
      );
    }
    const payloads = Array.isArray(body.payloads)
      ? body.payloads.map(payloadInput)
      : undefined;
    const project =
      typeof body.projectJson === "string"
        ? parseProjectJson(body.projectJson, profile)
        : body.project !== undefined
          ? parseProjectJson(JSON.stringify(body.project), profile)
          : payloads
            ? projectFromPayloads(profile, payloads)
            : undefined;
    if (!project) {
      throw new CompileApiError(
        "request.missingCompileInput",
        "request must include projectJson, project, or payloads",
      );
    }
    const result = compileProjectInspectionResult(
      project,
      profile,
      compileOptions(body.options),
    );
    const status = result.diagnostics.some(
      (diagnostic) => diagnostic.severity === "error",
    )
      ? 400
      : 200;
    return NextResponse.json(
      {
        ...(status === 400
          ? { error: result.diagnostics[0]?.message ?? "compile failed" }
          : {}),
        profileId,
        project,
        ...result,
      },
      { status },
    );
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
