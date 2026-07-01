import {
  assertNoErrors,
  findPayloadLayout,
  validateRawArtifactWithProfile,
} from "./validators.js";
import type {
  CodecDecodeResult,
  CodecTrace,
  ControllerProfile,
  PayloadKind,
  RawByteLayout,
  RawArtifact,
  RawArtifactKind,
} from "./schema.js";

export const normalizeBytes = (bytes: Iterable<number>): number[] =>
  Array.from(bytes, (byte) => {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RangeError(`byte must be an integer from 0 to 255: ${byte}`);
    }

    return byte;
  });

export const rawArtifactFromBytes = (
  id: string,
  profileId: string,
  bytes: Iterable<number>,
): RawArtifact => ({
  id,
  kind: "binaryBlob",
  profileId,
  payloadKind: "rawBytes",
  bytes: normalizeBytes(bytes),
});

export const bytesFromRawArtifact = (artifact: RawArtifact): Uint8Array =>
  Uint8Array.from(normalizeBytes(artifact.bytes));

export const parseCArray = (source: string): number[] => {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  const open = withoutComments.indexOf("{");
  const close = withoutComments.lastIndexOf("}");
  const body =
    open >= 0 && close > open
      ? withoutComments.slice(open + 1, close)
      : withoutComments;
  const tokens = body.match(/[+-]?0x[\da-f]+|[+-]?\d+/gi) ?? [];

  return normalizeBytes(
    tokens.map((token) => {
      const sign = token.startsWith("-") ? -1 : 1;
      const unsigned = token.replace(/^[+-]/, "");

      return unsigned.toLowerCase().startsWith("0x")
        ? sign * Number.parseInt(unsigned.slice(2), 16)
        : sign * Number.parseInt(unsigned, 10);
    }),
  );
};

export const formatCArray = (
  name: string,
  bytes: Iterable<number>,
  columns = 12,
): string => {
  if (!/^[A-Za-z_]\w*$/.test(name)) {
    throw new Error(`invalid C identifier: ${name}`);
  }

  const normalized = normalizeBytes(bytes);
  const rows: string[] = [];

  for (let offset = 0; offset < normalized.length; offset += columns) {
    rows.push(
      normalized
        .slice(offset, offset + columns)
        .map((byte) => `0x${byte.toString(16).padStart(2, "0")}`)
        .join(", "),
    );
  }

  const body = rows.map((row) => `  ${row}`).join(",\n");

  return `const unsigned char ${name}[${normalized.length}] = {\n${body}\n};\n`;
};

const artifactKindForPayload = (payloadKind: PayloadKind): RawArtifactKind => {
  if (payloadKind === "cArray") {
    return "cArray";
  }

  if (payloadKind === "registerPayload") {
    return "registerPayload";
  }

  return "binaryBlob";
};

const traceRawBytes = (
  layout: RawByteLayout | undefined,
  bytes: readonly number[],
): CodecTrace[] => {
  const ranges = layout?.byteRanges ?? [];

  if (ranges.length === 0) {
    return bytes.map((_, byteOffset) => ({
      path: `bytes.${byteOffset}`,
      byteOffset,
    }));
  }

  return bytes.map((_, byteOffset) => {
    const range = ranges.find(
      (candidate) =>
        byteOffset >= candidate.offset &&
        byteOffset < candidate.offset + candidate.length,
    );

    if (range) {
      return {
        path: `${range.label}.${byteOffset - range.offset}`,
        byteOffset,
      };
    }

    return {
      path: `bytes.${byteOffset}`,
      byteOffset,
    };
  });
};

const rawByteLayoutForDecode = (
  profile: ControllerProfile,
  layoutId: string | undefined,
): RawByteLayout | undefined => {
  if (layoutId) {
    return findPayloadLayout(profile, layoutId);
  }

  if (profile.rawByteLayout) {
    return profile.rawByteLayout;
  }

  return profile.payloadLayouts?.length === 1
    ? profile.payloadLayouts[0]
    : undefined;
};

export const decodeRawPayload = (
  id: string,
  profile: ControllerProfile,
  bytes: Iterable<number>,
  payloadKind: PayloadKind = "registerPayload",
  layoutId?: string,
): CodecDecodeResult => {
  const normalized = normalizeBytes(bytes);
  const layout = rawByteLayoutForDecode(profile, layoutId);
  const rawArtifact: RawArtifact = {
    id,
    kind: artifactKindForPayload(payloadKind),
    profileId: profile.id,
    ...(layoutId ? { layoutId } : {}),
    payloadKind,
    bytes: normalized,
    ...(layout?.byteRanges ? { byteRanges: layout.byteRanges } : {}),
  };

  return {
    rawArtifact,
    traces: traceRawBytes(layout, normalized),
    diagnostics: validateRawArtifactWithProfile(rawArtifact, profile),
  };
};

export const encodeRawPayload = (
  artifact: RawArtifact,
  profile: ControllerProfile,
): Uint8Array => {
  assertNoErrors(validateRawArtifactWithProfile(artifact, profile));

  return bytesFromRawArtifact(artifact);
};
