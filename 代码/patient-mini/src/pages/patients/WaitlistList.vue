<template>
  <view class="waitlist">
    <view class="heading">{{ compact ? '本次查询中的候补' : '我的候补' }}</view>
    <view v-if="loading" class="muted">正在核对候补资格…</view>
    <view v-else-if="error" class="error" role="alert">{{ error }}</view>
    <template v-else>
      <view v-if="notice" role="status" class="notice">{{ notice }}</view>
      <view v-if="!rows.length" class="muted">{{ compact ? '暂无等待或预留。' : '暂无候补记录，可在约满时段登记。' }}</view>
      <view v-for="entry in rows" :key="entry.id" class="entry">
        <view class="line">
          <text>{{ entry.patientName }} · {{ entry.doctorName }}</text>
          <text class="badge">{{ labels[entry.status] }}</text>
        </view>
        <view class="muted">{{ entry.date }} {{ entry.period === 'AM' ? '上午' : '下午' }} · 排班 {{ entry.slotId }}</view>
        <view class="muted">候补 {{ entry.id }} · 登记于 {{ time(entry.joinedAt) }}</view>
        <view v-if="entry.status === 'OFFERED'" class="deadline">确认截止 {{ time(entry.expiresAt) }}</view>
        <button v-if="entry.appointmentId" :disabled="!!busy" @tap="emit('open', entry.appointmentId)">
          {{ entry.status === 'OFFERED' ? '确认或放弃预留' : '查看关联预约' }}
        </button>
        <template v-else-if="entry.status === 'WAITING'">
          <view v-if="confirmId === entry.id">
            <view class="deadline">退出后重新登记将排到队尾。</view>
            <view class="actions">
              <button :disabled="!!busy" @tap="confirmId = 0">继续等待</button>
              <button :loading="busy === entry.id" :disabled="!!busy" @tap="leave(entry.id)">确认退出</button>
            </view>
          </view>
          <button v-else :disabled="!!busy" @tap="confirmId = entry.id">取消候补</button>
        </template>
      </view>
    </template>
    <button class="refresh" :disabled="loading || !!busy" @tap="refresh()">{{ error ? '重新加载' : '刷新候补' }}</button>
  </view>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { cancelWaitlist, listWaitlist } from '../../api'

const props = defineProps({ token: String, compact: Boolean, slots: Array, resume: Number })
const emit = defineEmits(['expired', 'open'])
const labels = { WAITING: '等待递补', OFFERED: '已预留', CONFIRMED: '已确认', CANCELLED: '已取消', EXPIRED: '已失效' }
const time = value => value.slice(0, 19).replace('T', ' ')
const entries = ref([])
const rows = computed(() => props.compact ? entries.value.filter(e =>
  ['WAITING', 'OFFERED'].includes(e.status) && props.slots.some(s => s.id === e.slotId)) : entries.value)
const confirmId = ref(0)
const busy = ref(0)
const loading = ref(true)
const error = ref('')
const notice = ref('')
let active = true
onMounted(refresh)
onUnmounted(() => { active = false })
watch(() => props.resume, () => { if (!loading.value && !busy.value) refresh() })

async function refresh(message = '') {
  loading.value = true
  confirmId.value = 0
  error.value = ''
  notice.value = message
  try {
    entries.value = await listWaitlist(props.token)
  } catch (failure) {
    if (active && failure.status === 401) emit('expired', failure.message)
    else error.value = failure.message
  } finally {
    loading.value = false
  }
}

async function leave(id) {
  if (busy.value) return
  busy.value = id
  try {
    await cancelWaitlist(props.token, id)
    if (active) await refresh('已退出候补。')
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) emit('expired', failure.message)
    else await refresh(failure.message + '，请核对最新记录。')
  } finally {
    busy.value = 0
  }
}
</script>

<style scoped>
.waitlist { padding: 28rpx; background: #fff; border: 1px solid #dce8e2; border-radius: 20rpx; font-size: 28rpx; }
.heading { font-size: 32rpx; font-weight: 700; margin-bottom: 16rpx; }
.muted { color: #526962; font-size: 26rpx; margin-top: 8rpx; }
.entry { padding: 20rpx 0; border-top: 1px solid #dce8e2; }
.line, .actions { display: flex; justify-content: space-between; gap: 12rpx; overflow-wrap: anywhere; }
.badge { flex-shrink: 0; font-weight: 700; color: #0e6a59; }
.notice, .deadline { color: #834519; margin: 12rpx 0; }
.error { color: #a32626; }
button { margin: 16rpx 0 0; border-radius: 12rpx; font-size: 25rpx; background: #0e6a59; color: white; }
button::after { border: 0; }
.refresh { background: #edf5f0; color: #135b4e; }
.actions button { flex: 1; }
</style>
