<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button class="btn" type="button" @click="batchConfirm">
          批量提交确认
        </button>
        <button class="btn" type="button" @click="resetCurrentModule">
          重置本模块
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
      <article v-if="domainStats" class="stat-card">
        <span class="stat-label">性能等级</span>
        <strong class="stat-value" :class="perfClass">{{ perfLabel }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <div v-if="domainStatsText" class="tr-summary" style="padding: 12px 16px; border-radius: 8px; margin-bottom: 12px;">
      <p style="margin: 0; font-size: 13px;">{{ domainStatsText }}</p>
    </div>

    <CandidateLookupPanel
      v-if="meta.panel === 'candidateLookup'"
      :initial-page="lookupPage"
      :initial-tag="lookupTag"
    />
    <ReviewDeskPanel v-if="meta.panel === 'reviewDesk'" />
    <CandidateLookupPanel v-if="meta.lookup" ref="lcpLookupPanel" :initial-page="lookupPage" :initial-tag="lookupTag" />

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-if="meta.lookup"
              class="link"
              type="button"
              :data-testid="`lookup-row-${row.id}`"
              @click="locateFromRow(row)"
            >
              定位原候选
            </button>
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  batchRunAction,
  resetModule,
  generateCrossModuleReport,
} from '@/api/local-service'
import CandidateLookupPanel from '@/components/CandidateLookupPanel.vue'
import ReviewDeskPanel from '@/components/ReviewDeskPanel.vue'
import type { EntryRow } from '@/data/types'
import { domainFor } from '@/domain'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

// 最大绘制 → 原候选回查面板的查询条件，由清单行上的「定位原候选」入口带入。
const lookupPage = ref('')
const lookupTag = ref('')
const lcpLookupPanel = ref<InstanceType<typeof CandidateLookupPanel> | null>(null)

function locateFromRow(row: EntryRow) {
  lookupPage.value = String(row['页面路径'] ?? '')
  lookupTag.value = String(row['元素标签'] ?? '')
  errorMessage.value = ''
  // 等待面板按新 props 渲染后触发查询。
  requestAnimationFrame(() => lcpLookupPanel.value?.runLookup())
}

const stats = computed(() => {
  // 第一张卡片：总量；后两张优先按模块指标的业务含义统计，无法推断时回退到状态计数。
  const byStatus = (status: string) => rows.value.filter((row) => String(row.status) === status).length
  const byField = (field: string, value: string) =>
    rows.value.filter((row) => String(row[field] ?? '') === value).length
  if (meta.key === 'candidate') {
    return [
      { label: meta.metrics[0], value: rows.value.length },
      { label: meta.metrics[1], value: byField('候选有效性', '有效') },
      { label: meta.metrics[2], value: byField('候选有效性', '失效') },
    ]
  }
  if (meta.key === 'review') {
    return [
      { label: meta.metrics[0], value: rows.value.length },
      { label: meta.metrics[1], value: byField('复核状态', '待复核') + byField('复核状态', '已采用待签出') },
      { label: meta.metrics[2], value: byField('复核状态', '已签出') },
    ]
  }
  return [
    { label: meta.metrics[0], value: total.value },
    { label: meta.metrics[1], value: meta.statuses[1] ? byStatus(meta.statuses[1]) : 0 },
    {
      label: meta.metrics[2],
      value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
    },
  ]
})

const domainStats = computed(() => {
  try {
    const domain = domainFor(meta.key)
    if (typeof domain.calculateStats === 'function') {
      return domain.calculateStats(rows.value)
    }
    return null
  } catch {
    return null
  }
})

const domainStatsText = computed(() => {
  const ds = domainStats.value
  if (!ds) return ''
  const lines: string[] = []
  for (const [key, value] of Object.entries(ds)) {
    if (typeof value === 'number') {
      const label = key.replace(/([A-Z])/g, ' $1').trim()
        .replace(/^./, (s: string) => s.toUpperCase())
      lines.push(`${label}: ${Math.round(value)}`)
    } else if (typeof value === 'string' && value) {
      lines.push(`${key}: ${value}`)
    }
  }
  return lines.slice(0, 5).join(' ｜ ')
})

const perfLabel = computed(() => {
  const ds = domainStats.value as Record<string, unknown> | null
  if (!ds) return '—'
  try {
    const domain = domainFor(meta.key) as Record<string, unknown>
    if (typeof domain.classifyPerformance === 'function' && ds.avgLoadTime !== undefined) {
      const level = (domain.classifyPerformance as (v: number) => string)(ds.avgLoadTime as number)
      const labels: Record<string, string> = { excellent: '优秀', good: '良好', needs_improvement: '需改进', poor: '差' }
      return labels[level] ?? level
    }
    if (typeof domain.classifyLcpPerformance === 'function' && ds.avgLcpTime !== undefined) {
      return (domain.classifyLcpPerformance as (v: number) => string)(ds.avgLcpTime as number)
    }
    if (typeof domain.classifyFcpPerformance === 'function' && ds.avgFcpTime !== undefined) {
      return (domain.classifyFcpPerformance as (v: number) => string)(ds.avgFcpTime as number)
    }
  } catch { /* noop */ }
  return '—'
})

const perfClass = computed(() => {
  const label = perfLabel.value
  if (label === '优秀' || label === 'good') return 'pass-tag'
  if (label === '良好' || label === 'normal' || label === 'needs_improvement') return 'warn-tag'
  if (label === '差' || label === 'poor') return 'fail-tag'
  return ''
})

const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function batchConfirm() {
  errorMessage.value = ''
  try {
    const result = await batchRunAction(meta.key, '提交确认')
    errorMessage.value = result.message
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '批量确认失败'
  }
}

async function resetCurrentModule() {
  if (confirm(`确定要重置${meta.name}模块为初始示例数据吗？`)) {
    resetModule(meta.key)
    await reload()
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>