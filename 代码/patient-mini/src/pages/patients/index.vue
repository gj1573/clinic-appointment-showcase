<template>
  <view v-if="!token" class="welcome">
    <view class="login-layout">
      <view class="cover">
        <image class="hospital" src="/static/hospital.jpg" mode="aspectFill" aria-hidden="true" />
      </view>
      <view class="login-panel">
        <view class="brand"><image src="/static/brand.png" class="brand-icon" />门诊预约</view>
        <view class="title">患者登录</view>
        <view class="intro">登录后可预约挂号、到院签到，查看候诊进度。</view>
        <!-- #ifdef MP-WEIXIN -->
        <button class="primary wechat" :loading="pendingLogin === 'wechat'" :disabled="!!pendingLogin" @tap="signIn()">
          微信登录
        </button>
        <!-- #endif -->
        <view v-if="demoEnabled" class="demo-actions">
          <view class="demo-label">选择演示账号</view>
          <button class="account" :loading="pendingLogin === 'demo-a'" :disabled="!!pendingLogin" @tap="signIn('demo-a')">
            <image class="avatar" src="/static/profile-a.svg" aria-hidden="true" />
            患者 A
            <view class="next"><clinic-icon name="right" :size="18" /></view>
          </button>
          <button class="account alternate" :loading="pendingLogin === 'demo-b'" :disabled="!!pendingLogin" @tap="signIn('demo-b')">
            <image class="avatar" src="/static/profile-b.svg" aria-hidden="true" />
            患者 B
            <view class="next"><clinic-icon name="right" :size="18" color="#0c9484" /></view>
          </button>
          <view class="privacy">
            <clinic-icon name="shield" color="#758ba8" :size="16" />
            演示账号仅供体验，请勿填写真实个人信息
          </view>
        </view>
        <!-- #ifdef H5 -->
        <view v-else class="wechat-guide">
          <clinic-icon name="shield" :size="24" />
          请在微信小程序中登录。
        </view>
        <!-- #endif -->
        <view v-if="error" class="error" role="alert">{{ error }}</view>
      </view>
    </view>
  </view>
  <view v-else>
    <view class="site-header">
      <view class="toolbar">
        <view class="brand"><image src="/static/brand.png" class="brand-icon" />门诊预约</view>
        <view v-if="section !== 'confirm' && !addingForBooking" class="section-tabs">
          <button v-for="tab in tabs" :key="tab.id" class="nav-item" hover-class="none" :class="{ 'tab-active': section === tab.id }"
                  :aria-selected="section === tab.id" @tap="switchTab(tab.id)">
            <clinic-icon :name="tab.id" :size="21" :color="section === tab.id ? '#3064ed' : '#647895'" />
            {{ tab.title }}
          </button>
        </view>
        <button class="logout" :disabled="submitting" @tap="signOut()">
          <clinic-icon name="logout" color="#647895" :size="17" />退出登录
        </button>
      </view>
    </view>
    <view class="content">
      <view v-if="section === 'patients'" class="profiles">
        <view class="section-head"><view class="heading">{{ addingForBooking ? '添加就诊人' : '我的就诊人' }}</view></view>
        <view v-if="!addingForBooking" class="card list-card">
          <view v-if="loading" class="muted">正在获取就诊人…</view>
          <view v-else-if="listError">
            <view class="error">{{ listError }}</view>
            <button class="secondary small retry" @tap="refresh">重新加载</button>
          </view>
          <template v-else>
            <view v-if="!patients.length" class="empty">
              <view class="symbol"><clinic-icon name="patients" :size="32" /></view>
              暂无就诊人，可在下方添加。
            </view>
            <view v-for="patient in patients" :key="patient.id" class="patient">
              <view class="symbol"><clinic-icon name="patients" :size="22" /></view>
              <text>{{ patient.displayName }}</text>
            </view>
          </template>
        </view>

        <view class="card">
          <form @submit="savePatient">
            <view v-if="!addingForBooking" class="subheading">添加就诊人</view>
            <view class="label">就诊人昵称</view>
            <input v-model="displayName" class="nickname" placeholder="输入 1–30 个字符" :maxlength="-1" />
            <view v-if="error" class="error" role="alert">{{ error }}</view>
            <button class="primary retry" form-type="submit" :loading="saving" :disabled="saving || loading || !!listError">
              <clinic-icon v-if="!saving" name="plus" :size="17" color="#fff" />添加
            </button>
            <button v-if="addingForBooking" class="outline retry" :disabled="saving" @tap="backToConfirmation">
              返回核对信息
            </button>
          </form>
        </view>
      </view>
      <view v-show="section === 'slots'">
        <view v-if="slotNotice" class="error" role="alert">{{ slotNotice }}</view>
        <slot-search :token="token" :visible="section === 'slots'" :resume="resume" @expired="signOut" @select="selectSlot" @open="showAppointments" />
      </view>
      <waitlist-list v-if="section === 'waitlist'" :token="token" :resume="resume" @expired="signOut" @open="showAppointments" />
      <notification-list v-if="section === 'inbox'" :token="token" @expired="signOut" @open="showAppointments" />
      <template v-if="section === 'appointments'">
        <view v-if="bookingNotice" class="notice" role="status">{{ bookingNotice }}</view>
        <appointment-list :owner="owner" :key="sessionVersion + ':' + appointmentId" :initial-id="appointmentId" :token="token" :resume="resume" :visible="visible"
                          @pending-detail="rememberPending"
                          @expired="signOut" @reselect="showSlots()" @cancel-start="bookingNotice = ''" />
      </template>
      <view v-if="section === 'confirm'" class="confirmation">
        <view class="section-head">
          <view class="heading">{{ joining ? '核对候补信息' : selectedSlot.confirmationRequired ? '核对占号信息' : '确认挂号' }}</view>
        </view>
        <view class="card">
          <view class="visit">
            <view class="symbol"><clinic-icon name="doctor" :size="26" /></view>
            <view>
              <view class="subheading">{{ selectedSlot.departmentName }} · {{ selectedSlot.doctorName }}</view>
              <view class="muted">
                {{ selectedSlot.date }} {{ selectedSlot.period === 'AM' ? '上午' : '下午' }}
                {{ selectedSlot.startsAt.slice(11, 16) }}–{{ selectedSlot.endsAt.slice(11, 16) }}
              </view>
            </view>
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
            <view class="picker-value">
              <text>{{ patients[patientIndex]?.displayName || '请选择就诊人' }}</text>
              <clinic-icon name="down" :size="16" color="#647895" />
            </view>
          </picker>
          <view v-if="joining" class="deadline">
            候补按登记顺序递补，等待期间不占号。请留意站内信，获得预留后须在 15 分钟内、开诊前确认。
          </view>
          <view v-else-if="selectedSlot.confirmationRequired" class="deadline">
            提交后请在 15 分钟内、开诊前确认预约。超时将释放号源。
          </view>
          <view v-if="bookingError" class="error" role="alert">{{ bookingError }}</view>
          <button v-if="patients.length" class="primary retry" :loading="submitting"
                  :disabled="submitting || patientIndex < 0 || loading || !!listError" @tap="submitBooking">
            {{ bookingError ? '重试原请求' : joining ? '确认登记候补' : selectedSlot.confirmationRequired ? '提交占号' : '确认挂号' }}
          </button>
          <button class="outline retry" :disabled="submitting" @tap="showSlots()">返回选号</button>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup>
