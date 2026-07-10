# HSEPDMagic

HSEPDMagic 是一个面向墨水屏控制器的 LUT 检查与编辑工具。它把寄存器 payload 解码成带 selector、level palette、timing 特殊语义和原始字节绑定的 Waveform IR；编辑后可重新导出 binary、register JSON 和可安全包含在多个 C translation unit 中的头文件。

当前仓库实现 PRD 第一阶段的可发布 MVP，不生成屏幕驱动命令序列。

## 支持矩阵

| 控制器  | 模式                   | Selector context              | 有效 state                                    |
| ------- | ---------------------- | ----------------------------- | --------------------------------------------- |
| SSD1677 | 三色 BWR target        | `ssd1677-bwr-target`          | 10 groups × 4 phases                          |
| SSD1677 | 黑白 BW target         | `ssd1677-bw-target`           | 10 groups × 4 phases                          |
| UC8179  | KW old/new, DDX 00/01  | `uc8179-kw-old-new-ddx00/01`  | 每个有效 track 7 states                       |
| UC8179  | KW new-only, DDX 10/11 | `uc8179-kw-new-only-ddx10/11` | 每个有效 track 7 states                       |
| UC8179  | KWR, DDX 00/01/10/11   | `uc8179-kwr-ddx00/01/10/11`   | LUTC/LUTR/LUTW/LUTK 10 states，LUTBD 7 states |

SSD1677 使用 `0x32` 的 105-byte LUT payload。UC8179 支持 `0x20` 到 `0x25` 的寄存器布局；KW 模式只解码和编辑有效的 7 个 state，10-state 命令的尾部字节由 base artifact 原样保留。

## 导入与导出

可编辑输入有三种来源载体：

- `cArray`：C 数组源码。
- `binaryBlob`：裸 payload 字节。
- `registerPayload`：带寄存器 metadata 的 JSON/字节输入。

每个输入必须提供 `layoutId` 或 `commandByte`。两者同时存在时必须指向同一布局；只有 `commandByte` 时会解析唯一布局。来源载体通过 `RawArtifact.format` 保留，不会被伪装成 payload 语义。payload 语义固定为 `registerLutPayload`。

Web 工作区可导出：

- 原始 `.bin`；
- 含 schema、profile、mode、layout、command 和 format metadata 的 `.lut.json`；
- 带 include guard 的 `.h`，数组声明为 `static const unsigned char`；
- 完整的 schema v2 project JSON。

## Project schema v2

工程根对象使用 `schemaVersion: 2`。v1 会返回 `project.unsupportedSchemaVersion`，本阶段不提供迁移或兼容分支。

一个工程可以包含多个 `RawArtifact` 和 `WaveformSet`。从已导入 artifact 编译时，以原始 bytes 为底稿，只覆写已知且有效的字段；unknown、inactive 和未映射区域保持不变。没有 base artifact 的新建工程以零初始化这些区域。

特殊 timing 语义也保留 raw 值：

- SSD1677：`TP=0` 为 `skip`；`RP=0` 为语义上的一次重复 `repeatOne`。
- UC8179：repeat 为 0 或一个 state 的所有 frame 都为 0 时停止；compact timeline 保留 stop block，并截断其后的 state。

## 本地开发

需要 Node.js 20+ 和仓库声明的 pnpm 版本。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

发布门禁：

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

工作区结构：

- `packages/core`：profile、codec、validator、project workflow 和 renderer。
- `apps/web`：Next.js 编辑工作区和 compile API。
- `prd`：产品定义与控制器手册。

## 明确非目标

MVP 不包含 SSD1619A、UC8151、UC8176、OTP dump 解析或烧录、温区批量管理、波形 diff、可视化 profile authoring，以及复位、写 RAM、触发刷新、BUSY 等驱动命令序列。
