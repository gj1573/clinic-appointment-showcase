<template>
  <view>
    <view class="section-head">
      <view class="heading">{{ detailId ? '预约详情' : '我的预约' }}</view>
      <button class="refresh" :disabled="loading || busyId !== null" @tap="open(detailId)">
        <clinic-icon name="refresh" :size="16" />
        {{ error ? '重新加载' : detailId ? '刷新详情' : '刷新预约' }}
      </button>
    </view>
    <reschedule-history :token="token" :revision="historyVersion + (resume || 0)"
      @expired="emit('expired', $event)" @open="open" />
    <view class="connection muted" :class="{ connected: connection === '实时连接正常' }" role="status">{{ connection }}</view>
    <view v-for="item in pending" :key="item.requestId" class="card ticket">
      <view>预约 {{ item.sourceAppointmentId }} → 排班 {{ item.targetSlotId }}</view>
      <view>{{ checking[item.requestId] ? '正在核实改签…' : '改签结果待核实' }}</view>
      <view class="actions" v-if="!checking[item.requestId]">
        <button class="secondary" @tap="resolve(item)">查询结果</button>
        <button class="primary" v-if="!blocked[item.requestId]" @tap="resolve(item, true)">重试原改签</button>
      </view>
    </view>
    <view v-if="actionError" class="error" role="alert">{{ actionError }}</view>
    <view v-if="notice" class="notice" role="status">{{ notice }}</view>
    <view v-if="loading" class="card empty">正在查询预约…</view>
    <view v-else-if="error" class="error" role="alert">预约更新失败，{{ error }}</view>
    <template v-else>
      <view v-if="!appointments.length" class="card empty">
        <view class="symbol"><clinic-icon name="appointments" :size="32" /></view>
        {{ detailId ? '未找到该预约，请返回列表刷新。' : '暂无预约，可前往排班查询挂号。' }}
        <button v-if="!detailId" class="secondary small" @tap="emit('reselect')">去挂号</button>
      </view>
      <view v-for="appointment in appointments" :key="appointment.id" class="card appointment">
        <view class="summary">
          <text class="doctor">{{ appointment.departmentName }} · {{ appointment.doctorName }}</text>
          <text class="status badge" :class="{
            attention: appointment.status === 'PENDING' || appointment.attendance === 'REVIEW_REQUIRED',
            inactive: appointment.status === 'CANCELLED' || appointment.status === 'EXPIRED' || appointment.attendance === 'NO_SHOW'
          }">{{ summary(appointment) }}</text>
        </view>
        <view class="info">
          <clinic-icon name="slots" :size="17" color="#647895" />
          {{ appointment.date }} {{ appointment.period === 'AM' ? '上午' : '下午' }}
          {{ appointment.startsAt.slice(11, 16) }}–{{ appointment.endsAt.slice(11, 16) }}
        </view>
        <view class="info">
          <clinic-icon name="patients" :size="17" color="#647895" />
          就诊人 {{ appointment.patientName }}
        </view>
        <view class="reference">预约号 {{ appointment.id }} · 排班 {{ appointment.slotId }}</view>
        <view v-if="appointment.status === 'PENDING'" class="ticket pending">
          <view>确认截止（医院时间）</view>
          <view class="subheading">{{ appointment.expiresAt.slice(0, 19).replace('T', ' ') }}</view>
          <template v-if="appointment.timeLeft > 0">
            <view class="muted">已占号，请在截止前确认。剩余 {{ appointment.timeLeft }} 秒</view>
            <view class="actions">
              <button class="outline" :disabled="busyId !== null" @tap="confirmCancel(appointment)">取消占号</button>
              <button class="primary" :disabled="busyId !== null" :loading="busyId === appointment.id"
                      @tap="submitConfirmation(appointment.id)">确认预约</button>
            </view>
          </template>
          <view v-else class="muted">确认时间已到，正在核对释放结果…</view>
        </view>
        <view v-if="appointment.status === 'EXPIRED'" class="deadline suspension">
          超时未确认，号源已释放。
          <button class="primary retry" @tap="emit('reselect')">重新选号</button>
        </view>
        <view v-if="appointment.cancelledBy === 'ADMIN'" class="deadline suspension">
          <view>停诊原因：{{ appointment.cancelReason }}</view>
          <view v-if="appointment.cancelledAt" class="muted">取消时间 {{ appointment.cancelledAt.slice(0, 19).replace('T', ' ') }}</view>
          <button v-if="detailId" class="primary retry" @tap="emit('reselect')">重新选号</button>
        </view>
        <view v-else-if="detailId && appointment.rescheduledToId">
          <button class="secondary retry" @tap="open(appointment.rescheduledToId)">查看当次新预约 {{ appointment.rescheduledToId }}</button>
          <button class="primary retry" :loading="tracing" :disabled="tracing" @tap="trace(appointment.id)">查看最新安排</button>
        </view>
        <view v-else-if="detailId && appointment.cancelledBy === 'PATIENT'" class="muted">您已主动取消本次预约。</view>
        <view v-if="detailId && appointment.ended && appointment.status === 'BOOKED'" class="muted">
          {{ attendanceHints[appointment.attendance] || '本场已收诊，暂无到院结论。请刷新查看或联系门诊。' }}
        </view>
        <view v-if="appointment.queue" class="ticket" :class="{ pending: appointment.queue.status === 'MISSED' }">
          <view class="summary">
            <text>候诊号 {{ appointment.queue.number }}</text>
            <text>{{ appointment.ended && appointment.status === 'BOOKED' ? '收诊时 · ' : '' }}{{ label(appointment) }}</text>
          </view>
          <view v-if="waiting(appointment)" class="ahead" role="status">{{ aheadText(appointment.queue.aheadCount) }}</view>
          <view v-if="detailId" class="muted">
            签到时间 {{ appointment.queue.checkedInAt.slice(11, 19) }} · 第 {{ appointment.queue.round }} 轮
          </view>
          <view v-if="detailId && !waiting(appointment) && (!appointment.ended || appointment.status === 'SEEN')" class="muted">
            {{ hints[appointment.queue.status] }}
          </view>
          <button v-if="detailId && !appointment.ended && appointment.queue.status === 'MISSED'" class="primary retry"
                  :disabled="busyId !== null" :loading="busyId === appointment.id"
                  @tap="submitArrival(appointment)">重新排队</button>
        </view>
        <template v-if="!appointment.ended && appointment.status === 'BOOKED' && !appointment.queue">
          <view v-if="detailId && !appointment.canCheckIn" class="muted">开诊前可取消预约。开诊后请刷新详情签到。</view>
          <button v-if="detailId && appointment.canCheckIn" class="primary retry" :loading="busyId !== null" :disabled="busyId !== null"
                  @tap="submitArrival(appointment)">到院签到</button>
        </template>
        <reschedule-form v-if="movesEnabled && detailId && canCancel(appointment) && !pending.some(item => item.sourceAppointmentId === detailId)"
          :row="appointment" :owner="owner" :token="token" @expired="emit('expired')" @submit="resolve($event, true)" />
        <view v-if="!detailId || canCancel(appointment)" class="actions">
          <button v-if="canCancel(appointment)" class="outline" :disabled="busyId !== null"
                  :loading="busyId === appointment.id" @tap="confirmCancel(appointment)">
            取消预约
          </button>
          <button v-if="!detailId" class="secondary" :disabled="busyId !== null" @tap="open(appointment.id)">
            预约详情
          </button>
        </view>
      </view>
    </template>
    <button v-if="detailId" class="secondary retry" :disabled="busyId !== null" @tap="open(null)">返回预约列表</button>
  </view>
