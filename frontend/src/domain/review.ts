import {
  VERDICT_LABEL,
  evaluateLcp,
  isAdoptable,
} from './candidate'
import type { EntryRow } from '@/data/types'

export const MODULE = 'review'
export const ENTITY = '发布复核'
export const NAME = '发布复核'
export const OPERATION_TERM = '领取复核'
export const FIELDS = [
  '页面路径', '元素标签', '复核状态', '采用候选', '采用资源', '实际导航',
  '采用时刻', '阈值判定', '实测说明', '登记编号', '负责人', '生效版本', '附注',
]
// 领取复核时允许未选定图片（元素标签留空），定位候选时再补全。
export const REQUIRED_FIELDS = ['页面路径', '复核状态']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  领取复核: '待确认',
  提交确认: '待确认',
  撤回记录: '已撤回',
}

// 复核单自身的业务状态（与记录流转状态分开）。
export const REVIEW_OPEN = '待复核'
export const REVIEW_ADOPTED = '已采用待签出'
export const REVIEW_SIGNED = '已签出'

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const pagePath = values['页面路径']?.trim()
  if (pagePath && !pagePath.startsWith('/')) errors.push('页面路径需以/开头(如/home)')
  const state = values['复核状态']?.trim()
  if (state && ![REVIEW_OPEN, REVIEW_ADOPTED, REVIEW_SIGNED].includes(state)) {
    errors.push(`复核状态必须为 ${REVIEW_OPEN}/${REVIEW_ADOPTED}/${REVIEW_SIGNED}`)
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
    artifact: `${ENTITY}意见记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export interface ReviewStats {
  totalReviews: number
  openReviews: number
  signedReviews: number
  adoptedPending: number
}

export function calculateStats(rows: EntryRow[]): ReviewStats {
  const stateOf = (row: EntryRow) => String(row['复核状态'] ?? '')
  return {
    totalReviews: rows.length,
    openReviews: rows.filter((row) => stateOf(row) === REVIEW_OPEN).length,
    adoptedPending: rows.filter((row) => stateOf(row) === REVIEW_ADOPTED).length,
    signedReviews: rows.filter((row) => stateOf(row) === REVIEW_SIGNED).length,
  }
}

// 采用候选时落入复核单的不可变快照：资源、真实导航、阈值判断全部固化，
// 已出具的意见之后只回查这份快照，不再为其他导航重新请求候选素材。
export interface AdoptionSnapshot {
  采用候选: string
  采用资源: string
  实际导航: string
  采用时刻: string
  阈值判定: string
  实测说明: string
  复核状态: string
}

export function buildAdoption(candidate: EntryRow): AdoptionSnapshot {
  const lcp = Number(candidate['呈现时刻']) || 0
  const verdict = VERDICT_LABEL[evaluateLcp(lcp)]
  const observedAt = String(candidate['观测完成时刻'] ?? '')
  return {
    采用候选: String(candidate['登记编号'] ?? candidate.id),
    采用资源: String(candidate['资源地址'] ?? ''),
    实际导航: String(candidate['实际导航'] ?? ''),
    采用时刻: new Date().toISOString(),
    阈值判定: verdict,
    实测说明:
      `采用${candidate['登记编号']}：导航${candidate['实际导航']} 观测于${observedAt}，` +
      `呈现时刻${lcp}ms，${verdict}`,
    复核状态: REVIEW_ADOPTED,
  }
}

export function canAdopt(review: EntryRow, candidate: EntryRow | undefined): string | null {
  if (String(review['复核状态'] ?? '') === REVIEW_SIGNED) {
    return '该复核已签出意见，不能再改采用的实测'
  }
  if (!candidate) return '没有找到该原候选，无法采用'
  if (!isAdoptable(candidate)) return '该候选已失效或已撤回，不能作为意见依据'
  if (String(candidate['页面路径'] ?? '') !== String(review['页面路径'] ?? '')) {
    return '候选所属页面与复核页面不一致'
  }
  const wantedTag = String(review['元素标签'] ?? '').trim()
  if (wantedTag && String(candidate['元素标签'] ?? '') !== wantedTag) {
    return '候选元素标签与复核对象不一致'
  }
  return null
}

export function canSignOut(review: EntryRow): string | null {
  if (String(review['复核状态'] ?? '') !== REVIEW_ADOPTED) {
    return '本次意见只采用一份可证实的实测：请先采用一份有效原候选再签出'
  }
  if (!String(review['采用候选'] ?? '').trim()) return '缺少采用候选，不能签出'
  if (!String(review['实际导航'] ?? '').trim()) return '缺少确切导航，不能签出'
  return null
}

export function canRecheck(review: EntryRow): string | null {
  if (String(review['复核状态'] ?? '') !== REVIEW_SIGNED) {
    return '只有已签出的意见才能再次核对'
  }
  return null
}

export interface RecheckResult {
  ok: boolean
  message: string
  // 回查到的、签出时真正采用的原候选关键信息（全部来自本地快照，无新请求）。
  adopted: {
    candidateNo: string
    resource: string
    navigation: string
    verdict: string
    adoptedAt: string
  } | null
}

// 再次核对：只回查签出时固化的快照字段，不触发任何候选素材重新请求。
export function recheckReview(review: EntryRow): RecheckResult {
  const guard = canRecheck(review)
  if (guard) return { ok: false, message: guard, adopted: null }
  return {
    ok: true,
    message: `复核通过：意见采用 ${review['采用候选']}，导航 ${review['实际导航']}，${review['阈值判定']}`,
    adopted: {
      candidateNo: String(review['采用候选'] ?? ''),
      resource: String(review['采用资源'] ?? ''),
      navigation: String(review['实际导航'] ?? ''),
      verdict: String(review['阈值判定'] ?? ''),
      adoptedAt: String(review['采用时刻'] ?? ''),
    },
  }
}
