/**
 * vramfit 实测记录 / 自愿贡献 / 校验 / 汇总。
 *
 * 四条命令，全部只读写本地文件，没有任何网络调用：
 *   record     本地跑预测 + 解析 llama-bench 日志 → measurement-<uuid>.json
 *   share      把记录转成 PR 文案 / CSV 行，用户自己决定发到哪里
 *   validate   schema + 隐私校验（可进 CI）
 *   aggregate  读 data/raw/*.json → calibration.json + coverage.md
 *
 * 设计原则（对齐 llmfit / llamabench.ai 的可信做法）：
 *   - 估算与实测分开存，实测默认不带 ✓，只有汇总复核后才进 calibration
 *   - 一条记录带 schemaVersion / vramfitVersion / llama.cpp commit，旧数据可复算
 *   - 隐私从源头拦：只留 basename 和模型 hash，路径/邮箱/token/IP 一律拒绝
 *   - 贡献必须显式 --consent；没有它 share 直接拒绝
 */

import { open, readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseBench, parseVramPeak, median, mad, detectOom } from './bench.mjs'

export const SCHEMA_VERSION = 1
export const CALIBRATION_VERSION = 1
export const HASH_METHOD = 'size+head1m+tail1m-sha256-16'

const CHECK = fileURLToPath(new URL('../check.mjs', import.meta.url))

// ─────────────────────────── schema 常量 ───────────────────────────

/** 允许出现在记录顶层的字段。白名单，未知字段在 validate 里报错。 */
export const TOP_LEVEL_KEYS = [
  'schemaVersion', 'uuid', 'submittedAt', 'vramfitVersion', 'calibrationVersion',
  'hashMethod', 'consent', 'source', 'environment', 'hardware', 'model',
  'prediction', 'measurement', 'notes'
]

/**
 * 隐私模式。命中即拒绝生成 / 拒绝通过校验。
 * 注意 `C:\` 这类路径在 basename 里不会出现 —— 源头就替掉，不靠这里兜底。
 */
