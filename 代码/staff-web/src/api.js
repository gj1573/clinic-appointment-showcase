const defaultBaseUrl = import.meta.env.VITE_CLINIC_SAME_ORIGIN === 'true' ? '' : 'http://127.0.0.1:8091'
export const baseUrl = (import.meta.env.VITE_CLINIC_API_BASE || defaultBaseUrl).replace(/\/+$/, '')

// 工作台统一设置令牌、十秒超时和错误状态。
async function request(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = 'Bearer ' + token

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(baseUrl + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal
    })
    const result = await response.json().catch(() => null)
    if (response.ok && result?.code === 1) return result.data
    const error = new Error(result?.msg || '服务暂时不可用，请重试')
    error.status = response.status
    throw error
  } catch (error) {
    if (controller.signal.aborted) throw new Error('请求超时，请重试')
    if (error instanceof TypeError) throw new Error('无法连接门诊服务，请检查网络后重试')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export function loginStaff(username, password) {
  return request('/api/staff/login', { method: 'POST', body: { username, password } })
}

export function listDoctors(token) {
  return request('/api/admin/doctors', { token })
}

export function listAdminSlots(token, date) {
  return request('/api/admin/slots?date=' + encodeURIComponent(date), { token })
}

export function publishSlot(token, body) {
  return request('/api/admin/slots', { method: 'POST', token, body })
}

export function suspension(token, id) {
  return request(`/api/admin/slots/${id}/suspension`, { token })
}

export function waitlistCounts(token, id) {
  return request(`/api/admin/slots/${id}/waitlist`, { token })
}

export function suspendSlot(token, id, reason) {
  return request(`/api/admin/slots/${id}/suspend`, { method: 'POST', token, body: { reason } })
}

export function listReminders(token, id) {
  return request(`/api/admin/slots/${id}/reminders`, { token })
}

export function retryReminder(token, id, eventId) {
  return request(`/api/admin/slots/${id}/reminders/retry?eventId=${eventId}`, { method: 'POST', token })
}

export function retryNotifications(token, id) {
  return request(`/api/admin/slots/${id}/suspension/retry`, { method: 'POST', token })
}

export function listDoctorAppointments(token, date) {
  return request('/api/doctor/appointments?date=' + encodeURIComponent(date), { token })
}

export function seeAppointment(token, id, round) {
  return request(`/api/doctor/appointments/${id}/see`, { token, method: 'POST', body: { round } })
}

export function markMissed(token, id, round, requestId) {
  return request(`/api/doctor/appointments/${id}/miss`, { token, method: 'POST', body: { round, requestId } })
}

export function visitQueue(token, slotId) {
  return request(`/api/doctor/slots/${slotId}/queue`, { token })
}

export function callNext(token, slotId, requestId) {
  return request(`/api/doctor/slots/${slotId}/call-next`, { token, method: 'POST', body: { requestId } })
}

export function completeAppointment(token, id) {
  return request(`/api/doctor/appointments/${id}/complete`, { token, method: 'POST' })
}

export function reviewAppointment(token, id, note) {
  return request(`/api/doctor/appointments/${id}/review`, { token, method: 'POST', body: { note } })
}
