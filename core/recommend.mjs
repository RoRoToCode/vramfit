/**
 * 启动阶段的「硬件粗估」：还没读任何模型时，先按本机参数大致圈一个模型范围。
 *
 * 这一层刻意和 assess() 分开：
 *   - assess() 读 GGUF 头，知道层数、KV head、滑窗、MoE，给的是「精确体检」；
 *   - 本模块只看硬件，不知道模型结构，只能给「大致带得动什么量级」。
 * 所以这里所有数字都是估算，文案一律用「大致 / 参考 / 粗估」，不承诺精度 ——
 * 和 README 里清掉的 ±20% 是同一条纪律：没有实测数据的地方不许咬死数字。
 *
 * 公式只在这里写一份。网页和命令行都调它，绝不各写一套：
 *   - 显存线：权重 ≤ 静态预算 − 运行时开销，再乘 tightRatio 给 KV 和波动留余量；
 *   - 速度线：权重 ≤ 带宽 × 效率 ÷ agent 速度门槛；
 *   - 两条线取小的那条当约束，再换算成常见参数档位。
 *
 * 速度线在独显上基本不起作用（448 GB/s 的卡算出 26 GB 上限），
 * 但在纯 CPU / 核显上会突然收紧（51 GB/s 内存只剩 ~3.5 GB）——
 * 这正是「机器上有哪些硬件」值得提前告诉用户的原因。
 */

import { GB } from './util.mjs'
import { t } from './i18n.mjs'
import { TUNING, deviceFamilyOf, decodeEfficiency } from './assumptions.mjs'
import { vramCeiling } from './assess.mjs'

/**
 * 估算用的每权重位宽（bpw）。是经验档位，不是从任何具体 GGUF 读出来的：
 * Q4_K_M 实际约 4.85、Q5_K_M 约 5.9，这里取近似整档，只用于圈量级。
 */
const EST_BPW = [
  { quant: 'Q4', bpw: 4.5 },
  { quant: 'Q5', bpw: 5.8 },
  { quant: 'Q8', bpw: 8.5 },
  { quant: 'F16', bpw: 16 }
]

/** 常见参数档位，用来把连续估算值落到用户认得的整数档 */
const COMMON_B = [0.5, 1, 1.5, 3, 4, 7, 8, 9, 12, 14, 17, 20, 24, 27, 32, 40, 70, 120]

/**
 * 向下取到不超过估算值的常见档位。
 * 不用「最近的档位」：10.9B 凑成 12B 会显得比实际宽裕，规格带宁可往小了说。
 */
const floorB = (x) => {
  if (!Number.isFinite(x) || x <= 0) return null
  let best = null
  for (const b of COMMON_B) if (b <= x) best = b
  return best
}

/** 档位表里某一档的前一档，用来给区间下限 */
const prevB = (b) => {
  const i = COMMON_B.indexOf(b)
  return i > 0 ? COMMON_B[i - 1] : b
}

const gbOf = (bytes) => (Number(bytes) > 0 ? bytes / GB : 0)

/**
 * 从硬件对象估一个「大致适合什么量级」的规格带。
 *
 * @param {object} hw 与 assess() 同一个硬件对象（CLI makeHardware / 网页 buildHardware）
 * @param {object} [opts]
 * @param {string} [opts.quant='Q4'] 参考量化档（Q4/Q5/Q8/F16）
 * @returns {object} 结构化估算；所有数量都是「大致」，调用方文案也要这么说
 */
