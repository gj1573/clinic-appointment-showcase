import { baseUrl } from './api'

export function watchVisits(token, refresh, status) {
  const url = new URL(baseUrl + '/ws/visits', location.href).href.replace(/^http/, 'ws')
  let socket, retry, watchdog, heartbeat, delay = 1000
  function reset() {
    clearTimeout(retry)
    clearTimeout(watchdog)
    clearInterval(heartbeat)
    const old = socket
    socket = null
    old?.close()
  }
  function connect() {
    let client
    const lost = () => {
      if (client !== socket) return
      reset()
      status('实时连接中断，正在重连，可手动刷新')
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 15000)
    }
    try {
      socket = client = new WebSocket(url)
    } catch {
      socket = undefined
      lost()
      return
    }
    watchdog = setTimeout(lost, 8000)
    client.onopen = () => {
      if (client === socket) client.send(JSON.stringify({ type: 'auth', token }))
    }
    client.onmessage = ({ data }) => {
      if (client !== socket) return
      const { type } = JSON.parse(data)
      if (type === 'ready') {
        delay = 1000
        status('实时连接正常')
        heartbeat = setInterval(() => client.send('{"type":"ping"}'), 15000)
      }
      clearTimeout(watchdog)
      watchdog = setTimeout(lost, 35000)
      if (type === 'ready' || type === 'visit.changed') refresh()
    }
    client.onclose = ({ code }) => {
      if (client === socket && code === 1008) refresh()
      lost()
    }
    client.onerror = lost
  }
  function resume() {
    if (!document.hidden) refresh()
  }
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', resume)
  connect()
  return () => {
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pageshow', resume)
    reset()
  }
}
