'use strict'

const { json } = require('../util/http')
const { decodeName, formatPlayTime } = require('../util/tools')

/**
 * 酷我音乐搜索（接口来自 lx-music-desktop 内置实现，实测可用）
 * 返回的 musicInfo 字段与洛雪客户端保持一致，音源脚本可直接消费。
 */

const regExp = /level:(\w+),bitrate:(\d+),format:(\w+),size:([\w.]+)/

function parseQuality (nMinfo) {
  const types = []
  const _types = {}
  if (!nMinfo) return { types, _types }
  for (const part of nMinfo.split(';')) {
    const m = part.match(regExp)
    if (!m) continue
    const bitrate = m[2]
    const size = m[4]
    let type = null
    if (bitrate === '4000') type = 'flac24bit'
    else if (bitrate === '2000') type = 'flac'
    else if (bitrate === '320') type = '320k'
    else if (bitrate === '128') type = '128k'
    if (!type || _types[type]) continue
    types.push({ type, size })
    _types[type] = { size }
  }
  // 从低到高排序，便于展示
  const order = { '128k': 1, '320k': 2, flac: 3, flac24bit: 4 }
  types.sort((a, b) => (order[a.type] || 0) - (order[b.type] || 0))
  return { types, _types }
}

async function search (keyword, page = 1, limit = 20) {
  const url = 'http://search.kuwo.cn/r.s'
    + `?client=kt&all=${encodeURIComponent(keyword)}&pn=${page - 1}&rn=${limit}`
    + '&uid=794762570&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1'
    + '&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1'

  const body = await json(url, { timeout: 15000 })
  const raw = body && body.abslist
  if (!Array.isArray(raw)) throw new Error('酷我搜索返回格式异常')

  const list = []
  for (const info of raw) {
    if (!info || !info.MUSICRID) continue
    const { types, _types } = parseQuality(info.N_MINFO || info.MINFO || '')
    const songmid = String(info.MUSICRID).replace('MUSIC_', '')
    const duration = Number(info.DURATION) || 0
    list.push({
      source: 'kw',
      songmid,
      id: songmid,
      name: decodeName(info.SONGNAME),
      singer: decodeName(String(info.ARTIST || '').replace(/&/g, '、')),
      albumName: decodeName(info.ALBUM || ''),
      albumId: String(info.ALBUMID || ''),
      interval: formatPlayTime(duration),
      duration,
      img: null,
      types,
      _types,
      typeUrl: {},
      _raw: info,
    })
  }

  const total = Number(body.TOTAL) || list.length
  return { source: 'kw', list, total, page, allPage: Math.ceil(total / limit) }
}

module.exports = { search }
