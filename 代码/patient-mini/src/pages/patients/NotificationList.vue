<template>
  <view class="card">
    <view class="heading">站内信</view>
    <view v-if="loading" class="muted">正在查询站内信…</view>
    <view v-else-if="error" class="error" role="alert">{{ error }}</view>
    <view v-else-if="!letters.length" class="muted">暂无站内信。</view>
    <template v-else>
      <view v-for="letter in letters" :key="letter.id" class="letter">
        <view class="subject" :class="{ reminder: letter.event === 'VISIT_REMINDER' }">
          {{ subjects[letter.event] }} · 预约号 {{ letter.appointmentId }}
        </view>
        <view class="muted">{{ letter.sentAt.slice(0, 19).replace('T', ' ') }}</view>
        <view class="body">{{ letter.content }}</view>
        <button @tap="emit('open', letter.appointmentId)">{{ actions[letter.event] }}</button>
      </view>
    </template>
    <button class="refresh" :disabled="loading" @tap="refresh">{{ error ? '重新加载' : '刷新站内信' }}</button>
  </view>
</template>

<script setup>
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
.card { padding: 32rpx; border: 1px solid #dce8e2; border-radius: 20rpx; background: #fff; font-size: 28rpx; }
.heading { font-size: 33rpx; font-weight: 700; margin-bottom: 20rpx; }
.letter { padding: 16rpx 0 24rpx; }
.letter + .letter { border-top: 1px solid #dce8e2; }
.subject { color: #834519; font-weight: 700; }
.reminder { color: #0e6a59; }
.body { margin-top: 16rpx; white-space: pre-wrap; overflow-wrap: anywhere; }
.muted { color: #526962; font-size: 26rpx; margin-top: 8rpx; }
.error { color: #a32626; }
button { margin: 18rpx 0 0; border-radius: 12rpx; font-size: 25rpx; background: #0e6a59; color: #fff; }
button::after { border: 0; }
.refresh { background: #edf5f0; color: #135b4e; }
</style>
