'use strict'

const { json } = require('./util/http')
const { formatPlayTime, decodeName } = require('./util/tools')
const { kgSongToInfo, wySongToInfo } = require('./artist')

/**
 * 歌单读取
 *
 * - 网易云：v6/playlist/detail 只返回前 10 首详情，但 trackIds 是完整的，
 *   再用 song/detail 分批（100 个/次）补全，因此公开歌单无需登录也能拿全。
 * - 酷狗：special/info 取元信息，special/song 分页取歌（200 首/页）。
 * - QQ 音乐：fcg_v8_playlist_cp 一次返回歌单内歌曲，但字段较少（无音质信息）。
 */

const WY_HEADERS = { Referer: 'https://music.163.com/' }
const KG_HEADERS = { Referer: 'https://www.kugou.com/' }
const QQ_HEADERS = { Referer: 'https://y.qq.com/' }

const PLATFORM_NAME = { wy: '网易云音乐', kg: '酷狗音乐', tx: 'QQ音乐' }

/** 这几个接口都有几率返回空，重试几次再报错 */
async function retry (fn, times = 3, delay = 400) {
  let lastErr
  for (let i = 0; i < times; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (i < times - 1) await new Promise(r => setTimeout(r, delay * (i + 1)))
    }
  }
  throw lastErr
}

