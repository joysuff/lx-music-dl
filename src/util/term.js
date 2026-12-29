'use strict'

/** 终端展示相关的小工具：显示宽度、颜色、进度条、表格 */

const useColor = process.env.NO_COLOR == null
const c = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s))
const colors = {
  bold: c('1'),
  dim: c('2'),
  red: c('31'),
  green: c('32'),
  yellow: c('33'),
  blue: c('34'),
  magenta: c('35'),
  cyan: c('36'),
  gray: c('90'),
  bgBlue: c('44;37'),
}

/** 全角字符按 2 列计算 */
function displayWidth (str) {
  let w = 0
  for (const ch of String(str)) {
    const code = ch.codePointAt(0)
    if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f9ff)
    ) w += 2
    else w += 1
  }
  return w
}

function padEnd (str, width) {
  const s = String(str)
  const diff = width - displayWidth(s)
  return diff > 0 ? s + ' '.repeat(diff) : s
}

function truncate (str, width) {
  let out = ''
  let w = 0
  for (const ch of String(str)) {
    const cw = displayWidth(ch)
    if (w + cw > width - 1) return out + '…'
    out += ch
    w += cw
  }
  return out
}

const QUALITY_NAME = {
  '128k': '128K',
  '320k': '320K',
  flac: '无损',
  flac24bit: 'Hi-Res',
}

function qualityText (types) {
  if (!types || !types.length) return colors.gray('无')
  return types.map(t => QUALITY_NAME[t.type] || t.type).join(' ')
}

function progressBar (received, total, width = 24) {
  if (!total) return `${(received / 1048576).toFixed(1)}MB`
  const ratio = Math.min(1, received / total)
  const fill = Math.round(ratio * width)
  const bar = '█'.repeat(fill) + '░'.repeat(width - fill)
  const pct = String(Math.round(ratio * 100)).padStart(3)
  return `${bar} ${pct}% ${(received / 1048576).toFixed(1)}/${(total / 1048576).toFixed(1)}MB`
}

function printTable (items) {
  const cols = [
    { key: '#', width: 4 },
    { key: '平台', width: 10 },
    { key: '歌曲', width: 34 },
    { key: '歌手', width: 20 },
    { key: '时长', width: 6 },
    { key: '音质', width: 22 },
  ]
  console.log(
    colors.gray(cols.map(col => padEnd(col.key, col.width)).join(' '))
  )
  for (const item of items) {
    const row = [
      padEnd(item.index, cols[0].width),
      padEnd(item.platform, cols[1].width),
      padEnd(truncate(item.name, cols[2].width), cols[2].width),
      padEnd(truncate(item.singer, cols[3].width), cols[3].width),
      padEnd(item.interval, cols[4].width),
      qualityText(item.types),
    ]
    console.log(row.join(' '))
  }
}

/** 歌手歌曲列表：同一平台，省掉平台列，换成专辑 */
function printSongTable (items) {
  const cols = [
    { key: '#', width: 4 },
    { key: '歌曲', width: 40 },
    { key: '专辑', width: 26 },
    { key: '时长', width: 6 },
  ]
  console.log(colors.gray(cols.map(col => padEnd(col.key, col.width)).join(' ') + ' 音质'))
  console.log(colors.gray('─'.repeat(4 + 40 + 26 + 6 + 3 + 14)))
  for (const item of items) {
    const row = [
      padEnd(item.index, cols[0].width),
      padEnd(truncate(item.name, cols[1].width), cols[1].width),
      padEnd(truncate(item.albumName || '-', cols[2].width), cols[2].width),
      padEnd(item.interval, cols[3].width),
      qualityText(item.types),
    ]
    console.log(row.join(' '))
  }
}

module.exports = { colors, displayWidth, padEnd, truncate, printTable, printSongTable, progressBar, QUALITY_NAME, qualityText }
