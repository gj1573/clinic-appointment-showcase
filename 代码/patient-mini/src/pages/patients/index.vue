<template>
  <view class="content">
    <view v-if="!token" class="card">
      <view class="title">患者登录</view>
      <!-- #ifdef MP-WEIXIN -->
      <button class="primary" :loading="pendingLogin === 'wechat'" :disabled="!!pendingLogin" @tap="signIn()">
        微信登录
      </button>
      <!-- #endif -->
      <view v-if="demoEnabled">
        <view class="label">选择演示账号</view>
        <view class="demo-actions">
          <button class="secondary" :loading="pendingLogin === 'demo-a'" :disabled="!!pendingLogin" @tap="signIn('demo-a')">
            患者 A
          </button>
          <button class="secondary" :loading="pendingLogin === 'demo-b'" :disabled="!!pendingLogin" @tap="signIn('demo-b')">
            患者 B
          </button>
        </view>
      </view>
      <!-- #ifdef H5 -->
      <view v-if="!demoEnabled" class="muted">请在微信小程序中登录。</view>
      <!-- #endif -->
      <view v-if="error" class="error">{{ error }}</view>
    </view>

    <view v-else>
      <view class="toolbar">
        <view class="title">门诊预约</view>
        <button class="secondary small" :disabled="submitting" @tap="signOut()">退出登录</button>
      </view>

      <view v-if="section !== 'confirm' && !addingForBooking" class="section-tabs">
        <button class="small" :class="section === 'slots' ? 'tab-active' : 'secondary'" @tap="showSlots()">
          排班查询
        </button>
        <button class="small" :class="section === 'appointments' ? 'tab-active' : 'secondary'" @tap="showAppointments()">
          我的预约
        </button>
        <button class="small" :class="section === 'waitlist' ? 'tab-active' : 'secondary'" @tap="section = 'waitlist'">
          我的候补
        </button>
        <button class="small" :class="section === 'inbox' ? 'tab-active' : 'secondary'" @tap="section = 'inbox'">
          站内信
        </button>
        <button class="small" :class="section === 'patients' ? 'tab-active' : 'secondary'" @tap="section = 'patients'">
          我的就诊人
        </button>
      </view>

      <view v-show="section === 'slots'">
        <view v-if="slotNotice" class="card error" role="alert">{{ slotNotice }}</view>
        <slot-search :token="token" :visible="section === 'slots'" :resume="resume" @expired="signOut" @select="selectSlot" @open="showAppointments" />
      </view>
      <waitlist-list v-if="section === 'waitlist'" :token="token" :resume="resume" @expired="signOut" @open="showAppointments" />
      <notification-list v-if="section === 'inbox'" :token="token" @expired="signOut" @open="showAppointments" />
      <template v-if="section === 'appointments'">
        <view v-if="bookingNotice" class="card success" role="status">{{ bookingNotice }}</view>
        <appointment-list :key="sessionVersion + ':' + appointmentId" :initial-id="appointmentId" :token="token" :resume="resume"
                          @pending-detail="rememberPending"
                          @expired="signOut" @reselect="showSlots()" @cancel-start="bookingNotice = ''" />
      </template>
      <view v-if="section === 'confirm'" class="card">
        <view class="heading">{{ joining ? '核对候补信息' : selectedSlot.confirmationRequired ? '核对占号信息' : '确认挂号' }}</view>
        <view class="summary">{{ selectedSlot.departmentName }} · {{ selectedSlot.doctorName }}</view>
        <view class="muted">
          {{ selectedSlot.date }} {{ selectedSlot.period === 'AM' ? '上午' : '下午' }}
          {{ selectedSlot.startsAt.slice(11, 16) }}
        </view>
        <view class="label">就诊人</view>
        <view v-if="loading" class="muted">正在获取就诊人…</view>
        <view v-else-if="listError">
          <view class="error">{{ listError }}</view>
          <button class="secondary small retry" @tap="refresh">重新加载</button>
        </view>
        <view v-else-if="!patients.length">
          <view class="muted">请先添加就诊人，添加后将返回此排班。</view>
          <button class="secondary small retry" @tap="addForBooking">添加就诊人</button>
        </view>
        <picker v-else :value="Math.max(patientIndex, 0)" :range="patients" range-key="displayName"
                :disabled="submitting" @change="choosePatient">
          <view class="picker-value">{{ patients[patientIndex]?.displayName || '请选择就诊人' }} ⌄</view>
        </picker>
        <view v-if="joining" class="muted">
          候补按登记顺序递补，等待期间不占号。请留意站内信，获得预留后须在 15 分钟内、开诊前确认。
        </view>
        <view v-else-if="selectedSlot.confirmationRequired" class="muted">
          提交后请在 15 分钟内、开诊前确认预约。超时将释放号源。
        </view>
        <view v-if="bookingError" class="error" role="alert">{{ bookingError }}</view>
        <button v-if="patients.length" class="primary" :loading="submitting"
                :disabled="submitting || patientIndex < 0 || loading || !!listError" @tap="submitBooking">
          {{ bookingError ? '重试原请求' : joining ? '确认登记候补' : selectedSlot.confirmationRequired ? '提交占号' : '确认挂号' }}
        </button>
        <button class="secondary small retry" :disabled="submitting" @tap="showSlots()">返回选号</button>
      </view>
      <template v-if="section === 'patients'">
        <view v-if="!addingForBooking" class="card list-card">
          <view v-if="loading" class="muted">正在获取就诊人…</view>
          <view v-else-if="listError">
            <view class="error">{{ listError }}</view>
            <button class="secondary small retry" @tap="refresh">重新加载</button>
          </view>
          <template v-else>
            <view v-if="!patients.length" class="muted">暂无就诊人，可在下方添加。</view>
            <view v-for="patient in patients" :key="patient.id" class="patient">{{ patient.displayName }}</view>
          </template>
        </view>

        <view class="card">
          <form @submit="savePatient">
            <view class="heading">添加就诊人</view>
            <view class="label">就诊人昵称</view>
            <input v-model="displayName" class="nickname" placeholder="输入 1–30 个字符" :maxlength="-1" />
            <view v-if="error" class="error">{{ error }}</view>
            <button class="primary" form-type="submit" :loading="saving" :disabled="saving || loading || !!listError">
              添加
            </button>
            <button v-if="addingForBooking" class="secondary small retry" :disabled="saving" @tap="backToConfirmation">
              返回核对信息
            </button>
          </form>
        </view>
      </template>
    </view>
  </view>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { addPatient, bookAppointment, demoEnabled, joinWaitlist, listPatients, login } from '../../api'
