'use strict'

const crypto = require('crypto')
const { json } = require('../util/http')
const { formatPlayTime, sizeFormate, formatSingerName } = require('../util/tools')

/**
 * QQ 音乐搜索。
 * 使用 PC 客户端的 musics.fcg 接口，sign 为 QQ 音乐的 zzc 签名算法。
 */

const PART_1_INDEXES = [23, 14, 6, 36, 16, 40, 7, 19]
const PART_2_INDEXES = [16, 1, 32, 12, 19, 27, 8, 5]
const SCRAMBLE_VALUES = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179]

function zzcSign (text) {
  const hash = crypto.createHash('sha1').update(text).digest('hex')
  const part1 = PART_1_INDEXES.map(i => hash[i]).join('')
  const part2 = PART_2_INDEXES.map(i => hash[i]).join('')
  const part3 = SCRAMBLE_VALUES.map((v, i) => v ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16))
  const b64 = Buffer.from(part3).toString('base64').replace(/[\\/+=]/g, '')
  return `zzc${part1}${b64}${part2}`.toLowerCase()
}

function getSearchId () {
  let guid = ''
  for (let i = 0; i < 32; i++) guid += Math.floor(Math.random() * 16).toString(16)
  return guid.toUpperCase() + String(Math.floor(Math.random() * 100000)).padStart(5, '0')
}

function handleItem (item) {
  if (!item || !item.file || !item.file.media_mid) return null
  const file = item.file
  const types = []
  const _types = {}
  if (file.size_128mp3) {
    const size = sizeFormate(file.size_128mp3)
    types.push({ type: '128k', size })
    _types['128k'] = { size }
  }
  if (file.size_320mp3) {
    const size = sizeFormate(file.size_320mp3)
    types.push({ type: '320k', size })
    _types['320k'] = { size }
  }
  if (file.size_flac) {
    const size = sizeFormate(file.size_flac)
    types.push({ type: 'flac', size })
    _types.flac = { size }
  }
  if (file.size_hires) {
    const size = sizeFormate(file.size_hires)
    types.push({ type: 'flac24bit', size })
    _types.flac24bit = { size }
  }
  const albumMid = (item.album && item.album.mid) || ''
  const duration = Number(item.interval) || 0
  return {
    source: 'tx',
    songmid: item.mid,
    id: item.mid,
    songId: item.id,
    strMediaMid: file.media_mid,
    albumMid,
    albumId: albumMid,
    name: item.title || item.name,
    singer: formatSingerName(item.singer, 'name'),
    albumName: (item.album && item.album.name) || '',
    interval: formatPlayTime(duration),
    duration,
    img: albumMid
      ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`
      : (item.singer && item.singer.length ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${item.singer[0].mid}.jpg` : null),
    types,
    _types,
    typeUrl: {},
    _raw: item,
  }
}

async function search (keyword, page = 1, limit = 20) {
  const payload = {
    comm: {
      _channelid: '0',
      _os_version: '6.2.9200-2',
      ct: '19',
      cv: '2151',
      guid: '1F70E520B2EAA7D25E11760783C53CA9',
      patch: '118',
      psrf_access_token_expiresAt: 0,
      psrf_qqaccess_token: '',
      psrf_qqopenid: '',
      psrf_qqunionid: '',
      tmeAppID: 'qqmusic',
      tmeLoginType: 0,
      uin: '0',
      wid: '7223299733393904640',
    },
    'music.search.SearchCgiService': {
      module: 'music.search.SearchCgiService',
      method: 'DoSearchForQQMusicDesktop',
      param: {
        grp: 1,
        num_per_page: limit,
        page_num: page,
        query: keyword,
        remoteplace: 'txt.newclient.top',
        search_type: 0,
        searchid: getSearchId(),
      },
    },
  }

  const sign = zzcSign(JSON.stringify(payload))
  const body = await json(`https://u.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`, {
    method: 'POST',
    headers: { 'User-Agent': 'QQMusic 14090508(android 12)', 'Content-Type': 'application/json' },
    body: payload,
    timeout: 20000,
  })

  const req = body && (body['music.search.SearchCgiService'] || body.req)
  if (!req || (body.code !== 0 && body.code !== undefined) || (req.code !== 0 && req.code !== undefined)) {
    throw new Error('QQ 音乐搜索失败: ' + JSON.stringify(body).slice(0, 200))
  }
  const data = req.data || {}
  const rawList = (data.body && data.body.song && data.body.song.list) || []
  const list = rawList.map(handleItem).filter(Boolean)
  const total = (data.meta && data.meta.sum) || list.length
  return { source: 'tx', list, total, page, allPage: Math.ceil(total / limit) }
}

module.exports = { search, zzcSign }
