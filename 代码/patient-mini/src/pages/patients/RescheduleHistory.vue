<template>
  <view class="history">
    <button class="secondary" @tap="toggle">{{ visible ? '收起历史' : '改签历史' }}</button>
    <view v-if="visible" class="card">
      <view class="section-head">
        <text class="subheading">我的改签记录</text>
        <button class="refresh" :disabled="busy" @tap="load">刷新历史</button>
      </view>
      <view v-if="busy" class="muted">正在查询改签记录…</view>
      <view v-else-if="error">
        <view class="error" role="alert">{{ error }}</view>
        <button class="secondary retry" @tap="load">重试查询历史</button>
      </view>
      <view v-else class="history-loaded">
        <view v-if="!records.length" class="muted">暂无成功改签记录</view>
        <view v-for="row in records" :key="row.requestId" class="move-record">
          <view class="subheading">{{ row.patientName }} · {{ row.doctorName }}</view>
          <view class="muted">{{ row.decidedAt.slice(0, 19).replace('T', ' ') }} 改签</view>
          <view>原预约 {{ row.source.appointmentId }} · {{ when(row.source) }}</view>
          <view>新预约 {{ row.target.appointmentId }} · {{ when(row.target) }}</view>
          <view class="latest">最新预约 {{ row.latest.appointmentId }} · {{ when(row.latest) }} · {{ label[row.latest.status] }}</view>
          <button class="secondary retry" @tap="emit('open', row.latest.appointmentId)">查看最新安排</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup>
import { ref, onUnmounted, watch } from 'vue'
import { moveHistory } from '../../api'
const props = defineProps({ token: String, revision: Number })
const emit = defineEmits(['open', 'expired'])
const records = ref([]), visible = ref(false), busy = ref(false), error = ref('')
const label = { CANCELLED: '已取消', SEEN: '已接诊', BOOKED: '已预约' }
const when = row => row.date + (row.period === 'AM' ? ' 上午' : ' 下午')
let version = 0
function toggle() {
  visible.value = !visible.value
  if (visible.value) load()
  else version++
}
async function load() {
  const id = ++version
  busy.value = true
  error.value = ''
  try {
    const list = await moveHistory(props.token)
    if (id === version) records.value = list
  } catch (e) {
    if (id !== version) return
    if (e.status === 401) emit('expired', e.message)
    else error.value = e.message
  } finally {
    if (id === version) busy.value = false
  }
}
watch(() => props.revision, () => { if (visible.value) load() })
onUnmounted(() => ++version)
</script>

<style scoped>
.history { margin: 12px 0; }
.move-record { padding: 16px 0; line-height: 1.75; font-size: 14px; border-top: 1px solid #dfe7f3; }
.latest { color: #2157cd; font-weight: 600; }
</style>
