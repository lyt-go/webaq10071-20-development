import { MODULE_BY_KEY } from '@/data/modules'
import { allRows, listRows, resetRows, saveRows } from '@/data/local-store'
import type { ActionResult, EntryRow, ModuleMeta, OverviewResult, PageResult } from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `校验未通过：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    if (!link || listRows(hold.source).some(row => row[hold.match_field] === link && row.status === hold.source_status)) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  const header = ['id', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push([row.id, ...meta.fields.map((field) => row[field] ?? ''), row.status].map(csvCell).join(','))
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 跨模块操作 ==========

export interface CrossModuleReport {
  generatedAt: string
  totalModules: number
  totalEntries: number
  moduleSummaries: {
    key: string
    name: string
    total: number
    pending: number
    confirmed: number
    abnormal: number
  }[]
}

export function generateCrossModuleReport(): CrossModuleReport {
  const data = allRows()
  const summaries = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = data[meta.key] ?? []
    return {
      key: meta.key,
      name: meta.name,
      total: entries.length,
      pending: entries.filter((r) => r.pending).length,
      confirmed: entries.filter((r) => r.status === '已确认').length,
      abnormal: entries.filter((r) => r.abnormal).length,
    }
  })
  return {
    generatedAt: new Date().toISOString(),
    totalModules: summaries.length,
    totalEntries: summaries.reduce((s, m) => s + m.total, 0),
    moduleSummaries: summaries,
  }
}

export function downloadCrossModuleReport(): void {
  const report = generateCrossModuleReport()
  const json = JSON.stringify(report, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `cross-module-report-${Date.now()}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== JSON 批量导出 ==========

export interface FullExportData {
  exportVersion: number
  exportedAt: string
  repo: string
  modules: Record<string, EntryRow[]>
  meta: { key: string; name: string; entity: string }[]
}

export function exportAllJson(): FullExportData {
  const data = allRows()
  return {
    exportVersion: 1,
    exportedAt: new Date().toISOString(),
    repo: 'load-timeline',
    modules: data,
    meta: [...MODULE_BY_KEY.values()].map((m) => ({ key: m.key, name: m.name, entity: m.entity })),
  }
}

