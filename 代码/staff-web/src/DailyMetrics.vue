<template>
  <dl class="metrics">
    <div v-for="metric in items" :key="metric.label" :class="metric.color">
      <dt><clinic-icon :name="metric.icon" />{{ metric.label }}</dt>
      <dd>{{ metric.count == null ? '—' : metric.count }}<small v-if="metric.count != null">{{ metric.unit }}</small></dd>
    </div>
  </dl>
</template>

<script>
export default { props: { items: { type: Array, required: true } } }
</script>

<style scoped>
.metrics {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.metrics > div {
  --accent: #2e62dd;
  --pale: #e9f1ff;
  padding: 18px 24px;
  border-radius: 14px;
  background: linear-gradient(110deg, #fff 52%, var(--pale) 180%);
  border: 1px solid var(--border);
  position: relative;
}
.metrics .teal { --accent: #0a917a; --pale: #def8f2; }
.metrics .purple { --accent: #7956d5; --pale: #f0ebff; }
.metrics .orange { --accent: #d78123; --pale: #fff1dd; }
dt { color: #576e8b; }
dd { margin: 6px 0 0; font-weight: 650; font-size: 30px; line-height: 1.2; overflow-wrap: anywhere; }
small { margin-left: 6px; font-size: 13px; color: var(--muted); font-weight: 400; }
.icon {
  position: absolute;
  right: 22px;
  top: 18px;
  height: 40px;
  width: 40px;
  padding: 9px;
  border-radius: 12px;
  background: var(--pale);
  color: var(--accent);
}
@media (max-width: 980px) {
  .metrics { gap: 10px; }
  .metrics > div { padding: 15px; }
  .icon { width: 30px; height: 30px; padding: 6px; top: 11px; right: 13px; border-radius: 9px; }
  dd { font-size: 24px; }
}
@media (max-width: 740px) {
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .metrics > div { padding: 13px 16px; }
  dd { margin-top: 4px; }
}
</style>