</template>

<script setup>
import ClinicIcon from './ClinicIcon.vue'
import RescheduleForm from './RescheduleForm.vue'
import RescheduleHistory from './RescheduleHistory.vue'
import { moveHistory } from '../../api'
import { pendingMoves, resolveMove, clearMove, exists } from '../../rescheduleRecovery'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { appointmentDetail, cancelAppointment, checkIn, confirmAppointment, listAppointments, requeue } from '../../api'
import { newRequestId } from '../../requestId'
import { watchVisits } from '../../visitSocket'

// 查询当前账号的预约、展示业务状态，并发起取消。
const props = defineProps({ token: { type: String, required: true }, initialId: Number, owner: Number, resume: Number, visible: Boolean })
const emit = defineEmits(['expired', 'cancel-start', 'reselect', 'pending-detail'])
const appointments = ref([])
const loading = ref(true)
const error = ref('')
const actionError = ref('')
const notice = ref('')
const busyId = ref(null)
const detailId = ref(props.initialId || null)
const movesEnabled = import.meta.env.VITE_RESCHEDULE_ENABLED === 'true'
const statusLabel = {
  NO_SHOW: '未到诊', REVIEW_REQUIRED: '待核对', REVIEWED: '已核对',
  PENDING: '待确认', EXPIRED: '已过期', BOOKED: '已预约', CANCELLED: '已取消', SEEN: '已接诊',
  WAITING: '等待叫号', CALLED: '已叫号', MISSED: '已过号', IN_SERVICE: '接诊中', COMPLETED: '已完成就诊'
}
const attendanceHints = {
  NO_SHOW: '本场已收诊，未查到签到记录。如有疑问，请联系门诊。',
  REVIEW_REQUIRED: '您已签到，本场已收诊。医生核对后可在这里查看状态。',
  REVIEWED: '医生已核对本次到院记录。如需进一步帮助，请联系门诊。'
}
function canCancel(row) {
  return !row.canCheckIn && !row.ended && row.status === 'BOOKED' && !row.queue
}
function summary(row) {
  if (row.rescheduledToId) return '已改签'
  if (row.cancelledBy === 'ADMIN') return '停诊取消'
  if (row.attendance) return statusLabel[row.attendance]
  return row.ended && row.status === 'BOOKED' ? '已收诊' : statusLabel[row.status]
}
const hints = {
  CALLED: '请前往诊室',
  MISSED: '您错过了本轮叫号。到达诊室后可重新排队，保留原候诊号，排在当前队尾。',
  IN_SERVICE: '医生已开始接诊', COMPLETED: '本次就诊已结束'
}
const label = row => statusLabel[row.queue?.status || row.status]
const waiting = row => !row.ended && row.queue?.status === 'WAITING'
function aheadText(count) {
  if (!Number.isInteger(count) || count < 0) return '前方人数暂不可用，请刷新重试'
  return count === 0 ? '前方无人等待，请留意叫号' : `前方还有 ${count} 人等待`
}
let version = 0
// 组件卸载后忽略尚未返回的查询和取消回调。
let active = true

