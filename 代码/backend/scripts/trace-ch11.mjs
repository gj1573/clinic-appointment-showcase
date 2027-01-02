import { appendFileSync } from 'node:fs'

// 只保留核对所需的响应字段，不保存请求正文、请求头或登录令牌。
export function recordHttp(method, path, http, result) {
  const file = process.env.CLINIC_TEST_TRACE
  if (!file) return
  const { id, slotId, status, appointmentId, queue } = result.data || {}
  appendFileSync(file, JSON.stringify({
    at: new Date(), group: process.env.CLINIC_TEST_GROUP, method, http,
    path: path.replace(/(\/reschedules\/requests\/)[^?]+/, '$1[redacted]'),
    code: result.code, error: http >= 400 ? result.msg : undefined,
    id, slotId, appointmentId, status, visit: queue?.status
  }) + '\n')
}
