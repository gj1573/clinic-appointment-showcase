<template>
  <div class="panel-stack">
    <day-toolbar v-model="viewDate" title="排班管理" refresh-label="刷新排班"
                 :loading="slotsLoading" @refresh="loadSlots" />
    <daily-metrics :items="metrics" />

    <section class="status-panel" aria-labelledby="publish-title">
      <h2 class="section-heading" id="publish-title"><clinic-icon name="calendar" />发布排班</h2>
      <div v-if="doctorsLoading" class="feedback" role="status">正在加载医生…</div>
      <div v-else-if="doctorsError" class="feedback error" role="alert">
        {{ doctorsError }}
        <el-button size="small" @click="loadDoctors">重新加载医生</el-button>
      </div>
      <div v-else-if="!doctors.length" class="feedback">暂无可排班的医生。</div>
      <form class="publish-form" @submit.prevent="publish">
        <label>出诊医生
          <select v-model="form.doctorId" required :disabled="publishing || doctorsLoading || !doctors.length">
            <option disabled value="">选择医生</option>
            <option v-for="doctor in doctors" :key="doctor.id" :value="doctor.id">
              {{ doctor.name }}（{{ doctor.departmentName }}）
            </option>
          </select>
        </label>
        <label>排班日期
          <input v-model="form.date" type="date" required :disabled="publishing" />
        </label>
        <label>出诊时段
          <select v-model="form.period" :disabled="publishing">
            <option value="AM">上午 09:00</option>
            <option value="PM">下午 14:00</option>
          </select>
        </label>
        <label>号源容量
          <input v-model.number="form.capacity" type="number" min="1" max="2147483647" step="1"
                 required :disabled="publishing" />
        </label>
        <el-button type="primary" native-type="submit" :loading="publishing" :disabled="!doctors.length">
          <clinic-icon v-if="!publishing" name="add" />发布排班
        </el-button>
      </form>
      <div v-if="publishError" class="error feedback" role="alert">{{ publishError }}</div>
      <div v-if="publishMessage" class="feedback success" role="status">{{ publishMessage }}</div>
    </section>

    <section class="status-panel" aria-labelledby="schedule-title">
      <div class="title-row">
        <h2 class="section-heading" id="schedule-title"><clinic-icon name="file" />已发布排班</h2>
        <div class="filters" v-if="slots.length">
          <label class="search"><clinic-icon name="search" />
            <input type="search" v-model.trim="keyword" placeholder="搜索医生或科室" aria-label="搜索医生或科室">
          </label>
          <div class="segments" role="group" aria-label="按时段筛选">
            <button v-for="option in periods" :key="option.value" :aria-pressed="period === option.value"
                    @click="period = option.value">{{ option.label }}</button>
          </div>
        </div>
      </div>
      <div v-if="!viewDate" class="feedback">请选择查看日期。</div>
      <div v-else-if="slotsLoading" class="empty" role="status">正在查询排班…</div>
      <div v-else-if="slotsError" class="feedback error" role="alert">
        {{ slotsError }}
        <el-button size="small" @click="loadSlots">重新查询</el-button>
      </div>
      <div v-else-if="!slots.length" class="empty"><clinic-icon name="calendar" />当天尚未发布排班。</div>
      <div v-else-if="!filtered.length" class="empty">
        未找到符合条件的排班
        <button class="text-button" @click="clearFilters">清除筛选</button>
      </div>
      <div v-else class="table-wrap">
        <table aria-labelledby="schedule-title">
          <thead><tr><th>医生</th><th>科室</th><th>就诊时段</th><th>容量</th><th>余号</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="slot in filtered" :key="slot.id">
              <td><div class="person">
                <span class="avatar" aria-hidden="true">{{ slot.doctorName.slice(0, 1) }}</span>{{ slot.doctorName }}
              </div></td>
              <td>{{ slot.departmentName }}</td>
              <td>
                {{ slot.period === 'AM' ? '上午' : '下午' }} {{ slot.startsAt.slice(11, 16) }}–{{ slot.endsAt.slice(11, 16) }}
                <div class="muted">排班 {{ slot.id }}</div>
              </td>
              <td>{{ slot.capacity }}</td>
              <td>
                <div class="remaining"><strong>{{ slot.remaining }}</strong>
                  <span class="track" aria-hidden="true">
                    <span :style="{ width: (slot.remaining / slot.capacity * 100) + '%' }"
                          :class="{ inactive: slot.status === 'SUSPENDED' || hasStarted(slot) }"></span>
                  </span>
                </div>
              </td>
              <td>
                <span v-if="slot.status === 'SUSPENDED'" class="badge red">已停诊</span>
                <span v-else-if="hasEnded(slot)" class="badge">已收诊</span>
                <span v-else-if="hasStarted(slot)" class="badge blue">已开始</span>
                <span v-else-if="slot.remaining === 0" class="badge orange">已约满</span>
                <span v-else class="badge green">可预约</span>
              </td>
              <td>
                <button class="text-button" aria-haspopup="dialog" @click="selected = slot">
                  排班详情<clinic-icon name="right" />
                </button>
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
import DayToolbar from './DayToolbar.vue'
import DailyMetrics from './DailyMetrics.vue'
import SuspensionPanel from './SuspensionPanel.vue'

