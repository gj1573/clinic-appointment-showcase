// 只编排 S2 的四张实拍截图。导出依赖独立安装，不进入应用构建。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const run = process.argv[2]
assert.ok(run && process.argv.length === 3, '请指定启用 CLINIC_RECORD_QUEUE 后的单轮 S 组结果目录')
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const { GIFEncoder, quantize, applyPalette } = require('gifenc')
const frames = [
  ['patient-before', '患者 H5', '2 号前方还有 1 人', 2800],
  ['doctor-before', '医生工作台', '点击「叫下一位」', 2200],
  ['doctor-called', '医生工作台', '1 号已叫号，2 号仍在等待', 2600],
  ['patient-after', '患者 H5', '详情自动刷新，2 号排到队首', 3400]
]
const gif = GIFEncoder()
const width = 960, height = 650
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL })
try {
  const page = await browser.newPage()
  for (const [index, [name, role, title, delay]] of frames.entries()) {
    const src = readFileSync(join(run, name + '.png')).toString('base64')
    const pixels = await page.evaluate(async ({ src, role, title, index, width, height }) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + src
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#f3f6fc'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = '#102a50'
      ctx.fillRect(0, 0, width, 112)
      ctx.font = 'bold 30px "Microsoft YaHei", sans-serif'
      ctx.fillStyle = '#6de4d2'
      ctx.fillText(role, 38, 65)
      ctx.fillStyle = 'white'
      ctx.font = 'bold 36px "Microsoft YaHei", sans-serif'
      ctx.fillText(title, 242, 67)
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i <= index ? '#21c4b5' : '#cad5e6'
        ctx.fillRect(i * 240, 112, 238, 8)
      }
      // 患者保留姓名、预约号及候诊卡，医生保留操作与前两行。
      const patient = index === 0 || index === 3
      const cropY = patient ? Math.round(image.height * .26) : 0
      const cropHeight = patient ? image.height - cropY : Math.round(image.width * (index === 1 ? .502 : .544))
      const w = patient ? 736 : 896
      const h = Math.round(w * cropHeight / image.width)
      if (h > height - 120 || cropHeight > image.height) throw Error('布局已变，请重新核对裁剪范围')
      ctx.drawImage(image, 0, cropY, image.width, cropHeight, (width-w)/2, 138, w, h)
      const rgba = ctx.getImageData(0, 0, width, height).data
      let bytes = ''
      for (let i = 0; i < rgba.length; i += 32768) bytes += String.fromCharCode(...rgba.subarray(i, i + 32768))
      return btoa(bytes)
    }, { src, role, title, index, width, height })
    const rgba = Buffer.from(pixels, 'base64')
    const palette = quantize(rgba, 256)
    gif.writeFrame(applyPalette(rgba, palette), width, height, { palette, delay })
  }
  gif.finish()
  writeFileSync(join(run, 'queue.gif'), gif.bytes())
} finally {
  await browser.close()
}
