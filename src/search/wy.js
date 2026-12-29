'use strict'

const crypto = require('crypto')
const { json } = require('../util/http')
const { formatPlayTime, sizeFormate } = require('../util/tools')

/** 网易云音乐搜索（eapi 加密，接口与官方客户端一致） */

const EAPI_KEY = 'e82ckenh8dichen8'

function eapi (url, object) {
  const text = typeof object === 'object' ? JSON.stringify(object) : object
  const digest = crypto.createHash('md5').update(`nobody${url}use${text}md5forencrypt`).digest('hex')
  const data = `${url}-36cd479b6b5-${text}-36cd479b6b5-${digest}`
  const cipher = crypto.createCipheriv('aes-128-ecb', EAPI_KEY, '')
  const params = Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()]).toString('hex').toUpperCase()
  return { params }
}

function handleItem (item) {
  if (!item || !item.id) return null
  const types = []
  const _types = {}
  const priv = item.privilege || {}
  const maxbr = Number(priv.maxbr) || 0

  if ((priv.maxBrLevel === 'hires' || maxbr >= 999000) && item.hr) {
    const size = sizeFormate(item.hr.size)
    types.push({ type: 'flac24bit', size })
    _types.flac24bit = { size }
  }
  switch (maxbr) {
    case 999000:
      if (item.sq) {
        const size = sizeFormate(item.sq.size)
        types.push({ type: 'flac', size })
        _types.flac = { size }
      }
    // falls through
    case 320000:
      if (item.h) {
        const size = sizeFormate(item.h.size)
        types.push({ type: '320k', size })
        _types['320k'] = { size }
      }
    // falls through
    case 192000:
    case 128000:
      if (item.l) {
        const size = sizeFormate(item.l.size)
        types.push({ type: '128k', size })
        _types['128k'] = { size }
      }
  }

  const album = item.al || {}
  const duration = Number(item.dt) / 1000 || 0
  const order = { '128k': 1, '320k': 2, flac: 3, flac24bit: 4 }
  types.sort((a, b) => (order[a.type] || 0) - (order[b.type] || 0))
  return {
    source: 'wy',
    songmid: item.id,
    id: item.id,
    name: item.name,
    singer: (item.ar || []).map(a => a.name).join('、'),
    albumName: album.name || '',
    albumId: album.id,
    interval: formatPlayTime(duration),
    duration,
    img: album.picUrl ? `${album.picUrl}?param=500y500` : null,
    types,
    _types,
    typeUrl: {},
    _raw: item,
  }
}

async function search (keyword, page = 1, limit = 20) {
  // 注意：/api/search/song/list/page 现在固定返回 400「搜索结果空」，改用老的 cloudsearch/pc
  const api = '/api/cloudsearch/pc'
  const payload = {
    s: keyword,
    type: 1,
    offset: limit * (page - 1),
    limit,
    total: true,
  }
  const body = await json('http://interface.music.163.com/eapi/batch', {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36',
      origin: 'https://music.163.com',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(eapi(api, payload)),
    timeout: 15000,
  })

  const result = body && body.result
  if (!result) throw new Error('网易云搜索失败: ' + JSON.stringify(body).slice(0, 200))
  const list = (result.songs || []).map(handleItem).filter(Boolean)
  const total = Number(result.songCount) || list.length
  return { source: 'wy', list, total, page, allPage: Math.ceil(total / limit) }
}

module.exports = { search, eapi }
