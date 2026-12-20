<template>
  <section class="status-panel" aria-labelledby="queue-title">
    <div class="queue-header">
      <h2 id="queue-title">当日预约名单</h2>
      <span class="connection" role="status">{{ connection }}</span>
      <label>
        查看日期
        <input v-model="date" type="date" :disabled="pendingId !== null" @change="refresh" />
      </label>
      <el-button size="small" :disabled="!date || loading || pendingId !== null" @click="refresh">
        刷新名单
      </el-button>
    </div>

    <div v-if="pendingId !== null" class="feedback" role="status">正在处理排班 {{ pendingId }}…</div>
    <div v-if="actionError" class="error feedback" role="alert">{{ actionError }}</div>
    <div v-if="notice" class="feedback" role="status">{{ notice }}</div>
    <div v-if="!date" class="feedback">请选择查看日期。</div>
    <div v-else-if="loading" class="feedback" role="status">正在查询接诊名单…</div>
    <div v-else-if="listError" class="error feedback" role="alert">{{ listError }}</div>
    <div v-else-if="!appointments.length" class="feedback">该日暂无接诊记录。</div>
    <div v-else>
      <div class="table-wrap">
      <table>
        <thead><tr><th scope="col">预约号</th><th scope="col">时段</th><th scope="col">就诊人</th><th scope="col">状态</th><th scope="col">候诊号</th></tr></thead>
        <tbody>
          <tr v-for="appointment in appointments" :key="appointment.id">
            <td>{{ appointment.id }}</td>
            <td>{{ appointment.period === 'AM' ? '上午' : '下午' }} {{ range(appointment) }} · 排班 {{ appointment.slotId }}</td>
            <td>{{ appointment.patientName }}</td>
            <td>{{ status(appointment) }}</td>
            <td>{{ appointment.queue ? appointment.queue.number : '—' }}</td>
          </tr>
        </tbody>
      </table>
      </div>

      <section v-for="group in groups" :key="group.slotId" class="arrival">
        <div class="queue-header">
          <h3>{{ group.time }} {{ group.ended ? '已收诊' : '到院队列' }} · 排班 {{ group.slotId }}</h3>
          <el-button v-if="!group.ended" type="primary" size="small" :disabled="pendingId !== null || !!group.current"
                     @click="call(group)">
            {{ retryKeys[group.slotId] ? '重试上次叫号' : '叫下一位' }}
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
        <div v-else-if="!group.rows.length" class="feedback">暂无候诊患者，签到后请刷新名单。</div>
        <div v-if="group.rows.length" class="table-wrap">
          <table>
            <thead><tr><th>候诊号</th><th>预约号</th><th>就诊人</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in group.rows" :key="row.id" :class="{ current: row === group.current }">
                <td>{{ row.queue.number }}</td>
                <td>{{ row.id }}</td>
                <td>{{ row.patientName }}</td>
                <td>{{ status(row) }} · 第 {{ row.queue.round }} 轮</td>
                <td>
                  <el-button v-if="row === group.current" type="primary" size="small"
                             :disabled="pendingId !== null" @click="advance(row)">
                    {{ row.queue.status === 'CALLED' ? '开始接诊' : '完成就诊' }}
                  </el-button>
                  <el-button v-if="row === group.current && row.queue.status === 'CALLED'" size="small"
                             :disabled="pendingId !== null" @click="miss(row)">标记过号</el-button>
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
  </section>
</template>

<script>
import { listDoctorAppointments, visitQueue, callNext, seeAppointment, markMissed, completeAppointment, reviewAppointment } from './api'
import { hospitalDate } from './hospitalDate'
import { watchVisits } from './visitSocket'

const labels = {
  NO_SHOW: '未到诊', REVIEW_REQUIRED: '待核对', REVIEWED: '已核对',
  WAITING: '等待叫号', CALLED: '已叫号', IN_SERVICE: '接诊中', COMPLETED: '已完成就诊',
  BOOKED: '未签到', SEEN: '已接诊', MISSED: '已过号'
}

export default {
  props: { token: { type: String, required: true } },
  data() {
    return {
      date: hospitalDate(), appointments: [], groups: [], retryKeys: {}, notes: {},
      connection: '正在连接实时服务…', deferred: false,
      loading: false, pendingId: null, listError: '', actionError: '', notice: '', requestVersion: 0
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
.connection { font-size: 13px; color: #36544b; }
.queue-header { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.arrival { margin-top: 28px; padding-top: 16px; border-top: 1px solid #b8cbc2; }
.current { background: #f1faf6; font-weight: 600; }
.reviews { margin-top: 16px; padding: 16px; background: #f1f7f4; line-height: 1.8; }
.review { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 12px; }
.review input { flex: 1 1 240px; min-width: 0; padding: 9px; border: 1px solid #91aa9d; border-radius: 4px; }
.missed { margin-top: 16px; padding: 12px 14px; background: #fff6e5; color: #78460e; line-height: 1.8; }
.queue-header h3, .queue-header h2 { margin: 0 auto 0 0; }
.queue-header label { display: flex; align-items: center; gap: 8px; color: #36544b; }
.queue-header input {
  min-height: 36px;
  padding: 0 8px;
  border: 1px solid #b8cbc2;
  border-radius: 4px;
  background: #fff;
  color: #163632;
  font: inherit;
}
.feedback, .table-wrap { margin-top: 14px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; white-space: nowrap; text-align: left; }
th, td { padding: 12px 14px; border-bottom: 1px solid #dce8e2; }
th { background: #edf5f0; }
</style>
