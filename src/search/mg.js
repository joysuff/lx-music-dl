'use strict'

const crypto = require('crypto')
const { json } = require('../util/http')
const { formatPlayTime, sizeFormate } = require('../util/tools')

/** 咪咕音乐搜索（jadeite v3 接口，md5 头部签名） */

const DEVICE_ID = '963B7AA0D21511ED807EE5846EC87D20'
const SIGNATURE_MD5 = '6cdc72a439cef99a3418d2a78aa28c73'
const SIGN_SALT = 'yyapp2d16148780a1dcc7408e06336b98cfd50'

function createSignature (time, str) {
  const sign = crypto.createHash('md5').update(`${str}${SIGNATURE_MD5}${SIGN_SALT}${DEVICE_ID}${time}`).digest('hex')
  return { sign, deviceId: DEVICE_ID }
}

function handleItem (data) {
  if (!data.songId || !data.copyrightId) return null
  const types = []
  const _types = {}
  for (const f of data.audioFormats || []) {
    const size = sizeFormate(f.asize != null ? f.asize : f.isize)
    const map = { PQ: '128k', HQ: '320k', SQ: 'flac', ZQ24: 'flac24bit' }
    const type = map[f.formatType]
    if (!type || _types[type]) continue
    types.push({ type, size })
    _types[type] = { size }
  }
  let img = data.img3 || data.img2 || data.img1 || null
  if (img && !/https?:/.test(img)) img = 'http://d.musicapp.migu.cn' + img
  const duration = Number(data.duration) || 0
  return {
    source: 'mg',
    songmid: String(data.songId),
    id: String(data.songId),
    copyrightId: data.copyrightId,
    name: data.name,
    singer: (data.singerList || []).map(s => s.name).filter(Boolean).join('、'),
    albumName: data.album || '',
    albumId: data.albumId,
    interval: formatPlayTime(duration),
    duration,
    img,
    types,
    _types,
    typeUrl: {},
    _raw: data,
  }
}

async function search (keyword, page = 1, limit = 20) {
  const time = String(Date.now())
  const { sign, deviceId } = createSignature(time, keyword)
  const searchSwitch = encodeURIComponent(JSON.stringify({
    song: 1, album: 0, singer: 0, tagSong: 1, mvSong: 0, bestShow: 1, songlist: 0, lyricSong: 0,
  }))
  const url = 'https://jadeite.migu.cn/music_search/v3/search/searchAll'
    + `?isCorrect=0&isCopyright=1&searchSwitch=${searchSwitch}`
    + `&pageSize=${limit}&text=${encodeURIComponent(keyword)}&pageNo=${page}&sort=0&sid=USS`

  const body = await json(url, {
    headers: {
      uiVersion: 'A_music_3.6.1',
      deviceId,
      timestamp: time,
      sign,
      channel: '0146921',
      'User-Agent': 'Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
    },
    timeout: 15000,
  })

  if (!body || body.code !== '000000') throw new Error('咪咕搜索失败: ' + JSON.stringify(body).slice(0, 200))
  const resultData = body.songResultData || { resultList: [], totalCount: 0 }
  const list = []
  const seen = new Set()
  for (const group of resultData.resultList || []) {
    for (const item of group || []) {
      if (seen.has(item.copyrightId)) continue
      const parsed = handleItem(item)
      if (!parsed) continue
      seen.add(item.copyrightId)
      list.push(parsed)
    }
  }
  const total = Number(resultData.totalCount) || list.length
  return { source: 'mg', list, total, page, allPage: Math.ceil(total / limit) }
}

module.exports = { search, createSignature }