let timer, poll, task, disconnect, deferred = false
const connection = ref('正在连接实时服务…')
function stopReading() {
  ++version
  clearInterval(timer)
  clearTimeout(poll)
  task?.abort()
  task = null
}
function sync(id) {
  if (!active || !props.visible || (id && detailId.value && id !== detailId.value)) return
  if (busyId.value !== null) deferred = true
  else refresh(false)
}
onMounted(() => {
  refresh()
  disconnect = watchVisits(props.token, sync, value => { connection.value = value })
})
watch([() => props.visible, () => props.resume], () => {
  if (props.visible) sync()
  else stopReading()
})
watch(busyId, value => {
  if (value === null && deferred) sync()
})
onUnmounted(() => { active = false; disconnect?.(); stopReading() })

// 设备只负责显示剩余时间。到点重查同一预约，不在本地修改状态或发起新占号。
function display(result) {
  const received = Date.now()
  if (detailId.value) emit('pending-detail', result[0]?.status === 'PENDING' ? detailId.value : null)
  appointments.value = result.map(row => {
    if (row.status !== 'PENDING') return row
    const duration = Date.parse(row.expiresAt) - Date.parse(row.serverNow)
    return { ...row, deadline: received + duration, timeLeft: Math.max(0, Math.ceil(duration / 1000)) }
  })
  const pending = appointments.value.filter(row => row.status === 'PENDING')
  if (!pending.length) return
  timer = setInterval(() => {
    const now = Date.now()
    for (const row of pending) row.timeLeft = Math.max(0, Math.ceil((row.deadline - now) / 1000))
    if (busyId.value === null && pending.some(row =>
      now >= (row.deadline > received ? row.deadline : received + 3000))) refresh()
  }, 1000)
}

