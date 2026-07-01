# 墨水屏 LUT 生成器设计文档 v0.3

本文档定义一个“可视化墨水屏 LUT 生成器”的核心抽象。它只解决一件事：让用户能够理解、编辑、验证并导出不同墨水屏控制器所需的 LUT payload。

它不是墨水屏驱动生成器，也不负责生成刷新命令序列。电源控制、复位、写 RAM、局刷窗口、触发刷新、BUSY 等待、OLD/NEW 状态维护、OTP 烧录流程，都属于驱动程序或产测工具的职责。

核心路径收敛为：

```txt
Selector Context
  -> Waveform IR
  -> Codec / ControllerProfile
  -> LUT Artifact
```

其中 `Selector Context` 只用于解释一组 waveform track 在当前语义上下文中的含义；`Waveform IR` 只描述波形本体；`Codec/Profile` 只负责 profile-specific 的字节布局；`LUT Artifact` 只承载可交给驱动程序使用的 LUT 数据。

---

## 1. 设计目标

LUT 生成器支持三类能力：

```txt
导入：raw bytes / C array / register LUT payload / 只读 OTP dump
编辑：source / VCOM / border waveform，timing，level，repeat/frame
导出：Project JSON / raw LUT bytes / C array / profile-specific LUT payload
```

它不直接支持：

```txt
SPI 初始化流程生成
刷新命令序列生成
RAM 图像写入计划
partial window / dirty rect 计划
BUSY / power sequence / reset sequence
刷新后的 OLD/NEW 状态维护
OTP 烧录流程
ghosting 风险评估
DC balance 质量评分
```

这些能力可能在其他工具中存在，但不进入 LUT 生成器 core。

---

## 2. 总体分层

系统保持较少层级，每层只做一件事。

```mermaid
flowchart TB
    SC["Selector Context\n解释 track 的语义"]
    WIR["Waveform IR\n描述波形"]
    CP["Codec / ControllerProfile\n字节布局与特殊编码"]
    OUT["LUT Artifact\nJSON / bytes / C array"]

    SC --> WIR
    WIR --> CP
    CP --> OUT
```

| 组件 | 负责 | 不负责 |
| --- | --- | --- |
| Selector Context | selector class、track binding、UI 语义标签 | 窗口、RAM 写入、刷新流程 |
| Waveform IR | track、state/phase、frames、repeat、level | 这个 LUT 什么时候被驱动调用 |
| Codec/Profile | 芯片 LUT byte layout、字段编码、特殊值解释 | SPI 流程、驱动状态机 |
| LUT Artifact | 保存和交换 LUT 数据 | 执行显示刷新 |

---

## 3. 边界原则

### 3.1 LUT 名称不是颜色

`LUT0/LUT1/LUT2/LUT3`、`LUTWW/LUTKW/LUTWK/LUTKK` 都只是控制器手册里的 raw track name。它们不是核心业务语义。

不要在核心模型里写：

```txt
LUT0 = black
LUT1 = white
LUT2 = red
```

应写成：

```txt
selector class 00 -> raw track LUT0
selector class 01 -> raw track LUT1
selector class 10 -> raw track LUT2
selector class 11 -> raw track LUT3
```

至于 `class00` 在 UI 里显示成 `target black`、`W->W` 还是其他含义，由当前 `Selector Context` 决定。

### 3.2 全刷、快刷、局刷不是核心 IR

`全刷 / 快刷 / 局刷` 是驱动策略或 UI preset，不是 LUT IR 的基本语义。它们最多用于选择某个已有的 selector context 和 waveform set。

例如 UI 可以提供：

```txt
preset: black_white_fast
  selectorContext = old_new_bw
  waveformSet = kw_fast
```

但 core 不应该因此引入：

```txt
refreshMode
operationPlan
window
dirtyRects
copyNewToOld
hostMaintainsOld
```

这些都属于驱动程序。

