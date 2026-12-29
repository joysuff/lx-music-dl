'use strict'

const { json } = require('../util/http')
const { decodeName, formatPlayTime, sizeFormate } = require('../util/tools')

/** 酷狗音乐搜索（songsearch.kugou.com，无需签名） */

function formatSingerName (singers) {
  if (!Array.isArray(singers)) return decodeName(String(singers || ''))
  return decodeName(singers.map(s => s && s.name).filter(Boolean).join('、'))
}

function filterData (raw) {
  const types = []
  const _types = {}
  if (raw.FileSize) {
    const size = sizeFormate(raw.FileSize)
    types.push({ type: '128k', size, hash: raw.FileHash })
    _types['128k'] = { size, hash: raw.FileHash }
  }
  if (raw.HQFileSize) {
    const size = sizeFormate(raw.HQFileSize)
    types.push({ type: '320k', size, hash: raw.HQFileHash })
    _types['320k'] = { size, hash: raw.HQFileHash }
  }
  if (raw.SQFileSize) {
    const size = sizeFormate(raw.SQFileSize)
    types.push({ type: 'flac', size, hash: raw.SQFileHash })
    _types.flac = { size, hash: raw.SQFileHash }
  }
  if (raw.ResFileSize) {
    const size = sizeFormate(raw.ResFileSize)
    types.push({ type: 'flac24bit', size, hash: raw.ResFileHash })
    _types.flac24bit = { size, hash: raw.ResFileHash }
  }
  const duration = Number(raw.Duration) || 0
  return {
    source: 'kg',
    songmid: String(raw.Audioid || ''),
    id: String(raw.Audioid || ''),
    hash: raw.FileHash,
    albumId: String(raw.AlbumID || ''),
    albumAudioId: String(raw.MixSongID || ''),
    name: decodeName(`${raw.OriSongName || raw.SongName || ''}${raw.Suffix ? ` ${raw.Suffix}` : ''}`),
    singer: formatSingerName(raw.Singers),
    albumName: decodeName(raw.AlbumName || ''),
    interval: formatPlayTime(duration),
    duration,
    img: raw.Image ? String(raw.Image).replace('{size}', '480') : null,
    types,
    _types,
    typeUrl: {},
    _raw: raw,
  }
}

async function search (keyword, page = 1, limit = 20) {
  const url = 'http://songsearch.kugou.com/song_search_v2'
    + `?platform=AndroidFilter&iscorrection=1&keyword=${encodeURIComponent(keyword)}`
    + `&hifiquality=0&pagesize=${limit}&PrivilegeFilter=0&page=${page}`

  const body = await json(url, { timeout: 15000 })
  if (!body || body.error_code !== 0) throw new Error(`酷狗搜索失败: ${body && body.error_code}`)

  const raw = (body.data && body.data.lists) || []
  const seen = new Set()
  const list = []
  for (const item of raw) {
    const push = (it) => {
      const key = `${it.Audioid}${it.FileHash}`
      if (!it.FileHash || seen.has(key)) return
      seen.add(key)
      list.push(filterData(it))
    }
    push(item)
    for (const child of item.Grp || []) push(child)
  }

  const total = Number(body.data && body.data.total) || list.length
  return { source: 'kg', list, total, page, allPage: Math.ceil(total / limit) }
}

module.exports = { search }
