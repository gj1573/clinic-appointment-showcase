// 微信小程序直接访问配置的后端。H5 走同源路径，由本地代理转发。
let defaultBaseUrl = 'http://127.0.0.1:8091'
// #ifdef H5
defaultBaseUrl = ''
// #endif

export const baseUrl = (import.meta.env.VITE_CLINIC_API_BASE || defaultBaseUrl).replace(/\/+$/, '')
export const demoEnabled = import.meta.env.VITE_CLINIC_DEMO === 'true'

// 统一附带令牌并解析业务响应，保留 HTTP 状态供页面识别权限、冲突和拥塞。
function request(path, { method = 'GET', data, token, track } = {}) {
  const header = { 'Content-Type': 'application/json' }
  if (token) header.Authorization = 'Bearer ' + token

  return new Promise((resolve, reject) => {
    const task = uni.request({
      url: baseUrl + path,
      method,
      data,
      header,
      timeout: 10000,
      success(response) {
        if (response.statusCode === 200 && response.data?.code === 1) {
          resolve(response.data.data)
          return
        }
        const error = new Error(response.data?.msg || '服务暂时不可用，请重试')
        error.status = response.statusCode
        reject(error)
      },
      fail(failure) {
        const timedOut = failure.errMsg?.includes('timeout')
        reject(new Error(timedOut ? '请求超时，请重试' : '无法连接门诊服务，请检查网络后重试'))
      }
    })
    track?.(task)
  })
}

export const moveHistory = token => request('/api/user/reschedules', { token })

export function login(credentials) {
  return request('/api/user/login', { method: 'POST', data: credentials })
}

export function listPatients(token) {
  return request('/api/user/patients', { token })
}

export function addPatient(token, displayName) {
  return request('/api/user/patients', { token, method: 'POST', data: { displayName } })
}

export function listDepartments(token) {
  return request('/api/user/departments', { token })
}

export function listPatientSlots(token, departmentId, date) {
  return request('/api/user/slots', { token, data: { departmentId, date } })
}

export function bookAppointment(token, data) {
  return request('/api/user/appointments', { token, method: 'POST', data })
}

export function listAppointments(token, track) {
  return request('/api/user/appointments', { token, track })
}

export function joinWaitlist(token, data) {
  return request('/api/user/waitlist', { token, method: 'POST', data })
}

export function listWaitlist(token) {
  return request('/api/user/waitlist', { token })
}

export function cancelWaitlist(token, id) {
  return request(`/api/user/waitlist/${id}/cancel`, { token, method: 'POST' })
}

export function listNotifications(token) {
  return request('/api/user/notifications', { token })
}

export function confirmAppointment(token, id) {
  return request(`/api/user/appointments/${id}/confirm`, { token, method: 'POST' })
}

export function cancelAppointment(token, id) {
  return request(`/api/user/appointments/${id}/cancel`, { token, method: 'POST' })
}

export function appointmentDetail(token, id, track) {
  return request(`/api/user/appointments/${id}`, { token, track })
}

export function checkIn(token, id) {
  return request(`/api/user/appointments/${id}/check-in`, { token, method: 'POST' })
}

export function requeue(token, id, round, requestId) {
  return request(`/api/user/appointments/${id}/requeue`, { token, method: 'POST', data: { round, requestId } })
}

export const moveOptions = (token, id) => request('/api/user/appointments/' + id + '/reschedule-options', { token })
export const moveBooking = (token, { sourceAppointmentId, targetSlotId, requestId }) =>
  request('/api/user/appointments/' + sourceAppointmentId + '/reschedule', {
    method: 'POST', token, data: { targetSlotId, requestId }
  })

export function checkMove(token, { requestId, sourceAppointmentId, targetSlotId }) {
  return request('/api/user/reschedules/requests/' + encodeURIComponent(requestId), {
    token, data: { sourceAppointmentId, targetSlotId }
  })
}
