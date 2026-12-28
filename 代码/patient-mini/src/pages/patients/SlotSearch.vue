<template>
  <view>
    <view class="section-head">
      <view class="heading">查询排班</view>
      <button v-if="departments.length" class="refresh" :disabled="loading" @tap="loadSlots">
        <clinic-icon name="refresh" :size="16" />刷新排班
      </button>
    </view>
    <view v-if="departmentsLoading" class="card empty">正在加载科室…</view>
    <view v-else-if="departmentsError" class="card">
      <view class="error" role="alert">{{ departmentsError }}</view>
      <button class="secondary retry" @tap="loadDepartments">重新加载科室</button>
    </view>
    <view v-else-if="!departments.length" class="card empty">
      <view class="symbol"><clinic-icon name="doctor" :size="32" /></view>
      暂无科室。
      <button class="secondary small" @tap="loadDepartments">重新加载科室</button>
    </view>
    <template v-else>
      <view class="card search-card">
        <view class="filters">
          <view class="field">
            <view class="label">科室</view>
            <picker :value="departmentIndex" :range="departments" range-key="name" @change="changeDepartment">
              <view class="picker-value">
                <text>{{ departments[departmentIndex].name }}</text>
                <clinic-icon name="down" color="#647895" :size="16" />
              </view>
            </picker>
          </view>
          <view class="field">
            <view class="label">日期</view>
            <picker mode="date" :value="date" @change="changeDate">
              <view class="picker-value">
                <text>{{ date }}</text>
                <clinic-icon name="slots" :size="18" />
              </view>
            </picker>
          </view>
        </view>
        <view class="week">
          <button v-for="day in week" :key="day.date" class="day" :class="{ selected: date === day.date }"
                  :aria-label="day.date" :aria-selected="date === day.date" @tap="selectDay(day.date)">
            <text>{{ day.weekday }}</text>
            <text class="day-number">{{ day.shortDate }}</text>
          </button>
        </view>
      </view>
      <view class="result-head">
        <view class="subheading">门诊时段</view>
        <text v-if="!loading && !slotsError" class="muted">共 {{ slots.length }} 个时段</text>
      </view>
      <view v-if="loading" class="card empty">正在查询排班…</view>
      <view v-else-if="slotsError" class="card">
        <view class="error" role="alert">{{ slotsError }}</view>
        <button class="secondary retry" @tap="loadSlots">重新查询</button>
      </view>
      <template v-else>
        <view v-if="!slots.length" class="card empty">
          <view class="symbol"><clinic-icon name="slots" :size="32" /></view>
          该科室当天暂无可预约时段，可更换日期。
          <button class="secondary small" @tap="selectDay(offsetDay(date, 1))">查看下一天</button>
        </view>
        <view v-for="slot in slots" :key="slot.id" class="card slot-row">
          <view class="symbol"><clinic-icon name="doctor" :size="26" /></view>
          <view class="slot-meta">
            <view class="doctor">{{ slot.doctorName }}</view>
            <view class="muted">
              {{ slot.period === 'AM' ? '上午' : '下午' }}
              {{ slot.startsAt.slice(11, 16) }}–{{ slot.endsAt.slice(11, 16) }}
            </view>
          </view>
          <view class="slot-action">
            <text class="availability" :class="{ full: !slot.remaining }">余号 {{ slot.remaining }}</text>
            <button class="slot-button small" :class="slot.remaining ? 'primary' : 'secondary'"
                    :disabled="slot.remaining === 0 && !slot.confirmationRequired" @tap="emit('select', slot)">
              {{ slot.remaining ? '选择' : slot.confirmationRequired ? '登记候补' : '已约满' }}
            </button>
          </view>
        </view>
        <view v-if="visible && hasWaitlist" class="retry">
          <waitlist-list compact :token="token" :slots="slots" :resume="resume"
                         @expired="emit('expired', $event)" @open="emit('open', $event)" />
        </view>
      </template>
    </template>
  </view>
</template>

<script setup>
import ClinicIcon from './ClinicIcon.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { listDepartments, listPatientSlots } from '../../api'
import WaitlistList from './WaitlistList.vue'

// 筛选和展示由本组件处理，选择排班或登录失效时通知父页面。
const props = defineProps({ token: { type: String, required: true }, visible: Boolean, resume: Number })
const emit = defineEmits(['expired', 'select', 'open'])
// 将当前时间换算为上海当地日期，设备处于其他时区时也能得到正确的默认日期。
const hospitalDay = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
const today = ref(hospitalDay())
const date = ref(today.value)
watch(() => props.resume, () => { today.value = hospitalDay() })

// 快捷日期固定为医院今天起的七天，日期选择器仍可查看其他任意日期。
function offsetDay(value, offset) {
  return new Date(Date.parse(value + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10)
}
const week = computed(() => Array.from({ length: 7 }, (_, index) => {
  const day = offsetDay(today.value, index)
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay()
  return {
    date: day,
    weekday: ['今天', '明天'][index] || '周' + '日一二三四五六'[weekday],
    shortDate: Number(day.slice(5, 7)) + '/' + Number(day.slice(8))
  }
}))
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
  selectDay(event.detail.value)
}

function selectDay(day) {
  date.value = day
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
.search-card { padding: 18px 14px 14px; }
.filters { display: flex; gap: 12px; }
.field { flex: 1; min-width: 0; }
.field:last-child { flex-grow: 1.18; }
.label { margin: 0 0 6px; font-size: 13px; }
.picker-value { font-weight: 500; font-size: 14px; min-height: 44px; gap: 4px; padding: 0 10px; }
.picker-value text { text-overflow: ellipsis; white-space: nowrap; overflow: hidden; }
.week { display: flex; margin: 16px -4px 0; padding-top: 14px; border-top: 1px solid #edf1f7; gap: 2px; }
.day {
  flex: 1;
  flex-direction: column;
  gap: 4px;
  color: #647895;
  padding: 10px 0;
  font-weight: 400;
  font-size: 12px;
  line-height: 1.35;
}
.day-number { color: #14294b; font-size: 13px; font-weight: 600; }
.day.selected { background: #3064ed; box-shadow: 0 4px 9px rgba(48, 100, 237, .18); color: #fff; }
.selected .day-number { color: #fff; }
.result-head { display: flex; justify-content: space-between; align-items: center; margin: 24px 0 12px; }
.slot-row { display: flex; align-items: center; gap: 12px; padding: 16px; }
.slot-meta { flex: 1; min-width: 0; }
.doctor { font-size: 17px; font-weight: 600; margin-bottom: 3px; }
.slot-action { display: flex; flex-direction: column; align-items: center; gap: 5px; }
.availability { color: #087b67; font-size: 13px; font-weight: 600; }
.full { color: #9a5516; }
.slot-button { min-width: 78px; padding: 8px 12px; }
@media (min-width: 540px) {
  .search-card { padding: 22px; }
  .week { gap: 10px; }
  .day { gap: 6px; font-size: 14px; }
  .day-number { font-size: 16px; }
  .slot-row { padding: 20px 24px; gap: 18px; }
  .slot-action { flex-direction: row; gap: 18px; }
  .slot-button { min-width: 100px; }
}
@media (max-width: 359px) {
  .slot-row .symbol { display: none; }
  .picker-value { padding: 0 6px; font-size: 13px; }
  .day-number { font-size: 12px; }
}
@media (hover: hover) {
  .day:not(.selected):hover { background: #edf3ff; }
}
</style>
