<template>
  <view class="waitlist" :class="{ compact }">
    <view class="section-head">
      <view :class="compact ? 'subheading' : 'heading'">{{ compact ? '本次查询中的候补' : '我的候补' }}</view>
      <button class="refresh" :disabled="loading || !!busy" @tap="refresh()">
        <clinic-icon name="refresh" :size="16" />
        {{ error ? '重新加载' : '刷新候补' }}
      </button>
    </view>
    <view v-if="loading" class="card empty">正在核对候补资格…</view>
    <view v-else-if="error" class="error" role="alert">{{ error }}</view>
    <template v-else>
      <view v-if="notice" role="status" class="notice">{{ notice }}</view>
      <view v-if="!rows.length" class="card empty">
        <view v-if="!compact" class="symbol"><clinic-icon name="waitlist" :size="32" /></view>
        {{ compact ? '暂无等待或预留。' : '暂无候补记录，可在约满时段登记。' }}
      </view>
      <view v-for="entry in rows" :key="entry.id" class="card entry">
        <view class="summary">
          <text>{{ entry.patientName }} · {{ entry.doctorName }}</text>
          <text class="badge" :class="{ inactive: entry.status === 'CANCELLED' || entry.status === 'EXPIRED', attention: entry.status === 'OFFERED' }">
            {{ labels[entry.status] }}
          </text>
        </view>
        <view class="info">
          <clinic-icon name="slots" color="#647895" :size="17" />
          {{ entry.date }} {{ entry.period === 'AM' ? '上午' : '下午' }} · 排班 {{ entry.slotId }}
        </view>
        <view class="reference">候补 {{ entry.id }} · 登记于 {{ time(entry.joinedAt) }}</view>
        <view v-if="entry.status === 'OFFERED'" class="deadline">确认截止 {{ time(entry.expiresAt) }}</view>
        <view v-if="entry.appointmentId" class="actions">
          <button :class="entry.status === 'OFFERED' ? 'primary' : 'secondary'" :disabled="!!busy" @tap="emit('open', entry.appointmentId)">
            {{ entry.status === 'OFFERED' ? '确认或放弃预留' : '查看关联预约' }}
          </button>
        </view>
        <template v-else-if="entry.status === 'WAITING'">
          <view v-if="confirmId === entry.id">
            <view class="deadline">退出后重新登记将排到队尾。</view>
            <view class="actions">
              <button class="secondary" :disabled="!!busy" @tap="confirmId = 0">继续等待</button>
              <button class="danger" :loading="busy === entry.id" :disabled="!!busy" @tap="leave(entry.id)">确认退出</button>
            </view>
          </view>
          <view v-else class="actions">
            <button class="outline" :disabled="!!busy" @tap="confirmId = entry.id">取消候补</button>
          </view>
        </template>
      </view>
    </template>
  </view>
</template>

<script setup>
import ClinicIcon from './ClinicIcon.vue'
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
.compact { padding-top: 6px; }
.compact .section-head { margin-bottom: 10px; }
.compact .empty { padding: 18px; }
</style>