import ClinicIcon from './ClinicIcon.vue'
import { computed, ref, watch } from 'vue'
import { onLoad, onShow, onHide } from '@dcloudio/uni-app'
import { addPatient, bookAppointment, demoEnabled, joinWaitlist, listPatients, login } from '../../api'
import WaitlistList from './WaitlistList.vue'
import { newRequestId } from '../../requestId'
import AppointmentList from './AppointmentList.vue'
import { needsLogin, pendingMoves } from '../../rescheduleRecovery'
import { onUnmounted } from 'vue'
import NotificationList from './NotificationList.vue'
import SlotSearch from './SlotSearch.vue'

// 患者端页面管理登录态与选号、确认、档案、预约的切换。列表的查询逻辑由子组件维护。
const TOKEN_KEY = 'clinic-patient-token'
const ACCOUNT_KEY = 'clinic-patient-account'
const owner = ref(null)
const PENDING_KEY = 'clinic-pending-appointment'
const token = ref('')
const tabs = [
  { id: 'slots', title: '排班查询' },
  { id: 'appointments', title: '我的预约' },
  { id: 'waitlist', title: '我的候补' },
  { id: 'inbox', title: '站内信' },
  { id: 'patients', title: '我的就诊人' }
]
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
const visible = ref(true)
onHide(() => { visible.value = false })
onShow(() => { visible.value = true; resume.value++ })
const slotNotice = ref('')
// 同一排班和就诊人的未决提交共用一个请求键，换人或换排班会使用另一项。
const pendingBookings = new Map()
// 退出时递增版本号，让旧账号尚未返回的异步请求失效。
let sessionVersion = 0