export function downloadAllJson(): void {
  const exportData = exportAllJson()
  const json = JSON.stringify(exportData, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `full-export-load-timeline-${Date.now()}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 数据导入与校验 ==========

export interface ImportResult {
  ok: boolean
  importedModules: number
  importedEntries: number
  skippedEntries: number
  errors: string[]
}

function validateImportModule(key: string, rows: unknown[]): string[] {
  const errors: string[] = []
  if (!MODULE_BY_KEY.has(key)) {
    errors.push(`模块 ${key} 未在系统中登记`)
    return errors
  }
  if (!Array.isArray(rows)) {
    errors.push(`模块 ${key} 的数据格式无效，需要数组`)
    return errors
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as Record<string, unknown>
    if (!row || typeof row !== 'object') {
      errors.push(`模块 ${key} 第${i + 1}条数据格式无效`)
      continue
    }
    if (typeof row.id !== 'number') {
      errors.push(`模块 ${key} 第${i + 1}条缺少有效id`)
    }
  }
  return errors
}

function sanitizeRow(row: Record<string, unknown>): EntryRow {
  return {
    id: typeof row.id === 'number' ? row.id : 0,
    status: typeof row.status === 'string' ? row.status : '草稿',
    pending: typeof row.pending === 'boolean' ? row.pending : true,
    abnormal: typeof row.abnormal === 'boolean' ? row.abnormal : false,
    ...row,
  }
}

export function importFromJson(jsonStr: string): ImportResult {
  const result: ImportResult = {
    ok: false,
    importedModules: 0,
    importedEntries: 0,
    skippedEntries: 0,
    errors: [],
  }
  try {
    const parsed = JSON.parse(jsonStr)
    if (!parsed || typeof parsed !== 'object') {
      result.errors.push('JSON数据格式无效')
      return result
    }
    const modules = (parsed.modules ?? parsed) as Record<string, unknown>
    const existingData = allRows()

    for (const [key, rows] of Object.entries(modules)) {
      const validationErrors = validateImportModule(key, rows as unknown[])
      if (validationErrors.length > 0) {
        result.errors.push(...validationErrors)
        result.skippedEntries += Array.isArray(rows) ? (rows as unknown[]).length : 0
        continue
      }
      const existing = existingData[key] ?? []
      const sanitizedRows = (rows as Record<string, unknown>[]).map(sanitizeRow)
      const existingIds = new Set(existing.map((r) => r.id))
      const newRows = sanitizedRows.filter((r) => !existingIds.has(r.id))
      saveRows(key, [...existing, ...newRows])
      result.importedModules++
      result.importedEntries += newRows.length
    }
    result.ok = result.errors.length === 0
  } catch (err) {
    result.errors.push(`JSON解析异常: ${err instanceof Error ? err.message : String(err)}`)
  }
  return result
}

// ========== LCP原候选回查与发布复核 ==========

import {
  buildAdoption,
  canAdopt,
  canRecheck,
  canSignOut,
  recheckReview,
  REVIEW_ADOPTED,
  REVIEW_OPEN,
  REVIEW_SIGNED,
} from '@/domain/review'
import { lookupCandidates, navigationsByTag } from '@/domain/candidate'

export interface CandidateLookupView {
  pagePath: string
  tag: string
  candidates: EntryRow[]
  navigations: string[]
}

// 从最大绘制定位原次候选：返回同页面同标签的全部原候选（含各自真实导航与资源）。
// 纯本地读取，不发起任何新的素材请求。
export function lookupLcpCandidates(pagePath: string, tag: string): CandidateLookupView {
  return lookupCandidates(listRows('candidate'), pagePath, tag)
}

// 同标签回查：该元素标签在所有导航里实际对应的导航与资源。
export function lookupTagNavigations(tag: string) {
  return navigationsByTag(listRows('candidate'), tag)
}

function findRow(key: string, id: number): EntryRow | undefined {
  return listRows(key).find((row) => Number(row.id) === id)
}

// 值班人领取复核：创建一张当前发布页面的复核单（未选定图片）。
export function openReview(
  pagePath: string,
  tag: string,
  values: Record<string, string> = {},
): ActionResult {
  const meta = moduleMeta('review')
  const rows = listRows('review')
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    页面路径: pagePath.trim(),
    元素标签: tag.trim(),
    复核状态: REVIEW_OPEN,
    采用候选: '',
    采用资源: '',
    实际导航: '',
    采用时刻: '',
    阈值判定: '',
    实测说明: '',
    status: '待确认',
    pending: true,
    abnormal: false,
  }
  const errors = domainFor('review').validate(
    Object.fromEntries(meta.fields.map((field) => [field, String(entry[field] ?? '')])),
  )
  if (errors.length) return { ok: false, message: `校验未通过：${errors.join('、')}` }
  saveRows('review', [...rows, entry])
  return { ok: true, message: `已领取${entry['页面路径']}的发布复核（编号${entry['登记编号'] || id}），待采用实测` }
}

// 采用一份可证实的实测候选：把资源、真实导航、阈值判断快照固化到复核单。
export function adoptCandidate(reviewId: number, candidateId: number): ActionResult {
  const reviews = listRows('review')
  const index = reviews.findIndex((row) => Number(row.id) === reviewId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${reviewId} 的发布复核` }
  const review = reviews[index]
  const candidate = findRow('candidate', candidateId)
  const blocked = canAdopt(review, candidate)
  if (blocked || !candidate) return { ok: false, message: blocked ?? '没有找到该原候选，无法采用' }
  const snapshot = buildAdoption(candidate)
  const next = [...reviews]
  // 领取时未选定图片的复核单，在采用时把候选标签回填，保证之后可按同标签回查导航与资源。
  next[index] = {
    ...review,
    ...snapshot,
    元素标签: String(review['元素标签'] ?? '').trim()
      ? review['元素标签']
      : String(candidate['元素标签'] ?? ''),
  }
  saveRows('review', next)
  return {
    ok: true,
    message: `已采用 ${snapshot.采用候选}（导航 ${snapshot.实际导航}），可签出意见`,
  }
}

// 签出意见：复核单必须已采用一份有效实测；签出后快照不可变。
export function signOutReview(reviewId: number): ActionResult {
  const reviews = listRows('review')
  const index = reviews.findIndex((row) => Number(row.id) === reviewId)
  if (index < 0) return { ok: false, message: `没有找到编号为 ${reviewId} 的发布复核` }
  const review = reviews[index]
  const blocked = canSignOut(review)
  if (blocked) return { ok: false, message: blocked }
  const next = [...reviews]
  next[index] = {
    ...review,
    复核状态: REVIEW_SIGNED,
    status: '已确认',
    pending: false,
  }
  saveRows('review', next)
  return {
    ok: true,
    message: `意见已签出：采用 ${review['采用候选']}，导航 ${review['实际导航']}，${review['阈值判定']}`,
  }
}

// 再次核对：只回查签出时固化的快照，不会为其他导航重新请求候选素材。
export function recheckSignedReview(reviewId: number) {
  const review = findRow('review', reviewId)
  if (!review) {
    return { ok: false, message: `没有找到编号为 ${reviewId} 的发布复核`, adopted: null }
  }
  const blocked = canRecheck(review)
  if (blocked) return { ok: false, message: blocked, adopted: null }
  return recheckReview(review)
}