import WaitlistList from './WaitlistList.vue'
import { newRequestId } from '../../requestId'
import AppointmentList from './AppointmentList.vue'
import NotificationList from './NotificationList.vue'
import SlotSearch from './SlotSearch.vue'

// 患者端页面管理登录态与选号、确认、档案、预约的切换。列表的查询逻辑由子组件维护。
const TOKEN_KEY = 'clinic-patient-token'
const PENDING_KEY = 'clinic-pending-appointment'
const token = ref('')
const section = ref('slots')
const patients = ref([])
const displayName = ref('')
const pendingLogin = ref('')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const listError = ref('')
const selectedSlot = ref(null)
const joining = computed(() => selectedSlot.value?.remaining === 0 && selectedSlot.value.confirmationRequired)
const patientId = ref(null)
const patientIndex = computed(() => patients.value.findIndex(patient => patient.id === patientId.value))
const addingForBooking = ref(false)
const submitting = ref(false)
const bookingError = ref('')
const bookingNotice = ref('')
const appointmentId = ref(0)
const resume = ref(0)
onShow(() => { resume.value++ })
const slotNotice = ref('')
// 同一排班和就诊人的未决提交共用一个请求键，换人或换排班会使用另一项。
const pendingBookings = new Map()
// 退出时递增版本号，让旧账号尚未返回的异步请求失效。
let sessionVersion = 0