### 3.3 驱动流程与 LUT 设计正交

手册里会把 LUT 命令、RAM 命令、Display Refresh、Power ON/OFF 放在同一组流程中描述，但这不意味着 LUT 生成器要抽象整个流程。

本项目只导出 LUT payload。驱动程序负责决定：

```txt
何时写 LUT
写到哪个寄存器或命令入口
何时写图像 RAM
何时触发刷新
刷新后如何维护缓存状态
如何等待 BUSY
如何处理电源和温度
```

`ControllerProfile` 可以记录“这个 payload 通常对应哪个寄存器或 LUT 命令”作为 metadata，但不能生成执行序列。

### 3.4 组件保持小而清晰

每个组件只暴露它必须拥有的信息。不要为了未来可能的高级功能，把操作策略、驱动状态、产测流程提前放进核心 IR。

---

## 4. 核心概念

### 4.1 EpdLutProject

工程文件只保存 LUT 设计相关内容。

```txt
EpdLutProject
  schemaVersion
  profileId
  selectorContexts[]
  waveformSets[]
  rawArtifacts[]
  metadata
```

不包含：

```txt
驱动初始化序列
刷新计划
屏幕窗口
图像帧缓存
BUSY 等待策略
OTP 烧录步骤
```

### 4.2 SelectorContext

`SelectorContext` 用于解释 waveform track。它不是刷新计划，也不关心 RAM 如何写入。

```txt
SelectorContext
  id
  kind:
    targetColor
    oldNewTransition
    vendorDefined

  inputs[]
    id
    logicalRole:
      targetBW
      targetRed
      old
      new
      kw
      red
      vendorDefined
    polarity

  bitOrder
  transforms[]
  classes[]
  trackBindings[]
```

```txt
SelectorClass
  id
  effectiveBits
  displayLabel
  semanticTag
```

```txt
TrackBinding
  classId
  trackId
  rawTrackName
  aliasOf?
  condition?
```

这里的 `inputs` 是语义输入，不是具体 RAM 写命令。例如 `old` 和 `new` 只表示 selector 的两个输入维度，不表示工具要生成 DTM1/DTM2 写入流程。

### 4.3 WaveformSet

`WaveformSet` 是一个可被导出的 LUT 集合。它可以附带温区或用途标签，但这些标签只用于组织和选择，不参与驱动流程生成。

```txt
WaveformSet
  id
  displayName
  selectorContextId?
  storageModel
  waveform
  temperatureTag?
  notes
```

`temperatureTag` 可以是简单标签或范围：

```txt
temperatureTag:
  label: "0~10C"
  lower: 0
  upper: 10
```

第一版不需要实现完整的 OTP 温区搜索模型。若从 OTP dump 导入多个 LUT，只需要能保留原始顺序和人工标签。

### 4.4 WaveformIR

`WaveformIR` 只描述波形本体。

```txt
WaveformIR
  id
  storageModel
  tracks[]
  levelPalettes[]
  globalFields?
  rawBindings?
```

`tracks` 主要包括：

```txt
TrackRole
  source
  vcom
  border
  vendorDefined
```

不建议把 `gate` 建成普通 per-pixel waveform track。对 SSD 这类芯片，gate 相关字段如果存在于 waveform setting payload 中，应作为 `globalFields` 或 profile 字段处理，而不是像 source transition track 一样编辑。

### 4.5 WaveformTrack

```txt
WaveformTrack
  id
  rawName
  role
  levelPaletteId
  states?       // UC state-table style
  phaseLevels?  // SSD shared-timing style
```

`rawName` 是芯片手册名，例如：

```txt
LUT0
LUT1
LUT2
LUT3
LUT4
LUTC
LUTWW
LUTKW
LUTWK
LUTKK
LUTBD
```

`role` 是统一语义，例如 source、vcom、border。不要用 rawName 直接推导业务语义。

### 4.6 LevelRef