// ========== 批量操作 ==========

export function batchRunAction(key: string, action: string): { success: number; failed: number; message: string } {
  const rows = listRows(key)
  let success = 0
  let failed = 0

  for (const row of rows) {
    const result = runAction(key, Number(row.id), action)
    if (result.ok) {
      success++
    } else {
      failed++
    }
  }
  return {
    success,
    failed,
    message: `批量${action}: 成功${success}条, 失败${failed}条`,
  }
}

export function batchConfirmAll(): { results: { key: string; name: string; confirmed: number; failed: number }[] } {
  const results: { key: string; name: string; confirmed: number; failed: number }[] = []
  for (const meta of MODULE_BY_KEY.values()) {
    const batch = batchRunAction(meta.key, '提交确认')
    results.push({
      key: meta.key,
      name: meta.name,
      confirmed: batch.success,
      failed: batch.failed,
    })
  }
  return { results }
}

export function batchResetAll(): void {
  for (const meta of MODULE_BY_KEY.values()) {
    resetRows(meta.key)
  }
}

// ========== 增强导出 ==========

export function downloadCrossModuleCsv(): void {
  const data = allRows()
  const header = ['模块', 'ID', '状态', '待处理', '异常']
  const lines = [header.map(csvCell).join(',')]
  for (const [key, rows] of Object.entries(data)) {
    const meta = MODULE_BY_KEY.get(key)
    const name = meta?.name ?? key
    for (const row of rows) {
      lines.push([
        name,
        row.id,
        String(row.status),
        row.pending ? '是' : '否',
        row.abnormal ? '是' : '否',
      ].map(csvCell).join(','))
    }
  }
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `all-modules-summary-${Date.now()}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 跨模块统计 ==========

export interface PageLoadAggregation {
  pagePath: string
  timelineCount: number
  dnsCount: number
  tcpCount: number
  sslCount: number
  ttfbAvg: number
  fcpAvg: number
  lcpAvg: number
  ttiAvg: number
}

export function aggregateByPagePath(): PageLoadAggregation[] {
  const data = allRows()
  const map = new Map<string, {
    timelineCount: number; dnsCount: number; tcpCount: number; sslCount: number
    ttfbSum: number; ttfbCount: number; fcpSum: number; fcpCount: number
    lcpSum: number; lcpCount: number; ttiSum: number; ttiCount: number
  }>()

  const getOrCreate = (key: string) => {
    if (!map.has(key)) {
      map.set(key, {
        timelineCount: 0, dnsCount: 0, tcpCount: 0, sslCount: 0,
        ttfbSum: 0, ttfbCount: 0, fcpSum: 0, fcpCount: 0,
        lcpSum: 0, lcpCount: 0, ttiSum: 0, ttiCount: 0,
      })
    }
    return map.get(key)!
  }

  for (const row of data.timeline ?? []) {
    const path = String(row['页面路径'] ?? '未知')
    getOrCreate(path).timelineCount++
  }
  for (const row of data.ttfb ?? []) {
    const path = String(row['请求URL'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.ttfbSum += Number(row['TTFB毫秒']) || 0
    bucket.ttfbCount++
  }
  for (const row of data.fcp ?? []) {
    const path = String(row['绘制元素'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.fcpSum += Number(row['绘制时刻']) || 0
    bucket.fcpCount++
  }
  for (const row of data.lcp ?? []) {
    const path = String(row['元素标签'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.lcpSum += Number(row['呈现时刻']) || 0
    bucket.lcpCount++
  }
  for (const row of data.tti ?? []) {
    const path = String(row['就绪时刻'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.ttiSum += Number(row['就绪时刻']) || 0
    bucket.ttiCount++
  }

  return Array.from(map.entries())
    .map(([path, d]) => ({
      pagePath: path,
      timelineCount: d.timelineCount,
      dnsCount: d.dnsCount,
      tcpCount: d.tcpCount,
      sslCount: d.sslCount,
      ttfbAvg: d.ttfbCount > 0 ? Math.round(d.ttfbSum / d.ttfbCount) : 0,
      fcpAvg: d.fcpCount > 0 ? Math.round(d.fcpSum / d.fcpCount) : 0,
      lcpAvg: d.lcpCount > 0 ? Math.round(d.lcpSum / d.lcpCount) : 0,
      ttiAvg: d.ttiCount > 0 ? Math.round(d.ttiSum / d.ttiCount) : 0,
    }))
    .sort((a, b) => b.timelineCount - a.timelineCount)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}