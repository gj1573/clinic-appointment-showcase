<template>
  <div class="title-row">
    <div class="section-heading"><h1>{{ title }}</h1><slot /></div>
    <div class="date-tools">
      <div class="day-picker">
        <button aria-label="前一天" :disabled="disabled || !value || value === '0001-01-01'" @click="step(-1)">
          <clinic-icon name="left" />
        </button>
        <label>
          <clinic-icon name="calendar" />
          {{ caption }}
          <input type="date" aria-label="查看日期" :value="value" :disabled="disabled"
                 min="0001-01-01" max="9999-12-31" @change="choose($event.target.value)" />
        </label>
        <button aria-label="后一天" :disabled="disabled || !value || value === '9999-12-31'" @click="step(1)">
          <clinic-icon name="right" />
        </button>
      </div>
      <el-button :disabled="disabled" @click="today">今天</el-button>
      <el-button :disabled="!value || loading || disabled" @click="$emit('refresh')">
        <clinic-icon name="refresh" />{{ refreshLabel }}
      </el-button>
    </div>
  </div>
</template>

<script>
import { hospitalDate } from './hospitalDate'

export default {
  props: {
    value: String, title: String, refreshLabel: String, loading: Boolean, disabled: Boolean
  },
  computed: {
    caption() {
      if (!this.value) return '选择日期'
      const weekday = new Date(this.value).getUTCDay()
      return this.value.replaceAll('-', '/') + '  周' + '日一二三四五六'[weekday]
    }
  },
  methods: {
    today() { this.choose(hospitalDate()) },
    step(direction) {
      const date = new Date(this.value)
      date.setUTCDate(date.getUTCDate() + direction)
      this.choose(date.toISOString().slice(0, 10))
    },
    choose(date) {
      this.$emit('input', date)
      this.$emit('refresh')
    }
  }
}
</script>

<style scoped>
.date-tools, .day-picker, .day-picker label, .day-picker button { display: flex; align-items: center; }
.date-tools { gap: 9px; }
.day-picker {
  border: 1px solid #d9e2ef;
  border-radius: 9px;
  background: #fff;
  height: 40px;
  font-weight: 500;
}
.day-picker label { position: relative; justify-content: center; gap: 9px; padding: 0 8px; height: 100%; }
.day-picker button { height: 34px; width: 34px; justify-content: center; color: var(--muted); }
.day-picker button:hover, .day-picker label:hover { color: var(--blue); }
.day-picker label:focus-within { box-shadow: 0 0 0 2px var(--blue); }
.day-picker label input { position: absolute; inset: 0; opacity: 0; height: 100%; }
.day-picker label input:focus-visible { opacity: 1; }
.day-picker input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
@media (max-width: 760px) {
  .date-tools { gap: 6px; flex: 1 1 100%; flex-wrap: wrap; }
  .day-picker { flex: auto; justify-content: space-between; }
  .day-picker label { font-size: 13px; gap: 5px; padding: 0; }
  .day-picker button { width: 28px; }
  .date-tools .el-button { font-size: 13px; padding: 0 10px; }
  .date-tools .el-button .icon { display: none; }
}
@media (max-width: 360px) {
  .day-picker label .icon { display: none; }
  .date-tools .el-button { padding: 0 7px; }
  .day-picker label { font-size: 12px; }
}
</style>
