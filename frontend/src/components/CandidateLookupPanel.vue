<template>
  <section class="tr-summary lookup-panel" data-testid="candidate-lookup-panel">
    <h3>从最大绘制定位原次候选</h3>
    <p class="page-desc">
      按页面与元素标签回查每次浏览器导航观测到的原候选：同标签在不同导航对应不同资源与呈现时刻。
      回查只读本地已观测数据，不会重新请求候选素材。
    </p>
    <form class="filter-bar" @submit.prevent="runLookup">
      <label class="filter-item">
        <span>页面路径</span>
        <input v-model="pagePath" data-testid="lookup-page" placeholder="如 /home" />
      </label>
      <label class="filter-item">
        <span>元素标签</span>
        <input v-model="tag" data-testid="lookup-tag" placeholder="如 img.hero-banner" />
      </label>
      <button class="btn primary" data-testid="lookup-run" type="submit">定位原候选</button>
      <button class="btn ghost" type="button" @click="runTagLookup">同标签查全部导航</button>
    </form>

    <p v-if="message" class="error-text" data-testid="lookup-message">{{ message }}</p>

    <div v-if="result" class="table-scroll">
      <h4>
        「{{ result.tag }}」在 {{ result.pagePath }} 的原候选
        <small>（命中 {{ result.candidates.length }} 个，涉及导航 {{ result.navigations.length }} 次）</small>
      </h4>
      <table class="data-table" v-if="result.candidates.length">
        <thead>
          <tr>
            <th>实际导航</th><th>资源地址</th><th>呈现时刻</th><th>加载来源</th>
            <th>观测完成时刻</th><th>候选有效性</th><th>阈值判定</th><th>登记编号</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="candidate in result.candidates"
            :key="String(candidate.id)"
            :data-testid="`lookup-candidate-${candidate.id}`"
            :data-valid="String(candidate['候选有效性'])"
          >
            <td>{{ candidate['实际导航'] }}</td>
            <td>{{ candidate['资源地址'] }}</td>
            <td>{{ candidate['呈现时刻'] }}ms</td>
            <td>{{ candidate['加载来源'] }}</td>
            <td>{{ candidate['观测完成时刻'] }}</td>
            <td>
              <span :class="candidate['候选有效性'] === '有效' ? 'pass-tag' : 'fail-tag'">
                {{ candidate['候选有效性'] }}
              </span>
            </td>
            <td>{{ candidate['阈值判定'] }}</td>
            <td>{{ candidate['登记编号'] }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="empty-state">该页面与标签下没有观测到原候选</p>
    </div>

    <div v-if="tagResult.length" class="table-scroll">
      <h4>同标签「{{ tag }}」实际对应的导航与资源</h4>
      <table class="data-table">
        <thead>
          <tr><th>页面路径</th><th>实际导航</th><th>资源地址</th><th>观测完成时刻</th></tr>
        </thead>
        <tbody>
          <tr v-for="(item, index) in tagResult" :key="index" :data-testid="`tag-nav-${index}`">
            <td>{{ item.pagePath }}</td>
            <td>{{ item.navigation }}</td>
            <td>{{ item.resource }}</td>
            <td>{{ item.observedAt }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import { lookupLcpCandidates, lookupTagNavigations, type CandidateLookupView } from '@/api/local-service'

const props = defineProps<{ initialPage?: string; initialTag?: string }>()

const pagePath = ref(props.initialPage ?? '')
const tag = ref(props.initialTag ?? '')
const result = ref<CandidateLookupView | null>(null)
const tagResult = ref<ReturnType<typeof lookupTagNavigations>>([])
const message = ref('')

function runLookup() {
  message.value = ''
  if (!pagePath.value.trim() || !tag.value.trim()) {
    message.value = '请填写页面路径与元素标签后再定位'
    result.value = null
    return
  }
  result.value = lookupLcpCandidates(pagePath.value, tag.value)
  tagResult.value = []
}

function runTagLookup() {
  message.value = ''
  if (!tag.value.trim()) {
    message.value = '请填写元素标签后再查询同标签导航'
    return
  }
  tagResult.value = lookupTagNavigations(tag.value)
  if (!tagResult.value.length) message.value = '该标签下没有任何导航观测'
}

defineExpose({ runLookup })
</script>
