<template>
  <section class="reminders" aria-label="就诊提醒">
    <div class="header">
      <h4>就诊提醒</h4>
      <el-button size="small" :disabled="busy" @click="load()">{{ error ? '重新查询提醒' : '刷新提醒' }}</el-button>
    </div>
    <p v-if="busy" role="status">正在处理提醒…</p>
    <p v-else-if="error" class="error" role="alert">{{ error }}</p>
    <template v-else>
      <p v-if="message" role="status">{{ message }}</p>
      <p v-if="!entries.length">本场暂无就诊提醒。</p>
      <div v-else class="scroll">
        <table>
          <thead><tr><th>事件</th><th>预约号</th><th>状态</th><th>尝试次数</th><th>投递记录（医院时间）</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="row in entries" :key="row.id">
              <td>{{ row.id }}</td>
              <td>{{ row.appointmentId }}</td>
              <td :class="{ error: row.status === 'FAILED' }">{{ labels[row.status] }}</td>
              <td>{{ row.attempts }}</td>
              <td>
                <div v-if="row.status === 'SENT'">{{ time(row.sentAt) }}</div>
                <div v-else-if="row.lastError">{{ row.lastError }}</div>
                <div v-if="row.status === 'FAILED'">计划重试 {{ time(row.nextRetryAt) }}</div>
              </td>
              <td><el-button v-if="row.status === 'FAILED'" size="small" @click="load(row.id)">补发提醒</el-button></td>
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
.reminders { margin-top: 20px; border-top: 1px solid #c5dacf; }
.header { display: flex; align-items: center; gap: 16px; }
.scroll { overflow-x: auto; }
table { width: 100%; background: #fff; text-align: left; border-collapse: collapse; white-space: nowrap; }
th, td { padding: 10px 12px; border-bottom: 1px solid #dce8e2; }
th { background: #e6f1eb; }
</style>
