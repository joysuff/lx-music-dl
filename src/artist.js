'use strict'

const { json } = require('./util/http')
const { formatPlayTime, sizeFormate, decodeName } = require('./util/tools')
const { searchOne } = require('./search')

/**
 * 歌手歌曲列表
 *
 * 只有酷狗、网易有可用的「艺人全部歌曲」接口，其余平台用「按歌手名搜索 + 歌手名过滤」
 * 聚合近似实现。列表项的字段结构与搜索结果完全一致，可直接交给 downloader 下载。
 */

const ARTIST_SOURCES = ['kg', 'wy']
const AGGREGATE_SOURCES = ['kw', 'tx', 'mg']

/** 明显不是原曲的条目，默认过滤 */
const NOISE = /(伴奏|纯音乐|instrumental|karaoke|off\s*vocal|消音)/i

function normalize (s) {
  return String(s || '')
    .toLowerCase()
    .replace(/&/g, '')
    .replace(/[\s\-_/、,，.·'"“”‘’()（）[\]【】]/g, '')
}

/** 从候选里挑最贴合输入名字的歌手，避免匹配到「周杰伦战队」这类 */
function pickArtist (candidates, name, nameKey, idKey) {
  const target = normalize(name)
  let best = null
  let bestScore = -Infinity
  candidates.forEach((it, i) => {
    const n = normalize(it[nameKey])
    let score = 0
    if (n === target) score = 100
    else if (n.includes(target) || target.includes(n)) {
      score = 60 - Math.min(40, Math.abs(n.length - target.length) * 3)
    }
    score -= i * 0.5 // 接口本身按相关度排序，同分时取靠前的
    if (score > bestScore) {
      bestScore = score
      best = { name: decodeName(it[nameKey]), id: String(it[idKey]), score: bestScore }
    }
  })
  return best
}

/* ------------------------------ 酷狗 ------------------------------ */

async function kgFindArtist (name) {
  const body = await json(
    `http://mobilecdn.kugou.com/api/v3/search/singer?keyword=${encodeURIComponent(name)}&page=1&pagesize=10`,
    { timeout: 12000 }
  )
  const list = (body && Array.isArray(body.data) ? body.data : [])
  if (!list.length) return null
  const artist = pickArtist(list, name, 'singername', 'singerid')
  if (!artist) return null
  return { ...artist, source: 'kg', total: null }
}

function fromKg (raw) {
  const types = []
  const _types = {}
  const add = (type, hash, size) => {
    if (!hash || !size) return
    const sz = sizeFormate(size)
    types.push({ type, size: sz, hash })
    _types[type] = { size: sz, hash }
  }
  add('128k', raw.hash, raw.filesize)
  add('320k', raw['320hash'], raw['320filesize'])
  add('flac', raw.sqhash, raw.sqfilesize)
  add('flac24bit', raw.hash_super, raw.filesize_super)

  const full = decodeName(raw.filename || '')
  const sep = full.indexOf(' - ')
  const singer = sep > 0 ? full.slice(0, sep) : ''
  const name = sep > 0 ? full.slice(sep + 3) : full
  const duration = Number(raw.duration) || 0

  return {
    source: 'kg',
    songmid: String(raw.audio_id || ''),
    id: String(raw.audio_id || ''),
    hash: raw.hash,
    albumId: String(raw.album_id || ''),
    name,
    singer,
    albumName: decodeName(raw.album_name || ''),
    interval: formatPlayTime(duration),
    duration,
    img: null,
    types,
    _types,
    typeUrl: {},
    _raw: raw,
  }
}

async function kgSongs (singerId, limit) {
  const pageSize = 200
  const raws = []
  const seen = new Set()
  let total = 0
  const target = Math.ceil(limit * 1.15) // 预留去重/过滤损耗

  for (let page = 1; page <= 30; page++) {
    const body = await json(
      `http://mobilecdn.kugou.com/api/v3/singer/song?singerid=${singerId}&page=${page}&pagesize=${pageSize}&sort=1`,
      { timeout: 15000 }
    )
    const data = (body && body.data) || {}
    const info = Array.isArray(data.info) ? data.info : []
    total = Number(data.total) || total
    if (!info.length) break
    for (const raw of info) {
      // 同一首歌在专辑版/单曲版里会重复，按「文件名+时长」去重
      const key = `${normalize(raw.filename)}|${Math.round((Number(raw.duration) || 0) / 5)}`
      if (seen.has(key)) continue
      seen.add(key)
      raws.push(raw)
    }
    if (raws.length >= target || raws.length >= total) break
  }

  return { raws: raws.slice(0, limit), total: total || raws.length }
}

/* ------------------------------ 网易 ------------------------------ */

async function wyFindArtist (name) {
  const body = await json(
    `https://music.163.com/api/search/get/web?s=${encodeURIComponent(name)}&type=100&limit=10&offset=0`,
    { headers: { Referer: 'https://music.163.com/' }, timeout: 12000 }
  )
  const list = (body && body.result && body.result.artists) || []
  if (!list.length) return null
  const artist = pickArtist(list, name, 'name', 'id')
  if (!artist) return null
  return { ...artist, source: 'wy' }
}

function fromWy (song) {
  const types = []
  const _types = {}
  const add = (type, media) => {
    if (!media || !media.size) return
    if (_types[type]) return
    const size = sizeFormate(media.size)
    types.push({ type, size })
    _types[type] = { size }
  }
  // 旧版字段是 hMusic/mMusic/lMusic/sqMusic/hrMusic，新版是 h/m/l/sq/hr
  const hr = song.hrMusic || song.hr
  const sq = song.sqMusic || song.sq
  const hq = song.hMusic || song.h
  const lq = song.lMusic || song.l

  if (hr && (hr.bitrate || 0) >= 900) add('flac24bit', hr)
  add('flac', sq)
  add('320k', hq)
  add('128k', lq || song.bMusic)

  const album = song.album || song.al || {}
  const artists = song.artists || song.ar || []
  const duration = (Number(song.duration || song.dt) || 0) / 1000
  const order = { '128k': 1, '320k': 2, flac: 3, flac24bit: 4 }
  types.sort((a, b) => (order[a.type] || 0) - (order[b.type] || 0))

  return {
    source: 'wy',
    songmid: song.id,
    id: song.id,
    name: decodeName(song.name),
    singer: artists.map(a => a.name).join('、'),
    albumName: decodeName(album.name || ''),
    albumId: album.id,
    interval: formatPlayTime(duration),
    duration,
    img: album.picUrl ? `${album.picUrl}?param=500y500` : null,
    types,
    _types,
    typeUrl: {},
    _raw: song,
  }
}

async function wySongs (artistId, limit) {
  const pageSize = 100
  const raws = []
  const seen = new Set()
  let total = 0
  const target = Math.ceil(limit * 1.15)

  for (let offset = 0; offset < Math.max(target, pageSize) && offset < 3000; offset += pageSize) {
    let body
    try {
      body = await json(
        `https://music.163.com/api/v1/artist/songs?id=${artistId}&offset=${offset}&limit=${pageSize}`,
        { headers: { Referer: 'https://music.163.com/' }, timeout: 15000 }
      )
    } catch {
      break
    }
    const songs = (body && Array.isArray(body.songs)) ? body.songs : []
    if (!songs.length) break
    if (!total && body && body.total) total = Number(body.total)
    for (const s of songs) {
      if (seen.has(s.id)) continue
      seen.add(s.id)
      raws.push(s)
    }
    if (songs.length < pageSize || raws.length >= target) break
  }

  // 该接口按专辑时间返回，改按热度排，让热门歌排在前面
  raws.sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0))
  return { raws: raws.slice(0, limit), total: total || raws.length }
}

