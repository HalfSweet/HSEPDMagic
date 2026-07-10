import type {
  ControllerMode,
  ControllerProfile,
  PayloadLayout,
} from "../src/schema.js";

export const modeById = (
  profile: ControllerProfile,
  id = profile.defaultModeId,
): ControllerMode => {
  const mode = profile.controllerModes.find((candidate) => candidate.id === id);
  if (!mode) {
    throw new Error(`missing mode ${id}`);
  }
  return mode;
};

export const layoutById = (
  profile: ControllerProfile,
  id: string,
): PayloadLayout => {
  const layout = profile.payloadLayouts.find(
    (candidate) => candidate.id === id,
  );
  if (!layout) {
    throw new Error(`missing layout ${id}`);
  }
  return layout;
};

export const ssdPayload = (): number[] => {
  const bytes = Array(105).fill(0) as number[];
  for (let track = 0; track < 5; track += 1) {
    for (let group = 0; group < 10; group += 1) {
      bytes[track * 10 + group] = 0b00011011;
    }
  }
  for (let group = 0; group < 10; group += 1) {
    const offset = 50 + group * 5;
    bytes[offset] = group + 1;
    bytes[offset + 1] = group + 2;
    bytes[offset + 2] = group + 3;
    bytes[offset + 3] = group + 4;
    bytes[offset + 4] = group;
  }
  bytes.splice(100, 5, 0x11, 0x22, 0x33, 0x44, 0x55);
  return bytes;
};

export const ucPayload = (
  encodedStateCount: number,
  activeStateCount = encodedStateCount,
  inactiveByte = 0,
): number[] =>
  Array.from({ length: encodedStateCount }, (_, state) =>
    state < activeStateCount
      ? [0b00011011, state + 1, state + 2, state + 3, state + 4, 1]
      : Array(6).fill(inactiveByte),
  ).flat() as number[];
