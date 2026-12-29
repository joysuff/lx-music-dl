'use strict'

const kwLyric = require('./kw')
const kgLyric = require('./kg')
const txLyric = require('./tx')
const wyLyric = require('./wy')
const { getFromLrclib, cleanTitle } = require('./lrclib')

const PROVIDERS = {
  kw: kwLyric,
  kg: kgLyric,
  tx: txLyric,
  wy: wyLyric,
}

/** 统计带时间轴的有效歌词行数 */
function timedLineCount (lyric) {
  return (String(lyric).match(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g) || []).length
}

/** 纯音乐占位、行数过少的歌词视为"弱结果"，仅在没有更好结果时使用 */
function isWeakLyric (lyric) {
  if (!lyric) return true
  if (/纯音乐|请欣赏|此歌曲为没有填词的/i.test(lyric)) return true
  return timedLineCount(lyric) < 3
}

/** 用酷我搜索同名歌曲兜底（国内可用性最好） */
async function fallbackByKwSearch (musicInfo) {
  const kw = require('../search/kw')
  const keyword = `${musicInfo.singer || ''} ${cleanTitle(musicInfo.name)}`.trim()
  if (!keyword) throw new Error('无法构造兜底搜索关键词')
  const res = await kw.search(keyword, 1, 5)
  const target = res.list.find(it => {
    const a = cleanTitle(it.name).toLowerCase()
    const b = cleanTitle(musicInfo.name).toLowerCase()
    return a === b || a.includes(b) || b.includes(a)
  }) || res.list[0]
  if (!target) throw new Error('兜底搜索无结果')
  const out = await kwLyric.getLyric({ ...target, name: musicInfo.name, singer: musicInfo.singer, albumName: musicInfo.albumName })
  return { ...out, provider: 'kw-fallback' }
}

/**
 * 获取歌词：先用对应平台，失败或结果质量差时依次尝试 lrclib、酷我搜索兜底。
 * @returns {Promise<{lyric:string, tlyric:string, pic?:string, provider:string, weak?:boolean}>}
 */
async function getLyric (musicInfo, options = {}) {
  const errors = []
  const provider = PROVIDERS[musicInfo.source]
  const chain = []

  if (provider) chain.push({ name: musicInfo.source, fn: () => provider.getLyric(musicInfo) })
  chain.push({ name: 'lrclib', fn: () => getFromLrclib(musicInfo) })
  chain.push({ name: 'kw-fallback', fn: () => fallbackByKwSearch(musicInfo) })

  let weakResult = null
  for (const step of chain) {
    if (options.skip && options.skip.includes(step.name)) continue
    try {
      const res = await step.fn()
      if (!res || !res.lyric || !res.lyric.trim()) continue
      const out = { ...res, provider: res.provider || step.name }
      if (!isWeakLyric(res.lyric)) return out
      if (!weakResult) weakResult = { ...out, weak: true }
    } catch (err) {
      errors.push(`${step.name}: ${err.message}`)
    }
  }
  if (weakResult) return weakResult

  const err = new Error('歌词获取失败：' + errors.join(' | '))
  err.details = errors
  throw err
}

module.exports = { getLyric, PROVIDERS, isWeakLyric }
