import { baseUrl, checkMove, moveBooking } from './api'

const environment = encodeURIComponent(baseUrl || 'same-origin') + (import.meta.env.VITE_CLINIC_DEMO === 'true' ? '-demo' : '-wx')
const scope = 'clinic-move:' + environment + ':'
const prefix = owner => scope + owner + ':'
const storageKey = (owner, item) => prefix(owner) + item.sourceAppointmentId + ':' + item.requestId
const keys = () => uni.getStorageInfoSync().keys || []

// 冷启动只检测是否需要重新登录，不读取其他账号的未决内容。
export const needsLogin = () => keys().some(key => key.startsWith(scope))
export function pendingMoves(owner) {
  if (!owner) return []
  return keys().filter(key => key.startsWith(prefix(owner))).map(key => {
    const item = uni.getStorageSync(key)
    return item && storageKey(owner, item) === key && Number.isSafeInteger(item.targetSlotId)
      && Number.isSafeInteger(item.sourceAppointmentId) && /^[a-f0-9-]{36}$/.test(item.requestId) ? item : null
  }).filter(Boolean)
}

export function saveMove(owner, item) {
  if (!owner) throw new Error('请重新登录后改签')
  try {
    uni.setStorageSync(storageKey(owner, item), item)
    if (!exists(owner, item)) throw new Error()
  } catch {
    throw new Error('无法保存本次改签，请检查存储空间后重试')
  }
}

export function exists(owner, item) {
  const saved = uni.getStorageSync(storageKey(owner, item))
  return saved && saved.requestId === item.requestId && saved.sourceAppointmentId === item.sourceAppointmentId
    && saved.targetSlotId === item.targetSlotId
}

export function clearMove(owner, item) {
  if (exists(owner, item)) uni.removeStorageSync(storageKey(owner, item))
}

// 自动恢复只能走 GET。提交失去响应后也先核实，避免把未知结果当成业务拒绝。
export async function resolveMove(token, item, submit = false) {
  let result
  if (submit) {
    try {
      result = await moveBooking(token, item)
    } catch (error) {
      if ([400, 401, 403].includes(error.status)) throw error
    }
  }
  if (!result || result.outcome !== 'SUCCEEDED') result = await checkMove(token, item)
  const success = result?.outcome === 'SUCCEEDED'
  if (result?.requestId !== item.requestId ||
      (success ? result.source?.appointmentId : result.sourceAppointmentId) !== item.sourceAppointmentId ||
      (success ? result.target?.slotId : result.targetSlotId) !== item.targetSlotId ||
      (success && !result.latest?.appointmentId)) throw new Error('结果待核实')
  return result
}
