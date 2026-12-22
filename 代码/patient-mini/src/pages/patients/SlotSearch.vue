<template>
  <view class="card">
    <view class="heading">查询排班</view>
    <view v-if="departmentsLoading" class="muted">正在加载科室…</view>
    <view v-else-if="departmentsError">
      <view class="error">{{ departmentsError }}</view>
      <button class="secondary retry" @tap="loadDepartments">重新加载科室</button>
    </view>
    <view v-else-if="!departments.length" class="muted">暂无科室。</view>
    <template v-else>
      <view class="filters">
        <view class="field">
          <view class="label">科室</view>
          <picker :value="departmentIndex" :range="departments" range-key="name" @change="changeDepartment">
            <view class="picker-value">{{ departments[departmentIndex].name }} <text aria-hidden="true">⌄</text></view>
          </picker>
        </view>
        <view class="field">
          <view class="label">日期</view>
          <picker mode="date" :value="date" @change="changeDate">
            <view class="picker-value">{{ date }} <text aria-hidden="true">⌄</text></view>
          </picker>
        </view>
      </view>
      <view v-if="loading" class="muted">正在查询排班…</view>
      <view v-else-if="slotsError">
        <view class="error">{{ slotsError }}</view>
        <button class="secondary retry" @tap="loadSlots">重新查询</button>
      </view>
      <template v-else>
        <view v-if="!slots.length" class="muted">该科室当天暂无可预约时段，可更换日期。</view>
        <view v-for="slot in slots" :key="slot.id" class="slot-row">
          <view>
            <view class="doctor">{{ slot.doctorName }}</view>
            <view class="muted">{{ slot.startsAt.slice(11, 16) }}–{{ slot.endsAt.slice(11, 16) }} · 余号 {{ slot.remaining }}</view>
          </view>
          <button class="slot-button secondary" :disabled="slot.remaining === 0 && !slot.confirmationRequired" @tap="emit('select', slot)">
            {{ slot.remaining ? '选择' : slot.confirmationRequired ? '登记候补' : '已约满' }}
          </button>
        </view>
        <button class="secondary retry" @tap="loadSlots">刷新排班</button>
        <view v-if="visible && hasWaitlist" class="retry">
          <waitlist-list compact :token="token" :slots="slots" :resume="resume"
                         @expired="emit('expired', $event)" @open="emit('open', $event)" />
        </view>
      </template>
    </template>
  </view>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { listDepartments, listPatientSlots } from '../../api'
import WaitlistList from './WaitlistList.vue'

// 筛选和展示由本组件处理，选择排班或登录失效时通知父页面。
const props = defineProps({ token: { type: String, required: true }, visible: Boolean, resume: Number })
const emit = defineEmits(['expired', 'select', 'open'])
// 将当前时间换算为上海当地日期，设备处于其他时区时也能得到正确的默认日期。
const date = ref(new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10))
const departments = ref([])
const departmentIndex = ref(0)
const slots = ref([])
const hasWaitlist = computed(() => slots.value.some(slot => !slot.remaining && slot.confirmationRequired))
const departmentsLoading = ref(true)
const departmentsError = ref('')
const loading = ref(false)
const slotsError = ref('')
// 递增请求序号，只有最新一次科室或日期查询能写回列表。
let slotRequest = 0
let active = true

onMounted(loadDepartments)
onUnmounted(() => { active = false })
// 从确认或预约返回选号时重新查询余号。
watch(() => props.visible, visible => {
  if (visible && departments.value.length) loadSlots()
})

async function loadDepartments() {
  departmentsLoading.value = true
  departmentsError.value = ''
  try {
    departments.value = await listDepartments(props.token)
    if (active && departments.value.length) loadSlots()
  } catch (failure) {
    if (!active) return
    if (failure.status === 401) emit('expired', failure.message)
    else departmentsError.value = failure.message
  } finally {
    departmentsLoading.value = false
  }
}

function changeDepartment(event) {
  departmentIndex.value = Number(event.detail.value)
  loadSlots()
}

function changeDate(event) {
  date.value = event.detail.value
  loadSlots()
}

async function loadSlots() {
  const request = ++slotRequest
  loading.value = true
  slotsError.value = ''
  try {
    const department = departments.value[departmentIndex.value]
    const result = await listPatientSlots(props.token, department.id, date.value)
    if (active && request === slotRequest) slots.value = result
  } catch (failure) {
    if (!active || request !== slotRequest) return
    if (failure.status === 401) emit('expired', failure.message)
    else slotsError.value = failure.message
  } finally {
    if (request === slotRequest) loading.value = false
  }
}
</script>

<style scoped>
.card { padding: 32rpx; border: 1px solid #dce8e2; border-radius: 20rpx; background: #fff; }
.heading { margin-bottom: 22rpx; font-size: 33rpx; font-weight: 700; }
.filters { display: flex; gap: 18rpx; margin-bottom: 26rpx; }
.field { flex: 1; min-width: 0; }
.label, .muted { color: #526962; font-size: 27rpx; }
.label { margin-bottom: 10rpx; }
.picker-value {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 76rpx;
  padding: 0 17rpx;
  border: 1px solid #b8cbc2;
  border-radius: 10rpx;
  font-size: 28rpx;
}
.slot-row { display: flex; justify-content: space-between; align-items: center; gap: 18rpx; padding: 20rpx 0; }
.slot-row + .slot-row { border-top: 1px solid #dce8e2; }
.doctor { font-weight: 700; margin-bottom: 8rpx; }
button { margin: 0; border-radius: 12rpx; padding: 0 20rpx; font-size: 25rpx; }
button::after { border: 0; }
.secondary { background: #edf5f0; color: #135b4e; }
.slot-button[disabled] { color: #526962; background: #ebefed; }
.retry { margin-top: 18rpx; }
.error { color: #a32626; font-size: 27rpx; }
</style>
