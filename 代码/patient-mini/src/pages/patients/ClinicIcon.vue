<template>
  <view aria-hidden="true" class="clinic-icon" :style="iconStyle" />
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  name: { type: String, required: true },
  size: { type: Number, default: 20 },
  color: { type: String, default: '#3064ed' }
})

// 统一用本地矢量线稿，微信端无需加载字体或访问外部图片。
const paths = {
  slots: 'M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM8 3v4m8-4v4M3 10h18m-9 3v5m-2.5-2.5h5',
  appointments: 'M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 14l3 3 5-6',
  waitlist: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3.5 2',
  inbox: 'M5 5h14a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 19 19H5a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 5 5ZM3 7l8 6a1.7 1.7 0 0 0 2 0l8-6',
  patients: 'M16 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 20a8 6 0 0 1 16 0z',
  doctor: 'M5 4H3v4a5 5 0 0 0 10 0V4h-2M8 13v2a5.5 5.5 0 0 0 11 0v-3m2-2a2 2 0 1 0-4 0 2 2 0 0 0 4 0Z',
  shield: 'M12 2 4 5v6c0 6 5 9 8 11 3-2 8-5 8-11V5zM8.5 12l2.5 2.5 4.5-5',
  logout: 'M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M10 12h11m-4-4 4 4-4 4',
  bell: 'M12 3c4 0 6 3 6 7 0 4 2 5 2 7H4c0-2 2-3 2-7 0-4 2-7 6-7ZM10 20a2.5 2.5 0 0 0 4 0',
  refresh: 'M20 5v5h-5m-11 9v-5h5M20 10A8.2 8.2 0 0 0 5 8m-1 6a8.2 8.2 0 0 0 15 2',
  right: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  plus: 'M5 12h14M12 5v14'
}
const iconStyle = computed(() => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${props.color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[props.name]}"/></svg>`
  return {
    width: props.size + 'px',
    height: props.size + 'px',
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
  }
})
</script>

<style scoped>
.clinic-icon { flex-shrink: 0; background-size: contain; background-repeat: no-repeat; }
</style>