onLoad(() => {
  if (needsLogin()) {
    error.value = '请重新登录，核实未完成的改签'
    return
  }
  token.value = uni.getStorageSync(TOKEN_KEY) || ''
  owner.value = token.value ? uni.getStorageSync(ACCOUNT_KEY) || null : null
  const id = uni.getStorageSync(PENDING_KEY)
  if (token.value && Number.isSafeInteger(id) && id > 0) showAppointments(id)
})

function rememberPending(id) {
  if (id) uni.setStorageSync(PENDING_KEY, id)
  else uni.removeStorageSync(PENDING_KEY)
}

function switchTab(id) {
  if (id === 'slots') showSlots()
  else if (id === 'appointments') showAppointments()
  else section.value = id
}

watch(section, value => {
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  if (value === 'confirm' || (value === 'patients' && !addingForBooking.value)) refresh()
})

// #ifdef H5
function sessionChanged(event) {
  if (token.value && (!event.key || event.key === TOKEN_KEY) && uni.getStorageSync(TOKEN_KEY) !== token.value)
    signOut('其他窗口已切换登录，请重新登录', true)
}
window.addEventListener('storage', sessionChanged)
onUnmounted(() => window.removeEventListener('storage', sessionChanged))
// #endif

function signOut(message = '', remote = false) {
  sessionVersion++
  owner.value = null
  if (!remote) {
    uni.removeStorageSync(TOKEN_KEY)
    uni.removeStorageSync(ACCOUNT_KEY)
    rememberPending(null)
  }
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
    owner.value = session.userId
    uni.setStorageSync(ACCOUNT_KEY, owner.value)
    token.value = session.token
    if (pendingMoves(owner.value).length) showAppointments()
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
.welcome {
  min-height: 100vh;
  background: #fff;
}
.cover { position: relative; height: 64vw; max-height: 340px; }
.hospital { position: absolute; inset: 0; width: 100%; height: 100%; }
.login-panel {
  position: relative;
  padding: 26px 26px calc(32px + env(safe-area-inset-bottom));
  margin: -20px auto 0;
  border-radius: 24px 24px 0 0;
  background: #fff;
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: .5px;
}
.brand-icon { width: 32px; height: 32px; }
.title { margin: 24px 0 6px; font-size: 27px; font-weight: 700; line-height: 1.4; }
.intro { color: #637692; font-size: 14px; }
.demo-actions, .wechat, .wechat-guide { margin-top: 26px; }
.wechat { min-height: 48px; }
.wechat-guide { display: flex; gap: 10px; padding: 18px; border-radius: 14px; background: #edf3ff; color: #2253d2; }
.demo-label { display: flex; align-items: center; gap: 14px; font-size: 13px; color: #637692; }
.demo-label::after { content: ""; flex: 1; height: 1px; background: #e7edf5; }
.account {
  margin-top: 12px;
  gap: 14px;
  padding: 13px 16px;
  border: 1px solid #dce8ff;
  border-radius: 15px;
  color: #14294b;
  font-size: 17px;
  background: #f3f7ff;
}
.alternate { background: #f2fbfa; border-color: #d0eeeb; }
.next { margin-left: auto; }
.avatar { width: 44px; height: 44px; }
.privacy { display: flex; gap: 6px; align-items: center; margin-top: 23px; font-size: 12px; color: #647895; }
.site-header { background: #fff; border-bottom: 1px solid #e5ebf4; }
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 64px;
  max-width: 1100px;
  margin: auto;
  padding: 0 18px;
}
.logout { color: #647895; padding: 0; font-weight: 400; font-size: 13px; }
.content {
  max-width: 820px;
  margin: 0 auto;
  padding: 22px 16px calc(98px + env(safe-area-inset-bottom));
}
.section-tabs {
  display: flex;
  justify-content: space-around;
  align-items: center;
  position: fixed;
  z-index: 5;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 5px 4px calc(5px + env(safe-area-inset-bottom));
  border-top: 1px solid #e6ebf4;
  box-shadow: 0 -4px 18px rgba(38, 75, 138, .035);
  background: #fff;
}
.nav-item {
  flex: 1;
  flex-direction: column;
  padding: 6px 0;
  gap: 4px;
  font-weight: 400;
  font-size: 12px;
  color: #647895;
}
.tab-active { color: #3064ed; font-weight: 600; }
.visit, .patient { display: flex; align-items: center; gap: 12px; }
.visit { padding-bottom: 18px; border-bottom: 1px solid #e6ebf4; }
.visit .muted { margin-top: 3px; }
.list-card .empty { padding: 14px 0; }
.patient { font-size: 16px; font-weight: 600; }
.patient + .patient { border-top: 1px solid #e5ebf4; margin-top: 12px; padding-top: 12px; }
.profiles, .confirmation { max-width: 560px; margin: auto; }
.nickname { font-size: 16px; }
@media (min-width: 600px) {
  .welcome {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    padding: 36px;
    background: radial-gradient(ellipse at 10% 0, #deebff, transparent 65%), #f2f7ff;
  }
  .login-layout {
    width: 100%;
    max-width: 470px;
    overflow: hidden;
    border-radius: 26px;
    background: #fff;
    box-shadow: 0 24px 74px rgba(28, 68, 145, .12);
  }
  .login-panel { padding: 32px 42px 40px; }
  .cover { height: 250px; }
}
@media (min-width: 900px) {
  .login-layout { display: flex; align-items: stretch; max-width: 1020px; min-height: 540px; }
  .cover { height: auto; max-height: none; flex: 1; }
  .login-panel {
    display: flex;
    flex-direction: column;
    justify-content: center;
    width: 45%;
    min-width: 408px;
    box-sizing: border-box;
    margin: 0;
    padding: 52px;
  }
  .title { font-size: 31px; margin: 38px 0 8px; }
  .demo-actions { margin-top: 32px; }
  .privacy { margin-top: 28px; }
  .content { padding: 40px 24px 80px; }
  .section-tabs {
    position: static;
    gap: 6px;
    padding: 0;
    box-shadow: none;
    border: none;
  }
  .toolbar { min-height: 72px; }
  .nav-item { flex: auto; flex-direction: row; gap: 7px; padding: 8px 13px; font-size: 14px; }
  .tab-active { background: #edf3ff; }
}
@media (max-width: 359px) {
  .login-panel { padding: 20px; }
  .nav-item { font-size: 11px; }
  .content { padding-left: 12px; padding-right: 12px; }
}
@media (hover: hover) {
  .account:hover { border-color: #8faeff; background: #eaf1ff; }
  .alternate:hover { border-color: #74cfbe; background: #e4f9f4; }
  .nav-item:hover, .logout:hover { color: #3064ed; }
}
</style>
