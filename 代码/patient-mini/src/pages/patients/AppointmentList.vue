<template>
  <view class="card">
    <view class="heading">{{ detailId ? '预约详情' : '我的预约' }}</view>
    <view v-if="actionError" class="error" role="alert">{{ actionError }}</view>
    <view v-if="notice" class="status" role="status">{{ notice }}</view>
    <view v-if="loading" class="muted">正在查询预约…</view>
    <view v-else-if="error" class="error">{{ error }}</view>
    <template v-else>
      <view v-if="!appointments.length" class="muted">{{ detailId ? '未找到该预约，请返回列表刷新。' : '暂无预约，可前往排班查询挂号。' }}</view>
      <view v-for="appointment in appointments" :key="appointment.id" class="appointment">
        <view class="summary">
          <text class="doctor">{{ appointment.departmentName }} · {{ appointment.doctorName }}</text>
          <text class="status">{{ statusLabel[appointment.status] }}</text>
        </view>
        <view class="muted">
          {{ appointment.date }} {{ appointment.period === 'AM' ? '上午' : '下午' }}
          {{ appointment.startsAt.slice(11, 16) }}
        </view>
        <view class="muted">就诊人 {{ appointment.patientName }}</view>
        <view class="muted">预约号 {{ appointment.id }}</view>
        <view v-if="appointment.queue" class="ticket">
          <view class="summary">
            <text>候诊号 {{ appointment.queue.number }}</text>
            <text>{{ label(appointment) }}</text>
          </view>
          <view v-if="detailId" class="muted">
            签到时间 {{ appointment.queue.checkedInAt.slice(11, 19) }} · 第 {{ appointment.queue.round }} 轮
          </view>
          <view v-if="detailId" class="muted">
            {{ hints[appointment.queue.status] }}
          </view>
          <button v-if="detailId && appointment.queue.status === 'MISSED'" class="primary"
                  :disabled="busyId !== null" :loading="busyId === appointment.id"
                  @tap="submitArrival(appointment)">重新排队</button>
        </view>
        <button v-if="!detailId" class="primary" :disabled="busyId !== null" @tap="open(appointment.id)">
          预约详情
        </button>
        <template v-if="appointment.status === 'BOOKED' && !appointment.queue">
          <view v-if="detailId" class="muted">请在排班当天开诊后签到，开诊前可取消预约。</view>
          <button v-if="detailId" class="primary" :loading="busyId !== null" :disabled="busyId !== null"
                  @tap="submitArrival(appointment)">到院签到</button>
        </template>
        <button v-if="!detailId && appointment.status === 'BOOKED' && !appointment.queue" class="secondary"
                :disabled="busyId !== null" :loading="busyId === appointment.id"
                @tap="confirmCancel(appointment)">
          取消预约
        </button>
      </view>
    </template>
    <button class="secondary" :disabled="loading || busyId !== null" @tap="open(detailId)">
      {{ error ? '重新加载' : detailId ? '刷新详情' : '刷新预约' }}
    </button>
    <button v-if="detailId" class="secondary" :disabled="busyId !== null" @tap="open(null)">返回预约列表</button>
  </view>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { appointmentDetail, cancelAppointment, checkIn, listAppointments, requeue } from '../../api'
import { newRequestId } from '../../requestId'

// 查询当前账号的预约、展示业务状态，并发起取消。
const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['expired', 'cancel-start'])
const appointments = ref([])
const loading = ref(true)
const error = ref('')
const actionError = ref('')
const notice = ref('')
const busyId = ref(null)
const detailId = ref(null)
const statusLabel = {
  BOOKED: '已预约', CANCELLED: '已取消', SEEN: '已接诊',
  WAITING: '等待叫号', CALLED: '已叫号', MISSED: '已过号', IN_SERVICE: '接诊中', COMPLETED: '已完成就诊'
}
const hints = {
  WAITING: '请留意叫号，刷新查看进度', CALLED: '请前往诊室',
  MISSED: '您错过了本轮叫号。到达诊室后可重新排队，保留原候诊号，排在当前队尾。',
  IN_SERVICE: '医生已开始接诊', COMPLETED: '本次就诊已结束'
}
const label = row => statusLabel[row.queue?.status || row.status]
let version = 0
// 组件卸载后忽略尚未返回的查询和取消回调。
let active = true

onMounted(refresh)
onUnmounted(() => { active = false })

function open(id) {
  if (busyId.value !== null) return
  detailId.value = id
  actionError.value = notice.value = ''
  refresh()
}

async function refresh() {
  const request = ++version
  loading.value = true
  error.value = ''
  try {
    const result = detailId.value
      ? [await appointmentDetail(props.token, detailId.value)].filter(Boolean)
      : await listAppointments(props.token)
    if (active && request === version) appointments.value = result
  } catch (failure) {
    if (!active || request !== version) return
    if (failure.status === 401) emit('expired', failure.message)
    else error.value = failure.message
  } finally {
    if (request === version) loading.value = false
  }
}

const retryKeys = new Map()
async function submitArrival({ id, queue }) {
  if (busyId.value !== null || loading.value) return
  const target = queue && `${id}:${queue.round}`
  busyId.value = id
  notice.value = actionError.value = ''
  try {
    if (queue) {
      const key = retryKeys.get(target) || await newRequestId()
      if (!active) return
      retryKeys.set(target, key)
      await requeue(props.token, id, queue.round, key)
      retryKeys.delete(target)
    } else {
      await checkIn(props.token, id)
    }
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) {
      busyId.value = null
      emit('expired', failure.message)
      return
    }
    if (failure.status && failure.status < 500) retryKeys.delete(target)
    actionError.value = failure.message
  } finally {
    if (active && busyId.value === id) await refresh()
    busyId.value = null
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
.ticket { margin-top: 16rpx; padding: 20rpx; border-radius: 12rpx; background: #edf5f0; color: #135b4e; font-weight: 600; }
.primary { background: #0e6a59; color: #fff; }
.secondary { background: #edf5f0; color: #135b4e; }
</style>
