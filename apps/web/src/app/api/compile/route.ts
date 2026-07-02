import { NextResponse } from "next/server";

import {
  compileProjectExports,
  decodeRawPayload,
  getProfile,
  parseCArray,
  parseProjectJson,
  projectFromPayloads,
} from "@hsepdmagic/core";
import type {
  CompileProjectExportOptions,
  PayloadKind,
  ProjectPayloadInput,
} from "@hsepdmagic/core";

export const runtime = "nodejs";

const payloadKinds = new Set<PayloadKind>([
  "rawBytes",
  "cArray",
  "registerPayload",
]);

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
  if (typeof value !== "string") {
    throw new Error(`${key} must be a string`);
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
    throw new Error(`${key} must be a string array`);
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
    throw new Error(`${key} must be a positive integer`);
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

  throw new Error(`payloadKind is not supported: ${String(value)}`);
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

  throw new Error("payload must include bytes or cArray");
};

const payloadInput = (value: unknown): ProjectPayloadInput => {
  if (!isRecord(value)) {
    throw new Error("payload must be an object");
  }

  const id = optionalString(value, "id");
  const layoutId = optionalString(value, "layoutId");
  const waveformSetId = optionalString(value, "waveformSetId");
  const displayName = optionalString(value, "displayName");
  const selectorContextId = optionalString(value, "selectorContextId");
  if (!id) {
    throw new Error("payload id is required");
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
    throw new Error("options must be an object");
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

export const POST = async (request: Request) => {
  try {
    const body: unknown = await request.json();

    if (!isRecord(body)) {
      throw new Error("request body must be an object");
    }

    const profileId = optionalString(body, "profileId");
    if (!profileId) {
      throw new Error("profileId is required");
    }

    const profile = getProfile(profileId);
    if (!profile) {
      throw new Error(`unknown profile: ${profileId}`);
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
      throw new Error("request must include projectJson, project, or payloads");
    }

    const imports =
      payloadInputs?.map((input) => {
        const decoded = decodeRawPayload(
          input.id,
          profile,
          input.bytes,
          input.payloadKind ?? "registerPayload",
          input.layoutId,
        );

        return {
          id: input.id,
          ...(input.layoutId ? { layoutId: input.layoutId } : {}),
          diagnostics: decoded.diagnostics,
          traces: decoded.traces,
        };
      }) ?? [];

    return NextResponse.json({
      profileId: profile.id,
      project,
      imports,
      exports: compileProjectExports(
        project,
        profile,
        compileOptions(body.options),
      ),
    });
  } catch (caught) {
    return NextResponse.json(
      {
        error: caught instanceof Error ? caught.message : "compile failed",
      },
      { status: 400 },
    );
  }
};
