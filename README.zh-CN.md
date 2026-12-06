# vramfit

**下载模型之前，花两秒看看它在你电脑上跑不跑得动。**

<sub>by [RoRoToCode](https://www.roroto.com) · MIT · 命令行与网页共用同一份推算代码</sub>

[![CI](https://github.com/RoRoToCode/vramfit/actions/workflows/ci.yml/badge.svg)](https://github.com/RoRoToCode/vramfit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/vramfit.svg)](https://www.npmjs.com/package/vramfit) [![npm downloads](https://img.shields.io/npm/dm/vramfit.svg)](https://www.npmjs.com/package/vramfit) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Node](https://img.shields.io/badge/node-18%2B-brightgreen)

> **在线体验：<https://www.roroto.com/tools/vramfit/>**
> 不用装东西，贴个 HF 链接或拖进 `.gguf` 就有结果，模型文件不出浏览器。
> 想批量查、扫本地目录、读实测显存，再用下面的命令行。

English: [README.md](README.md)

只读 GGUF 文件头那几十 KB 元数据，结合本机显卡算出三件事：**装不装得下、能开多大上下文、大概每秒几个 token**，顺带判断能不能当 coding agent 用。

不下载模型、不写硬盘、不动你的配置。15 GB 的文件，只读前面几十 KB。

## 在线体验

<https://www.roroto.com/tools/vramfit/>

- 贴 HF 链接或拖入本地 `.gguf` 直接出报告，文件不出浏览器，不上传
- 贴模型主页，全部量化一张表比完
- 显卡按型号查表，已占显存可手填（默认 0.8 GB）
- 结论能生成一条链接分享出去

网页端干不了三件事：递归扫目录、读实测显存、`--json` 进 CI。那三件交给命令行。

`vram` 在这里泛指能分给模型的内存——独显显存、Apple Silicon 统一内存、核显共享内存，算的是同一件事。Mac 上照样能用，报告里写「可用作显存 21.33 GB」，不硬叫 VRAM。

## 使用方法

需要 Node 18+，纯 JS、零依赖。没有的话 Windows 一条命令：`winget install OpenJS.NodeJS.LTS`，或去 <https://nodejs.org/> 装 LTS。不想装就用网页版。

```bash
node --version                  # 要 v18.0.0+
npm i -g vramfit                # 装完直接 vramfit ...
# 不想装：npx vramfit model.gguf
```

下面都写 `node check.mjs`，换成 `vramfit` 或 `npx vramfit` 参数完全一样；clone 仓库直接跑也行。

### 方式一：交互模式（最省事）

Windows 双击 `check.cmd`，或直接 `node check.mjs`，粘链接回车就出报告：

```
  检查 > https://hf-mirror.com/unsloth/Qwen3-8B-GGUF
  检查 > D:\models\qwen3-8b-q4_k_m.gguf
  检查 > unsloth/Qwen3-8B-GGUF
  检查 > q
```

`Ctrl+V` 或右键粘贴，一次可以粘多条（空格或换行隔开）。从浏览器、微信、飞书复制来的零宽字符、中文引号、句末句号会自动清掉。旧版控制台或安全软件导致粘不进去，敲 `paste` 直接从剪贴板读。

其他命令：`help` 看参数、`cls` 清屏、`lang en` 切英文、`q` 退出。

### 方式二：拖拽

把 `.gguf`（可多选）或它所在的目录拖到 `check.cmd` 图标上。

**带 `&` 的网址别这么拖**：`cmd.exe` 把 `&` 当命令分隔符，会从中间截断。双击粘进窗口，或者加引号：

```cmd
check.cmd "https://host/x.gguf?download=true&rev=1"
```

### 方式三：一行命令

```bash
node check.mjs model.gguf                       # 单文件
node check.mjs models/                          # 递归扫目录（最深 6 层，只收 .gguf）
node check.mjs models/*.gguf                    # 批量
node check.mjs --json models/                   # 机器可读，能直接进 CI
node check.mjs --repo unsloth/Qwen3-8B-GGUF    # 列出仓库全部量化并逐个远程体检
```

**不用下载也能查**，贴链接只读文件头部（约 10–25 MB），不拉整个模型：

```bash
node check.mjs https://hf-mirror.com/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf
node check.mjs https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf
```

| 粘什么 | 会发生什么 |
|---|---|
| `.gguf` 直链 / 本地路径 / 目录 | 体检该文件 / 递归扫目录 |
| 模型主页、`owner/repo`、`tree/main` | 转成量化对比，列出全部变体 |
| `blob` 页面 | 自动换成 `resolve` 直链 |
| `huggingface.co` 链接 | 自动改走国内镜像，镜像不通再退回官方 |
| `hf-mirror.com` 链接 | 直接用，不用改 |

目录递归认 LM Studio 的 `models/<publisher>/<repo>/x.gguf` 布局，传上层目录就全扫了。

### 参数

| 选项 | 作用 |
|---|---|
| `--json` | 机器可读数组；某项含 `error` 只影响那个文件 |
| `--repo owner/name` | 列出 HF 仓库全部量化并逐个远程体检 |
| `-i, --interactive` | 兼容保留，不带参数本来就直接进交互模式 |
| `--kv <类型>` | KV cache 精度：`f16`（默认）/ `q8_0`（省一半显存）/ `q4_0` / `k8v16`（只量化 K，V 留 f16；不支持 flash attention 时用）。报告和启动参数用同一档 |
| `--vram 12` | 假装有 12 GB 显存（保留卡名和带宽），评估「换卡值不值」 |
| `--gpu N` | 按第 N 块卡评估（默认第 1 块）；多卡机器会自动追加合并评估 |
| `--budget static\|auto` | 预算口径：`static`（默认，总显存×0.94，不看当前占用）/ `auto`（按当前空闲显存） |
| `--parallel N` | 按 N 个并发槽评估（llama.cpp 的 `-np`）：`-c` 是总上下文，切 N 份后每槽只剩 `ctx/N`；每槽低于 12K 会判「不够 agent 用」并给出补救上下文 |
| `--mirror <地址>` | 默认 `hf-mirror.com`；写 `https://huggingface.co` 直连官方 |
| `--lang zh\|en` | 界面语言，默认跟随系统，也可设 `VRAMFIT_LANG` |
| `--no-color` / `--ascii` | 关颜色 / 换 ASCII 符号，重定向和老终端用 |
| `--about` | 打印全部参数与假设，交代这份报告怎么算出来的 |
| `-v, --version` | 版本号 + 仓库地址 |

参数写错直接报错、退出码 1，不会悄悄用默认值；`--kv=q8_0` 这种等号写法也认。想长期换源，设 `VRAMFIT_MIRROR`。

**语言**：默认跟随系统，`--lang` 可固定；交互模式里敲 `lang en` / `en` / `cn` 即时切换，不清屏。GGUF、KV cache、Q4_K_M、tok/s 这些术语不翻，数字也不做本地化。`--json` 里的 `verdict` 是稳定标识，**不跟语言走**，同一份输入在哪台机器上都输出一样。

**退出码**：有文件读不到（或仓库里一个变体都读不到）返回 1，正常 0。配 `--json` 可以直接进 CI 卡流程。

### 报告长什么样

RTX 3050（8 GB）查 7B Q4_K_M，真实输出节选：

```
  GGUF 体检报告
  ═══════════════════════════════════════════════════════

  ✓ 可以当 coding agent 用
    32K 上下文装得下，模板也能驱动工具调用
    ⚠ 静态推算，仅供参考；实际加载运行一次才算数

  模型      4.36 GB · qwen2 · 7.00B · Q4_K_M · 原生 128K
           28 层 · 28 head / 4 KV head（GQA）
  硬件      RTX 3050 · CUDA · 带宽 224 GB/s
           显存 8.00 GB 总量 / 1.15 GB 已用 / 6.85 GB 可用
  显存预算  权重 4.36 GB + 开销 800 MiB → 上限 7.52 GB

  上下文       需要     占上限
      4K     5.38 GB  ██████████████░░░░░░ ✓
     32K     6.91 GB  ███████████████████░ ✓
     64K     8.66 GB  ████████████████████ ✗
    128K    11.56 GB  ████████████████████ ✗

  建议上下文  32K（6.31 GB / 上限 7.52 GB）
     原生支持 128K，还能往上开，但显存不够
  Agent      模板 2.5 KB · ✓ tools 分支 · ✓ tool_call 格式
             模板级支持，稳不稳还得实跑
  预估速度   约 29 tok/s（224 GB/s × 0.60 ÷ 4.68 GB）
```

真正影响使用的不是「能跑」，是 **「原生支持 128K，但你这台机器只能开到 32K」**。报告末尾都带一段「参数与假设」，`--about` 是完整版。

### 多卡机器

插了两块卡时，硬件段会先把每块卡列出来，再单独给一段「合并评估」：一个模型按层切分到几张卡上（`-sm layer`），显存合计，带宽按最慢的那张算。

单卡放不下、合起来能跑的模型，抬头会直接告诉你，启动参数也跟着换成多卡的那套，不用自己去拼：

```
  ✗ 这台机器跑不动
    权重 6.63 GB 放得下，但最小档 4K 上下文合计要 8.23 GB，超过上限 7.52 GB
    但 2 块卡合起来能跑，32K 上下文装得下 —— 见下面的合并评估

  合并评估（多卡按层切分）
    合并显存池  16.00 GB 2 块卡合计
    合并后可开  32K（合并后装得下）

  启动参数建议（llama.cpp）
    -dev CUDA0,CUDA1      参与合并的卡（编号按驱动的枚举顺序）
    -sm layer             整层分给单卡，不走张量并行
    -ngl 999              全部层放显存
    -c 32768              建议上下文 32K
```

这是**按层切分**（一层整个放某张卡），不是张量并行：显存真的合起来了，速度是两块卡轮流算同一串 token，不会翻倍，所以合并段的速度按最弱那张卡给。想分别用（两个模型各跑一张卡），`--gpu 1` 单独评估第二块。

## 和网页版的关系

网页版源码在仓库的 `site/`，部署在 <https://www.roroto.com/tools/vramfit/>。构建时**直接读根目录**这几个目录，不复制、不改写：

| 目录 | 内容 | 谁在用 |
|---|---|---|
| `core/` | GGUF 解析、KV 推算、显存预算、量化判定；纯计算、无 IO | 命令行 + 网页 |
| `net/` | HTTP Range 读取 + HF 仓库列表，只用 `fetch` | 命令行 + 网页 |
| `cli/` | 本机硬件探测（`nvidia-smi` / `rocm-smi` / `sysctl`） | 只有命令行 |

同一份元数据进去，两边数字一样；差别只在硬件参数从哪来、结果怎么显示。

两条约束：`site/` 必须是仓库根的直接子目录，否则 `node site/build.mjs` 找不到 `core/`；`core/` 和 `net/` 不许 import `node:` 模块（浏览器直接引用，测试和 CI 守着）。npm 包里没有 `site/`，装命令行的人不会多下网页。

| | 网页版 | 命令行 |
|---|---|---|
| 安装 | 不用 | Node 18+ |
| 贴链接 / 拖文件 | ✅ 文件不出浏览器 | ✅ |
| 递归扫目录、批量、`--json` | ❌ | ✅ |
| 显存 / 已占用 | 查表（可手改） | 实测 |
| 分享结论 | 一条链接 | 截图 |

## 预估速度（tok/s）

每吐一个 token 要把全部权重读一遍，所以瓶颈是**显存带宽**，不是算力。就一行公式：

```
tok/s ≈ 带宽(GB/s) × 效率 ÷ 权重体积(GB)
```

效率不是一个常数，按**显卡后端族 × 权重量化位宽**分档：16-bit 只吃带宽利用率，4-bit 再叠加反量化惩罚，中间线性插值。位宽不查表，直接由「真实文件体积 ÷ 参数量」反推，所以新量化格式也能算。

这些效率系数只是依据公开的 llama.cpp 基准拟合出的粗略量级，不是本工具自己跑出来的跑分。驱动、batch 设置、KV 精度、上下文长度和 llama.cpp 版本都会改变真实吞吐，所以 `tok/s` 只当规划参考，不当承诺。显存同理是静态估算：通常留一点余量，但实际占用取决于运行时、驱动和同时占用显卡的其他程序。

某档标 ✗，是说余量已经很小：理论上也许能加载，但系统和一个浏览器标签页就没地方了。工具推荐的是「敢放心用」的配置，不是「极限能塞进去」的最大值。

几处取舍：

- **权重装不下**就改用内存带宽算（约 60 GB/s），所以会看到 `~6 tok/s`，部分 offload 就这体验。
- **权重 < 2 GB 只给上限**：这个量级里 kernel launch、采样、传输这些固定开销占大头，公式不再有意义，读成「上界」而不是预测值。
- **MoE 分两档精度**：元数据带 `expert_feed_forward_length` 时只压缩 FFN 专家、非 FFN（attention / embedding / norm）全额计入；缺这个字段就退回「全权重 × 专家比」的粗估，JSON 的 `moe.method` 写明用的哪一档。
- **卡不在规格表里就不给速度**，不瞎猜。

`--json` 里两个字段别混：`genTokPerSec` 是零上下文、batch=1 的理论峰值，`genTokPerSecAtCtx` 是按建议上下文补上 KV 读取代价后的折减值。都不含首字延迟和工具执行，`speedBasis` 写明用的哪套口径。

一句话：**显存决定能开多少 token 上下文，带宽决定每秒吐多少 token。**

## 结论怎么读

| 字段 | 含义 |
|---|---|
| `verdict` | `agent-ready` / `runs-only` / `not-recommended` / `unknown`（元数据不全，不等于跑不动） |
| `recommendedCtx` | **体验推荐档**：装得下、不贴上限（≤ 上限 × 85%）的最大档。`null` 表示一档都不行。配 `tiers[]` 看边界；`maxCtx` 是显存能装下的最大档（贴边，不建议照抄启动），`sweetTight` 为 true 表示连推荐档都吃紧 |
| `budget.limitBytes` / `basis` | 显存上限和它按哪套规则算的 |
| `modelKind` / `poolingType` / `ctxUnknown` | 模型用途（`generative` / `embedding` / `reranker`）；pooling 枚举 0..4；`ctxUnknown=true` 表示检索模型未声明上下文上限，此时 `recommendedCtx` 为 `null`，不要拿它启动 |
| `slots` | 传了 `--parallel N` 才有，否则 `null`。含 `perSlot`（每槽上下文 = `ctx/N`）、`ok`（每槽是否够 12K）、`maxSlots`（当前显存最多几槽）；注意显存占用不随槽数变化 |
| `gpu` / `cpuOnly` | 探到的卡，以及是不是退成 CPU 推理了 |
| `tools` | `strong/partial/weak/none`，模板字符串特征，不是实测能力 |

## 支持范围

| 平台 | 显存从哪读 | 上限怎么算 |
|---|---|---|
| Windows | `nvidia-smi` / `rocm-smi`，失败退注册表 | 默认 `总显存×0.94`；`--budget auto` 时 `min(可用×0.92, 总显存×0.94)` |
| Linux | `nvidia-smi` / `rocm-smi`，退 `/sys/class/drm` | 默认 `总显存×0.94`；`auto` 时 `可用 × 0.92`（显存不可驱逐） |
| macOS | `sysctl hw.memsize`，Metal 建议工作集 | 建议工作集 × 0.9（两种口径一致：统一内存本来就按容量算） |
| 没有独显 | 物理内存 | × 0.8，按 CPU 推理算 |

核显按共享内存一半估，同时有独显时不会被选中。上限那行会写明当前用的哪套算法。

默认口径是**静态**（按物理容量，可复现、不随别的程序开合跳），代价是不扣当前占用；
`--budget auto` 才是「此刻还剩多少」。动态读数有两个坑：一是快照会跳（同一台机器隔两分钟结论不同），
二是它会被「释放了」骗过去 —— 别的程序退出后显存记回空闲，可那块显存已被 WDDM 换页打散，
模型真占进去速度并不会恢复。

| 格式 | 状态 |
|---|---|
| **GGUF** | 支持：分片按「第 1 片 × 片数」折算，量化和模板都从元数据读 |
| **mmproj / MTP 草稿** | 认得出，但不会当成模型：直接给出「配合主模型怎么加载、额外占多少显存」 |
| safetensors / MLX | 不支持：bf16 原文件不等于跑起来的样子，贴进来会直说格式不认识，不硬算 |

`mmproj`（视觉投影件，`arch=clip`）和 `mtp-*.gguf`（推测解码草稿，`arch=*-assistant`）
不是能单独加载的模型。把这类文件直接丢进来，报告会说明它是什么、用 `--mmproj` / `-md`
挂到哪个主模型上、额外吃多少显存 —— 而不是拿 0.07 GB 的体积算出一份「128K 装得下」的假结论。
同目录里找得到配对的主模型时，报告里直接写它的文件名。

## 推算口径

常量全在 [`core/assumptions.mjs`](core/assumptions.mjs)，报告末尾的「参数与假设」、`--about`、网页面板读的都是这一份。

| 环节 | 怎么算 |
|---|---|
| 权重 | 文件字节数，分片按片数折算 |
| KV cache | `ctx × 层数 × n_kv_head × (k+v) × 每元素字节`；f16=2 B、q8_0=1.0625 B、q4_0=0.5625 B |
| 运行时开销 | 固定 800 MiB（CUDA context + 计算缓冲） |
| 速度 | `带宽 × 效率 ÷ 权重GB`；效率按后端与位宽分档，粗略规划参考 |
| 门槛 | 需要量 > 上限×0.85 标「接近」；< 3B 只算能跑；< 8K 判太短；1–2 bit 判「别用」（经验分级） |

混合线性注意力（Qwen3-Next 等）、滑窗注意力（Gemma 3/4）、MTP 层、分片、原生上下文边界都自动处理，报告里会区分哪些是读到的、哪些是推断的。单卡结论为主，多卡另给「按层切分、显存合计」的合并评估（`-sm layer`，不做张量并行）。

## 免责

**所有数字都是算出来的，不是测出来的。** 它不加载模型、不跑推理、不测吞吐、不测首字延迟——只读 GGUF 头部的元数据，套一套硬件规格做算术。

所以：

- 显存是按 GGUF 元数据和硬件规格表推算的静态估算；真实占用会随驱动、运行时、KV 精度和同时占用显卡的程序变化。
- 速度是按带宽 × 分档效率做的粗略估算；小模型、大 MoE 和长上下文偏差可能更大。
- `agent-ready` 只说明「装得下、模板里有 tools 分支」，**不代表模型真能稳定调工具**；`unknown` 是元数据不全算不出来，**不代表跑不动**。
- 结论只供参考，不是对性能、兼容性或购买决策的承诺。真答案永远是你在自己机器上加载跑一次。

**许可层面**：MIT，按「现状」提供，不含任何明示或暗示的担保；照着它买硬件、下模型最后跑不起来，作者不承担责任（详见 [`LICENSE`](LICENSE)）。

## 贡献实测数据

上面所有数字都是静态估算。想帮它在真机上校准，CLI 可以**在本地**生成一条结构化记录，不会上传任何东西。

```bash
CLI record model.gguf --bench llama-bench.log --ctx 32768 --vram-peak nvidia-smi.log --consent
CLI validate measurement-<uuid>.json
CLI share measurement-<uuid>.json --format pr
CLI aggregate data/raw
```

（`CLI` 换成 `node check.mjs`，或安装后的 `vramfit` 命令。）

- `record` 复用和报告同一套预测引擎，解析 `llama-bench` 的 JSON / 表格输出或 llama.cpp 的 `eval time` 行，显存峰值从 `nvidia-smi --query-compute-apps=used_memory -l 1` 采样里读。没有日志时用 `--tok-per-s 53.9` 手填实测速度。OOM 样本会保留，但不进速度拟合。
- `--consent` 表示自愿公开；不加则 JSON 只留在本地，`share` 会拒绝生成贡献内容。
- 记录里只有模型 hash（文件大小 + 头尾各 1 MiB）、文件名、硬件规格、预测快照和实测数字——**没有路径、机器名、邮箱或 token**。`validate` 会拦掉疑似隐私字段和未知字段。
- `share` 生成 PR 文案或一行 CSV。**是否提交、提交到哪里完全由你决定**——工具不联网。公开 PR 会暴露你的 GitHub 身份；邮件更私密，但不是端到端加密。
- `aggregate` 读 `data/raw/*.json`，只收显式同意且通过 schema 校验的记录，OOM 单独存，产出 `data/calibration.json`（按后端 / 位宽 / 上下文分档的比值、样本数、留出整卡误差）和 `data/coverage.md`（哪些格子还缺数据）。

估算和实测分开存：记录未经复核合并前，不会标成实测 ✓。完整流程和隐私约定见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 常见问题

- **没有独显能用吗？** 能，按内存 80% 和内存带宽算，报告标「CPU 推理」。这速度做 agent 基本没戏，但装不装得下、模板支不支持工具这些结论仍然有效。
- **AMD / Intel 卡呢？** 显存靠注册表读，能给容量判断；但 llama.cpp 走 Vulkan/ROCm，实际可用显存和速度有出入，报告后端会标 Vulkan。
- **为什么建议上下文比宣传的小这么多？** KV cache 跟着上下文涨，9B 开 64K 光 KV 就 4 GB 以上，8G 卡塞不下。宣传「支持 256K」通常指 24G 以上的卡。
- **为什么嵌入模型不显示 tok/s？** 它不逐个吐 token，`decode tok/s` 这个口径根本不适用；报告只给带宽（权重读取上界），实际吞吐要看批大小和文本长度。启动参数会补 `--embedding`，元数据声明了 pooling 时还会补 `--pooling`。检索模型未声明 `context_length` 时不猜 `-c`（bge-m3 曾被推到 32K，原生只有 8K），按模型文档自己设。判据用 `pooling_type` / `attention.causal=false` / 架构名，**不看有没有 chat_template**，否则 base 版生成模型会被误判。
- **为什么有时「显存最多可开」比「建议上下文」高一档？** 贴着上限（>85%）的档位虽然算得出装得下，但 WDDM 换页可能让速度明显下滑。所以 `-c` 和 `recommendedCtx` 取非贴边的最大档；上限档只在 `maxCtx` 里给你参考，想自己试可以往上开，但工具不建议照抄。
- **粘贴没反应 / 拖网址报错？** 旧版 raw 模式的问题修了（现在用熟模式，保留 `ENABLE_QUICK_EDIT_MODE`）。还不行就敲 `paste`；`&` 被 `cmd.exe` 截断的，加引号或粘进窗口。
- **提示「没认出这是链接还是文件」？** 域名只认 `huggingface.co` / `hf-mirror.com` / `hf-mirror.net`。零宽字符、中文引号、`&amp;` 会自动清掉，还不行就看看链接里是不是夹了中文说明或空格。
- **报「网络连不上 / 拿不到文件大小」？** 两种原因：不是 `.gguf` 直链（换成直链或模型主页），或者镜像限流（等 1–2 分钟，工具会重试并退回官方源）。
- **分片模型怎么查？** 指第 1 片，体积自动按片数折算。指到后面几片会提示你改回来——那些文件里没元数据。
- **0.6B 各项都合格，还说不能做 agent？** 有条硬门槛：< 3B 只判「能跑，但太小」。这不是能力评测，是拦掉明显不可能的档位。

## 反馈与许可

| 情况 | 去哪 |
|---|---|
| 算错 / 崩了 / 模型认不出来 | [GitHub Issues](https://github.com/RoRoToCode/vramfit/issues) |
| 安全问题 / 商用合作 | <RoRoToCode@gmail.com>（安全别开 Issue） |
| 想自己改 | [CONTRIBUTING.md](CONTRIBUTING.md) |

提 Issue 带上三样：模型链接、显卡型号和显存、`node check.mjs --about` 的输出。

觉得有用，给仓库点个 **Star** ⭐——让更多人少白下几个 G 的模型。

**MIT**：商用、闭源、改名、打包进自己的产品都行，没有义务公开代码。但复制代码或二次分发时保留 [`LICENSE`](LICENSE)、注明「基于 vramfit」，别叫官方版；引用结论建议写「数据来自 vramfit」并附链接（仓库页 **Cite** 按钮能按 [CITATION.cff](CITATION.cff) 生成 BibTeX / APA）。
