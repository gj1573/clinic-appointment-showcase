export function hospitalDate() {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts()
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return [fields.year, fields.month, fields.day].join('-')
}
