/**
 * llama-bench / llama.cpp / nvidia-smi 输出解析。
 *
 * 纯函数：不读文件、不发请求、不猜硬件。调用方给什么字符串就解析什么，
 * 解析不出来就返回 null —— 绝不用「差不多」的数字填进实测记录。
 *
 * 支持的三种输入：
 *   1. `llama-bench -o json` 的数组（字段 tok_s / time / n_gen）
 *   2. `llama-bench` 默认 Markdown 表格最后两列（`tg128 | 53.92 ± 2.10`）
 *   3. llama.cpp 文本 `eval time = 4747.17 ms / 256 tokens (...)`
 *
 * 显存峰值单独从 nvidia-smi 采样里取；OOM 单独判定，不进速度拟合。
 */

/** 中位数。偶数取中间两数平均；空数组返回 null。 */
export function median(values) {
  const xs = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!xs.length) return null
  const m = xs.length >> 1
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2
}

/** 绝对偏差中位数（MAD），用来表达离散程度，比标准差抗异常值。 */
export function mad(values) {
  const xs = values.filter((x) => Number.isFinite(x))
  const mid = median(xs)
  if (mid === null) return null
  return median(xs.map((x) => Math.abs(x - mid)))
}

const BENCH_OOM = /out of memory|failed to allocate|bad_alloc|cuda error: out of memory|hip error: out of memory|mmap failed|unable to load model/i
const PEAK_RE = /([\d.]+)\s*MiB/gi
const EVAL_RE = /\beval time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*tokens?/gi
const PROMPT_RE = /\bprompt eval time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*tokens?/gi
const TOKS_RE = /([\d.]+)\s*(?:tokens? per second|tok\/s)/gi
const TABLE_RE = /\|\s*([a-z]{2}\d+)\s*\|\s*([\d.]+)\s*(?:±\s*([\d.]+))?\s*\|/gi

/** OOM / 加载失败判定。命中就不再把这次输出当成功样本。 */
export function detectOom(text) {
  return BENCH_OOM.test(String(text ?? ''))
}

/**
 * 从 nvidia-smi / 日志文本里取显存峰值。
 *
 * 逐行只取**第一个** MiB 数字：nvidia-smi 表格的 `5875MiB / 16384MiB`
 * 与 `--query-gpu=memory.used,memory.total` 的 `5875 MiB, 16384 MiB`
 * 都是「已用在前、总量在后」，这样就不会把总容量 16384 MiB 当峰值。
 * 调用方应传 `--query-compute-apps=used_memory -l 1` 的采样，而不是卡规格。
 */
export function parseVramPeak(text, opts = {}) {
  const src = String(text ?? '')
  const exclude = Number(opts.excludeMiB)
  const vals = []
  for (const line of src.split(/\r?\n/)) {
    const m = PEAK_RE.exec(line)
    PEAK_RE.lastIndex = 0
    if (!m) continue
    const v = Number(m[1])
    // 调用方知道卡的总容量时，把规格行排除掉（纯采样一般不会有）
    if (Number.isFinite(exclude) && Math.abs(v - exclude) < 1) continue
    if (Number.isFinite(v) && v > 0 && v < 1024 * 1024) vals.push(v)
  }
  if (!vals.length) return null
  return {
    peakBytes: Math.round(Math.max(...vals) * 1024 * 1024),
    samplesMiB: vals.length,
    minMiB: Math.min(...vals),
    maxMiB: Math.max(...vals)
  }
}

/** llama-bench -o json 的结果。兼容 tok_s 缺失时用 n_gen / time 反算。 */
function parseJsonBench(text) {
  let data
  try { data = JSON.parse(text) } catch { return null }
  const rows = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : null
  if (!rows) return null
  const out = []
  for (const r of rows) {
    const nGen = Number(r.n_gen ?? 0)
    const ms = Number(r.time ?? 0)
    const tps = Number(r.tok_s ?? (nGen > 0 && ms > 0 ? nGen * 1000 / ms : NaN))
    if (!Number.isFinite(tps)) continue
    out.push({
      tokPerSec: tps,
      promptTokens: Number(r.n_prompt ?? 0) || 0,
      evalTokens: nGen || 0,
      ngl: Number.isFinite(Number(r.n_gpu_layers)) ? Number(r.n_gpu_layers) : null,
      ubatch: Number.isFinite(Number(r.ubatch_size)) ? Number(r.ubatch_size) : null,
      contextTokens: null,
      source: 'llama-bench-json'
    })
  }
  return out.length ? out : null
}

/** llama.cpp 文本输出：`eval time = … ms / … tokens`。多次运行取中位数。 */
function parseTextBench(text) {
  const src = String(text ?? '')
  const runs = []
  for (const m of src.matchAll(EVAL_RE)) {
    const ms = Number(m[1])
    const n = Number(m[2])
    if (!(ms > 0 && n > 0)) continue
    // 括号里若带 tok/s，优先用工具自己报告的数，避免我们用 ms 反算引入舍入差
    const tail = src.slice(m.index, m.index + 220)
    const reported = TOKS_RE.exec(tail)
    TOKS_RE.lastIndex = 0
    const tps = reported ? Number(reported[1]) : n * 1000 / ms
    if (Number.isFinite(tps)) runs.push({ tokPerSec: tps, evalTokens: n, evalMs: ms, source: 'llama.cpp-text' })
  }
  if (!runs.length) return null
  // prompt eval 只记一条，属于整次会话而不是某一轮 decode
  const p = PROMPT_RE.exec(src)
  PROMPT_RE.lastIndex = 0
  const prompt = p && Number(p[1]) > 0 && Number(p[2]) > 0
    ? { tokens: Number(p[2]), ms: Number(p[1]), tokPerSec: Number(p[2]) * 1000 / Number(p[1]) }
    : null
  return { runs, prompt }
}

/** llama-bench 表格：`| tg128 | 53.92 ± 2.10 |`。只看 tg（生成）行。 */
function parseTableBench(text) {
  const src = String(text ?? '')
  const runs = []
  for (const m of src.matchAll(TABLE_RE)) {
    if (!/^tg/i.test(m[1])) continue
    const tps = Number(m[2])
    if (Number.isFinite(tps)) runs.push({ tokPerSec: tps, source: 'llama-bench-table', test: m[1] })
  }
  return runs.length ? { runs, prompt: null } : null
}

/**
 * 统一入口。返回：
 *   { runs, tokPerSec, madTokPerSec, prompt, oom, sources }
 * 一次都没解析出速度 → tokPerSec=null，调用方据此拒绝生成记录。
 */
export function parseBench(input) {
  const text = String(input ?? '')
  const oom = detectOom(text)
  const json = parseJsonBench(text)
  const table = parseTableBench(text)
  const txt = parseTextBench(text)
  const runs = [...(json ?? []), ...(table?.runs ?? []), ...(txt?.runs ?? [])]
  const speeds = runs.map((r) => r.tokPerSec)
  return {
    runs,
    tokPerSec: median(speeds),
    madTokPerSec: mad(speeds),
    prompt: txt?.prompt ?? null,
    oom,
    sources: [json && 'llama-bench-json', table && 'llama-bench-table', txt && 'llama.cpp-text'].filter(Boolean)
  }
}