export function estimateFit(hw, opts = {}) {
  const gpu = hw?.gpus?.[0] ?? null
  const cpuOnly = !gpu
  const family = deviceFamilyOf(gpu, hw)
  const budget = gpu
    ? vramCeiling({
      totalBytes: gpu.totalBytes,
      usedBytes: gpu.usedBytes,
      usedUnknown: gpu.usedUnknown === true,
      unified: gpu.unified,
      maxWorkingSetBytes: gpu.maxWorkingSetBytes,
      platform: hw.osPlatform ?? hw.platform ?? '',
      budget: 'static'
    })
    : { limit: (hw?.ramBytes ?? 0) * TUNING.ramFactor, basis: 'ram' }

  // 静态口径的预算容量（GB），和体检报告的「显存上限」是同一个数
  const budgetGB = gbOf(budget.limit)
  // 扣掉运行时开销后，大致能放权重的空间。tightRatio 再留一点给 KV 和波动 ——
  // 规格带不知道层数和 KV head，不能精确算 KV，只能留余量，不能假装算过。
  const roomGB = Math.max(0, (budget.limit - TUNING.overheadBytes) / GB * TUNING.tightRatio)

  const quant = EST_BPW.find((q) => q.quant === String(opts.quant ?? 'Q4').toUpperCase()) ?? EST_BPW[0]
  // 参数量（十亿）= 可用字节 × 8 ÷ 每权重位数 ÷ 1e9
  const maxParamsB = roomGB * GB * 8 / quant.bpw / 1e9

  // 速度线：agent 门槛下的权重上限。带宽拿不到就不猜。
  const bandwidthGBps = gpu
    ? (Number(gpu.bandwidthGBps) > 0 ? gpu.bandwidthGBps : null)
    : (Number(hw?.ramBandwidthGBps) > 0 ? hw.ramBandwidthGBps : null)
  const eff = decodeEfficiency(family, quant.bpw)
  const speedCapGB = bandwidthGBps
    ? bandwidthGBps * eff / TUNING.minAgentTokPerSec
    : null
  // 谁更小谁就是真约束。CPU 上速度线常比显存线紧得多。
  const binding = speedCapGB !== null && speedCapGB < roomGB ? 'speed' : 'vram'
  const effectiveGB = Math.max(0, Math.min(roomGB, speedCapGB ?? roomGB))
  const effectiveParamsB = effectiveGB * GB * 8 / quant.bpw / 1e9

  // 舒适区：上限向下取到不超过估算值的常见档（宁可说小，不说大），
  // 下限再退一档。区间是「量级参考」，不是承诺窗口。
  const hiB = floorB(effectiveParamsB) ?? floorB(maxParamsB)
  const loB = hiB ? prevB(hiB) : null
  const band = hiB ? { loB, hiB } : null

  // 上下文只能按显存余量给个量级，具体要看模型结构和 KV 精度。
  // 不读模型就报「32K 能开」是不负责任的，这里只说从哪一档起步试。
  const contextHint = !band ? 'unknown'
    : band.hiB >= 7 ? '8k-16k'
      : band.hiB >= 3 ? '8k'
        : 'small'

  return {
    device: {
      name: String(gpu?.name ?? shortCpuName(hw?.cpu) ?? 'CPU'),
      vramGB: gpu ? gbOf(gpu.totalBytes) : null,
      bandwidthGBps,
      family,
      cpuOnly,
      gpuCount: hw?.gpus?.length ?? 0,
      unified: Boolean(gpu?.unified)
    },
    basis: budget.basis,
    budgetGB,
    roomGB,
    quant: quant.quant,
    maxParamsB,
    speedCapGB,
    binding,
    effectiveParamsB,
    band,
    contextHint,
    minAgentParamsB: TUNING.minAgentParams / 1e9,
    minAgentContext: TUNING.minAgentContext,
    minSlotContext: TUNING.minSlotContext
  }
}

/** 只取一个可读名字，不把整条 CPU 型号（含 (R) / @ 3.20GHz）塞进一行 */
function shortCpuName(cpu) {
  const s = String(cpu ?? '').trim()
  return s && s !== 'unknown' ? s.slice(0, 28) : null
}

const CTX_KEY = {
  '8k-16k': 'fit.ctx8k16k',
  '8k': 'fit.ctx8k',
  small: 'fit.ctxsmall',
  unknown: 'fit.ctxunknown'
}

/**
 * 结构化的一屏粗估（已经翻好当前语言）。
 *
 * CLI 和网页都拿这个对象，只有排版不同：CLI 拼成缩进文本行，网页拼成 DOM。
 * 文案只在 core/i18n.mjs 一处，公式只在 estimateFit 一处 —— 两端不会分叉。
 */
export function fitView(hw, opts = {}) {
  const r = estimateFit(hw, opts)
  const d = r.device
  const device = d.cpuOnly
    ? t('fit.cpu')
    : t('fit.gpu', { name: d.name, g: d.vramGB, bw: d.bandwidthGBps ?? '?' })
  const range = r.band
    ? t('fit.band', { lo: r.band.loB, hi: r.band.hiB, q: r.quant })
    : t('fit.ctxunknown')
  const ctx = r.band ? t(CTX_KEY[r.contextHint] ?? 'fit.ctxunknown') : null
  return {
    head: t('fit.head'),
    device,
    range,
    ctx,
    warn: r.binding === 'speed' ? t('fit.speedBind') : null,
    caveat: t('fit.caveat'),
    raw: r
  }
}

/** CLI 抬头用的一行式粗估（把 fitView 拼成文本行） */
export function fitText(hw, opts = {}) {
  const v = fitView(hw, opts)
  return [v.head, v.device, v.range, v.ctx, v.warn, v.caveat].filter(Boolean)
}
