<template>
  <section class="status-panel" aria-labelledby="queue-title">
    <div class="queue-header">
      <h2 id="queue-title">我的接诊名单</h2>
      <label>
        查看日期
        <input v-model="date" type="date" :disabled="pendingId !== null" @change="changeDate" />
      </label>
      <el-button size="small" :disabled="!date || loading || pendingId !== null" @click="load">
        刷新名单
      </el-button>
    </div>

    <div v-if="actionError" class="error feedback" role="alert">{{ actionError }}</div>
    <div v-if="notice" class="feedback" role="status">{{ notice }}</div>
    <div v-if="!date" class="feedback">请选择查看日期。</div>
    <div v-else-if="loading" class="feedback" role="status">正在查询接诊名单…</div>
    <div v-else-if="listError" class="error feedback" role="alert">{{ listError }}</div>
    <div v-else-if="!appointments.length" class="feedback">该日暂无接诊记录。</div>
    <div v-else class="table-wrap">
      <table>
        <thead><tr><th scope="col">预约号</th><th scope="col">时段</th><th scope="col">就诊人</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
        <tbody>
          <tr v-for="appointment in appointments" :key="appointment.id">
            <td>{{ appointment.id }}</td>
            <td>{{ appointment.period === 'AM' ? '上午' : '下午' }} {{ appointment.startsAt.slice(11, 16) }}</td>
            <td>{{ appointment.patientName }}</td>
            <td>{{ appointment.status === 'SEEN' ? '已接诊' : '已预约' }}</td>
            <td>
              <el-button v-if="appointment.status === 'BOOKED'" type="primary" size="small"
                         :disabled="pendingId !== null" :loading="pendingId === appointment.id"
                         @click="see(appointment)">
                确认接诊
              </el-button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script>
import { listDoctorAppointments, seeAppointment } from './api'
import { hospitalDate } from './hospitalDate'

// 按医院日期查看当前医生的名单，并把接诊结果刷新到界面。
export default {
  props: { token: { type: String, required: true } },
  data() {
    return {
      date: hospitalDate(),
      appointments: [],
      loading: false,
      pendingId: null,
      listError: '',
      actionError: '',
      notice: '',
      requestVersion: 0
    }
  },
  mounted() {
    this.load()
  },
  beforeDestroy() {
    this.requestVersion++
  },
  methods: {
    changeDate() {
      this.actionError = ''
      this.notice = ''
      this.load()
    },
    async load() {
      // 切换日期或销毁组件会使旧查询失效，避免慢响应覆盖新名单。
      const request = ++this.requestVersion
      this.loading = !!this.date
      this.listError = ''
      this.appointments = []
      if (!this.date) return
      try {
        const result = await listDoctorAppointments(this.token, this.date)
        if (request === this.requestVersion) this.appointments = result
      } catch (failure) {
        if (request !== this.requestVersion) return
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.listError = failure.message
      } finally {
        if (request === this.requestVersion) this.loading = false
      }
    },
    // 接诊后再次查询服务端。当前名单日期改变时，旧操作的响应不会更新新名单。
    async see(appointment) {
      if (this.pendingId !== null || this.loading) return
      const request = this.requestVersion
      this.pendingId = appointment.id
      this.actionError = ''
      this.notice = ''
      try {
        await seeAppointment(this.token, appointment.id)
        if (request === this.requestVersion) this.notice = `${appointment.patientName}已接诊`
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
        }
      }
    }
  }
}
</script>

<style scoped>
.queue-header { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.queue-header h2 { margin: 0 auto 0 0; }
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