onLoad(() => {
  token.value = uni.getStorageSync(TOKEN_KEY) || ''
  const id = uni.getStorageSync(PENDING_KEY)
  if (token.value && Number.isSafeInteger(id) && id > 0) showAppointments(id)
})

function rememberPending(id) {
  if (id) uni.setStorageSync(PENDING_KEY, id)
  else uni.removeStorageSync(PENDING_KEY)
}

watch(section, value => {
  if (value === 'confirm' || (value === 'patients' && !addingForBooking.value)) refresh()
})

function signOut(message = '') {
  sessionVersion++
  uni.removeStorageSync(TOKEN_KEY)
  rememberPending(null)
  token.value = ''
  section.value = 'slots'
  patients.value = []
  displayName.value = ''
  loading.value = false
  saving.value = false
  listError.value = ''
  error.value = message
  selectedSlot.value = null
  patientId.value = null
  addingForBooking.value = false
  submitting.value = false
  bookingError.value = ''
  bookingNotice.value = ''
  slotNotice.value = ''
  pendingBookings.clear()
}

function showAppointments(id = 0) {
  appointmentId.value = id
  bookingNotice.value = ''
  section.value = 'appointments'
}

function showSlots(message = '') {
  slotNotice.value = message
  bookingNotice.value = ''
  selectedSlot.value = null
  section.value = 'slots'
}

function selectSlot(slot) {
  selectedSlot.value = slot
  patientId.value = null
  bookingError.value = ''
  section.value = 'confirm'
}

function choosePatient(event) {
  patientId.value = patients.value[Number(event.detail.value)].id
  bookingError.value = ''
}

// 新增档案是确认挂号的中间步骤，保存后带着新档案回到当前排班。
function addForBooking() {
  addingForBooking.value = true
  error.value = ''
  section.value = 'patients'
}

function backToConfirmation() {
  addingForBooking.value = false
  error.value = ''
  section.value = 'confirm'
}

// 先保存本次请求键再发送。服务器可能在客户端拿到结果之前完成扣号。
async function submitBooking() {
  if (submitting.value || patientIndex.value < 0 || !selectedSlot.value) return
  const requestSession = sessionVersion
  const slotId = selectedSlot.value.id
  const chosenPatientId = patientId.value
  const key = (joining.value ? 'wait:' : 'book:') + slotId + ':' + chosenPatientId
  submitting.value = true
  bookingError.value = ''
  try {
    const requestId = pendingBookings.get(key) || await newRequestId()
    if (requestSession !== sessionVersion) return
    pendingBookings.set(key, requestId)
    const submit = joining.value ? joinWaitlist : bookAppointment
    const row = await submit(token.value, { requestId, patientId: chosenPatientId, slotId })
    if (requestSession !== sessionVersion) return
    pendingBookings.delete(key)
    if (joining.value) {
      selectedSlot.value = null
      section.value = 'waitlist'
      return
    }
    if (row.status === 'PENDING') rememberPending(row.id)
    showAppointments(row.status === 'BOOKED' ? 0 : row.id)
    bookingNotice.value = row.status === 'BOOKED' ? '挂号成功' : ''
    selectedSlot.value = null
  } catch (failure) {
    if (requestSession !== sessionVersion) return
    // 确定性失败或冲突会结束待重试状态。网络异常和 503 保留原请求键。
    if ([400, 403, 404, 409].includes(failure.status)) pendingBookings.delete(key)
    if (failure.status === 401) signOut(failure.message)
    else if (failure.status === 409) showSlots(failure.message)
    else bookingError.value = failure.message
  } finally {
    if (requestSession === sessionVersion) submitting.value = false
  }
}