LUT 中的电平码不要直接当成实际电压。它首先是某个 palette 下的符号电平。

```txt
LevelRef
  rawCode
  paletteId
  displayName
  kind:
    rail
    relativeToVcom
    floating
    zero
    notAvailable
    vendorDefined
```

同样的 raw code 在不同 role 下可能含义不同。例如 SSD 的 source track 和 VCOM track 都可能使用 2-bit code，但 source 侧和 VCOM 侧映射到的电气含义不同。因此 `LevelRef` 必须通过 `paletteId` 解释。

### 4.7 EncodedNumber

frame、repeat、skip、stop 等字段保留 raw 值和语义值。

```txt
EncodedNumber
  raw
  semantic
  special:
    none
    skip
    repeatOne
    stop
    reserved
    profileDefined
```

不要在 Waveform IR 中只存一个整数。不同 profile 对 `0` 的解释可能不同。

---

## 5. Selector Context 示例

### 5.1 SSD target-color context

SSD 的 `R RAM + B/W RAM -> LUT0~LUT3` 可表达为 target-color selector context。

```txt
SelectorContext ssd_bwr_target_color
  kind = targetColor
  inputs = [targetRed, targetBW]
  bitOrder = [targetRed, targetBW]

  class00 -> LUT0, label = target black
  class01 -> LUT1, label = target white
  class10 -> LUT2, label = target red
  class11 -> LUT3, label = target red / alias LUT2
```

注意这里的颜色标签只是该 context 下的 UI 解释，不是 `LUT0~3` 的固有含义。

### 5.2 UC old/new transition context

UC 的 `OLD + NEW -> LUTWW/LUTKW/LUTWK/LUTKK` 可表达为 old/new transition selector context。

```txt
SelectorContext uc_kw_old_new
  kind = oldNewTransition
  inputs = [old, new]
  bitOrder = [new, old]
  transforms = [ddxPolarity]

  class00 -> LUTWW or LUTKK, by profile rule
  class01 -> LUTKW or LUTWK, by profile rule
  class10 -> LUTWK or LUTKW, by profile rule
  class11 -> LUTKK or LUTWW, by profile rule
```

DTM1/DTM2、NEW copy OLD、Display Refresh 等行为不属于这个 context。这里仅说明 LUT track 如何被解释。

---

## 6. Waveform Storage Model

SSD 和 UC 的主要差异不在 selector，而在 waveform storage。

### 6.1 SSD shared timing

SSD1619A、SSD1677 这类 LUT 更适合抽象为 shared timing matrix。

```txt
StorageModel: ssdSharedTiming

sharedTiming:
  groups[]
    index
    repeat: EncodedNumber
    phases[]
      label
      frames: EncodedNumber

tracks:
  source tracks: LUT0 / LUT1 / LUT2 / LUT3
  vcom track:   LUT4

levels:
  trackId × group × phase -> LevelRef

globalFields:
  gate voltage / source voltage / frame rate / dummy line / gate line width
  // 仅当这些字段属于该 profile 的 LUT payload 时出现
```

UI 上可以用矩阵编辑器：

```txt
rows:    LUT0, LUT1, LUT2, LUT3, LUT4/VCOM
columns: group.phase
header:  TP per phase, RP per group
cell:    LevelRef
```

### 6.2 UC per-track state table

UC 系列更适合抽象为 per-track state table。

```txt
StorageModel: ucPerTrackStateTable

tracks:
  LUTC  role=vcom
  LUTWW role=source
  LUTKW role=source
  LUTWK role=source
  LUTKK role=source
  LUTBD role=border

track.states[]
  index
  levelSelection
  frames[0..3]: EncodedNumber
  repeat: EncodedNumber
  flags?
```

不同 UC 芯片、不同 mode 下 state count 和 payload 长度不同。这些差异放在 `ControllerProfile` 中，不写死在通用 IR 中。

---

## 7. ControllerProfile

