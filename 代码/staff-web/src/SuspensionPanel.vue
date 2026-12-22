<template>
  <section class="detail" aria-labelledby="detail-title">
    <div class="actions">
      <h3 id="detail-title">{{ slot.doctorName }} · {{ slot.date }} {{ slot.startsAt.slice(11, 16) }}</h3>
      <el-button size="small" :disabled="busy" @click="run('load')">刷新详情</el-button>
      <el-button size="small" :disabled="busy" @click="$emit('close')">收起</el-button>
    </div>
    <p v-if="busy" role="status">正在处理，请稍候…</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="summary && !busy">
      <p v-if="counts" class="wait-counts">
        <strong>挂号候补</strong> · 等待 {{ counts.waiting }} 人 · 已预留 {{ counts.offered }} 人
        <span v-if="!counts.waiting && !counts.offered">（暂无有效候补）</span>
      </p>
      <p v-else class="error" role="alert">候补人数加载失败，请刷新详情重试。</p>
      <template v-if="summary.status === 'SUSPENDED'">
        <p><strong>已停诊</strong> · {{ summary.suspendedAt.slice(0, 19).replace('T', ' ') }} · 管理员 {{ summary.suspendedBy }}</p>
        <p class="reason">停诊原因：{{ summary.reason }}</p>
        <p>实际影响 {{ summary.affected }} 人 · 已取消 {{ summary.cancelled }} 笔</p>
        <p v-if="!summary.cancelled">本场没有需要通知的预约。</p>
        <p v-else>已送达 {{ summary.sent }} · 待发 {{ summary.pending }} · 失败待重试 {{ summary.failed }}</p>
        <template v-if="summary.failed">
          <p class="error">{{ summary.failureReason }}</p>
          <el-button size="small" @click="run('retry')">重试失败通知</el-button>
        </template>
      </template>
      <p v-else-if="!summary.canSuspend">本场已开始或已收诊，无法整场停诊。</p>
      <template v-else>
        <p>预计影响 {{ summary.affected }} 人，其中 {{ summary.unconfirmed }} 人待确认。</p>
        <p>停诊将终止本场候补，取消并通知已预约和仍在确认期内的患者，包括预览后新增的预约。超时占号只释放，不发送停诊通知。</p>
        <label>停诊原因（将发送给患者）
          <textarea v-model="reason" rows="3" maxlength="500" :disabled="confirming" />
        </label>
        <el-button v-if="!confirming" type="danger" :disabled="!reason.trim()" @click="confirming = true">
          整场停诊
        </el-button>
        <div v-else>
          <p role="alert" class="error">确认取消 {{ slot.doctorName }} 本场有效预约并通知患者？停诊后无法重新放号。</p>
          <el-button @click="confirming = false">返回修改</el-button>
          <el-button type="danger" @click="run('suspend')">确认停诊</el-button>
        </div>
      </template>
      <reminder-panel :slot-id="slot.id" :token="token" @expired="$emit('expired', $event)" />
    </template>
  </section>
</template>

<script>
import { suspension, suspendSlot, retryNotifications, waitlistCounts } from './api'
import ReminderPanel from './ReminderPanel.vue'

export default {
  components: { ReminderPanel },
  props: { slot: { type: Object, required: true }, token: { type: String, required: true } },
  data() {
    return { summary: null, counts: null, busy: false, error: '', reason: '', confirming: false, message: '' }
  },
  mounted() { this.run('load') },
  methods: {
    async run(action) {
      if (this.busy) return
      this.busy = true
      this.confirming = false
      this.error = this.message = ''
      const id = this.slot.id
      try {
        if (action === 'retry') {
          const count = await retryNotifications(this.token, id)
          this.message = '已重新排队 ' + count + ' 条通知，请刷新查看投递结果。'
        }
        this.summary = action === 'suspend'
          ? await suspendSlot(this.token, id, this.reason.trim())
          : await suspension(this.token, id)
        if (this.summary.status === 'SUSPENDED') this.$emit('suspended', id)
        try {
          this.counts = await waitlistCounts(this.token, id)
        } catch (failure) {
          this.counts = null
          if (failure.status === 401) this.$emit('expired', failure.message)
        }
      } catch (failure) {
        this.summary = null
        if (failure.status === 401) this.$emit('expired', failure.message)
        else this.error = failure.message + '，请刷新详情核对结果。'
      } finally {
        this.busy = false
      }
    }
  }
}
</script>

<style scoped>
.detail { margin-top: 20px; padding: 16px; background: #f3f8f5; border-left: 4px solid #297462; }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
h3 { margin: 0 auto 0 0; }
.reason { white-space: pre-wrap; overflow-wrap: anywhere; }
textarea { display: block; margin: 8px 0 12px; width: 100%; max-width: 600px; border: 1px solid #b8cbc2;
  border-radius: 4px; padding: 8px; font: inherit; resize: vertical; }
</style>