// 管理员发布排班并按日查看余号。发布表单日期和列表筛选日期各自维护。
export default {
  components: { SuspensionPanel, DayToolbar, DailyMetrics },
  props: { token: { type: String, required: true } },
  data() {
    const today = hospitalDate()
    return {
      form: { doctorId: '', date: today, period: 'AM', capacity: 2 },
      viewDate: today,
      keyword: '',
      period: '',
      periods: [{ value: '', label: '全部' }, { value: 'AM', label: '上午' }, { value: 'PM', label: '下午' }],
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
  computed: {
    filtered() {
      return this.slots.filter(slot =>
        (!this.period || this.period === slot.period) &&
        (slot.doctorName.includes(this.keyword) || slot.departmentName.includes(this.keyword)))
    },
    metrics() {
      const ready = this.viewDate && !this.slotsLoading && !this.slotsError
      const active = this.slots.filter(row => row.status === 'OPEN')
      const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0)
      const upcoming = active.filter(row => !this.hasStarted(row))
      return [
        { label: '已发布排班', icon: 'calendar', unit: '场', count: this.slots.length },
        { label: '出诊医生', icon: 'people', color: 'purple', unit: '位', count: new Set(active.map(row => row.doctorId)).size },
        { label: '总号源', icon: 'ticket', color: 'orange', unit: '个', count: sum(active, 'capacity') },
        { label: '可预约余号', icon: 'done', color: 'teal', unit: '个', count: sum(upcoming, 'remaining') }
      ].map(metric => ready ? metric : { ...metric, count: null })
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
    clearFilters() {
      this.keyword = this.period = ''
    },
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
        this.clearFilters()
        this.publishMessage = slot.date + ' ' + slot.doctorName + ' 的排班已发布'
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
.publish-form {
  margin-top: 16px;
  display: grid;
  grid-template-columns: 1.45fr 1fr 1fr .7fr auto;
  gap: 18px;
  align-items: end;
}
.publish-form label { display: grid; gap: 8px; min-width: 0; color: #465d7d; }
.publish-form select:invalid { color: #74849d; }
.filters, .segments, .remaining { display: flex; align-items: center; }
.filters { gap: 12px; }
.search { position: relative; }
.search .icon { position: absolute; left: 11px; top: 9px; color: #7a90b3; pointer-events: none; }
.filters .search input { padding-left: 36px; height: 36px; max-width: 210px; }
.segments { border-radius: 9px; background: #f0f4fa; padding: 3px; }
.segments button { height: 30px; width: 54px; font-size: 13px; color: #556887; border-radius: 7px; }
.segments button[aria-pressed="true"] { color: #2052d6; background: white; box-shadow: 0 1px 5px #25394d1c; font-weight: 600; }
.remaining { gap: 9px; }
.remaining strong { min-width: 2ch; }
.track { display: block; width: 58px; background: #e7edf6; height: 6px; border-radius: 4px; }
.track span { display: block; height: 100%; border-radius: inherit; background: #23b9a1; }
.track .inactive { background: #bcc9db; }
@media (max-width: 910px) {
  .publish-form { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .publish-form button { grid-column: 1 / -1; }
}
@media (max-width: 740px) {
  .filters { width: 100%; flex-wrap: wrap; gap: 10px; }
  .search { flex: auto; min-width: 130px; }
  .filters .search input { max-width: none; }
  .segments button { width: 43px; }
  table, tbody { display: block; }
  thead { position: absolute; clip-path: inset(50%); }
  tr { display: grid; grid-template-columns: auto 1fr auto; padding: 14px 16px; gap: 10px; align-items: center; }
  tr td { padding: 0 !important; font-size: 13px; }
  td:first-child { grid-area: 1 / 1; }
  td:nth-child(2) { color: var(--muted); white-space: normal; }
  td:nth-child(3) { grid-area: 2 / 1 / auto / 4; display: flex; gap: 10px; flex-wrap: wrap; }
  td:nth-child(4) { grid-area: 3 / 2; }
  td:nth-child(4)::before { content: '容量 '; color: var(--muted); }
  td:nth-child(5) { grid-area: 3 / 1; }
  .remaining::before { content: '余号'; color: var(--muted); }
  .track { display: none; }
  td:nth-child(6) { grid-area: 1 / 3; justify-self: end; }
  td:last-child { grid-area: 3 / 3; }
  .text-button { min-height: 32px; }
}
@media (max-width: 380px) {
  .publish-form { grid-template-columns: 1fr; }
  .segments, .segments button { flex: auto; }
}
</style>
