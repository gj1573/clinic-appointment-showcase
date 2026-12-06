// 由各端的随机数接口生成 UUID v4，请求键用于标识一次预约提交。
export async function newRequestId() {
  let bytes
  // #ifdef H5
  bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  // #endif
  // #ifdef MP-WEIXIN
  bytes = await new Promise((resolve, reject) => {
    if (typeof wx.getRandomValues !== 'function') {
      reject(new Error('请更新微信后再试'))
      return
    }
    wx.getRandomValues({
      length: 16,
      success: result => resolve(new Uint8Array(result.randomValues)),
      fail: () => reject(new Error('无法生成预约请求键，请重试'))
    })
  })
  // #endif
  // 高位分别写入 UUID 版本号和变体位，然后按标准格式分组。
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
