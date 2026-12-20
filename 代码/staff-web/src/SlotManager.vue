<template>
  <div class="slot-manager">
    <section class="status-panel" aria-labelledby="publish-title">
      <h2 id="publish-title">发布排班</h2>
      <div v-if="doctorsLoading" class="feedback" role="status">正在加载医生…</div>
      <div v-else-if="doctorsError" class="feedback">
        <div class="error" role="alert">{{ doctorsError }}</div>
        <el-button size="small" @click="loadDoctors">重新加载医生</el-button>
      </div>
      <div v-else-if="!doctors.length" class="feedback">暂无可排班的医生。</div>
      <form class="publish-form" @submit.prevent="publish">
        <label>
          医生
          <select v-model="form.doctorId" required :disabled="publishing || doctorsLoading || !doctors.length">
            <option disabled value="">选择医生</option>
            <option v-for="doctor in doctors" :key="doctor.id" :value="doctor.id">
              {{ doctor.name }}（{{ doctor.departmentName }}）
            </option>
          </select>
        </label>
        <label>
          排班日期
          <input v-model="form.date" type="date" required :disabled="publishing" />
        </label>
        <label>
          时段
          <select v-model="form.period" :disabled="publishing">
            <option value="AM">上午 09:00</option>
            <option value="PM">下午 14:00</option>
          </select>
        </label>
        <label>
          容量
          <input v-model.number="form.capacity" type="number" min="1" max="2147483647" step="1"
                 required :disabled="publishing" />
        </label>
        <el-button type="primary" native-type="submit" :loading="publishing" :disabled="!doctors.length">
          发布排班
        </el-button>
      </form>
      <div v-if="publishError" class="error feedback" role="alert">{{ publishError }}</div>
      <div v-if="publishMessage" class="feedback" role="status">{{ publishMessage }}</div>
    </section>

    <section class="status-panel" aria-labelledby="schedule-title">
      <div class="list-header">
        <h2 id="schedule-title">已发布排班</h2>
        <label>
          查看日期
          <input v-model="viewDate" type="date" @change="loadSlots" />
        </label>
        <el-button size="small" :disabled="!viewDate || slotsLoading" @click="loadSlots">刷新排班</el-button>
      </div>
      <div v-if="!viewDate" class="feedback">请选择查看日期。</div>
      <div v-else-if="slotsLoading" class="feedback" role="status">正在查询排班…</div>
      <div v-else-if="slotsError" class="feedback">
        <div class="error" role="alert">{{ slotsError }}</div>
        <el-button size="small" @click="loadSlots">重新查询</el-button>
      </div>
      <div v-else-if="!slots.length" class="feedback">当天尚未发布排班。</div>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th>医生</th><th>科室</th><th>就诊时段</th><th>容量</th><th>余号</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="slot in slots" :key="slot.id">
              <td>{{ slot.doctorName }}</td>
              <td>{{ slot.departmentName }}</td>
              <td>{{ slot.startsAt.slice(11, 16) }}–{{ slot.endsAt.slice(11, 16) }} · 排班 {{ slot.id }}</td>
              <td>{{ slot.capacity }}</td>
              <td>{{ slot.remaining }}</td>
              <td>
                <strong v-if="slot.status === 'SUSPENDED'" class="error">已停诊</strong>
                <span v-else-if="hasEnded(slot)">已收诊</span>
                <span v-else-if="hasStarted(slot)">已开始</span>
                <span v-else-if="slot.remaining === 0">已约满</span>
                <span v-else>可预约</span>
              </td>
              <td>
                <el-button size="small" @click="selected = slot">排班详情</el-button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <suspension-panel v-if="selected" :key="selected.id" :slot="selected" :token="token"
                        @expired="$emit('expired', $event)" @suspended="markSuspended" @close="selected = null" />
    </section>
  </div>
</template>

