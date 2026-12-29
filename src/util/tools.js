'use strict'

/** HTML 实体解码（替代浏览器里的 DOMParser） */
function decodeName (str) {
  if (!str) return ''
  return String(str)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/&hellip;/g, '…')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
}

/** 秒 -> mm:ss */
function formatPlayTime (seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** mm:ss -> 秒 */
function timeToSeconds (time) {
  if (!time) return 0
  const arr = String(time).split(':')
  let intv = 0
  let unit = 1
  while (arr.length) {
    intv += Number(arr.pop()) * unit
    unit *= 60
  }
  return Math.floor(intv)
}

function sizeFormate (size) {
  if (!size) return null
  return `${(size / 1024 / 1024).toFixed(2)}M`
}

function formatSingerName (singers, nameKey = 'name', join = '、') {
  if (Array.isArray(singers)) {
    return decodeName(singers.map(s => s && s[nameKey]).filter(Boolean).join(join))
  }
  return decodeName(String(singers ?? ''))
}

/** 生成安全的文件名 */
function safeFileName (name) {
  return String(name)
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    // 网盘拒绝以点或空格结尾的文件夹/文件名（如歌手 F.I.R.）
    .replace(/[\s.]+$/, '')
    .slice(0, 120) || 'unknown'
}

function sleep (ms) { return new Promise(r => setTimeout(r, ms)) }

module.exports = { decodeName, formatPlayTime, timeToSeconds, sizeFormate, formatSingerName, safeFileName, sleep }