const PII_PATTERNS = [
  ['windows-path', /[A-Za-z]:\\/],
  ['unix-home', /(?:\/home\/|\/Users\/)[^\s/]+/],
  ['email', /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/],
  ['hf-token', /hf_[A-Za-z0-9]{20,}/],
  ['gh-token', /(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['ipv4', /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
  ['hostname', /\b(?:DESKTOP|WIN)-[A-Z0-9]{6,}/i]
]

/** 递归扫所有字符串，返回命中的字段路径与模式。 */
export function privacyIssues(value, at = 'record', out = []) {
  if (typeof value === 'string') {
    for (const [name, re] of PII_PATTERNS) {
      const hit = re.exec(value)
      if (hit) out.push({ field: at, pattern: name, value: hit[0] })
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => privacyIssues(v, `${at}[${i}]`, out))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) privacyIssues(v, `${at}.${k}`, out)
  }
  return out
}

/** 文件 hash：头 1 MiB + 尾 1 MiB + 文件大小。不读整个 GGUF。 */
export async function modelHash(file) {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const h = createHash('sha256')
    h.update(String(size))
    const headLen = Math.min(1 << 20, size)
    const head = Buffer.allocUnsafe(headLen)
    await fh.read(head, 0, headLen, 0)
    h.update(head)
    if (size > headLen) {
      const tailLen = Math.min(1 << 20, size - headLen)
      const tail = Buffer.allocUnsafe(tailLen)
      await fh.read(tail, 0, tailLen, size - tailLen)
      h.update(tail)
    }
    return h.digest('hex').slice(0, 16)
  } finally {
    await fh.close()
  }
}

/** schema + 隐私校验。errors 必须为空才允许进 data/raw。 */
export function validateRecord(rec, opts = {}) {
  const errors = []
  const warnings = []
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return { ok: false, errors: ['record 不是对象'], warnings }
  }
  if (rec.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion 应为 ${SCHEMA_VERSION}`)
  for (const k of Object.keys(rec)) {
    if (!TOP_LEVEL_KEYS.includes(k)) errors.push(`未知字段 ${k}（白名单之外）`)
  }
  for (const k of ['uuid', 'submittedAt', 'vramfitVersion', 'environment', 'hardware', 'model', 'prediction', 'measurement']) {
    if (rec[k] === undefined || rec[k] === null) errors.push(`缺字段 ${k}`)
  }
  if (rec.consent !== true) {
    // 本地保存允许没同意；但提交 / 汇总必须要求显式自愿
    if (opts.requireConsent) errors.push('consent 必须为 true（显式自愿）')
    else warnings.push('consent 不为 true：仅可本地保存，不能公开提交')
  }
  if (rec.hashMethod && rec.hashMethod !== HASH_METHOD) warnings.push(`hashMethod 不认识：${rec.hashMethod}`)

  const m = rec.measurement ?? {}
  const isOom = m.oom === true || detectOom(m.rawExcerpt ?? '')
  if (isOom) {
    // OOM 是有效样本（对显存边界极有价值），但不能进速度拟合
    if (m.tokPerSec !== null) warnings.push('OOM 样本带了 tokPerSec，汇总时会忽略')
  } else {
    if (!Number.isFinite(m.tokPerSec) || m.tokPerSec <= 0 || m.tokPerSec > 1000) {
      errors.push('measurement.tokPerSec 不是合理正数')
    }
  }
  if (!Number.isFinite(m.contextTokens) || m.contextTokens < 512) errors.push('measurement.contextTokens 无效')
  const peak = m.vramPeakBytes
  if (peak !== null && peak !== undefined && (!Number.isFinite(peak) || peak <= 0 || peak > 1024 ** 4)) {
    errors.push('measurement.vramPeakBytes 无效')
  }
  if (opts.privacy !== false) {
    for (const issue of privacyIssues(rec)) {
      errors.push(`隐私命中 ${issue.field}: ${issue.pattern} (${issue.value})`)
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}

// ─────────────────────────── record ───────────────────────────

const FORWARD_FLAGS = ['--kv', '--vram', '--gpu', '--budget', '--parallel']

function argValue(argv, flag) {
  const i = argv.indexOf(flag)
  if (i < 0) return undefined
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : undefined
}

function hasFlag(argv, flag) { return argv.includes(flag) }

function takeValue(argv, flag, errs) {
  const v = argValue(argv, flag)
  if (v === undefined) errs.push(`缺少 ${flag} 的值`)
  return v
}

/** 调 check.mjs --json 拿预测；复用同一份 CLI，保证实测记录里的预测就是报告里的数。 */
function predict(gguf, flags) {
  const argv = [CHECK, '--json']
  for (const f of FORWARD_FLAGS) {
    const v = argValue(flags, f)
    if (v !== undefined) argv.push(f, v)
  }
  argv.push(gguf)
  const p = spawnSync(process.execPath, argv, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  if (p.error) throw new Error(`无法启动 check.mjs：${p.error.message}`)
  if (p.status !== 0) throw new Error(p.stderr?.trim() || 'check.mjs 执行失败')
  let rows
  try { rows = JSON.parse(p.stdout) } catch { throw new Error('check.mjs 的 JSON 输出无法解析') }
  const pred = Array.isArray(rows) ? rows.find((r) => r && !r.error) : null
  if (!pred) throw new Error('check.mjs 没有给出可用的预测（文件读不到？）')
  return pred
}

async function readInput(src, label) {
  if (!src) return null
  if (src === '-') return await new Promise((resolve, reject) => {
    let s = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (c) => { s += c })
    process.stdin.on('end', () => resolve(s))
    process.stdin.on('error', reject)
  })
  return await readFile(src, 'utf8')
}

/** record 子命令。返回退出码。 */
export async function cmdRecord(args, options = {}) {
  const errs = []
  // 位置参数：排除所有 --flag 及其值
  const positional = []
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      if (FORWARD_FLAGS.includes(args[i]) || ['--bench', '--vram-peak', '--ctx', '--out', '--note', '--llama-commit', '--driver', '--tok-per-s'].includes(args[i])) i++
      continue
    }
    positional.push(args[i])
  }
  if (positional.length !== 1) errs.push('record 需要且只需要一个 GGUF 文件路径')
  if (errs.length) { console.error(errs.join('\n')); return 1 }

  const benchSrc = argValue(args, '--bench')
  const peakSrc = argValue(args, '--vram-peak')
  const ctxRaw = argValue(args, '--ctx')
  const ctx = Number(ctxRaw)
  if (!benchSrc && !hasFlag(args, '--tok-per-s')) {
    console.error('record 需要 --bench <日志文件或 -> 或 --tok-per-s <数值>（没有实测数据就不叫实测）')
    return 1
  }
  if (!Number.isFinite(ctx) || ctx < 512) { console.error('--ctx 需要 ≥512 的数字'); return 1 }

  let pred
  try { pred = predict(positional[0], args) }
  catch (e) { console.error(`预测失败：${e.message}`); return 1 }

  let hash
  try { hash = await modelHash(positional[0]) }
  catch (e) { console.error(`读取模型文件失败：${e.message}`); return 1 }

  const benchText = await readInput(benchSrc, 'bench')
  const bench = benchSrc ? parseBench(benchText) : null
  const manualTps = Number(argValue(args, '--tok-per-s'))
  const tokPerSec = benchSrc ? bench.tokPerSec : manualTps
  if (!Number.isFinite(tokPerSec) || tokPerSec <= 0) {
    console.error('没能从日志里解析出 tok/s；请检查 llama-bench / llama.cpp 输出，或用 --tok-per-s 手填')
    return 1
  }

  // 显存峰值：--vram-peak 可以给 MiB 数字，也可以给 nvidia-smi 采样日志路径
  let vramPeak = null
  if (peakSrc) {
    if (/^\d+(?:\.\d+)?$/.test(peakSrc)) {
      vramPeak = { peakBytes: Math.round(Number(peakSrc) * 1024 * 1024), samplesMiB: 1, minMiB: Number(peakSrc), maxMiB: Number(peakSrc) }
    } else {
      const text = await readInput(peakSrc, 'vram')
      if (text === null) { console.error(`读不到显存采样：${peakSrc}`); return 1 }
      const totalMiB = pred.gpu?.totalBytes ? Math.round(pred.gpu.totalBytes / 1048576) : undefined
      vramPeak = parseVramPeak(text, { excludeMiB: totalMiB })
      if (!vramPeak) { console.error('显存采样里没有找到 MiB 数字'); return 1 }
    }
  }

  const tier = (pred.tiers ?? []).find((r) => r.ctx === ctx) ?? null
  const rec = {
    schemaVersion: SCHEMA_VERSION,
    uuid: randomUUID(),
    submittedAt: new Date().toISOString(),
    vramfitVersion: options.VERSION ?? 'unknown',
    calibrationVersion: CALIBRATION_VERSION,
    hashMethod: HASH_METHOD,
    consent: hasFlag(args, '--consent'),
    source: 'cli-record',
    environment: {
      os: process.platform,
      release: process.env.OS_RELEASE ?? null,
      driver: argValue(args, '--driver') ?? null,
      llamaCppCommit: argValue(args, '--llama-commit') ?? null,
      backend: pred.gpu?.backend ?? pred.gpus?.[0]?.backend ?? null
    },
    hardware: {
      gpu: pred.gpu ? {
        name: pred.gpu.name,
        totalBytes: pred.gpu.totalBytes,
        usedBytes: pred.gpu.usedBytes ?? 0,
        kind: pred.gpu.kind ?? 'discrete',
        unified: Boolean(pred.gpu.unified),
        backend: pred.gpu.backend ?? null,
        bandwidthGBps: pred.bandwidth ?? null
      } : null,
      gpus: (pred.gpus ?? []).map((g) => ({ name: g.name, totalBytes: g.totalBytes, backend: g.backend ?? null }))
    },
    model: {
      hash,
      file: path.basename(positional[0]),
      sizeBytes: pred.sizeBytes ?? null,
      weightsBytes: pred.weightsBytes ?? null,
      params: pred.params ?? null,
      arch: pred.arch ?? null,
      layers: pred.layers ?? null,
      headKv: pred.headKv ?? null,
      quant: pred.quant ?? null,
      bitsPerWeight: pred.speedBitsPerWeight ?? null
    },
    prediction: {
      version: options.VERSION ?? null,
      budget: pred.budget ?? null,
      recommendedCtx: pred.recommendedCtx ?? null,
      maxCtx: pred.maxCtx ?? null,
      tiers: pred.tiers ?? [],
      slots: pred.slots ?? null,
      speedFamily: pred.speedFamily ?? null,
      speedEfficiency: pred.speedEfficiency ?? null,
      predTokPerSec: pred.genTokPerSec ?? null,
      predTokPerSecAtCtx: pred.genTokPerSecAtCtx ?? null,
      predSpeedCtx: pred.speedCtx ?? null,
      tierForRun: tier
    },
    measurement: {
      contextTokens: ctx,
      tokPerSec,
      madTokPerSec: bench?.madTokPerSec ?? null,
      evalTokens: bench?.runs?.[0]?.evalTokens ?? null,
      promptTokens: bench?.prompt?.tokens ?? null,
      ttftMs: bench?.prompt?.ms ?? null,
      vramPeakBytes: vramPeak?.peakBytes ?? null,
      vramSamples: vramPeak?.samplesMiB ?? null,
      ngl: bench?.runs?.[0]?.ngl ?? null,
      ubatch: bench?.runs?.[0]?.ubatch ?? null,
      kvType: argValue(args, '--kv') ?? 'f16',
      fa: hasFlag(args, '--fa'),
      parallel: Number(argValue(args, '--parallel') ?? 1),
      oom: bench?.oom ?? false,
      runs: bench?.runs?.length ?? 1,
      sources: bench?.sources ?? ['manual'],
      rawExcerpt: null
    },
    notes: argValue(args, '--note') ?? null
  }

  const check = validateRecord(rec)
  if (!check.ok) {
    console.error('记录未通过隐私 / schema 校验，没有写文件：')
    for (const e of check.errors) console.error(`  ✗ ${e}`)
    return 1
  }
  const out = argValue(args, '--out') ?? `measurement-${rec.uuid}.json`
  await mkdir(path.dirname(path.resolve(out)), { recursive: true })
  await writeFile(out, JSON.stringify(rec, null, 2) + '\n', 'utf8')
  console.log(`已写入 ${out}`)
  console.log(`  记录 ${rec.uuid} · ${rec.model.file} · ${rec.hardware.gpu?.name ?? '未知 GPU'}`)
  console.log(`  实测 ${tokPerSec.toFixed(1)} tok/s · 预测 ${rec.prediction.predTokPerSec?.toFixed?.(1) ?? '—'} tok/s · ${ctx} tokens`)
  if (rec.consent) console.log('  已标记同意公开；可用 share 生成 PR 文案，由你本人提交。')
  else console.log('  未标记 --consent，仅本地保存；share 会拒绝这条记录。')
  for (const w of check.warnings) console.log(`  ! ${w}`)
  return 0
}

// ─────────────────────────── share ───────────────────────────

/** 生成公开 PR 文案。数据内容已脱敏；提交动作本身公开这一点在文案里讲明。 */
export function prText(rec) {
  const m = rec.measurement ?? {}
  const hw = rec.hardware?.gpu ?? {}
  const md = rec.model ?? {}
  const p = rec.prediction ?? {}
  const gb = hw.totalBytes ? (hw.totalBytes / 1024 ** 3).toFixed(1) : '—'
  const peak = m.vramPeakBytes ? (m.vramPeakBytes / 1048576).toFixed(0) + ' MiB' : '未提供'
  const ratio = Number.isFinite(m.tokPerSec) && Number.isFinite(p.predTokPerSec) && p.predTokPerSec > 0
    ? (m.tokPerSec / p.predTokPerSec).toFixed(2) : '—'
  return `### [benchmark] ${hw.name ?? 'GPU'} · ${md.file ?? 'model'} · ${m.contextTokens ?? '—'} ctx

> 提交即视为自愿公开贡献（MIT / CC0）。请勿在回复中附带截图、完整日志或个人信息。

| 项 | 值 |
|---|---|
| GPU | ${hw.name ?? '—'} (${gb} GB, ${hw.backend ?? 'backend 未知'}) |
| 模型 | ${md.file ?? '—'} · ${md.quant ?? '—'} · ${md.params ?? '—'}B · hash \`${md.hash ?? '—'}\` |
| 上下文 / KV | ${m.contextTokens ?? '—'} / ${m.kvType ?? '—'} |
| 预测 | ${p.predTokPerSec?.toFixed?.(1) ?? '—'} tok/s |
| 实测 | ${m.tokPerSec?.toFixed?.(1) ?? '—'} tok/s (比值 ${ratio}) |
| 显存峰值 | ${peak} |
| 环境 | ${rec.environment?.os ?? '—'} · driver ${rec.environment?.driver ?? '—'} · llama.cpp ${rec.environment?.llamaCppCommit ?? '—'} |
| 工具版本 | vramfit ${rec.vramfitVersion ?? '—'} · schema ${rec.schemaVersion} |

原始 JSON 见本 PR 的 \`data/raw/${rec.uuid}.json\`。

- [ ] 记录通过 \`node cli/measure.mjs validate <file>\`
- [ ] 不含路径 / 邮箱 / token / IP
- [ ] 本人确认自愿公开
`
}

/** 一行 CSV，方便直接往 submissions.csv 里贴。所有字段都不含路径。 */
export function csvLine(rec) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const m = rec.measurement ?? {}
  const p = rec.prediction ?? {}
  const hw = rec.hardware?.gpu ?? {}
  const md = rec.model ?? {}
  return [
    rec.uuid, rec.vramfitVersion, rec.environment?.backend ?? '', hw.name ?? '',
    hw.totalBytes ?? '', md.hash ?? '', md.quant ?? '', md.params ?? '',
    m.contextTokens ?? '', m.kvType ?? '', p.predTokPerSec ?? '', m.tokPerSec ?? '',
    m.vramPeakBytes ?? '', rec.environment?.llamaCppCommit ?? '', rec.environment?.driver ?? ''
  ].map(cell).join(',')
}

