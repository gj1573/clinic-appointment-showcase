<template>
  <div class="panel-stack">
    <day-toolbar v-model="date" title="门诊接诊" refresh-label="刷新名单" :loading="loading"
                 :disabled="pendingId !== null" @refresh="refresh">
      <span class="connection" role="status" :class="{ online: connection === '实时连接正常' }">{{ connection }}</span>
    </day-toolbar>
    <daily-metrics :items="metrics" />

    <div v-if="pendingId !== null" class="feedback" role="status">正在处理排班 {{ pendingId }}…</div>
    <div v-if="actionError" class="error feedback" role="alert">{{ actionError }}</div>
    <div v-if="notice" class="feedback success" role="status">{{ notice }}</div>
    <div v-if="!date" class="feedback">请选择查看日期。</div>
    <div v-else-if="loading" class="status-panel empty" role="status">正在查询接诊名单…</div>
    <div v-else-if="listError" class="error feedback" role="alert">{{ listError }}</div>
    <div v-else-if="!appointments.length" class="status-panel empty"><clinic-icon name="file" />该日暂无接诊记录。</div>

    <div v-else class="clinic">
      <section class="status-panel roster" aria-labelledby="queue-title">
        <div class="title-row">
          <h2 id="queue-title" class="section-heading"><clinic-icon name="file" />当日预约名单</h2>
          <span class="muted">共 {{ appointments.length }} 笔</span>
        </div>
        <div class="table-wrap">
          <table aria-labelledby="queue-title">
            <thead><tr><th>预约号</th><th>时段</th><th>就诊人</th><th>状态</th><th>候诊号</th></tr></thead>
            <tbody>
              <tr v-for="appointment in appointments" :key="appointment.id">
                <td>{{ appointment.id }}</td>
                <td>
                  {{ appointment.period === 'AM' ? '上午' : '下午' }} {{ range(appointment) }}
                  <div class="muted">排班 {{ appointment.slotId }}</div>
                </td>
                <td class="patient-name">{{ appointment.patientName }}</td>
                <td><span class="badge" :class="tone(appointment)">{{ status(appointment) }}</span></td>
                <td>{{ appointment.queue ? appointment.queue.number : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div class="panel-stack queues">
        <section v-for="group in groups" :key="group.slotId" class="status-panel arrival">
          <div class="title-row">
            <div>
              <h2 class="section-heading"><clinic-icon name="people" />{{ group.ended ? '已收诊' : '到院队列' }}</h2>
              <div class="muted">{{ group.time }} · 排班 {{ group.slotId }}</div>
            </div>
            <el-button v-if="!group.ended" type="primary"
                       :disabled="pendingId !== null || !!group.current || (!group.rows.length && !retryKeys[group.slotId])"
                       @click="call(group)">
              <clinic-icon name="call" />{{ retryKeys[group.slotId] ? '重试上次叫号' : '叫下一位' }}
            </el-button>
          </div>
          <div v-if="group.ended" class="reviews">
            <strong>待核对 · {{ group.reviews.length }} 人</strong>
            <div v-if="!group.reviews.length">暂无待核对记录。</div>
            <div v-else>仅记录到院核对结果，保留原候诊记录。提交后不可修改。</div>
            <form v-for="row in group.reviews" :key="row.id" class="review" @submit.prevent="review(row)">
              <label :for="'note-' + row.id">
                {{ row.patientName }} · 预约号 {{ row.id }} · 候诊号 {{ row.queue.number }}
                · 收诊时{{ progress(row) }} · 第 {{ row.queue.round }} 轮
              </label>
              <input :id="'note-' + row.id" v-model="notes[row.id]" maxlength="500" required
                     placeholder="填写核对说明（仅供内部留存）" :disabled="pendingId !== null" />
              <el-button type="primary" native-type="submit" size="small"
                         :disabled="pendingId !== null || !notes[row.id] || !notes[row.id].trim()">确认已核对</el-button>
            </form>
          </div>
          <div v-else-if="!group.rows.length" class="empty"><clinic-icon name="clock" />暂无候诊患者，签到后请刷新名单。</div>
          <div v-if="group.rows.length" class="table-wrap">
            <table :aria-label="group.time + ' 到院队列'">
              <thead><tr><th>候诊号</th><th>预约号</th><th>就诊人</th><th>状态</th><th>操作</th></tr></thead>
              <tbody>
                <tr v-for="row in group.rows" :key="row.id" :class="{ current: row === group.current }">
                  <td><strong class="number">{{ row.queue.number }}</strong></td>
                  <td>{{ row.id }}</td>
                  <td class="patient-name">{{ row.patientName }}</td>
                  <td><span class="badge" :class="tone(row)">{{ status(row) }}</span> <span class="muted">第 {{ row.queue.round }} 轮</span></td>
                  <td>
                    <div v-if="row === group.current" class="controls">
                      <el-button type="primary" size="small" :disabled="pendingId !== null" @click="advance(row)">
                        {{ row.queue.status === 'CALLED' ? '开始接诊' : '完成就诊' }}
                      </el-button>
                      <el-button v-if="row.queue.status === 'CALLED'" size="small"
                                 :disabled="pendingId !== null" @click="miss(row)">标记过号</el-button>
                    </div>
                    <span v-else class="muted">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="group.missed.length" class="missed">
            <strong>已过号 · 等待患者重新排队</strong>
            <div v-for="row in group.missed" :key="row.id">
              {{ row.patientName }} · 候诊号 {{ row.queue.number }} · 预约号 {{ row.id }} · 第 {{ row.queue.round }} 轮
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script>
import { listDoctorAppointments, visitQueue, callNext, seeAppointment, markMissed, completeAppointment, reviewAppointment } from './api'
import { hospitalDate } from './hospitalDate'
import { watchVisits } from './visitSocket'

import DayToolbar from './DayToolbar.vue'
import DailyMetrics from './DailyMetrics.vue'

const labels = {
  NO_SHOW: '未到诊', REVIEW_REQUIRED: '待核对', REVIEWED: '已核对',
  WAITING: '等待叫号', CALLED: '已叫号', IN_SERVICE: '接诊中', COMPLETED: '已完成就诊',
  BOOKED: '未签到', SEEN: '已接诊', MISSED: '已过号'
}

export default {
  components: { DayToolbar, DailyMetrics },
  props: { token: { type: String, required: true } },
  data() {
    return {
      date: hospitalDate(), appointments: [], groups: [], retryKeys: {}, notes: {},
      connection: '正在连接实时服务…', deferred: false,
      loading: false, pendingId: null, listError: '', actionError: '', notice: '', requestVersion: 0
    }
  },
  computed: {
    metrics() {
      const ready = this.date && !this.loading && !this.listError
      const waiting = this.groups.reduce((count, group) => count + group.rows.filter(row => row.queue.status === 'WAITING').length, 0)
      const serving = this.groups.filter(group => group.current).length
      const complete = this.appointments.filter(row => row.queue && row.queue.status === 'COMPLETED').length
      return [
        { label: '当日预约', icon: 'file', unit: '笔', count: this.appointments.length },
        { label: '等待叫号', icon: 'clock', color: 'orange', unit: '人', count: waiting },
        { label: '叫号与接诊', icon: 'pulse', color: 'purple', unit: '人', count: serving },
        { label: '就诊完成', icon: 'done', color: 'teal', unit: '人', count: complete }
      ].map(metric => ready ? metric : { ...metric, count: null })
    }
  },
  mounted() {
    this.load()
    this.disconnect = watchVisits(this.token, () => {
      if (this.pendingId !== null) this.deferred = true
      else this.load()
    }, message => { this.connection = message })
  },
  beforeDestroy() {
    this.disconnect()
    this.requestVersion++
  },
  methods: {
    tone(row) {
      const state = row.attendance || (row.queue && row.queue.status)
      if (['IN_SERVICE', 'CALLED'].includes(state)) return 'blue'
      if (['REVIEW_REQUIRED', 'MISSED', 'WAITING'].includes(state)) return 'orange'
      if (['REVIEWED', 'COMPLETED'].includes(state)) return 'green'
      return ''
    },
    range(row) {
      return row.startsAt.slice(11, 16) + '–' + row.endsAt.slice(11, 16)
    },
    progress(row) {
      return labels[row.queue ? row.queue.status : row.status]
    },
    status(row) {
      if (row.attendance) return labels[row.attendance]
      return row.ended && row.status === 'BOOKED' ? '已收诊 · 暂无结论' : this.progress(row)
    },
    review(row) {
      const note = (this.notes[row.id] || '').trim()
      if (note) this.perform(row.slotId, () => reviewAppointment(this.token, row.id, note))
    },
    refresh() {
      this.actionError = this.notice = ''
      this.load()
    },
    async load() {
      this.deferred = false
      const request = ++this.requestVersion
      this.loading = !!this.date
      this.listError = ''
      this.appointments = []
      this.groups = []
      if (!this.date) return
      try {
        const result = await listDoctorAppointments(this.token, this.date)
        if (request !== this.requestVersion) return
        const slots = new Map(result.map(row => [row.slotId, row]))
        const groups = await Promise.all(Array.from(slots, async ([slotId, slot]) => {
          const time = this.range(slot)
          if (slot.ended) {
            const entries = result.filter(row => row.slotId === slotId)
            const reviews = entries.filter(row => row.attendance === 'REVIEW_REQUIRED')
            const current = entries.find(row => row.queue && row.queue.status === 'IN_SERVICE')
            return { slotId, time, ended: true, reviews, current, missed: [], rows: current ? [current] : [] }
          }
          const { current, waiting, missed } = await visitQueue(this.token, slotId)
          return { slotId, time, current, missed, rows: current ? [current, ...waiting] : waiting }
        }))
        if (request !== this.requestVersion) return
        for (const row of result) {
          if (row.attendance === 'REVIEWED') this.$delete(this.notes, row.id)
        }
        this.appointments = result
        this.groups = groups
      } catch (failure) {
        if (request !== this.requestVersion) return
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.listError = failure.message + '，请刷新名单'
      } finally {
        if (request === this.requestVersion) this.loading = false
      }
    },
    call({ slotId }) {
      this.withKey(slotId, slotId, key => callNext(this.token, slotId, key))
    },
    miss({ slotId, id, queue }) {
      this.withKey(slotId, `miss:${id}:${queue.round}`, key => markMissed(this.token, id, queue.round, key))
    },
    // 结果未知时复用原键。过号重试限定在原预约、原轮次。
    withKey(slotId, target, submit) {
      this.perform(slotId, async () => {
        const key = this.retryKeys[target] || crypto.randomUUID()
        this.$set(this.retryKeys, target, key)
        try {
          const row = await submit(key)
          this.$delete(this.retryKeys, target)
          return row
        } catch (failure) {
          if (failure.status && failure.status < 500) this.$delete(this.retryKeys, target)
          throw failure
        }
      })
    },
    advance(row) {
      const action = row.queue.status === 'CALLED' ? seeAppointment : completeAppointment
      this.perform(row.slotId, () => action(this.token, row.id, row.queue.round))
    },
    async perform(slotId, action) {
      if (this.pendingId !== null || this.loading) return
      const request = this.requestVersion
      this.pendingId = slotId
      this.actionError = this.notice = ''
      try {
        const row = await action()
        if (request === this.requestVersion) {
          this.notice = `预约号 ${row.id} · 候诊号 ${row.queue.number} · ${this.status(row)}`
        }
      } catch (failure) {
        if (request !== this.requestVersion) return
        if (failure.status === 401) {
          this.$emit('expired', failure.message)
          this.pendingId = null
          return
        }
        this.actionError = failure.message
      } finally {
        if (request === this.requestVersion && this.pendingId !== null) {
          await this.load()
          this.pendingId = null
          if (this.deferred) this.load()
        }
      }
    }
  }
}
</script>

<style scoped>
.connection { font-size: 13px; display: flex; gap: 7px; align-items: center; color: #975211; }
.connection::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.online { color: #078673; }
.clinic { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.06fr); align-items: start; gap: 18px; }
.queues { min-width: 0; }
.roster .title-row { min-height: 52px; }
.arrival .title-row .muted { margin-top: 4px; }
.current { background: #f1f6ff; box-shadow: inset 3px 0 var(--blue); }
.controls { display: flex; gap: 6px; flex-wrap: wrap; }
.reviews, .missed { margin-top: 22px; padding: 14px; line-height: 1.9; border-radius: 10px; overflow-wrap: anywhere; }
.reviews { background: #f3f7ff; color: #39578d; }
.missed { background: #fff6e5; color: #8a500e; }
.review { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 12px; }
.review label { width: 100%; }
.review input { flex: 1 1 210px; }
th:not(:first-child, :last-child), td:not(:first-child, :last-child) { padding-inline: 8px; }
td.patient-name { font-weight: 600; color: var(--ink); min-width: 65px; max-width: 130px; white-space: normal; overflow-wrap: anywhere; }
.number { display: inline-grid; place-items: center; background: var(--tint); color: #2153d4; border-radius: 9px; padding: 3px 8px; min-width: 35px; font-size: 18px; }
.current .number { background: var(--blue); color: white; }
.arrival td .muted, .roster td .muted { display: block; margin-top: 4px; }
.arrival td:last-child { width: 130px; }
@media (max-width: 1150px) {
  .clinic { grid-template-columns: minmax(0, 1fr); }
  .queues { grid-row: 1; }
  .arrival td:last-child { width: auto; }
  .roster .title-row { min-height: auto; }
}
@media (max-width: 600px) {
  .clinic { gap: 14px; }
  table, tbody { display: block; }
  thead { position: absolute; clip-path: inset(50%); }
  tr { display: grid; grid-template-columns: auto 1fr auto; padding: 14px 16px; gap: 8px; align-items: center; }
  tr td { padding: 0 !important; font-size: 13px; }
  td.patient-name { font-size: 15px; max-width: none; min-width: 0; }
  .arrival td:first-child { grid-area: 1 / 1; }
  .arrival td:nth-child(2) { grid-area: 2 / 1 / auto / 3; color: var(--muted); }
  .arrival td:nth-child(2)::before, .roster td:first-child::before { content: '预约号 '; }
  .arrival td:nth-child(3) { grid-area: 1 / 2; }
  .arrival td:nth-child(4) { grid-area: 1 / 3 / 3 / 4; text-align: right; }
  .arrival td:last-child { grid-area: 3 / 1 / auto / 4; }
  .arrival tr:not(.current) td:last-child { display: none; }
  .controls button { flex: 1; }
  .roster td:first-child { grid-area: 2 / 1; }
  .roster td:nth-child(2) { grid-area: 3 / 1 / auto / 4; }
  .roster td:nth-child(2) .muted { display: inline; margin-left: 8px; }
  .roster td:nth-child(3) { grid-area: 1 / 1 / auto / 3; }
  .roster td:nth-child(4) { grid-area: 1 / 3; }
  .roster td:last-child { grid-area: 2 / 2 / auto / 4; color: var(--muted); }
  .roster td:last-child::before { content: '候诊号 '; }
  .arrival .title-row .el-button { padding: 0 10px; }
}
</style>
