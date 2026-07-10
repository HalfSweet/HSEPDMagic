import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import {
  projectFromPayloads,
  ssd1677Profile,
  uc8179Profile,
} from "@hsepdmagic/core";

import { WaveformEditor } from "@/app/waveform-editor";

const ssdProject = () =>
  projectFromPayloads(ssd1677Profile, [
    {
      id: "ssd",
      format: "binaryBlob",
      bytes: Array(105).fill(0),
      controllerModeId: "ssd1677-bwr-target",
      layoutId: "ssd1677.writeLutRegister",
    },
  ]);

const ucProject = (controllerModeId: string) =>
  projectFromPayloads(uc8179Profile, [
    {
      id: "uc",
      format: "binaryBlob",
      bytes: Array(60).fill(0),
      controllerModeId,
      layoutId: "uc8179.lutkw",
    },
  ]);

describe("model-specific waveform editors", () => {
  test("SSD exposes and edits the final LUT4/VCOM phase", () => {
    const onChange = vi.fn();
    render(
      <WaveformEditor
        project={ssdProject()}
        profile={ssd1677Profile}
        selectedLayoutId="ssd1677.writeLutRegister"
        onChange={onChange}
      />,
    );

    const lastLevel = screen.getByLabelText("LUT4 phase 39 level");
    expect(lastLevel).toBeInTheDocument();
    fireEvent.change(lastLevel, { target: { value: "3" } });
    expect(
      onChange.mock.lastCall?.[0].waveformSets[0].waveform.tracks[4]
        .phaseLevels[39].rawCode,
    ).toBe(3);
  });

  test("SSD exposes and edits the final group/phase timing", () => {
    const onChange = vi.fn();
    render(
      <WaveformEditor
        project={ssdProject()}
        profile={ssd1677Profile}
        selectedLayoutId="ssd1677.writeLutRegister"
        onChange={onChange}
      />,
    );
    const finalTiming = screen.getByLabelText("group 9 phase 3 frames");
    fireEvent.change(finalTiming, { target: { value: "12" } });
    expect(
      onChange.mock.lastCall?.[0].waveformSets[0].waveform.sharedTiming[9]
        .phases[3].frames,
    ).toEqual({ raw: 12, semantic: 12, special: "none" });
  });

  test("UC KW displays exactly seven editable states", () => {
    const onChange = vi.fn();
    render(
      <WaveformEditor
        project={ucProject("uc8179-kw-old-new-ddx00")}
        profile={uc8179Profile}
        selectedLayoutId="uc8179.lutkw"
        onChange={onChange}
      />,
    );

    expect(screen.getByLabelText("LUTKW state 6 frame 3")).toBeInTheDocument();
    expect(screen.queryByLabelText("LUTKW state 7 frame 0")).toBeNull();
    fireEvent.change(screen.getByLabelText("LUTKW state 6 frame 3"), {
      target: { value: "8" },
    });
    expect(
      onChange.mock.lastCall?.[0].waveformSets[0].waveform.tracks[0].states[6]
        .frames[3],
    ).toEqual({ raw: 8, semantic: 8, special: "none" });
  });

  test("UC KWR displays all ten LUTR states", () => {
    render(
      <WaveformEditor
        project={ucProject("uc8179-kwr-ddx00")}
        profile={uc8179Profile}
        selectedLayoutId="uc8179.lutkw"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("LUTKW state 9 repeat")).toBeInTheDocument();
  });
});
