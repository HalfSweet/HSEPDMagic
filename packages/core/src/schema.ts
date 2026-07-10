export type StorageModel = "ssdSharedTiming" | "ucPerTrackStateTable";

export type TrackRole = "source" | "vcom" | "border" | "vendorDefined";

export type SelectorContextKind =
  "targetColor" | "oldNewTransition" | "vendorDefined";

export type SelectorInputRole =
  "targetBW" | "targetRed" | "old" | "new" | "kw" | "red" | "vendorDefined";

export type LevelKind =
  | "rail"
  | "relativeToVcom"
  | "floating"
  | "zero"
  | "notAvailable"
  | "vendorDefined";

export type EncodedSpecial =
  "none" | "skip" | "repeatOne" | "stop" | "reserved" | "profileDefined";

export type ArtifactFormat = "cArray" | "binaryBlob" | "registerPayload";

export type PayloadKind = "registerLutPayload";

export type DiagnosticSeverity = "error" | "warning";

export interface EncodedNumber {
  readonly raw: number;
  readonly semantic: number;
  readonly special: EncodedSpecial;
}

export interface EncodedNumberRule {
  readonly semanticOffset: number;
  readonly zeroSpecial?: Exclude<EncodedSpecial, "none">;
}

export interface TimingEncoding {
  readonly frames: EncodedNumberRule;
  readonly repeat: EncodedNumberRule;
  readonly stopWhenAllFramesZero?: boolean;
}

export interface LevelRef {
  readonly rawCode: number;
  readonly paletteId: string;
  readonly displayName: string;
  readonly kind: LevelKind;
}

export interface LevelPalette {
  readonly id: string;
  readonly displayName: string;
  readonly roles: readonly TrackRole[];
  readonly levels: readonly LevelRef[];
}

export interface SelectorInput {
  readonly id: string;
  readonly logicalRole: SelectorInputRole;
  readonly polarity: "normal" | "inverted" | "vendorDefined";
}

export interface SelectorClass {
  readonly id: string;
  readonly effectiveBits: readonly (0 | 1)[];
  readonly displayLabel: string;
  readonly semanticTag?: string;
}

export interface TrackBinding {
  readonly classId: string;
  readonly trackId: string;
  readonly rawTrackName: string;
  readonly aliasOf?: string;
  readonly condition?: string;
}

export interface SelectorContext {
  readonly id: string;
  readonly displayName: string;
  readonly kind: SelectorContextKind;
  readonly inputs: readonly SelectorInput[];
  readonly bitOrder: readonly string[];
  readonly classes: readonly SelectorClass[];
  readonly trackBindings: readonly TrackBinding[];
}

export interface SsdTimingPhase {
  readonly label: string;
  readonly frames: EncodedNumber;
}

export interface SsdTimingGroup {
  readonly index: number;
  readonly repeat: EncodedNumber;
  readonly phases: readonly SsdTimingPhase[];
}

export interface UcState {
  readonly index: number;
  readonly levelSelection: readonly LevelRef[];
  readonly frames: readonly EncodedNumber[];
  readonly repeat: EncodedNumber;
}

export interface WaveformTrack {
  readonly id: string;
  readonly rawName: string;
  readonly role: TrackRole;
  readonly levelPaletteId: string;
  readonly states?: readonly UcState[];
  readonly phaseLevels?: readonly LevelRef[];
}

export interface WaveformIR {
  readonly id: string;
  readonly storageModel: StorageModel;
  readonly tracks: readonly WaveformTrack[];
  readonly levelPalettes: readonly LevelPalette[];
  readonly sharedTiming?: readonly SsdTimingGroup[];
  readonly globalFields?: Readonly<Record<string, unknown>>;
  readonly rawBindings?: Readonly<Record<string, string>>;
}

export interface TemperatureTag {
  readonly label: string;
  readonly lower?: number;
  readonly upper?: number;
}

export interface WaveformSet {
  readonly id: string;
  readonly displayName: string;
  readonly controllerModeId: string;
  readonly storageModel: StorageModel;
  readonly waveform: WaveformIR;
  readonly temperatureTag?: TemperatureTag;
  readonly notes?: string;
}

export interface RawByteRange {
  readonly label: string;
  readonly offset: number;
  readonly length: number;
}

export interface RawArtifact {
  readonly id: string;
  readonly format: ArtifactFormat;
  readonly profileId: string;
  readonly controllerModeId: string;
  readonly layoutId?: string;
  readonly payloadKind: PayloadKind;
  readonly commandByte?: number;
  readonly bytes: readonly number[];
  readonly byteRanges?: readonly RawByteRange[];
  readonly checksum?: string;
  readonly reservedFields?: Readonly<Record<string, unknown>>;
  readonly provenance?: string;
}

export interface EpdLutProject {
  readonly schemaVersion: 2;
  readonly profileId: string;
  readonly selectorContexts: readonly SelectorContext[];
  readonly waveformSets: readonly WaveformSet[];
  readonly rawArtifacts: readonly RawArtifact[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TrackDefinition {
  readonly id: string;
  readonly rawName: string;
  readonly rawAliases?: readonly string[];
  readonly role: TrackRole;
  readonly paletteId: string;
}

export interface RawByteLayout {
  readonly payloadLength?: number;
  readonly byteRanges?: readonly RawByteRange[];
  readonly reservedMaskByOffset?: Readonly<Record<number, number>>;
}

export interface PayloadLayout extends RawByteLayout {
  readonly id: string;
  readonly displayName: string;
  readonly payloadKind: PayloadKind;
  readonly commandByte?: number;
  readonly trackId?: string;
  readonly encodedStateCount?: number;
}

export interface ControllerMode {
  readonly id: string;
  readonly displayName: string;
  readonly selectorContextId: string;
  readonly activeTrackIds: readonly string[];
  readonly activeStateCountByTrack: Readonly<Record<string, number>>;
}

export interface SsdWaveformShape {
  readonly groupCount: number;
  readonly phasesPerGroup: number;
}

export interface ControllerProfile {
  readonly id: string;
  readonly vendor: string;
  readonly family: string;
  readonly datasheetRevision?: string;
  readonly storageModels: readonly StorageModel[];
  readonly trackDefinitions: readonly TrackDefinition[];
  readonly levelPalettes: readonly LevelPalette[];
  readonly timingEncoding: TimingEncoding;
  readonly ssdWaveformShape?: SsdWaveformShape;
  readonly rawByteLayout?: RawByteLayout;
  readonly payloadLayouts: readonly PayloadLayout[];
  readonly payloadKinds: readonly PayloadKind[];
  readonly validationRules?: readonly string[];
  readonly selectorContexts: readonly SelectorContext[];
  readonly controllerModes: readonly ControllerMode[];
  readonly defaultModeId: string;
}

export interface CodecTrace {
  readonly path: string;
  readonly byteOffset: number;
  readonly bitRange?: readonly [start: number, end: number];
  readonly kind?: "field" | "reserved" | "unknown" | "inactive";
}

export interface ValidationDiagnostic {
  readonly severity: DiagnosticSeverity;
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

export interface CodecDecodeResult {
  readonly waveform?: WaveformIR;
  readonly rawArtifact: RawArtifact;
  readonly traces: readonly CodecTrace[];
  readonly diagnostics: readonly ValidationDiagnostic[];
}
