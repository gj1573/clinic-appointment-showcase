<template>
  <dialog class="detail" ref="drawer" aria-labelledby="detail-title" @cancel.prevent="close">
    <div class="actions">
      <h2 id="detail-title">排班详情</h2>
      <el-button size="small" :disabled="busy" @click="run('load')"><clinic-icon name="refresh" />刷新详情</el-button>
      <button class="dismiss" :disabled="busy" @click="close" aria-label="收起"><clinic-icon name="close" />收起</button>
    </div>

    <div class="detail-body">
      <div class="slot-info">
        <h3>{{ slot.doctorName }} · {{ slot.departmentName }}</h3>
        <div>{{ slot.date }}　{{ slot.startsAt.slice(11, 16) }}–{{ slot.endsAt.slice(11, 16) }}　排班 {{ slot.id }}</div>
      </div>
      <p v-if="busy" class="feedback" role="status">正在处理，请稍候…</p>
      <p v-if="error" role="alert" class="feedback error">{{ error }}</p>
      <p v-if="message" class="feedback success" role="status">{{ message }}</p>
      <template v-if="summary && !busy">
        <section>
          <h3 class="section-heading"><clinic-icon name="people" />挂号候补</h3>
          <p v-if="counts" class="wait-counts">
            等待 {{ counts.waiting }} 人 · 已预留 {{ counts.offered }} 人
            <span v-if="!counts.waiting && !counts.offered" class="muted">（暂无有效候补）</span>
          </p>
          <p v-else class="error" role="alert">候补人数加载失败，请刷新详情重试。</p>
        </section>

        <reminder-panel :slot-id="slot.id" :token="token" @expired="$emit('expired', $event)" />

        <section>
          <h3 class="section-heading"><clinic-icon name="alert" />停诊管理</h3>
          <template v-if="summary.status === 'SUSPENDED'">
            <p><strong class="badge red">已停诊</strong>　{{ summary.suspendedAt.slice(0, 19).replace('T', ' ') }} · 管理员 {{ summary.suspendedBy }}</p>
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
            <p class="muted">停诊将终止本场候补，取消并通知已预约和仍在确认期内的患者，包括预览后新增的预约。超时占号只释放，不发送停诊通知。</p>
            <label>停诊原因（将发送给患者）
              <textarea v-model="reason" rows="3" maxlength="500" placeholder="请填写停诊原因" :disabled="confirming" />
            </label>
            <el-button v-if="!confirming" type="danger" :disabled="!reason.trim()" @click="confirming = true">
              整场停诊
            </el-button>
            <template v-else>
              <p role="alert" class="error">确认取消 {{ slot.doctorName }} 本场有效预约并通知患者？停诊后无法重新放号。</p>
              <div class="section-heading">
                <el-button @click="confirming = false">返回修改</el-button>
                <el-button type="danger" @click="run('suspend')">确认停诊</el-button>
              </div>
            </template>
          </template>
        </section>
      </template>
    </div>
  </dialog>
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
  mounted() {
    this.$refs.drawer.showModal()
    this.run('load')
  },
  beforeDestroy() { this.$refs.drawer.close() },
  methods: {
    close() {
      if (!this.busy) this.$emit('close')
    },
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
.detail {
  position: fixed;
  inset: 0 0 0 auto;
  width: min(660px, 100vw);
  max-width: 100vw;
  height: 100%;
  max-height: 100%;
  margin: 0;
  background: white;
  padding: 0;
  border: 0;
  color: var(--ink);
  box-shadow: -15px 0 54px #17294e22;
  overscroll-behavior: contain;
  animation: slide-in .2s ease-out;
}
.detail::backdrop { background: #10244966; }
@keyframes slide-in { from { transform: translateX(24px); opacity: .4; } }
.actions { position: sticky; top: 0; background: #fff; padding: 18px 26px; border-bottom: 1px solid var(--border); z-index: 1; }
h2 { margin-right: auto; }
.dismiss { display: flex; align-items: center; gap: 4px; color: var(--muted); }
.dismiss:hover { color: var(--blue); }
.detail-body { padding: 24px 26px; }
.slot-info { background: linear-gradient(110deg, #e9f0ff, #f2f9ff); color: #3f5e91; padding: 18px; border-radius: 12px; }
.slot-info h3 { margin-bottom: 4px; color: var(--ink); font-size: 19px; }
section { padding: 21px 0; line-height: 1.75; }
section + section { border-top: 1px solid var(--border); }
p, label { display: block; margin: 10px 0; overflow-wrap: anywhere; }
p:last-child { margin-bottom: 0; }
.reason { white-space: pre-wrap; }
.detail textarea { display: block; margin: 8px 0 12px; height: auto; padding: 8px 12px; resize: vertical; }
@media (max-width: 520px) {
  .actions, .detail-body { padding: 16px; }
  .slot-info { font-size: 13px; padding: 13px; }
}
</style>
