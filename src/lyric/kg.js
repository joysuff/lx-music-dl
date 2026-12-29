'use strict'

const { json } = require('../util/http')
const { buildLrc, cleanLyricText } = require('./kw')
const { timeToSeconds } = require('../util/tools')

/** 酷狗歌词：先用 hash 匹配歌词 id，再取 LRC 文本 */

const HEADERS = {
  'KG-RC': '1',
  'KG-THash': 'expand_search_manager.cpp:852736169:451',
  'User-Agent': 'KuGou2012-9020-ExpandSearchManager',
}

async function getLyric (musicInfo) {
  const hash = musicInfo.hash || (musicInfo._types && musicInfo._types['128k'] && musicInfo._types['128k'].hash)
  if (!hash) throw new Error('酷狗歌词缺少 hash')

  const timeMs = (Number(musicInfo.duration) || timeToSeconds(musicInfo.interval)) * 1000
  const keyword = `${musicInfo.singer || ''} - ${musicInfo.name || ''}`
  const searchUrl = 'http://lyrics.kugou.com/search'
    + `?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(keyword)}`
    + `&hash=${encodeURIComponent(hash)}&timelength=${Math.round(timeMs)}&lrctxt=1`

  const searchBody = await json(searchUrl, { headers: HEADERS, timeout: 15000 })
  const candidate = searchBody && searchBody.candidates && searchBody.candidates[0]
  if (!candidate) throw new Error('酷狗未找到歌词')

  const dlUrl = 'http://lyrics.kugou.com/download'
    + `?ver=1&client=pc&id=${encodeURIComponent(candidate.id)}`
    + `&accesskey=${encodeURIComponent(candidate.accesskey)}&fmt=lrc&charset=utf8`

  const dlBody = await json(dlUrl, { headers: HEADERS, timeout: 15000 })
  if (!dlBody || !dlBody.content) throw new Error('酷狗歌词下载失败')
  const lyric = cleanLyricText(Buffer.from(dlBody.content, 'base64').toString('utf8'))
  if (!lyric.trim()) throw new Error('酷狗歌词为空')

  return {
    lyric: lyric.includes('[ti:') ? lyric : buildLrc(lyric.split('\n').filter(Boolean), {
      title: musicInfo.name, artist: musicInfo.singer, album: musicInfo.albumName,
    }),
    tlyric: '',
    pic: musicInfo.img || null,
  }
}

module.exports = { getLyric }
