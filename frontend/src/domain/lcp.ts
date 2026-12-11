import type { EntryRow } from '@/data/types'

export const MODULE = 'lcp'
export const ENTITY = '最大绘制'
export const NAME = '最大绘制'
export const OPERATION_TERM = "记录LCP"
export const FIELDS = ["元素标签", "页面路径", "呈现时刻", "加载来源", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["元素标签", "页面路径", "呈现时刻", "加载来源"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"记录LCP": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const timeStr = values['呈现时刻']?.trim()
  if (timeStr && (isNaN(Number(timeStr)) || Number(timeStr) < 0)) {
    errors.push('呈现时刻必须为非负整数(毫秒)')
  }
  const source = values['加载来源']?.trim()
  const validSources = ['网络', '缓存', '预加载', '内存缓存', 'service-worker', 'CDN']
  if (source && !validSources.some((s) => source.includes(s))) {
    errors.push('加载来源不合法')
  }
  const element = values['元素标签']?.trim()
  if (element && element.length < 2) {
    errors.push('元素标签名称过短')
  }
  const pagePath = values['页面路径']?.trim()
  if (pagePath && !pagePath.startsWith('/')) {
    errors.push('页面路径需以/开头(如/home)')
  }
  return errors
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export interface LcpStats {
  totalRecords: number
  avgLcpTime: number
  medianLcpTime: number
  p95LcpTime: number
  fromCache: number
  fromNetwork: number
  cacheHitRate: number
}

export function calculateStats(rows: EntryRow[]): LcpStats {
  const lcpTimes = rows
    .map((row) => Number(row['呈现时刻']))
    .filter((t) => !isNaN(t) && t >= 0)
    .sort((a, b) => a - b)

  const fromCache = rows.filter((row) => {
    const src = String(row['加载来源'] ?? '')
    return src.includes('缓存') || src.includes('预加载') || src.includes('service-worker')
  }).length

  const p95Index = Math.ceil(lcpTimes.length * 0.95) - 1

  return {
    totalRecords: rows.length,
    avgLcpTime: lcpTimes.length > 0 ? Math.round(lcpTimes.reduce((s, v) => s + v, 0) / lcpTimes.length) : 0,
    medianLcpTime: lcpTimes.length > 0 ? lcpTimes[Math.floor(lcpTimes.length / 2)] : 0,
    p95LcpTime: lcpTimes.length > 0 ? lcpTimes[Math.max(0, p95Index)] : 0,
    fromCache,
    fromNetwork: rows.length - fromCache,
    cacheHitRate: rows.length > 0 ? Math.round((fromCache / rows.length) * 100) : 0,
  }
}

export function getSourceDistribution(rows: EntryRow[]): { source: string; count: number; avgLcp: number }[] {
  const map = new Map<string, { count: number; totalLcp: number }>()
  for (const row of rows) {
    const source = String(row['加载来源'] ?? '未知')
    const lcp = Number(row['呈现时刻']) || 0
    const existing = map.get(source) ?? { count: 0, totalLcp: 0 }
    existing.count++
    existing.totalLcp += lcp
    map.set(source, existing)
  }
  return Array.from(map.entries())
    .map(([source, data]) => ({
      source,
      count: data.count,
      avgLcp: data.count > 0 ? Math.round(data.totalLcp / data.count) : 0,
    }))
    .sort((a, b) => b.count - a.count)
}

export function getElementTagDistribution(rows: EntryRow[]): { tag: string; count: number; avgLcp: number }[] {
  const map = new Map<string, { count: number; totalLcp: number }>()
  for (const row of rows) {
    const tag = String(row['元素标签'] ?? '未知')
    const lcp = Number(row['呈现时刻']) || 0
    const existing = map.get(tag) ?? { count: 0, totalLcp: 0 }
    existing.count++
    existing.totalLcp += lcp
    map.set(tag, existing)
  }
  return Array.from(map.entries())
    .map(([tag, data]) => ({
      tag,
      count: data.count,
      avgLcp: data.count > 0 ? Math.round(data.totalLcp / data.count) : 0,
    }))
    .sort((a, b) => b.count - a.count)
}

export function classifyLcpPerformance(lcp: number): 'good' | 'needs_improvement' | 'poor' {
  if (lcp < 2500) return 'good'
  if (lcp < 4000) return 'needs_improvement'
  return 'poor'
}