export const CSV_HEADER = 'uuid,vramfitVersion,backend,gpu,gpuBytes,modelHash,quant,params,ctx,kvType,predTokPerSec,tokPerSec,vramPeakBytes,llamaCppCommit,driver'

export async function cmdShare(args) {
  const file = args.find((a) => !a.startsWith('--'))
  if (!file) { console.error('share 需要 measurement JSON 路径'); return 1 }
  let rec
  try { rec = JSON.parse(await readFile(file, 'utf8')) }
  catch (e) { console.error(`读不到记录：${e.message}`); return 1 }
  if (rec.consent !== true) {
    console.error('这条记录没有显式 --consent，share 拒绝生成公开贡献内容。')
    return 1
  }
  const check = validateRecord(rec, { requireConsent: true })
  if (!check.ok) {
    console.error('记录未通过校验：')
    for (const e of check.errors) console.error(`  ✗ ${e}`)
    return 1
  }
  const format = argValue(args, '--format') ?? 'pr'
  const body = format === 'csv' ? `${CSV_HEADER}\n${csvLine(rec)}\n` : prText(rec)
  const out = argValue(args, '--out')
  if (out) { await writeFile(out, body, 'utf8'); console.log(`已写入 ${out}`) }
  else console.log(body)
  console.error('\n提示：提交到哪里、是否提交，完全由你本人决定；本工具不联网。')
  return 0
}