/** 从链接或 ID 里解析平台与歌单 ID */
function parsePlaylistRef (input, hint) {
  const text = String(input || '').trim()
  if (!text) throw new Error('请提供歌单链接或 ID')

  if (/music\.163\.com/.test(text)) {
    const m = text.match(/[?&#]id=(\d+)/) || text.match(/playlist\/(\d+)/)
    if (!m) throw new Error('无法从链接里解析网易云歌单 ID')
    return { platform: 'wy', id: m[1] }
  }
  if (/kugou\.com/.test(text)) {
    const m = text.match(/special\/single\/(\d+)/) || text.match(/specialid=(\d+)/) || text.match(/plist\/list\/(\d+)/)
    if (!m) throw new Error('无法从链接里解析酷狗歌单 ID')
    return { platform: 'kg', id: m[1] }
  }
  if (/y\.qq\.com|qq\.com/.test(text)) {
    const m = text.match(/playlist\/([A-Za-z0-9]+)/) || text.match(/disstid=([A-Za-z0-9]+)/)
    if (!m) throw new Error('无法从链接里解析 QQ 音乐歌单 ID')
    return { platform: 'tx', id: m[1] }
  }
  const explicit = text.match(/^(wy|kg|tx)\s*[:：]\s*(.+)$/i)
  if (explicit) return { platform: explicit[1].toLowerCase(), id: explicit[2].trim() }
  if (/^\d+$/.test(text)) {
    const platform = hint && hint !== 'all' ? String(hint).split(/[,，\s]+/)[0] : 'wy'
    return { platform, id: text }
  }
  throw new Error('无法识别的歌单地址，请贴歌单链接，或用 wy:ID / kg:ID / tx:ID 指定')
}

/* ------------------------------ 网易云 ------------------------------ */

async function fetchWy (id, limit) {
  const p = await retry(async () => {
    const meta = await json(
      `https://music.163.com/api/v6/playlist/detail?id=${encodeURIComponent(id)}&n=1000&s=0`,
      { headers: WY_HEADERS, timeout: 20000 }
    )
    if (!meta || !meta.playlist) throw new Error('网易云歌单不存在，或需要登录才能查看（比如“我喜欢的音乐”）')
    return meta.playlist
  })

  let ids = (p.trackIds || []).map(x => (typeof x === 'object' ? x.id : x)).filter(Boolean)
  if (!ids.length) ids = (p.tracks || []).map(t => t.id)

  const max = limit ? Math.min(limit, ids.length) : ids.length
  const songs = []

  // 详情接口 100 首一批，返回顺序不保证，按 trackIds 顺序重排
  for (let i = 0; i < max; i += 100) {
    const chunk = ids.slice(i, Math.min(i + 100, max))
    const body = await retry(() => json(
      `https://music.163.com/api/song/detail?ids=[${chunk.join(',')}]`,
      { headers: WY_HEADERS, timeout: 20000 }
    ))
    const map = new Map((body.songs || []).map(s => [String(s.id), s]))
    for (const sid of chunk) {
      const s = map.get(String(sid))
      if (s) songs.push(wySongToInfo(s))
    }
  }

  return {
    platform: 'wy',
    id,
    name: decodeName(p.name),
    cover: p.coverImgUrl || null,
    total: ids.length,
    songs,
  }
}

/* ------------------------------ 酷狗 ------------------------------ */

async function fetchKg (id, limit) {
  const d = await retry(async () => {
    const info = await json(
      `http://mobilecdn.kugou.com/api/v3/special/info?specialid=${encodeURIComponent(id)}`,
      { headers: KG_HEADERS, timeout: 15000 }
    )
    if (!info || !info.data) throw new Error('酷狗歌单不存在或已下架')
    return info.data
  })

  const total = Number(d.songcount) || 0
  const max = limit ? Math.min(limit, total) : total
  const pageSize = 200
  const raws = []

  for (let page = 1; page <= 30 && raws.length < max; page++) {
    const body = await json(
      `http://mobilecdn.kugou.com/api/v3/special/song?specialid=${encodeURIComponent(id)}&page=${page}&pagesize=${pageSize}`,
      { headers: KG_HEADERS, timeout: 20000 }
    )
    const list = (body.data && body.data.info) || []
    if (!list.length) break
    raws.push(...list)
    if (list.length < pageSize) break
  }

  const cover = d.imgurl ? String(d.imgurl).replace('{size}', '480') : null
  return {
    platform: 'kg',
    id,
    name: decodeName(d.specialname || `酷狗歌单 ${id}`),
    cover,
    total: total || raws.length,
    songs: raws.slice(0, max).map(kgSongToInfo),
  }
}

/* ------------------------------ QQ 音乐 ------------------------------ */

function qqSongToInfo (s) {
  const duration = Number(s.interval) || 0
  const singer = (s.singer || []).map(x => x && x.name).filter(Boolean).join('、') || s.singername || ''
  return {
    source: 'tx',
    songmid: s.songmid,
    id: s.songid || s.songmid,
    name: decodeName(s.songname || s.name),
    singer,
    albumName: decodeName(s.albumname || ''),
    albumMid: s.albummid,
    interval: formatPlayTime(duration),
    duration,
    img: s.albummid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${s.albummid}.jpg` : null,
    types: [],
    _types: {},
    typeUrl: {},
    _raw: s,
  }
}

async function fetchQq (id, limit) {
  const cd = await retry(async () => {
    const body = await json(
      `https://c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg?id=${encodeURIComponent(id)}&format=json&g_tk=5381&platform=yqq.json&needNewCode=0`,
      { headers: QQ_HEADERS, timeout: 20000 }
    )
    const item = body && body.data && body.data.cdlist && body.data.cdlist[0]
    if (!item) throw new Error('QQ 音乐歌单不存在，或需要登录才能查看')
    return item
  })

  const all = (cd.songlist || []).map(qqSongToInfo)
  return {
    platform: 'tx',
    id,
    name: decodeName(cd.dissname || cd.disstname || `QQ 歌单 ${id}`),
    cover: cd.logo || null,
    total: Number(cd.songnum) || all.length,
    songs: limit ? all.slice(0, limit) : all,
  }
}

/**
 * 读取歌单
 * @param {string|object} ref 链接/ID 字符串，或 { platform, id }
 * @param {object} options { limit }
 */
async function getPlaylist (ref, options = {}) {
  const parsed = typeof ref === 'string' ? parsePlaylistRef(ref, options.platform) : ref
  const limit = Number(options.limit) || 0
  let data

  if (parsed.platform === 'wy') data = await fetchWy(parsed.id, limit)
  else if (parsed.platform === 'kg') data = await fetchKg(parsed.id, limit)
  else if (parsed.platform === 'tx') data = await fetchQq(parsed.id, limit)
  else throw new Error(`不支持的歌单平台: ${parsed.platform}（可用 wy / kg / tx）`)

  if (!data.songs.length) throw new Error(`歌单「${data.name}」里没有可读取的歌曲`)
  data.platformName = PLATFORM_NAME[data.platform] || data.platform
  return data
}

module.exports = { getPlaylist, parsePlaylistRef, PLATFORM_NAME }
