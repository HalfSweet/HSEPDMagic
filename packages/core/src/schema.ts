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

export type RawArtifactKind =
  "cArray" | "binaryBlob" | "registerPayload" | "otpDumpReadOnly";

export type PayloadKind = "rawBytes" | "cArray" | "registerPayload";

export type DiagnosticSeverity = "error" | "warning";

export interface EncodedNumber {
  readonly raw: number;
  readonly semantic?: number;
  readonly special: EncodedSpecial;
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
  readonly kind: SelectorContextKind;
  readonly inputs: readonly SelectorInput[];
  readonly bitOrder: readonly string[];
  readonly transforms?: readonly string[];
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
  readonly flags?: readonly string[];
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
  readonly selectorContextId?: string;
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
  readonly kind: RawArtifactKind;
  readonly profileId: string;
  readonly layoutId?: string;
  readonly payloadKind: PayloadKind;
  readonly bytes: readonly number[];
  readonly byteRanges?: readonly RawByteRange[];
  readonly checksum?: string;
  readonly reservedFields?: Readonly<Record<string, unknown>>;
  readonly provenance?: string;
}

export interface EpdLutProject {
  readonly schemaVersion: 1;
  readonly profileId: string;
  readonly selectorContexts: readonly SelectorContext[];
  readonly waveformSets: readonly WaveformSet[];
  readonly rawArtifacts: readonly RawArtifact[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TrackDefinition {
  readonly id: string;
  readonly rawName: string;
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
}

export interface ControllerProfile {
  readonly id: string;
  readonly vendor: string;
  readonly family: string;
  readonly datasheetRevision?: string;
  readonly storageModels: readonly StorageModel[];
  readonly trackDefinitions: readonly TrackDefinition[];
  readonly levelPalettes: readonly LevelPalette[];
  readonly timingEncoding?: Readonly<Record<string, string>>;
  readonly rawByteLayout?: RawByteLayout;
  readonly payloadLayouts?: readonly PayloadLayout[];
  readonly payloadKinds: readonly PayloadKind[];
  readonly validationRules?: readonly string[];
  readonly selectorContexts?: readonly SelectorContext[];
}

export interface CodecTrace {
  readonly path: string;
  readonly byteOffset: number;
  readonly bitRange?: readonly [start: number, end: number];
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