// ─────────────────────────── validate ───────────────────────────

export async function cmdValidate(args) {
  const targets = args.filter((a) => !a.startsWith('--'))
  if (!targets.length) { console.error('validate 需要 JSON 文件或目录'); return 1 }
  const files = []
  for (const t of targets) {
    if (!existsSync(t)) { console.error(`不存在：${t}`); return 1 }
    const info = await stat(t)
    if (info.isDirectory()) {
      for (const n of (await readdir(t)).sort()) if (n.endsWith('.json')) files.push(path.join(t, n))
    } else files.push(t)
  }
  let bad = 0
  for (const f of files) {
    let rec
    try { rec = JSON.parse(await readFile(f, 'utf8')) }
    catch (e) { console.log(`FAIL ${f} · JSON 解析失败：${e.message}`); bad++; continue }
    const r = validateRecord(rec, {
      privacy: !hasFlag(args, '--no-privacy'),
      requireConsent: !hasFlag(args, '--no-consent-check')
    })
    if (r.ok) console.log(`PASS ${f}${r.warnings.length ? ` · ${r.warnings.length} 警告` : ''}`)
    else { console.log(`FAIL ${f}`); bad++ }
    for (const e of r.errors) console.log(`  ✗ ${e}`)
    for (const w of r.warnings) console.log(`  ! ${w}`)
  }
  console.log(`\n${files.length - bad}/${files.length} 通过`)
  return bad ? 1 : 0
}

