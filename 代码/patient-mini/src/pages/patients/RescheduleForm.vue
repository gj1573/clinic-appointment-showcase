<template>
  <view v-if="!opened">
    <button class="secondary retry" @tap="load">改签预约</button>
  </view>
  <view v-else class="move-panel">
    <view class="subheading">选择{{ row.doctorName }}的其他时段</view>
    <view v-if="loading" class="muted">正在查询可用号源…</view>
    <view v-else-if="problem || !options.length">
      <view :class="problem ? 'error' : 'muted'">{{ problem || '暂无可改签排班' }}</view>
      <button class="secondary retry" @tap="load">重新查号</button>
    </view>
    <template v-else-if="choice">
      <view>就诊人 {{ row.patientName }} · {{ row.doctorName }}</view>
      <view>原时段　{{ when(row) }}</view>
      <view class="new-time">新时段　{{ when(choice) }} · 余 {{ choice.remaining }}</view>
      <view class="muted">确认后新预约直接生效，原号将释放给候补或其他患者。</view>
      <button class="primary retry" :loading="busy" :disabled="busy" @tap="confirm">确认改签</button>
      <button class="secondary retry" :disabled="busy" @tap="choice = null">重新选择</button>
    </template>
    <template v-else>
      <button v-for="item in options" :key="item.slotId" class="move-option" @tap="choice = item">
        <text>{{ when(item) }}</text>
        <text>排班 {{ item.slotId }} · 余 {{ item.remaining }}</text>
      </button>
    </template>
    <button :disabled="busy" class="outline retry" @tap="close">放弃改签</button>
  </view>
</template>

<script setup>
import { ref, onUnmounted } from 'vue'
import { moveOptions } from '../../api'
import { newRequestId } from '../../requestId'
import { saveMove } from '../../rescheduleRecovery'
const props = defineProps({ token: String, row: Object, owner: Number })
const emit = defineEmits(['submit', 'expired'])
const loading = ref(false), busy = ref(false), opened = ref(false)
const options = ref([]), problem = ref(''), choice = ref(null)
const when = item => item.date + (item.period === 'AM' ? ' 上午' : ' 下午')
let generation = 0
onUnmounted(() => ++generation)
function close() {
  generation++
  opened.value = false
  choice.value = null
}
async function load() {
  const id = ++generation
  opened.value = loading.value = true
  problem.value = ''
  choice.value = null
  try {
    const rows = await moveOptions(props.token, props.row.id)
    if (id === generation) options.value = rows
  } catch (e) {
    if (id !== generation) return
    if (e.status === 401) emit('expired')
    else problem.value = e.message
  } finally {
    if (id === generation) loading.value = false
  }
}
async function confirm() {
  if (!choice.value || busy.value) return
  busy.value = true
  const id = generation
  try {
    const input = { sourceAppointmentId: props.row.id, targetSlotId: choice.value.slotId, requestId: await newRequestId() }
    if (id !== generation) return
    saveMove(props.owner, input)
    emit('submit', input)
  } catch (e) {
    if (id !== generation) return
    if (e.status === 401) emit('expired')
    else problem.value = e.message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.move-panel { margin-top: 16px; padding: 15px; border-radius: 14px; background: #f0f6ff; line-height: 1.8; }
.move-option { background: white; color: #174598; display: flex; flex-wrap: wrap; justify-content: space-between; padding: 12px; margin-top: 8px; font-size: 14px; }
.new-time { color: #174598; font-weight: 600; }
</style>
