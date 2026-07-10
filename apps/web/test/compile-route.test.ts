// @vitest-environment node

import { describe, expect, test } from "vitest";

import { POST } from "@/app/api/compile/route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/compile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("compile API validation", () => {
  test("rejects layout/command conflicts with structured diagnostics", async () => {
    const response = await post({
      profileId: "uc8179",
      payloads: [
        {
          id: "conflict",
          format: "registerPayload",
          bytes: Array(60).fill(0),
          controllerModeId: "uc8179-kw-old-new-ddx00",
          layoutId: "uc8179.lutkw",
          commandByte: 0x23,
        },
      ],
    });
    const body = (await response.json()) as {
      diagnostics: Array<{ code: string; severity: string }>;
    };
    expect(response.status).toBe(400);
    expect(body.diagnostics[0]).toMatchObject({
      code: "project.inputLayoutCommandMismatch",
      severity: "error",
    });
  });

  test("rejects schema v1 explicitly", async () => {
    const response = await post({
      profileId: "ssd1677",
      project: {
        schemaVersion: 1,
        profileId: "ssd1677",
        selectorContexts: [],
        waveformSets: [],
        rawArtifacts: [],
      },
    });
    const body = (await response.json()) as {
      diagnostics: Array<{ code: string; path?: string }>;
    };
    expect(response.status).toBe(400);
    expect(body.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "project.unsupportedSchemaVersion",
        path: "schemaVersion",
      }),
    );
  });
});