const pending = ref([])
const historyVersion = ref(0), tracing = ref(false)
async function trace(source) {
  const session = recoveryVersion
  tracing.value = true
  try {
    const list = await moveHistory(props.token)
    if (!active || session !== recoveryVersion || detailId.value !== source) return
    const row = list.find(item => item.source.appointmentId === source)
    if (!row) throw new Error('暂时无法核实最新安排，请重试')
    open(row.latest.appointmentId)
  } catch (e) {
    if (active && session === recoveryVersion && detailId.value === source) {
      if (e.status === 401) emit('expired', e.message)
      else actionError.value = e.message
    }
  } finally { tracing.value = false }
}
const checking = ref({})
const blocked = ref({})
let recoveryVersion = 0
function reloadPending() {
  pending.value = pendingMoves(props.owner)
}
async function resolve(item, submit = false) {
  const key = item.requestId
  if (!active || !props.visible || checking.value[key]) return
  reloadPending()
  if (!exists(props.owner, item)) return
  const version = recoveryVersion
  const valid = () => active && props.visible && version === recoveryVersion &&
    uni.getStorageSync('clinic-patient-token') === props.token && exists(props.owner, item)
  if (!valid()) return
  checking.value[key] = true
  try {
    const result = await resolveMove(props.token, item, submit)
    if (!valid() || !['SUCCEEDED','REJECTED'].includes(result.outcome)) return
    clearMove(props.owner, item)
    historyVersion.value++
    if (result.outcome === 'SUCCEEDED' && (!detailId.value || detailId.value === item.sourceAppointmentId))
      moved(result)
    else {
      if (result.failureMessage) notice.value = result.failureMessage
      refresh(false)
    }
  } catch (e) {
    if (!valid()) return
    if (e.status === 401) emit('expired', '请重新登录核实改签')
    else if ([400, 403, 404, 409].includes(e.status)) {
      blocked.value[key] = true
      actionError.value = e.message
    }
  } finally {
    if (active && version === recoveryVersion) {
      delete checking.value[key]
      reloadPending()
    }
  }
}
function recover() {
  if (!active || !props.visible || !props.owner) return
  reloadPending()
  pending.value.filter(item => !blocked.value[item.requestId]).forEach(item => resolve(item))
}
function networkChanged(event) {
  if (event.isConnected) recover()
}
onMounted(() => {
  recover()
  uni.onNetworkStatusChange?.(networkChanged)
})
onUnmounted(() => uni.offNetworkStatusChange?.(networkChanged))
watch([() => props.visible, () => props.resume], () => {
  if (props.visible) recover()
  else { recoveryVersion++; checking.value = {} }
})

function moved(result) {
  open(result.latest.appointmentId)
  notice.value = '改签成功 · 新预约号 ' + result.target.appointmentId
}

function open(id) {
  if (busyId.value !== null) return
  if (detailId.value !== id) {
    appointments.value = []
    uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  }
  detailId.value = id
  actionError.value = notice.value = ''
  refresh()
}

async function refresh(showLoading = true) {
  if (!active || !props.visible) return
  deferred = false
  // 切页、推送或重连可取代慢请求。先取消，再用版本拦截已进入回调队列的旧响应。
  stopReading()
  const request = version
  const track = current => { task = current }
  loading.value = showLoading || loading.value || !!error.value
  error.value = ''
  try {
    const result = detailId.value
      ? [await appointmentDetail(props.token, detailId.value, track)].filter(Boolean)
      : await listAppointments(props.token, track)
    if (active && request === version) display(result)
  } catch (failure) {
    if (!active || request !== version) return
    if (failure.status === 401) emit('expired', failure.message)
    else error.value = failure.message
  } finally {
    if (request === version) {
      task = null
      loading.value = false
      // 他人出队不会触发本账号推送。整页共享一个定时器，失败保留重试入口。
      if (appointments.value.some(waiting)) poll = setTimeout(() => sync(), 10000)
    }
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

async function submitConfirmation(id) {
  if (busyId.value !== null || loading.value) return
  busyId.value = id
  notice.value = actionError.value = ''
  try {
    await confirmAppointment(props.token, id)
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) {
      busyId.value = null
      emit('expired', failure.message)
      return
    }
    actionError.value = failure.message
  } finally {
    if (active && busyId.value === id) {
      await refresh()
      if (!error.value && appointments.value.some(row => row.id === id && row.status === 'BOOKED')) {
        actionError.value = ''
        notice.value = '预约已确认'
      }
      busyId.value = null
    }
  }
}

// 用 busyId 阻止重复打开确认框或重复提交。
function confirmCancel(appointment) {
  if (busyId.value !== null || loading.value) return
  busyId.value = appointment.id
  const period = appointment.period === 'AM' ? '上午' : '下午'
  uni.showModal({
    title: appointment.status === 'PENDING' ? '取消占号' : '取消预约',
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
.connection { display: flex; align-items: center; gap: 7px; margin: -10px 0 16px; font-size: 12px; }
.connection::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #e39b34; }
.connected::before { background: #10b193; }
.appointment .muted { margin-top: 6px; }
.reference { padding-top: 12px; border-top: 1px dashed #d9e2f1; }
.suspension { white-space: pre-wrap; }
.ticket {
  margin-top: 16px;
  padding: 16px;
  color: #2157cd;
  background: #eff5ff;
  border-radius: 13px;
}
.ticket .summary { margin-bottom: 0; }
.ahead { margin-top: 10px; font-weight: 600; }
.ticket .muted { color: #506687; }
.pending { color: #a3530c; background: #fff5e5; }
@media (max-width: 370px) {
  .ticket { padding: 12px; }
  .ticket .actions button { padding: 8px 5px; }
}
</style>
