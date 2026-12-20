import { baseUrl } from './api'

// 每个页面只管理自己的 SocketTask，旧连接的延迟回调不能驱动新页面。
export function watchVisits(token, refresh, status) {
  let origin = baseUrl
  // #ifdef H5
  origin = new URL(baseUrl || '/', location.href).href.replace(/\/$/, '')
  // #endif
  const url = origin.replace(/^http/, 'ws') + '/ws/visits'
  let current, retry, timeout, heartbeat, stopped = false, delay = 1000

  function reset() {
    clearInterval(heartbeat)
    clearTimeout(timeout)
    clearTimeout(retry)
    const old = current
    current = null
    old?.close({ code: 1000 })
  }

  function connect() {
    if (stopped) return
    let task
    const lost = () => {
      if (stopped || current !== task) return
      reset()
      status('实时连接中断，正在重连，可手动刷新')
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 15000)
    }
    try {
      current = task = uni.connectSocket({ url, complete() {} })
      timeout = setTimeout(lost, 8000)
      task.onOpen(() => {
        if (current === task) task.send({ data: JSON.stringify({ type: 'auth', token }), fail: lost })
      })
      task.onMessage(({ data }) => {
        if (current !== task) return
        const event = JSON.parse(data)
        if (event.type === 'ready') {
          status('实时连接正常')
          delay = 1000
          heartbeat = setInterval(() => task.send({ data: '{"type":"ping"}', fail: lost }), 15000)
        }
        clearTimeout(timeout)
        timeout = setTimeout(lost, 35000)
        if (event.type === 'ready' || event.type === 'visit.changed') refresh(event.id)
      })
      task.onError(lost)
      task.onClose(({ code }) => {
        if (current === task && code === 1008) refresh()
        lost()
      })
    } catch {
      current = task
      lost()
    }
  }
  connect()
  return () => { stopped = true; reset() }
}
