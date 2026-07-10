import { describe, expect, test } from "vitest";

import {
  artifactCHeader,
  artifactJson,
  resolveRegisterArtifactLayout,
} from "@/app/compile-workspace";
import { uc8179Profile } from "@hsepdmagic/core";

const artifact = {
  id: "kw-lut",
  profileId: "uc8179",
  controllerModeId: "uc8179-kw-old-new-ddx00",
  format: "registerPayload" as const,
  layoutId: "uc8179.lutkw",
  commandByte: 0x22,
  bytes: [0, 1, 2],
  cIdentifier: "kw_lut",
  cArray: "static const unsigned char kw_lut[3] = { 0x00, 0x01, 0x02 };\n",
};

describe("download formats", () => {
  test("header uses an include guard and internal linkage", () => {
    const header = artifactCHeader(artifact);
    expect(header).toContain("#ifndef KW_LUT_H");
    expect(header).toContain("#define KW_LUT_COMMAND 0x22");
    expect(header).toContain("static const unsigned char kw_lut[3]");
    expect(header).toContain("#endif /* KW_LUT_H */");
  });

  test("register JSON preserves layout, command, mode, and format metadata", () => {
    expect(JSON.parse(artifactJson(artifact))).toMatchObject({
      schemaVersion: 2,
      profileId: "uc8179",
      controllerModeId: "uc8179-kw-old-new-ddx00",
      format: "registerPayload",
      payloadKind: "registerLutPayload",
      layoutId: "uc8179.lutkw",
      commandByte: 0x22,
      bytes: [0, 1, 2],
    });
  });

  test("register JSON resolves command-only layouts and rejects conflicts", () => {
    expect(
      resolveRegisterArtifactLayout(uc8179Profile, { commandByte: 0x22 }).id,
    ).toBe("uc8179.lutkw");
    expect(() =>
      resolveRegisterArtifactLayout(uc8179Profile, {
        layoutId: "uc8179.lutkw",
        commandByte: 0x23,
      }),
    ).toThrow(/conflicts with command/);
  });
});