// ─────────────────────────── aggregate ───────────────────────────

const CTX_BINS = [4096, 8192, 16384, 32768, 65536, 131072]
const ctxBin = (n) => {
  const v = Number(n)
  if (!Number.isFinite(v)) return 'unknown'
  for (const b of CTX_BINS) if (v <= b) return String(b)
  return '>131072'
}
const bitsBin = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 'unknown'
  if (n < 3) return '2bit'
  if (n < 5) return '4bit'
  if (n < 7) return '6bit'
  if (n < 10) return '8bit'
  return '16bit'
}

/**
 * 分层汇总。关键点是**留出整张卡**：拿掉一台卡的数据拟合，再去预测它，
 * 得到的误差才回答得了「我这张没见过的卡会怎样」。
 */
export function aggregateRecords(records) {
  const groups = new Map()
  const byDevice = new Map()
  let used = 0
  let oomCount = 0
  for (const rec of records) {
    const r = validateRecord(rec, { requireConsent: true })
    if (!r.ok) continue
    const m = rec.measurement
    const hw = rec.hardware?.gpu ?? {}
    const dev = `${hw.name ?? 'unknown'}|${rec.environment?.backend ?? 'unknown'}`
    if (m.oom === true) { oomCount++; continue }
    const pred = Number(rec.prediction?.predTokPerSec)
    if (!Number.isFinite(pred) || pred <= 0) continue
    const ratio = m.tokPerSec / pred
    const key = `${rec.environment?.backend ?? 'unknown'}|${bitsBin(rec.model?.bitsPerWeight)}|${ctxBin(m.contextTokens)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ ratio, dev })
    if (!byDevice.has(dev)) byDevice.set(dev, [])
    byDevice.get(dev).push(ratio)
    used++
  }

  const gout = [...groups.entries()].map(([key, xs]) => {
    const rs = xs.map((x) => x.ratio)
    const med = median(rs)
    return {
      key,
      backend: key.split('|')[0],
      bits: key.split('|')[1],
      ctx: key.split('|')[2],
      n: rs.length,
      devices: new Set(xs.map((x) => x.dev)).size,
      medianRatio: med,
      madRatio: mad(rs),
      p10: [...rs].sort((a, b) => a - b)[Math.floor((rs.length - 1) * 0.1)],
      p90: [...rs].sort((a, b) => a - b)[Math.ceil((rs.length - 1) * 0.9)]
    }
  }).sort((a, b) => a.key.localeCompare(b.key))

  // leave-one-GPU-out：用「其他卡」的比值中位数预测被拿掉的那张卡。
  // 只有一张卡时直接跳过 —— 不能拿自己的数据验证自己。
  const holdout = []
  for (const [dev, rs] of byDevice) {
    const othersRatio = [...byDevice.entries()]
      .filter(([d]) => d !== dev)
      .flatMap(([, xs]) => xs)
    if (!othersRatio.length) continue
    const base = median(othersRatio)
    const err = rs.map((x) => Math.abs(x / base - 1))
    holdout.push({
      device: dev,
      n: rs.length,
      medianAbsErrorPct: median(err) * 100,
      p90AbsErrorPct: [...err].sort((a, b) => a - b)[Math.ceil((err.length - 1) * 0.9)] * 100
    })
  }

  const errorsPct = holdout.map((h) => h.p90AbsErrorPct)
  return {
    schemaVersion: SCHEMA_VERSION,
    calibrationVersion: CALIBRATION_VERSION,
    generatedAt: new Date().toISOString(),
    sources: records.length,
    used,
    oomSamples: oomCount,
    deviceCount: byDevice.size,
    groups: gout,
    holdout: {
      devices: holdout.length,
      medianAbsErrorPct: median(errorsPct),
      p90AbsErrorPct: errorsPct.length ? Math.max(...errorsPct) : null,
      detail: holdout
    },
    confidence: byDevice.size < 3 ? 'low' : byDevice.size < 6 ? 'medium' : 'ok'
  }
}

/** 覆盖率看板：告诉贡献者哪格还缺数据。 */
export function coverageMarkdown(cal) {
  const heads = CTX_BINS.map((b) => b >= 1024 ? `${b / 1024}K` : String(b))
  const rows = new Map()
  for (const g of cal.groups) {
    const k = `${g.backend}/${g.bits}`
    if (!rows.has(k)) rows.set(k, {})
    rows.get(k)[g.ctx] = g.n
  }
  const line = (cells) => `| ${cells.join(' | ')} |`
  const out = [
    '# 实测覆盖率',
    '',
    `生成于 ${cal.generatedAt} · 记录 ${cal.sources} 条 · 设备 ${cal.deviceCount} 台 · 可用 ${cal.used} 条`,
    '',
    line(['后端 / 位宽', ...heads, '备注']),
    line(['---', ...heads.map(() => '---'), '---'])
  ]
  for (const [k, cells] of [...rows.entries()].sort()) {
    out.push(line([k, ...CTX_BINS.map((b) => cells[String(b)] ?? '缺'), '']))
  }
  if (!rows.size) out.push('', '暂无通过校验的实测记录。')
  out.push('', `可信度：${cal.confidence} · 留出卡 p90 误差：${cal.holdout.p90AbsErrorPct === null ? '样本不足' : cal.holdout.p90AbsErrorPct.toFixed(1) + '%'}`, '')
  return out.join('\n')
}

export async function cmdAggregate(args) {
  const dir = args.find((a) => !a.startsWith('--')) ?? 'data/raw'
  if (!existsSync(dir)) { console.error(`目录不存在：${dir}`); return 1 }
  const records = []
  for (const n of (await readdir(dir)).sort()) {
    if (!n.endsWith('.json')) continue
    try { records.push(JSON.parse(await readFile(path.join(dir, n), 'utf8'))) }
    catch { console.log(`跳过 ${n}：JSON 解析失败`) }
  }
  const cal = aggregateRecords(records)
  const out = argValue(args, '--out') ?? 'data/calibration.json'
  const cov = argValue(args, '--coverage') ?? 'data/coverage.md'
  await mkdir(path.dirname(path.resolve(out)), { recursive: true })
  await writeFile(out, JSON.stringify(cal, null, 2) + '\n', 'utf8')
  await writeFile(cov, coverageMarkdown(cal), 'utf8')
  console.log(`已写入 ${out} 与 ${cov}`)
  console.log(`  记录 ${cal.sources} 条 · 可用 ${cal.used} 条 · OOM ${cal.oomSamples} 条 · 设备 ${cal.deviceCount} 台`)
  console.log(`  可信度 ${cal.confidence} · 留出卡 p90 误差 ${cal.holdout.p90AbsErrorPct === null ? '样本不足' : cal.holdout.p90AbsErrorPct.toFixed(1) + '%'}`)
  return 0
}

// ─────────────────────────── 分派 ───────────────────────────

export function measureUsage() {
  return `vramfit 实测记录工具（全部本地操作，不联网）

  node check.mjs record <gguf> --bench <file|-> --ctx 32768 [--vram-peak <file|MiB>] [--out f.json] [--consent]
  node check.mjs share <f.json> [--format pr|csv] [--out f.md]
  node check.mjs validate <f.json|dir> [--no-privacy]
  node check.mjs aggregate [data/raw] [--out data/calibration.json] [--coverage data/coverage.md]

  record 另有 --kv / --vram / --gpu / --budget / --parallel（原样透传给预测）、
         --tok-per-s / --llama-commit / --driver / --note / --fa
  --consent 表示自愿公开；不加则只本地保存，share 会拒绝。`
}

export async function runMeasure(cmd, args, ctx = {}) {
  switch (cmd) {
    case 'record': return cmdRecord(args, ctx)
    case 'share': return cmdShare(args)
    case 'validate': return cmdValidate(args)
    case 'aggregate': return cmdAggregate(args)
    case 'help': console.log(measureUsage()); return 0
    default: console.error(`未知子命令 ${cmd}\n${measureUsage()}`); return 1
  }
}
