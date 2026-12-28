<script>
// uni-app 根组件容纳全局样式，具体页面入口在 pages.json 配置。
export default {}
</script>

<style>
page {
  min-height: 100vh;
  background: #f4f7fc;
  color: #14294b;
  font: 15px/1.6 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  font-variant-numeric: tabular-nums;
}
.card {
  padding: 20px;
  background: #fff;
  border: 1px solid #e5ebf4;
  border-radius: 18px;
  box-shadow: 0 4px 14px rgba(38, 75, 138, .035);
  overflow-wrap: anywhere;
}
.card + .card { margin-top: 14px; }
.heading { font-size: 23px; font-weight: 700; line-height: 1.4; }
.subheading { font-size: 17px; font-weight: 600; }
.section-head, .summary, .actions, .info, .picker-value {
  display: flex;
  align-items: center;
  gap: 10px;
}
.section-head, .summary, .picker-value { justify-content: space-between; }
.section-head { margin-bottom: 16px; min-height: 36px; }
.summary { align-items: flex-start; margin-bottom: 14px; font-weight: 600; font-size: 17px; }
.info { gap: 8px; font-size: 14px; color: #495f80; }
.info + .info { margin-top: 7px; }
.muted, .reference { font-size: 13px; color: #637692; }
.reference { font-size: 12px; margin-top: 12px; }
.label { display: block; margin: 16px 0 7px; font-size: 14px; color: #425877; }
.picker-value, .nickname {
  box-sizing: border-box;
  min-height: 46px;
  padding: 0 13px;
  border: 1px solid #d9e2f0;
  border-radius: 11px;
  background: #fbfcff;
}
.nickname:focus-within, .picker-value:active { border-color: #3064ed; }
.badge {
  flex-shrink: 0;
  padding: 3px 10px;
  background: #e4f7f1;
  color: #067962;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 600;
}
.badge.inactive { color: #60728e; background: #eff3f8; }
.badge.attention { color: #a1510a; background: #fff2db; }
.error, .notice, .deadline {
  margin: 14px 0;
  padding: 12px 14px;
  border-radius: 11px;
  font-size: 14px;
  color: #a52b3f;
  background: #fff1f2;
  overflow-wrap: anywhere;
}
.notice { color: #077561; background: #e3f8f1; }
.deadline { color: #98500c; background: #fff5e5; }
.empty {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 12px;
  padding: 46px 12px;
  color: #617492;
  text-align: center;
  font-size: 14px;
}
.symbol {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 14px;
  color: #3064ed;
  background: #edf3ff;
}
.empty .symbol { width: 68px; height: 68px; border-radius: 50%; }
button, page button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  margin: 0;
  padding: 9px 14px;
  border-radius: 11px;
  gap: 6px;
  font: inherit;
  font-weight: 600;
  line-height: 1.45;
  background: transparent;
  color: #3064ed;
}
button::after, page button::after { border: 0; }
button[disabled]:not([loading]) { color: #8291a9; background: #eff3f9; box-shadow: none; }
.primary { background: #3064ed; color: #fff; box-shadow: 0 4px 10px rgba(48, 100, 237, .15); }
.secondary { background: #edf3ff; color: #2658d5; }
.outline { color: #495f80; border: 1px solid #dce4f0; background: #fff; }
.danger { color: #b83142; background: #ffedf0; }
.small { min-height: 38px; padding: 8px 14px; font-size: 14px; }
.refresh { font-size: 13px; min-height: 36px; padding: 6px 4px; font-weight: 500; }
.actions, .retry { margin-top: 16px; }
.actions button { flex: 1; }
/* #ifdef H5 */
button:not([disabled]), .picker-value { cursor: pointer; transition: background-color .18s ease; }
button:focus-visible { outline: 3px solid #8bb6fc; outline-offset: 2px; }
@media (hover: hover) {
  .primary:not([disabled]):hover { background: #2253d2; }
  .secondary:not([disabled]):hover { background: #e1eaff; }
  .outline:not([disabled]):hover, .picker-value:hover { border-color: #91b3ff; }
  .refresh:hover { color: #143fae; }
}
/* #endif */
@media (min-width: 760px) {
  .heading { font-size: 27px; }
  .card { padding: 26px; }
  .section-head { margin-bottom: 22px; }
  .actions { justify-content: flex-end; }
  .actions button { flex: 0 1 160px; }
}
@media (max-width: 359px) {
  .card { padding: 15px; }
  button { font-size: 14px; padding: 8px 10px; }
}
</style>