`ControllerProfile` 只描述 LUT payload 的结构和编码。

```txt
ControllerProfile
  id
  vendor
  family
  datasheetRevision
  storageModels[]
  trackDefinitions[]
  levelPalettes[]
  timingEncoding
  rawByteLayout
  payloadKinds[]
  validationRules[]
```

不包含：

```txt
初始化代码
Power ON/OFF 顺序
Display Refresh 顺序
RAM 地址设置
Partial Window 设置
BUSY 管理
OTP program sequence
```

### 7.1 SSD profile 应描述

```txt
SSD profile
  storageModel = ssdSharedTiming

  tracks:
    LUT0 source
    LUT1 source
    LUT2 source
    LUT3 source
    LUT4 vcom

  timing:
    groupCount
    phasesPerGroup
    TP encoding
    RP encoding

  palettes:
    source VS code -> source rail
    vcom VS code  -> vcom-relative level

  byteLayout:
    WS byte ranges
    field bit ranges
    reserved fields
```

### 7.2 UC profile 应描述

```txt
UC profile
  storageModel = ucPerTrackStateTable

  tracks:
    LUTC  vcom
    source transition tracks
    LUTBD border

  selectorRules:
    targetColor context rules
    oldNewTransition context rules
    DDX/polarity mapping if applicable

  stateTable:
    states per track
    bytes per state
    level selection encoding
    frame fields
    repeat field

  byteLayout:
    command payload length
    field bit ranges
    reserved fields
```

`command payload length` 只是 codec metadata，用来知道一个 payload 如何 encode/decode。它不是 SPI command sequence。

---

## 8. RawArtifact

`RawArtifact` 保存导入来源和 round-trip 所需的信息。

```txt
RawArtifact
  id
  kind:
    cArray
    binaryBlob
    registerPayload
    otpDumpReadOnly

  profileId
  payloadKind
  bytes
  byteRanges
  checksum?
  reservedFields?
  provenance?
```

`otpDumpReadOnly` 表示可以从 OTP dump 中提取 LUT 数据并保持来源信息，但第一版不提供 OTP bank editor，也不导出可烧录 OTP image。

---

## 9. Codec

Codec 是纯转换层。

```txt
decode(bytes, profile) -> WaveformIR + RawArtifact map
encode(WaveformIR, profile) -> bytes
```

Codec 应保证：

```txt
字段范围正确
reserved bit 不被意外改写
unknown byte 可保留
byte offset / bit range 可追踪
decode -> encode 可 round-trip
```

Codec 不做：

```txt
写 SPI
排序命令
等待 BUSY
判断当前屏幕状态
决定使用哪个刷新模式
```

---

## 10. Validator

验证器只做局部一致性检查。

### 10.1 Codec 验证

```txt
payload 长度是否正确
字段 bit range 是否越界
reserved bit 是否符合 profile 规则
unknown byte 是否被保留
decode/encode round-trip 是否一致
```

### 10.2 Selector 验证

```txt
selector class 是否覆盖所有 bit 组合
class 是否重复
class 是否绑定到有效 track
alias 是否形成循环
semantic label 是否与 context kind 冲突
```

### 10.3 Waveform 验证

```txt
source track 是否使用 source palette
VCOM track 是否使用 VCOM palette
border track 是否使用 border palette
frames/repeat 是否按 profile 解释
skip/stop/repeatOne 等特殊值是否明确
track/state/phase 数量是否符合 profile
```

不做 Operation / State 验证。窗口越界、OLD 状态更新、N2OCP、ping-pong、dirty rect 等属于驱动层。

---

## 11. UI 能力

第一版 UI 只提供 LUT 编辑必需能力。

### 11.1 Selector Context View

显示当前 context 下的 class 到 track 映射。

```txt
class00 -> raw track -> display label
class01 -> raw track -> display label
class10 -> raw track -> display label
class11 -> raw track -> display label
```