<script>
import { listAdminSlots, listDoctors, publishSlot } from './api'
import { hospitalDate } from './hospitalDate'
import SuspensionPanel from './SuspensionPanel.vue'

// 管理员发布排班并按日查看余号。发布表单日期和列表筛选日期各自维护。
export default {
  components: { SuspensionPanel },
  props: { token: { type: String, required: true } },
  data() {
    const today = hospitalDate()
    return {
      form: { doctorId: '', date: today, period: 'AM', capacity: 2 },
      viewDate: today,
      doctors: [],
      slots: [],
      selected: null,
      doctorsLoading: true,
      slotsLoading: true,
      publishing: false,
      doctorsError: '',
      slotsError: '',
      publishError: '',
      publishMessage: '',
      slotRequest: 0,
      now: Date.now()
    }
  },
  mounted() {
    this.loadDoctors()
    this.loadSlots()
    // 每秒更新展示用时钟。开诊判断是否允许发布由后端负责。
    this.clockTimer = setInterval(() => { this.now = Date.now() }, 1000)
  },
  beforeDestroy() {
    clearInterval(this.clockTimer)
  },
  methods: {
    markSuspended(id) {
      const slot = this.slots.find(item => item.id === id)
      if (slot) {
        slot.status = 'SUSPENDED'
        slot.remaining = slot.capacity
      }
    },
    async loadDoctors() {
      this.doctorsLoading = true
      this.doctorsError = ''
      try {
        this.doctors = await listDoctors(this.token)
      } catch (failure) {
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.doctorsError = failure.message
      } finally {
        this.doctorsLoading = false
      }
    },
    async loadSlots() {
      // 保留当前日期最后发出的一次查询结果。
      const request = ++this.slotRequest
      this.slotsLoading = !!this.viewDate
      this.slotsError = ''
      this.slots = []
      this.selected = null
      if (!this.viewDate) return
      try {
        const slots = await listAdminSlots(this.token, this.viewDate)
        if (request === this.slotRequest) this.slots = slots
      } catch (failure) {
        if (request !== this.slotRequest) return
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.slotsError = failure.message
      } finally {
        if (request === this.slotRequest) this.slotsLoading = false
      }
    },
    async publish() {
      if (this.publishing || !this.form.doctorId) return
      this.publishing = true
      this.publishError = ''
      this.publishMessage = ''
      try {
        const slot = await publishSlot(this.token, this.form)
        this.publishMessage = '排班已发布'
        this.viewDate = slot.date
        await this.loadSlots()
      } catch (failure) {
        if (failure.status === 401) {
          this.$emit('expired', failure.message)
        } else {
          this.publishError = failure.message
          // 没有收到业务状态时可能是响应超时。刷新发布日期的列表确认排班是否已写入。
          if (failure.status === undefined) {
            this.viewDate = this.form.date
            await this.loadSlots()
          }
        }
      } finally {
        this.publishing = false
      }
    },
    hasEnded(slot) {
      return Date.parse(slot.endsAt) <= this.now
    },
    hasStarted(slot) {
      return Date.parse(slot.startsAt) <= this.now
    }
  }
}
</script>

<style scoped>
.slot-manager { display: grid; gap: 20px; }
.publish-form { display: grid; grid-template-columns: 1.4fr 1fr 1fr .7fr auto; gap: 12px; align-items: end; }
label { display: grid; gap: 6px; color: #36544b; }
input, select {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 9px;
  border: 1px solid #b8cbc2;
  border-radius: 4px;
  background: #fff;
  color: #163632;
  font: inherit;
}
.list-header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.list-header h2 { margin-right: auto; }
.feedback, .table-wrap { margin-top: 14px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; white-space: nowrap; text-align: left; }
th, td { padding: 12px 14px; border-bottom: 1px solid #dce8e2; }
th { background: #edf5f0; }
td span + span { margin-left: 8px; }
@media (max-width: 720px) {
  .publish-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
