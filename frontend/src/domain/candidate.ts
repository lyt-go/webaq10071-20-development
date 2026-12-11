import type { EntryRow } from '@/data/types'

export const MODULE = 'candidate'
export const ENTITY = 'LCP原候选'
export const NAME = 'LCP原候选'
export const OPERATION_TERM = '记录候选'
export const FIELDS = [
  '元素标签', '页面路径', '实际导航', '资源地址', '呈现时刻', '加载来源',
  '观测完成时刻', '候选有效性', '阈值判定', '登记编号', '负责人', '生效版本', '附注',
]
export const REQUIRED_FIELDS = ['元素标签', '页面路径', '实际导航', '资源地址', '呈现时刻', '加载来源', '观测完成时刻', '候选有效性']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = { 记录候选: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' }

// 与阈值监控模块保持一致的 LCP Web Vitals 阈值（毫秒）。
export const LCP_GOOD = 2500
export const LCP_POOR = 4000

export type ThresholdVerdict = 'good' | 'needs_improvement' | 'poor'

export function evaluateLcp(lcpMs: number): ThresholdVerdict {
  if (lcpMs < LCP_GOOD) return 'good'
  if (lcpMs < LCP_POOR) return 'needs_improvement'
  return 'poor'
}

export const VERDICT_LABEL: Record<ThresholdVerdict, string> = {
  good: '达标(<2500ms)',
  needs_improvement: '待改进(2500-4000ms)',
  poor: '未达标(≥4000ms)',
}

export const VALID_SOURCES = ['网络', '缓存', '预加载', '内存缓存', 'service-worker', 'CDN']

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const element = values['元素标签']?.trim()
  if (element && element.length < 2) errors.push('元素标签名称过短')
  const pagePath = values['页面路径']?.trim()
  if (pagePath && !pagePath.startsWith('/')) errors.push('页面路径需以/开头(如/home)')
  const nav = values['实际导航']?.trim()
  if (nav && !/^NAV-[A-Za-z0-9_-]+$/.test(nav)) errors.push('实际导航需形如 NAV-20261211-01 的导航编号')
  const timeStr = values['呈现时刻']?.trim()
  if (timeStr && (isNaN(Number(timeStr)) || Number(timeStr) < 0)) {
    errors.push('呈现时刻必须为非负整数(毫秒)')
  }
  const source = values['加载来源']?.trim()
  if (source && !VALID_SOURCES.some((s) => source.includes(s))) errors.push('加载来源不合法')
  const validity = values['候选有效性']?.trim()
  if (validity && !['有效', '失效'].includes(validity)) errors.push('候选有效性必须为 有效/失效')
  const observedAt = values['观测完成时刻']?.trim()
  if (observedAt && isNaN(Date.parse(observedAt))) {
    errors.push('观测完成时刻格式无效(需为ISO时间，如2026-12-11T09:00:00)')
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
    artifact: `${ENTITY}观测记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export interface CandidateStats {
  totalCandidates: number
  validCandidates: number
  invalidCandidates: number
  distinctNavigations: number
  distinctTags: number
}

export function calculateStats(rows: EntryRow[]): CandidateStats {
  const valid = rows.filter((row) => String(row['候选有效性'] ?? '') === '有效').length
  return {
    totalCandidates: rows.length,
    validCandidates: valid,
    invalidCandidates: rows.length - valid,
    distinctNavigations: new Set(rows.map((row) => String(row['实际导航'] ?? ''))).size,
    distinctTags: new Set(rows.map((row) => String(row['元素标签'] ?? ''))).size,
  }
}

export interface CandidateLookup {
  pagePath: string
  tag: string
  // 同标签在该页面下的全部原候选，含各自的真实导航；按观测完成时刻升序。
  candidates: EntryRow[]
  navigations: string[]
}

// 从最大绘制清单回查原次候选：同页面、同元素标签的候选全部列出，
// 让发布复核判断哪个实际候选可作为意见依据。只读取本地已观测数据，不重新请求素材。
export function lookupCandidates(
  rows: EntryRow[],
  pagePath: string,
  tag: string,
): CandidateLookup {
  const page = pagePath.trim()
  const element = tag.trim()
  const matched = rows
    .filter(
      (row) =>
        String(row['页面路径'] ?? '') === page &&
        String(row['元素标签'] ?? '') === element,
    )
    .sort(
      (a, b) =>
        Date.parse(String(a['观测完成时刻'] ?? '')) -
        Date.parse(String(b['观测完成时刻'] ?? '')),
    )
  return {
    pagePath: page,
    tag: element,
    candidates: matched,
    navigations: [...new Set(matched.map((row) => String(row['实际导航'] ?? '')))],
  }
}

// 发布复核只能采用「有效」且未撤回的实测候选；失效或已撤回的观测不能作为意见依据。
export function isAdoptable(row: EntryRow): boolean {
  return String(row['候选有效性'] ?? '') === '有效' && row.status !== '已撤回'
}

// 同标签回查：一个元素标签在各次导航里实际对应的导航与资源。
export function navigationsByTag(
  rows: EntryRow[],
  tag: string,
): { navigation: string; resource: string; pagePath: string; observedAt: string }[] {
  return rows
    .filter((row) => String(row['元素标签'] ?? '') === tag.trim())
    .map((row) => ({
      navigation: String(row['实际导航'] ?? ''),
      resource: String(row['资源地址'] ?? ''),
      pagePath: String(row['页面路径'] ?? ''),
      observedAt: String(row['观测完成时刻'] ?? ''),
    }))
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
}