对于 old/new transition context，可显示 2×2 transition matrix。它只解释 track，不生成刷新策略。

### 11.2 Waveform Editor

根据 storage model 选择不同编辑器。

```txt
ssdSharedTiming:
  matrix editor

ucPerTrackStateTable:
  state table editor
```

### 11.3 Timeline Viewer

Timeline Viewer 把 state、phase、frames、repeat 展开为时间轴，便于检查波形长度和 level 变化。

```txt
WaveformIR -> expanded timeline
```

它只展示当前 LUT 的时间结构，不评价 ghosting，也不估算显示效果质量。

### 11.4 Byte Inspector

Byte Inspector 显示 raw bytes 和 IR 字段的对应关系。

```txt
field -> byte offset / bit range
byte offset -> field
reserved byte 标记
round-trip diff
```

这是 codec 的可视化，不是驱动调试器。

---

## 12. 推荐工程结构

```txt
epd-lut-core/
  schema/
    project
    selector-context
    waveform
    artifact

  profiles/
    ssd1677
    uc8179

  codecs/
    ssd-shared-timing
    uc-state-table
    c-array
    binary

  validators/
    codec
    selector
    waveform

  renderers/
    selector-context
    transition-matrix
    waveform-matrix
    waveform-timeline
    byte-inspector

epd-lut-ui/
  profile-selector
  selector-context-view
  waveform-editor
  timeline-viewer
  byte-inspector
  import-export-panel
```

暂不放入：

```txt
recipe-compiler
operation-plan
spi-command-generator
otp-programmer
panel-profile-editor
board-profile-editor
ghosting-analyzer
```

---

## 13. 最小可落地版本

第一阶段只做下面内容。

```txt
1. Profile
   支持一个 SSD profile 和一个 UC profile。
   建议从 SSD1677 + UC8179 开始。
   SSD1619A、UC8151、UC8176 后续作为同类 profile 补充。

2. Storage Model
   ssdSharedTiming
   ucPerTrackStateTable

3. Codec
   raw bytes import/export
   C array import/export
   profile-specific register LUT payload import/export

4. IR
   SelectorContext
   WaveformIR
   WaveformSet
   RawArtifact

5. UI
   Selector Context View
   Waveform Editor
   Timeline Viewer
   Byte Inspector

6. Validator
   codec round-trip
   selector coverage
   waveform field range
   level palette consistency
```

第二阶段再考虑：

```txt
更多 controller profile
OTP dump 解析增强
温区批量管理
波形 diff
profile schema authoring
```

仍然不建议进入本项目 core：

```txt
驱动命令序列生成
刷新状态维护
OTP 烧录流程
显示效果评分
```

---

## 14. 非目标

为了保持项目边界清晰，以下内容明确不属于 LUT 生成器 core：

```txt
不生成完整 SPI init code。
不生成 display refresh sequence。
不管理 frame buffer。
不计算 dirty rect。
不维护 OLD/NEW 缓存。
不控制 PON/POF/DRF/DSP。
不等待 BUSY。
不执行 OTP program。
不根据 LUT 预测 ghosting。
```

这些能力应由墨水屏驱动程序、产测工具或单独的实验工具负责。

---

## 15. 最终模型

本项目的核心模型是：

```mermaid
flowchart TB
    A["SelectorContext\nclass -> track 解释"]
    B["WaveformIR\ntrack waveform 本体"]
    C["ControllerProfile\nlayout / palette / encoding"]
    D["Codec\ndecode / encode"]
    E["LUT Artifact\nJSON / bytes / C array"]

    A --> B
    B --> C
    C --> D
    D --> E
```

一句话概括：

```txt
LUT 生成器不设计刷新流程，只设计 LUT。
它把 selector class 绑定到 waveform track，
把 waveform track 表达为稳定的 Waveform IR，
最后由 profile-specific codec 编码为芯片 LUT payload。
```