// 真机用 uni.login 获取微信 code，本地演示用虚构账号，二者都换取项目自己的令牌。
async function signIn(demoAccount) {
  if (pendingLogin.value) return
  pendingLogin.value = demoAccount || 'wechat'
  error.value = ''
  try {
    let credentials
    if (demoAccount) {
      credentials = { demoAccount }
    } else {
      const result = await new Promise((resolve, reject) => {
        uni.login({
          provider: 'weixin',
          success: resolve,
          fail: () => reject(new Error('无法获取微信登录凭证，请重试'))
        })
      })
      if (!result.code) throw new Error('无法获取微信登录凭证，请重试')
      credentials = { code: result.code }
    }
    const session = await login(credentials)
    uni.setStorageSync(TOKEN_KEY, session.token)
    token.value = session.token
  } catch (failure) {
    error.value = failure.message
  } finally {
    pendingLogin.value = ''
  }
}

async function refresh() {
  if (!token.value || loading.value) return
  const requestSession = sessionVersion
  loading.value = true
  listError.value = ''
  try {
    const result = await listPatients(token.value)
    if (requestSession === sessionVersion) {
      patients.value = result
      if (section.value === 'confirm' && result.length === 1) patientId.value = result[0].id
    }
  } catch (failure) {
    if (requestSession !== sessionVersion) return
    if (failure.status === 401) signOut(failure.message)
    else listError.value = failure.message
  } finally {
    if (requestSession === sessionVersion) loading.value = false
  }
}

async function savePatient() {
  if (!token.value || loading.value || listError.value || saving.value) return
  const name = displayName.value.trim()
  error.value = ''
  if (!name || Array.from(name).length > 30) {
    error.value = '就诊人昵称长度须为 1–30 个字符'
    return
  }
  const requestSession = sessionVersion
  saving.value = true
  try {
    const patient = await addPatient(token.value, name)
    if (requestSession !== sessionVersion) return
    patients.value = [...patients.value, patient]
    displayName.value = ''
    if (addingForBooking.value) {
      patientId.value = patient.id
      backToConfirmation()
    }
  } catch (failure) {
    if (requestSession !== sessionVersion) return
    if (failure.status === 401) signOut(failure.message)
    else error.value = failure.message
  } finally {
    if (requestSession === sessionVersion) saving.value = false
  }
}
</script>

<style scoped>
.content { max-width: 620px; margin: 0 auto; padding: 44rpx 32rpx; }
.card {
  margin-bottom: 28rpx;
  padding: 32rpx;
  border: 1px solid #dce8e2;
  border-radius: 20rpx;
  background: #fff;
}
.title { font-size: 42rpx; font-weight: 700; }
.heading { margin-bottom: 22rpx; font-size: 33rpx; font-weight: 700; }
.toolbar { display: flex; justify-content: space-between; align-items: center; gap: 16rpx; margin-bottom: 28rpx; }
.label { margin: 24rpx 0 12rpx; color: #526962; font-size: 27rpx; }
button { margin: 0; border-radius: 12rpx; font-size: 29rpx; }
button::after { border: 0; }
.primary { color: #fff; background: #0e6a59; margin-top: 24rpx; }
.secondary { background: #edf5f0; color: #135b4e; }
.small { font-size: 25rpx; margin: 0; padding: 0 20rpx; }
.demo-actions { display: flex; gap: 16rpx; }
.demo-actions button { flex: 1; }
.section-tabs { display: flex; gap: 8rpx; margin-bottom: 28rpx; }
.section-tabs button { flex: 1 0 auto; padding: 0 6rpx; }
.tab-active { background: #0e6a59; color: #fff; }
.muted { color: #526962; }
.error { margin-top: 18rpx; color: #a32626; font-size: 27rpx; }
.success { color: #0e6a59; font-weight: 700; }
.summary { font-size: 30rpx; font-weight: 700; margin-bottom: 8rpx; }
.picker-value { padding: 18rpx; border: 1px solid #b8cbc2; border-radius: 10rpx; }
.retry { margin-top: 16rpx; }
.patient + .patient { border-top: 1px solid #dce8e2; margin-top: 18rpx; padding-top: 18rpx; }
.nickname { height: 78rpx; border: 1px solid #b8cbc2; border-radius: 10rpx; padding: 0 18rpx; }
</style>
