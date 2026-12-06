# vramfit

**Before you download a model, take two seconds to see whether it will run on your machine.**

<sub>by [RoRoToCode](https://www.roroto.com) · MIT · the CLI and the web page share one estimator</sub>

[![CI](https://github.com/RoRoToCode/vramfit/actions/workflows/ci.yml/badge.svg)](https://github.com/RoRoToCode/vramfit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/vramfit.svg)](https://www.npmjs.com/package/vramfit) [![npm downloads](https://img.shields.io/npm/dm/vramfit.svg)](https://www.npmjs.com/package/vramfit) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Node](https://img.shields.io/badge/node-18%2B-brightgreen)

> **Try it online: <https://www.roroto.com/tools/vramfit/>**
> Nothing to install — paste a Hugging Face link or drop in a `.gguf` and read the answer. The model file never leaves your browser.
> Use the CLI for batch runs, scanning a folder, or reading real VRAM.

中文文档: [README.zh-CN.md](README.zh-CN.md)

It reads the few dozen KB of metadata in a GGUF header and works out three things against your GPU: **does it fit, how much context can you open, and roughly how many tokens per second**. Plus whether it can drive a coding agent.

No download, no writes to disk, no changes to your setup. A 15 GB file: only the first few dozen KB is read.

## Try it online

<https://www.roroto.com/tools/vramfit/>

- Paste an HF link or drop a local `.gguf` — instant report, the file stays in your browser
- Paste a model page and compare every quant in one table
- GPU looked up by model, already-used VRAM editable (default 0.8 GB)
- Turn a result into a shareable link

Three things the web version can't do: scan folders, read measured VRAM, or emit `--json` for CI. That's what the CLI is for.

`vram` here means whatever memory the model gets — discrete VRAM, Apple Silicon unified memory, or an iGPU's shared memory. Same arithmetic. On a Mac the report says "usable as VRAM 21.33 GB" instead of pretending there's a graphics card.

## Usage

Node 18+, pure JS, zero dependencies. No Node? On Windows: `winget install OpenJS.NodeJS.LTS`, or grab the LTS installer at <https://nodejs.org/>. Or just use the web version.

```bash
node --version                  # needs v18.0.0+
npm i -g vramfit                # gives you a `vramfit` command
# no install: npx vramfit model.gguf
```

Everything below uses `node check.mjs`; `vramfit` and `npx vramfit` take the same arguments, and running from a clone works too.

### 1. Interactive mode (easiest)

On Windows double-click `check.cmd`, or run `node check.mjs`. Paste a link, hit Enter:

```
  检查 > https://hf-mirror.com/unsloth/Qwen3-8B-GGUF
  检查 > D:\models\qwen3-8b-q4_k_m.gguf
  检查 > unsloth/Qwen3-8B-GGUF
  检查 > q
```

`Ctrl+V` or right-click to paste; several inputs at once work (space or newline separated). Zero-width characters, curly quotes and trailing periods copied from browsers, WeChat or Lark get cleaned automatically. If an old console or a security tool blocks pasting, type `paste` to read the clipboard directly.

Other commands: `help`, `cls`, `lang en`, `q`.

### 2. Drag and drop

Drop `.gguf` files (multi-select works) or their folder onto the `check.cmd` icon.

**Don't drop URLs containing `&`**: `cmd.exe` treats it as a command separator and splits the link. Paste into the window instead, or quote it:

```cmd
check.cmd "https://host/x.gguf?download=true&rev=1"
```

### 3. One command

```bash
node check.mjs model.gguf                       # one file
node check.mjs models/                          # recursive (6 levels, .gguf only)
node check.mjs models/*.gguf                    # batch
node check.mjs --json models/                   # machine-readable, CI-ready
node check.mjs --repo unsloth/Qwen3-8B-GGUF    # list and check every quant in a repo
```

**Checking a remote model needs no download** — only the header is read (about 10–25 MB):

```bash
node check.mjs https://hf-mirror.com/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf
node check.mjs https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf
```

| What you pass | What happens |
|---|---|
| `.gguf` direct link / local path / folder | check that file / scan the folder |
| Model page, `owner/repo`, `tree/main` | turned into a quant comparison |
| `blob` URL | rewritten to a `resolve` link |
| `huggingface.co` link | rewritten to a mirror, falls back to the official host |
| `hf-mirror.com` link | used as-is |

Recursive scanning matches LM Studio's `models/<publisher>/<repo>/x.gguf` layout — pass the top folder.

### Flags

| Flag | Purpose |
|---|---|
| `--json` | machine-readable array; an `error` field affects only that file |
| `--repo owner/name` | list every quant in an HF repo and check them remotely |
| `-i, --interactive` | kept for compatibility; no arguments already starts interactive mode |
| `--kv <type>` | KV cache precision: `f16` (default) / `q8_0` (halves it) / `q4_0` |
| `--vram 12` | pretend you have 12 GB (keeps GPU name and bandwidth) to price an upgrade |
| `--gpu N` | evaluate the Nth GPU (default: the first); multi-GPU machines also get a combined estimate |
| `--budget static\|auto` | budget basis: `static` (default, total VRAM×0.94, ignores current usage) / `auto` (current free VRAM) |
| `--parallel N` | evaluate N concurrent slots (llama.cpp `-np`): `-c` is the *total* context, so each slot only gets `ctx/N`. Below 12K per slot it flags "too small for an agent" and gives the context you'd need |
| `--mirror <url>` | default `hf-mirror.com`; `https://huggingface.co` goes direct |
| `--lang zh\|en` | UI language, defaults to the system; `VRAMFIT_LANG` also works |
| `--no-color` / `--ascii` | colour off / ASCII glyphs, for redirects and old terminals |
| `--about` | print every parameter and assumption behind the report |
| `-v, --version` | version + repo URL |

A bad flag errors out with exit code 1 instead of quietly using a default; `--kv=q8_0` works too. Set `VRAMFIT_MIRROR` to change the host for good.

**Language**: follows the system locale, `--lang` pins it, and `lang en` / `en` / `cn` switch it live without clearing the screen. GGUF, KV cache, Q4_K_M, tok/s stay untranslated, and numbers aren't localised. `verdict` and friends in `--json` are stable identifiers that **don't follow the language** — same input, same bytes, any machine.

**Exit codes**: 1 if any file couldn't be read (or no quant in a repo could be), otherwise 0. With `--json` that drops straight into CI.

### Sample report

Real output, abridged: RTX 3050 (8 GB) checking a 7B Q4_K_M.

```
  GGUF fit report
  ═══════════════════════════════════════════════════════

  ✓ Ready as a coding agent
    32K context fits and the template supports tool calls
    ⚠ Static estimate only — load the model for a real answer

  Model     4.36 GB · qwen2 · 7.00B · Q4_K_M · native 128K
            28 layers · 28 heads / 4 KV heads (GQA)
  Hardware  RTX 3050 · CUDA · bandwidth 224 GB/s
            VRAM 8.00 GB total / 1.15 GB used / 6.85 GB free
  Budget    weights 4.36 GB + overhead 800 MiB → ceiling 7.52 GB

  Context      need       of ceiling
      4K     5.38 GB  ██████████████░░░░░░ ✓
     32K     6.91 GB  ███████████████████░ ✓
     64K     8.66 GB  ████████████████████ ✗
    128K    11.56 GB  ████████████████████ ✗

  Recommended  32K (6.31 GB / ceiling 7.52 GB)
     native 128K is supported, VRAM runs out first
  Agent     template 2.5 KB · ✓ tools branch · ✓ tool_call format
            supported at template level; real runs decide reliability
  Speed     ~29 tok/s (224 GB/s × 0.60 ÷ 4.68 GB)
```

The number that matters isn't "it runs" — it's **"native 128K, but this machine tops out at 32K"**. Every report ends with a parameters block; `--about` is the full version.

### Multi-GPU machines

With two cards plugged in, the hardware section lists each card and then adds a **combined estimate**: one model split across the cards by layer (`-sm layer`), VRAM summed, bandwidth taken from the slowest card.

When a model fits the pool but not a single card, the verdict says so up front and the launch flags switch to the multi-GPU set — no hand-assembling:

```
  ✗ Won't run on this machine
    Weights fit (6.63 GB), but the smallest tier (4K) needs 8.23 GB in total, above 7.52 GB
    2 GPUs combined can run it at 32K — see the combined check below

  Combined (multi-GPU, layer split)
    Combined VRAM pool  16.00 GB 2 cards combined
    Largest context     32K (fits once combined)

  Suggested launch flags (llama.cpp)
    -dev CUDA0,CUDA1      GPUs in the merged pool (driver enumeration order)
    -sm layer             whole layers per GPU, not tensor parallelism
    -ngl 999              put all layers in VRAM
    -c 32768              suggested context 32K
```

This is **layer splitting** (a whole layer lives on one card), not tensor parallelism: the VRAM really is pooled, but the cards take turns on the same token, so throughput doesn't double — hence the speed is quoted from the slowest card. To use the cards separately (one model each), evaluate them one at a time with `--gpu 1`.

## How the web version relates

The web source lives in this repo's `site/` and is deployed at <https://www.roroto.com/tools/vramfit/>. At build time it **reads these directories straight from the repo root** — no copying, no rewriting:

| Directory | Contents | Used by |
|---|---|---|
| `core/` | GGUF parsing, KV estimate, VRAM budget, quant grading; pure computation, no IO | CLI + web |
| `net/` | HTTP Range reads + HF repo listing, `fetch` only | CLI + web |
| `cli/` | local hardware probing (`nvidia-smi` / `rocm-smi` / `sysctl`) | CLI only |

Same metadata in, same numbers out on both sides; only the hardware input and the presentation differ.

Two constraints: `site/` must be a direct child of the repo root or `node site/build.mjs` can't find `core/`; and `core/` / `net/` must not import `node:` modules, because the browser imports them directly (tests and CI enforce it). The npm package has no `site/` — CLI users don't download a web app.

| | Web | CLI |
|---|---|---|
| Install | none | Node 18+ |
| Link / dropped file | ✅ file stays in the browser | ✅ |
| Folder scan, batch, `--json` | ❌ | ✅ |
| VRAM / used | look-up (editable) | measured |
| Share a result | one link | screenshot |

## Speed estimate (tok/s)

One token reads the entire weight set from memory, so the bottleneck is **bandwidth**, not compute. One formula:

```
tok/s ≈ bandwidth(GB/s) × efficiency ÷ weight size(GB)
```

Efficiency is not a constant: it's tabulated by **backend family × weight bit-width**. At 16-bit only bandwidth utilisation counts; at 4-bit a dequantisation penalty stacks on top, interpolated in between. Bit-width isn't looked up in a table — it's derived from real file size ÷ parameter count, so new quant formats work too.

The efficiency coefficients are rough, order-of-magnitude values fitted from public llama.cpp benchmarks; they are not benchmark results produced by this tool. Drivers, batch settings, KV precision, context length and llama.cpp builds all move real throughput, so treat `tok/s` as a planning guide rather than a promise. VRAM figures are static estimates in the same spirit: they tend to leave a little headroom, but actual allocation depends on the runtime, the driver and whatever else is using the GPU.

A context tier is marked ✗ when it leaves little headroom: it may load in principle, but nothing remains for the OS or a browser tab. The tool recommends what you can use comfortably, not the largest tier that barely fits.

A few trade-offs:

- **Weights don't fit** → it switches to RAM bandwidth (~60 GB/s), so you'll see `~6 tok/s`. That's what partial offload feels like.
- **Under 2 GB of weights it only gives a ceiling**: kernel launches, sampling and transfers dominate at that scale, so the formula stops being meaningful. Read the number as an upper bound, not a prediction.
- **MoE reads low**: total size is used, but only some experts activate, so real speed is higher. The report says so.
- **GPUs outside the built-in table get no speed number** rather than a guess.

Don't confuse two `--json` fields: `genTokPerSec` is the theoretical peak at zero context, batch=1; `genTokPerSecAtCtx` is that value after KV read cost at the recommended context. Neither is measured, neither includes first-token latency or tool execution; `speedBasis` records the rule used.

In one line: **VRAM decides how many tokens of context fit, bandwidth decides how many tokens per second come out.**

## Reading the result

| Field | Meaning |
|---|---|
| `verdict` | `agent-ready` / `runs-only` / `not-recommended` / `unknown` (incomplete metadata, not "won't run") |
| `recommendedCtx` | **suggested tier**: largest tier that fits *without* being near the ceiling (≤ ceiling × 85%); `null` means none. `maxCtx` is the largest tier that fits at all (near the ceiling — don't copy it verbatim); `sweetTight` means even the suggested tier is tight. See `tiers[]` for boundaries |
| `budget.limitBytes` / `basis` | the ceiling and which rule produced it |
| `modelKind` / `poolingType` / `ctxUnknown` | model purpose (`generative` / `embedding` / `reranker`); pooling enum 0..4; `ctxUnknown=true` means a retrieval model declared no context ceiling — `recommendedCtx` is `null` then, so do not use it to launch |
| `slots` | present only with `--parallel N`, otherwise `null`. Contains `perSlot` (context per slot = `ctx/N`), `ok` (is each slot ≥ 12K), `maxSlots` (most slots this VRAM supports); VRAM usage does not grow with slot count |
| `gpu` / `cpuOnly` | detected GPU, and whether it fell back to CPU |
| `tools` | `strong/partial/weak/none`, a template string feature, not a measured capability |

## Supported

| Platform | VRAM from | Ceiling |
|---|---|---|
| Windows | `nvidia-smi` / `rocm-smi`, registry fallback | `total×0.94` by default; with `--budget auto`, `min(free×0.92, total×0.94)` |
| Linux | `nvidia-smi` / `rocm-smi`, `/sys/class/drm` fallback | `total×0.94` by default; `auto` uses `free × 0.92` (not evictable) |
| macOS | `sysctl hw.memsize`, Metal working set | working set × 0.9 (identical in both modes — unified memory is already capacity-based) |
| No dGPU | physical RAM | × 0.8, CPU inference |

iGPUs count as half of shared memory and are skipped when a discrete GPU exists. The report states which rule was used.

The default basis is **static** (physical capacity: reproducible, does not swing as other apps open and close),
at the cost of ignoring current usage; `--budget auto` means "how much is free right now". The free reading has two
traps: it is a single snapshot, and it is fooled by "released" memory — after another app exits the pages are
recorded as free but have been scattered by WDDM paging, so throughput does not actually come back.

| Format | Status |
|---|---|
| **GGUF** | supported: shards as `first × count`, quant and template read from metadata |
| **mmproj / MTP draft** | recognised, but never treated as a model: it tells you how to attach it and what VRAM it adds |
| safetensors / MLX | not supported: a bf16 file isn't what you'd actually run. It says so instead of guessing |

An `mmproj` (vision projector, `arch=clip`) or an `mtp-*.gguf` (speculative-decoding draft,
`arch=*-assistant`) is not a loadable model. Drop one in and the report says what it is, which
flag attaches it (`--mmproj` / `-md`), and how much VRAM it costs — instead of turning 0.07 GB
into a confident "128K fits". If the matching main model sits in the same folder, its name is
printed in the report.

## How the numbers are derived

All constants live in [`core/assumptions.mjs`](core/assumptions.mjs) — the report footer, `--about` and the web panel read that one file.

| Part | Formula |
|---|---|
| Weights | file bytes, shards scaled by count |
| KV cache | `ctx × layers × n_kv_head × (k+v) × bytes per element`; f16=2 B, q8_0=1.0625 B, q4_0=0.5625 B |
| Runtime overhead | fixed 800 MiB (CUDA context + compute buffers) |
| Speed | `bandwidth × efficiency ÷ weightGB`; efficiency by backend and width, a rough planning estimate |
| Thresholds | need > ceiling×0.85 → "close"; < 3B → runs only; < 8K → too short; 1–2 bit → "avoid" (empirical) |

Hybrid linear attention (Qwen3-Next et al), sliding-window attention (Gemma 3/4), MTP layers, sharding and the native context boundary are handled automatically, and the report distinguishes what was read from what was inferred. Per-GPU results lead; multi-GPU adds a combined check (layer split, VRAM pooled via `-sm layer`, no tensor parallelism).

## Disclaimer

**Every number is computed, not measured.** It doesn't load models, run inference, benchmark throughput or measure first-token latency — it reads GGUF header metadata and does arithmetic against a hardware spec table.

So:

- VRAM figures are static estimates from GGUF metadata and a hardware table; real allocation varies with driver, runtime, KV precision and concurrent apps.
- Speed is a rough estimate from bandwidth × tabulated efficiency; small models, large MoE and long contexts can drift further.
- `agent-ready` only means "it fits and the template has a tools branch" — **not that the model reliably calls tools**. `unknown` means metadata was incomplete, **not that it won't run**.
- Results are a reference, not a promise about performance, compatibility or what to buy. The real answer is loading the model once on your machine.

**License-wise**: MIT, provided "as is", without warranty of any kind. If you buy hardware on its advice and the model still won't run, that's not on the authors (see [`LICENSE`](LICENSE)).

## Contributing real measurements

Every number above is a static estimate. To help calibrate it on real hardware, the CLI can build a structured record **locally** — it never uploads anything.

```bash
CLI record model.gguf --bench llama-bench.log --ctx 32768 --vram-peak nvidia-smi.log --consent
CLI validate measurement-<uuid>.json
CLI share measurement-<uuid>.json --format pr
CLI aggregate data/raw
```

(Replace `CLI` with `node check.mjs`, or the installed `vramfit` command.)

- `record` reuses the same prediction engine as the report, parses `llama-bench` JSON / table output or llama.cpp `eval time` lines, and reads peak VRAM from `nvidia-smi --query-compute-apps=used_memory -l 1` samples. Without a log, `--tok-per-s 53.9` fills the measured speed manually. OOM runs are kept but excluded from speed fitting.
- `--consent` marks the record as voluntarily public. Without it the JSON stays local and `share` refuses it.
- A record holds a model hash (file size + first/last 1 MiB), the basename, hardware specs, the prediction snapshot and measured numbers — **no paths, machine names, emails or tokens**. `validate` rejects anything that looks like PII, plus unknown fields.
- `share` prints a PR body or one CSV row. **Whether and where to submit is entirely your decision** — the tool makes no network calls. A public PR does expose your GitHub identity; email is more private but is not end-to-end encrypted.
- `aggregate` reads `data/raw/*.json`, keeps only consented, schema-valid records, separates OOM samples, and writes `data/calibration.json` (ratios by backend / width / context, sample counts, leave-one-GPU-out error) plus `data/coverage.md` showing which cells still need data.

Estimates and measurements are stored separately: nothing is marked as verified until a record has been reviewed and merged. Full workflow and privacy rules: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## FAQ

- **No discrete GPU?** Works, using 80% of RAM and memory bandwidth; the report says "CPU inference". Too slow for an agent, but fit and template conclusions still hold.
- **AMD / Intel?** VRAM comes from the registry, so capacity is usable; llama.cpp goes through Vulkan/ROCm, so real free VRAM and speed differ, and the backend is labeled Vulkan.
- **Why is the recommended context so much smaller than advertised?** KV cache grows with context: 64K on a 9B needs over 4 GB of KV alone, which an 8 GB card can't hold. "256K supported" usually assumes 24 GB+.
- **Why is there no tok/s for embedding models?** They emit no tokens, so decode tok/s does not apply. The report only shows bandwidth (a weight-read ceiling); real throughput depends on batch size and text length. Launch flags gain `--embedding`, plus `--pooling` when the metadata declares it. When a retrieval model declares no `context_length`, no `-c` value is guessed (bge-m3 was once suggested 32K despite an 8K native limit) — check the model docs. Detection uses `pooling_type` / `attention.causal=false` / architecture name, **never** the absence of a chat template, which would misclassify base generation models.
- **Why is "VRAM ceiling" sometimes one tier above "suggested"?** A tier above 85% occupancy technically fits, but WDDM paging can make real throughput collapse. `-c` and `recommendedCtx` use the largest non-tight tier; the ceiling is exposed in `maxCtx` for reference only — you can try it, but the tool doesn't advise copying it.
- **Paste does nothing / dropped URL fails?** The old raw-mode bug is fixed (cooked mode keeps `ENABLE_QUICK_EDIT_MODE`). If it still fails, type `paste`; quote URLs with `&` or paste them into the window.
- **"Not recognized as a link or file"?** Only `huggingface.co` / `hf-mirror.com` / `hf-mirror.net` are accepted. Zero-width characters, curly quotes and `&amp;` are cleaned; otherwise look for stray text or spaces in the link.
- **"Network unreachable / no file size"?** Either it isn't a `.gguf` direct link (use a direct link or the model page), or the mirror is rate-limiting (wait 1–2 minutes; it retries and falls back).
- **Sharded models?** Point at the first shard; size is scaled by count. Later shards have no metadata and will tell you to go back.
- **A 0.6B passes everything but is still rejected as an agent?** Hard threshold: under 3B is "runs, but too small". Not a capability benchmark — it just rules out what obviously can't work.

## Feedback and license

| Case | Where |
|---|---|
| Wrong result / crash / unrecognized model | [GitHub Issues](https://github.com/RoRoToCode/vramfit/issues) |
| Security / commercial use | <RoRoToCode@gmail.com> (please don't file a security issue) |
| Want to contribute | [CONTRIBUTING.md](CONTRIBUTING.md) |

Include three things: the model link, your GPU and VRAM, and the output of `node check.mjs --about`.

If it saved you a wasted download, give the repo a **star** ⭐.

**MIT**: commercial use, closed source, renaming, bundling into your own product — all fine, no obligation to publish anything. But when you copy code or redistribute, keep [`LICENSE`](LICENSE) and say "based on vramfit"; don't call it an official build. When citing results, credit "data from vramfit" with a link — the repo's **Cite** button generates BibTeX / APA from [CITATION.cff](CITATION.cff).