/* ------------------------------ 搜索聚合（其他平台） ------------------------------ */

async function aggregateSongs (source, artistName, limit) {
  const target = normalize(artistName)
  const raws = []
  const seen = new Set()
  let total = null

  for (let page = 1; page <= 6 && raws.length < limit; page++) {
    let res
    try {
      res = await searchOne(source, artistName, page, 30)
    } catch {
      break
    }
    if (!res.list.length) break
    if (total == null) total = res.total
    for (const it of res.list) {
      if (!normalize(it.singer).includes(target)) continue
      if (seen.has(it.songmid)) continue
      seen.add(it.songmid)
      raws.push(it)
    }
    if (res.list.length < 30) break
  }

  return { raws: raws.slice(0, limit), total: total || raws.length, alreadyMusicInfo: true }
}

/* ------------------------------ 对外接口 ------------------------------ */

/**
 * 查询歌手并返回其歌曲列表（已去重、可选过滤伴奏）。
 * @param {string} artistName 歌手名
 * @param {object} options { source: 'kg'|'wy'|'kw'|'tx'|'mg'|'auto', limit, keepAll, match }
 * @returns {Promise<{artist:object, list:object[], total:number}>}
 */
async function listArtistSongs (artistName, options = {}) {
  const { limit = 100, keepAll = false, match = '' } = options
  let source = options.source || 'kg'
  if (source === 'all' || source === 'auto') source = 'kg'

  let artist = null
  let result = null

  if (ARTIST_SOURCES.includes(source)) {
    try {
      artist = source === 'kg' ? await kgFindArtist(artistName) : await wyFindArtist(artistName)
    } catch (err) {
      throw new Error(`查询歌手失败（${source}）: ${err.message}`)
    }
    if (!artist) throw new Error(`未找到歌手「${artistName}」`)
    const { raws, total } = source === 'kg'
      ? await kgSongs(artist.id, limit)
      : await wySongs(artist.id, limit)
    artist.total = total
    result = { raws, total, alreadyMusicInfo: false }
  } else if (AGGREGATE_SOURCES.includes(source)) {
    artist = { name: artistName, id: null, source, total: null }
    result = await aggregateSongs(source, artistName, limit)
    artist.total = result.total
  } else {
    throw new Error(`不支持的平台: ${source}（歌手列表可用 kg/wy，其他平台走搜索聚合）`)
  }

  let list = result.alreadyMusicInfo ? result.raws : result.raws.map(source === 'kg' ? fromKg : fromWy)
  if (!keepAll) list = list.filter(it => !NOISE.test(it.name))
  if (match) {
    const kw = normalize(match)
    list = list.filter(it => normalize(it.name).includes(kw) || normalize(it.albumName).includes(kw))
  }
  list = dedupe(list)

  return { artist, list, total: artist.total || list.length }
}

/** 同名同长度的视为同一首（保留更靠前的，即更热门的版本） */
function dedupe (list) {
  const seen = new Set()
  const out = []
  for (const it of list) {
    const key = `${normalize(it.name)}|${Math.round((it.duration || 0) / 5)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(it)
  }
  return out
}

module.exports = {
  listArtistSongs,
  ARTIST_SOURCES,
  AGGREGATE_SOURCES,
  normalize,
  kgSongToInfo: fromKg,
  wySongToInfo: fromWy,
}
