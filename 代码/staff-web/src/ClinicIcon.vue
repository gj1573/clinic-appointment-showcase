<template>
  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>

<script>
const paths = Object.freeze({
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  lock: 'M5 10h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 10ZM7 10V7a5 5 0 0 1 10 0v3m-5 5v2',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  hidden: 'M3 3l18 18M5 7.5Q3 9 2 12q6 9 14 6m3-2q2-2 3-4Q16 3 9 6M10 10a3 3 0 0 0 4 4',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 0 1 6 0c0 3-3 2.5-3 5m0 3v.1',
  shield: 'M12 2Q8 5 4 5v6q0 7 8 11 8-4 8-11V5q-4 0-8-3ZM8.5 12l2.5 2.5 5-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  exit: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h12l-4-4m4 4-4 4',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18M8 14h1m3 0h1m3 0h.1M8 17.5h1m3 0h1',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  refresh: 'M20 9a8.5 8.5 0 0 0-15-2L3 10m0-6v6h6M4 15a8.5 8.5 0 0 0 15 2l2-3m0 6v-6h-6',
  left: 'm14 6-6 6 6 6',
  right: 'm10 6 6 6-6 6',
  add: 'M5 12h14M12 5v14',
  close: 'm6 6 12 12M6 18 18 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  people: 'M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m1-16a3 3 0 0 1 0 6m1 4q4 1 4 6',
  ticket: 'M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 1 0 0-6Zm12 0v3m0 3v2m0 3v3',
  done: 'M21 11v1a9 9 0 1 1-6-8.5M8 11l4 4 9-10',
  file: 'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9zM8 11h8m-8 5h5',
  call: 'M4 9h4l10-5v15L8 15H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2ZM6 15l2 6h3l-2-5m12-7q2 3 0 5',
  alert: 'M10 4 2 18q-1 2 2 2h16q3 0 2-2L14 4q-2-3-4 0ZM12 9v4m0 3v.1',
  bell: 'M6 9a6 6 0 0 1 12 0v4l2 4H4l2-4zM10 21h4M12 3V2',
  pulse: 'M2 12h5l3-8 4 16 3-8h5'
})
export default { props: { name: { type: String, required: true } }, data: () => ({ paths }) }
</script>
