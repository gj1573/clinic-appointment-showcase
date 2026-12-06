<template>
  <view class="card">
    <view class="heading">我的预约</view>
    <view v-if="actionError" class="error" role="alert">{{ actionError }}</view>
    <view v-if="notice" class="status" role="status">{{ notice }}</view>
    <view v-if="loading" class="muted">正在查询预约…</view>
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else>
      <view v-if="!appointments.length" class="muted">暂无预约，可前往排班查询挂号。</view>
      <view v-for="appointment in appointments" :key="appointment.id" class="appointment">
        <view class="summary">
          <text class="doctor">{{ appointment.departmentName }} · {{ appointment.doctorName }}</text>
          <text class="status">{{ statusLabel[appointment.status] || appointment.status }}</text>
        </view>
        <view class="muted">
          {{ appointment.date }} {{ appointment.period === 'AM' ? '上午' : '下午' }}
          {{ appointment.startsAt.slice(11, 16) }}
        </view>
        <view class="muted">就诊人 {{ appointment.patientName }}</view>
        <view class="muted">预约号 {{ appointment.id }}</view>
        <button v-if="appointment.status === 'BOOKED'" class="secondary"
                :disabled="busyId !== null" :loading="busyId === appointment.id"
                @tap="confirmCancel(appointment)">
          取消预约
        </button>
      </view>
    </template>
    <button class="secondary" :disabled="loading || busyId !== null" @tap="refresh">
      {{ error ? '重新加载' : '刷新预约' }}
    </button>
  </view>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { cancelAppointment, listAppointments } from '../../api'

// 查询当前账号的预约、展示业务状态，并发起取消。
const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['expired', 'cancel-start'])
const appointments = ref([])
const loading = ref(true)
const error = ref('')
const actionError = ref('')
const notice = ref('')
const busyId = ref(null)
const statusLabel = { BOOKED: '已预约', CANCELLED: '已取消', SEEN: '已接诊' }
// 组件卸载后忽略尚未返回的查询和取消回调。
let active = true

onMounted(refresh)
onUnmounted(() => { active = false })

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    const result = await listAppointments(props.token)
    if (active) appointments.value = result
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) emit('expired', failure.message)
    else error.value = failure.message
  } finally {
    loading.value = false
  }
}

// 用 busyId 阻止重复打开确认框或重复提交。
function confirmCancel(appointment) {
  if (busyId.value !== null || loading.value) return
  busyId.value = appointment.id
  const period = appointment.period === 'AM' ? '上午' : '下午'
  uni.showModal({
    title: '取消预约',
    content: `${appointment.patientName} · ${appointment.doctorName}\n${appointment.date} ${period} ${appointment.startsAt.slice(11, 16)}`,
    confirmText: '确认取消',
    cancelText: '保留预约',
    success: result => {
      if (active && result.confirm) submitCancellation(appointment.id)
      else busyId.value = null
    },
    fail: () => { busyId.value = null }
  })
}

async function submitCancellation(id) {
  emit('cancel-start')
  actionError.value = ''
  notice.value = ''
  try {
    await cancelAppointment(props.token, id)
    if (active) notice.value = '预约已取消'
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) {
      busyId.value = null
      emit('expired', failure.message)
      return
    }
    actionError.value = failure.message
  } finally {
    // 成功、超时或状态冲突后都刷新列表，从服务端确认预约的最新状态。
    if (active && busyId.value === id) {
      await refresh()
      busyId.value = null
    }
  }
}
</script>

<style scoped>
.card { padding: 32rpx; border: 1px solid #dce8e2; border-radius: 20rpx; background: #fff; }
.heading { margin-bottom: 22rpx; font-size: 33rpx; font-weight: 700; }
.appointment { padding: 18rpx 0; }
.appointment + .appointment { border-top: 1px solid #dce8e2; }
.summary { display: flex; justify-content: space-between; gap: 16rpx; }
.doctor, .status { font-weight: 700; }
.status { color: #0e6a59; font-size: 26rpx; }
.muted { color: #526962; font-size: 27rpx; margin-top: 8rpx; }
.error { color: #a32626; font-size: 27rpx; }
button { margin: 18rpx 0 0; border-radius: 12rpx; padding: 0 20rpx; font-size: 25rpx; }
button::after { border: 0; }
.secondary { background: #edf5f0; color: #135b4e; }
</style>
