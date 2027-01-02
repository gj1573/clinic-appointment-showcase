<template>
  <view>
    <view class="section-head">
      <view class="heading">站内信</view>
      <button class="refresh" :disabled="loading" @tap="refresh">
        <clinic-icon name="refresh" :size="16" />
        {{ error ? '重新加载' : '刷新站内信' }}
      </button>
    </view>
    <view v-if="loading" class="card empty">正在查询站内信…</view>
    <view v-else-if="error" class="error" role="alert">{{ error }}</view>
    <view v-else-if="!letters.length" class="card empty">
      <view class="symbol"><clinic-icon name="inbox" :size="32" /></view>
      暂无站内信。
    </view>
    <template v-else>
      <view v-for="letter in letters" :key="letter.id" class="card letter">
        <view class="subject">
          <view class="symbol" :class="{ suspended: letter.event === 'SLOT_SUSPENDED' }">
            <clinic-icon name="bell" :color="letter.event === 'SLOT_SUSPENDED' ? '#b76518' : '#3064ed'" :size="22" />
          </view>
          <view>
            <view class="subheading">{{ subjects[letter.event] }} · 预约号 {{ letter.appointmentId }}</view>
            <view class="muted">{{ letter.sentAt.slice(0, 19).replace('T', ' ') }}</view>
          </view>
        </view>
        <view class="body">{{ letter.content }}</view>
        <view class="actions">
          <view class="muted">如已改签，可在原预约详情核实最新安排。</view>
          <button class="secondary" @tap="emit('open', letter.appointmentId)">
            {{ actions[letter.event] }}
            <clinic-icon name="right" :size="15" />
          </button>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup>
import ClinicIcon from './ClinicIcon.vue'
import { onMounted, onUnmounted, ref } from 'vue'
import { listNotifications } from '../../api'

const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['expired', 'open'])
const loading = ref(false)
const error = ref('')
const letters = ref([])
const subjects = { VISIT_REMINDER: '就诊提醒', SLOT_SUSPENDED: '停诊通知', WAITLIST_OFFER: '候补预留' }
const actions = { VISIT_REMINDER: '查看预约详情', SLOT_SUSPENDED: '查看原预约', WAITLIST_OFFER: '查看并处理预留' }
let active = true
onMounted(refresh)
onUnmounted(() => { active = false })

async function refresh() {
  if (loading.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await listNotifications(props.token)
    if (active) letters.value = result
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) emit('expired', failure.message)
    else error.value = failure.message
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.subject { display: flex; align-items: center; gap: 12px; }
.suspended { background: #fff3e2; }
.body {
  margin-top: 15px;
  padding-top: 15px;
  border-top: 1px solid #edf1f7;
  white-space: pre-wrap;
  color: #425877;
  line-height: 1.8;
}
</style>
