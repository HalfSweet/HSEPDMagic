import type { RawArtifact } from "./schema.js";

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
  const tokens = body.match(/0x[\da-f]+|\b\d+\b/gi) ?? [];

  return normalizeBytes(
    tokens.map((token) =>
      token.toLowerCase().startsWith("0x")
        ? Number.parseInt(token.slice(2), 16)
        : Number.parseInt(token, 10),
    ),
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
