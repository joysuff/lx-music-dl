'use strict'

const fs = require('fs')
const { probe } = require('./probe')
const id3 = require('./id3')
const flac = require('./flac')
const m4a = require('./m4a')
const { imageSize } = require('./image')

/**
 * 按真实容器格式写入标签。
 * @param {string} filePath
 * @param {{title?:string,artist?:string,album?:string,lyric?:string,picture?:{buf:Buffer,mime:string}}} meta
 */
function embedTags (filePath, meta) {
  const fd = fs.openSync(filePath, 'r')
  const head = Buffer.alloc(4096)
  const read = fs.readSync(fd, head, 0, 4096, 0)
  fs.closeSync(fd)

  const info = probe(head.subarray(0, read))
  const payload = { ...meta }
  if (payload.picture && payload.picture.buf) {
    payload.size = imageSize(payload.picture.buf)
  }

  switch (info.container) {
    case 'mp3':
    case 'aac':
      id3.embed(filePath, payload)
      break
    case 'flac':
      flac.embed(filePath, payload)
      break
    case 'm4a':
      m4a.embed(filePath, payload)
      break
    default:
      throw new Error(`不支持的音频格式: ${info.container}`)
  }
  return info
}

module.exports = { embedTags, probe }
