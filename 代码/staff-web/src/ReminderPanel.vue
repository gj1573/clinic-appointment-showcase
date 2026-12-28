<template>
  <section class="reminders" aria-label="就诊提醒">
    <div class="actions">
      <h3 class="section-heading"><clinic-icon name="bell" />就诊提醒</h3>
      <button class="text-button" :disabled="busy" @click="load()"><clinic-icon name="refresh" />{{ error ? '重新查询提醒' : '刷新提醒' }}</button>
    </div>
    <p v-if="busy" role="status">正在处理提醒…</p>
    <p v-else-if="error" class="error" role="alert">{{ error }}</p>
    <template v-else>
      <p v-if="message" class="feedback success" role="status">{{ message }}</p>
      <p v-if="!entries.length" class="muted">本场暂无就诊提醒。</p>
      <div v-else class="scroll">
        <table aria-label="就诊提醒投递记录">
          <thead><tr><th>事件</th><th>预约号</th><th>状态</th><th>尝试</th><th>投递记录（医院时间）</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="row in entries" :key="row.id">
              <td>{{ row.id }}</td>
              <td>{{ row.appointmentId }}</td>
              <td><span class="badge" :class="{ red: row.status === 'FAILED', green: row.status === 'SENT' }">{{ labels[row.status] }}</span></td>
              <td>{{ row.attempts }} 次</td>
              <td>
                <div v-if="row.status === 'SENT'">{{ time(row.sentAt) }}</div>
                <div v-else-if="row.lastError" class="detail-text">{{ row.lastError }}</div>
                <div v-if="row.status === 'FAILED'" class="muted">计划重试 {{ time(row.nextRetryAt) }}</div>
              </td>
              <td><button v-if="row.status === 'FAILED'" class="text-button" @click="load(row.id)">补发提醒</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<script>
import { listReminders, retryReminder } from './api'

export default {
  props: { slotId: { type: Number, required: true }, token: { type: String, required: true } },
  data() {
    return {
      busy: false, entries: [], error: '', message: '',
      labels: { PENDING: '待投递', SENT: '已送达', FAILED: '投递失败', SKIPPED: '已跳过' }
    }
  },
  mounted() { this.load() },
  methods: {
    time(value) { return value ? value.slice(0, 19).replace('T', ' ') : '—' },
    async load(id) {
      if (this.busy) return
      this.busy = true
      this.error = this.message = ''
      try {
        if (id) {
          const count = await retryReminder(this.token, this.slotId, id)
          this.message = count ? '事件 ' + id + ' 已重新排队，请刷新提醒查看结果。' : '事件 ' + id + ' 无需补发，请核对当前状态。'
        }
        this.entries = await listReminders(this.token, this.slotId)
      } catch (failure) {
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.error = failure.message + '，请重新查询提醒核对结果。'
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style scoped>
p { margin-top: 10px; }
.scroll { overflow-x: auto; margin-top: 14px; }
.reminders th, .reminders td { padding: 10px 8px; font-size: 13px; }
.detail-text { min-width: 135px; max-width: 210px; white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 570px) {
  thead { position: absolute; clip-path: inset(50%); }
  tr { display: flex; gap: 7px 12px; align-items: center; flex-wrap: wrap; padding-block: 12px; }
  .reminders td { padding: 0; }
  td:first-child::before { content: '事件 '; }
  td:nth-child(2)::before { content: '预约号 '; }
  td:nth-child(4)::before { content: '尝试 '; }
  td:nth-child(5) { width: 100%; }
  .detail-text { max-width: none; }
}
</style>
