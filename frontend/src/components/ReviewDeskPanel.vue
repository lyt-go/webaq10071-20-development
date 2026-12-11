<template>
  <section class="tr-summary review-panel" data-testid="review-desk-panel">
    <h3>发布复核工作台</h3>
    <p class="page-desc">
      值班人对当前发布页面发起复核：先从最大绘制定位原次候选，再采用一份可证实的实测签出意见。
      可先签较早完成且有效的浏览器证据，也可选择刚完成的同候选复测；再次核对只回查签出快照，不重新请求素材。
    </p>

    <form class="filter-bar" @submit.prevent="claim">
      <label class="filter-item">
        <span>复核页面</span>
        <input v-model="claimPage" data-testid="review-claim-page" placeholder="如 /home" />
      </label>
      <label class="filter-item">
        <span>元素标签(可留空)</span>
        <input v-model="claimTag" data-testid="review-claim-tag" placeholder="如 img.hero-banner" />
      </label>
      <button class="btn primary" data-testid="review-claim" type="submit">领取复核</button>
    </form>

    <p v-if="message" class="error-text" data-testid="review-message">{{ message }}</p>

    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>编号</th><th>页面路径</th><th>元素标签</th><th>复核状态</th>
            <th>采用候选</th><th>实际导航</th><th>阈值判定</th><th>复核操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="review in reviews" :key="String(review.id)" :data-testid="`review-row-${review.id}`">
            <td>{{ review['登记编号'] || review.id }}</td>
            <td>{{ review['页面路径'] }}</td>
            <td>{{ review['元素标签'] || '未选定' }}</td>
            <td>
              <span :class="stateClass(String(review['复核状态']))">{{ review['复核状态'] }}</span>
            </td>
            <td>{{ review['采用候选'] || '—' }}</td>
            <td>{{ review['实际导航'] || '—' }}</td>
            <td>{{ review['阈值判定'] || '—' }}</td>
            <td class="row-actions">
              <button
                v-if="review['复核状态'] !== '已签出'"
                class="link"
                type="button"
                :data-testid="`review-pick-${review.id}`"
                @click="openPicker(review)"
              >
                定位并采用候选
              </button>
              <button
                v-if="review['复核状态'] === '已采用待签出'"
                class="link"
                type="button"
                :data-testid="`review-sign-${review.id}`"
                @click="signOut(Number(review.id))"
              >
                签出意见
              </button>
              <button
                v-if="review['复核状态'] === '已签出'"
                class="link"
                type="button"
                :data-testid="`review-recheck-${review.id}`"
                @click="recheck(Number(review.id))"
              >
                再次核对
              </button>
            </td>
          </tr>
          <tr v-if="!reviews.length">
            <td colspan="8" class="empty-state">暂无发布复核单，可先领取一张复核</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="picker" class="modal-backdrop" data-testid="review-picker">
      <div class="modal">
        <h3>为复核 {{ picker.review['登记编号'] || picker.review.id }} 选择实测</h3>
        <form class="filter-bar" @submit.prevent="refreshPickerLookup">
          <label class="filter-item">
            <span>元素标签</span>
            <input v-model="pickerTag" data-testid="picker-tag" placeholder="如 img.hero-banner" />
          </label>
          <button class="btn" type="submit" data-testid="picker-query">定位候选</button>
        </form>
        <p class="page-desc">
          {{ picker.lookup.pagePath }} / {{ picker.lookup.tag || '未选定标签' }}
          共定位到 {{ picker.lookup.candidates.length }} 个原候选，涉及
          {{ picker.lookup.navigations.length }} 次导航；仅「有效」候选可采用。
        </p>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>实际导航</th><th>资源地址</th><th>呈现时刻</th><th>有效性</th>
                <th>阈值判定</th><th>观测完成时刻</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="candidate in picker.lookup.candidates" :key="String(candidate.id)">
                <td>{{ candidate['实际导航'] }}</td>
                <td>{{ candidate['资源地址'] }}</td>
                <td>{{ candidate['呈现时刻'] }}ms</td>
                <td>
                  <span :class="candidate['候选有效性'] === '有效' ? 'pass-tag' : 'fail-tag'">
                    {{ candidate['候选有效性'] }}
                  </span>
                </td>
                <td>{{ candidate['阈值判定'] }}</td>
                <td>{{ candidate['观测完成时刻'] }}</td>
                <td>
                  <button
                    class="link"
                    type="button"
                    :disabled="candidate['候选有效性'] !== '有效' || candidate.status === '已撤回'"
                    :data-testid="`adopt-${candidate.id}`"
                    @click="adopt(Number(picker.review.id), Number(candidate.id))"
                  >
                    采用
                  </button>
                </td>
              </tr>
              <tr v-if="!picker.lookup.candidates.length">
                <td colspan="7" class="empty-state">没有可定位的原候选</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="page-actions">
          <button class="btn" type="button" data-testid="review-picker-close" @click="picker = null">关闭</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  adoptCandidate,
  listEntries,
  lookupLcpCandidates,
  openReview,
  recheckSignedReview,
  signOutReview,
  type CandidateLookupView,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'

const reviews = ref<EntryRow[]>([])
const claimPage = ref('/home')
const claimTag = ref('img.hero-banner')
const message = ref('')
const picker = ref<{ review: EntryRow; lookup: CandidateLookupView } | null>(null)
const pickerTag = ref('')

function reload() {
  reviews.value = listEntries('review').items
}

function stateClass(state: string): string {
  if (state === '已签出') return 'pass-tag'
  if (state === '已采用待签出') return 'warn-tag'
  return ''
}

function claim() {
  message.value = ''
  if (!claimPage.value.trim()) {
    message.value = '领取复核前请填写复核页面'
    return
  }
  const result = openReview(claimPage.value, claimTag.value)
  message.value = result.message
  if (result.ok) reload()
}

function openPicker(review: EntryRow) {
  message.value = ''
  pickerTag.value = String(review['元素标签'] ?? '').trim()
  const tag = pickerTag.value
  const lookup = tag
    ? lookupLcpCandidates(String(review['页面路径'] ?? ''), tag)
    : { pagePath: String(review['页面路径'] ?? ''), tag: '', candidates: [], navigations: [] }
  picker.value = { review, lookup }
}

// 未选定图片的复核单在弹窗内补填标签后重新定位。
function refreshPickerLookup() {
  if (!picker.value) return
  message.value = ''
  if (!pickerTag.value.trim()) {
    message.value = '请填写元素标签后再定位候选'
    return
  }
  picker.value = {
    review: picker.value.review,
    lookup: lookupLcpCandidates(String(picker.value.review['页面路径'] ?? ''), pickerTag.value),
  }
}

function adopt(reviewId: number, candidateId: number) {
  const result = adoptCandidate(reviewId, candidateId)
  message.value = result.message
  if (result.ok) {
    picker.value = null
    reload()
  }
}

function signOut(reviewId: number) {
  const result = signOutReview(reviewId)
  message.value = result.message
  if (result.ok) reload()
}

function recheck(reviewId: number) {
  const result = recheckSignedReview(reviewId)
  if (result.ok && result.adopted) {
    const a = result.adopted
    message.value =
      `${result.message}；回查资源 ${a.resource}，采用时刻 ${a.adoptedAt}（只读本地快照，未发起新请求）`
  } else {
    message.value = result.message
  }
}

onMounted(reload)
</script>
