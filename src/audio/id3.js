'use strict'

/**
 * ID3v2.3 读写（适用于 MP3 与 ADTS AAC）。
 * 写入：标题 / 艺术家 / 专辑 / 歌词(USLT) / 封面(APIC)
 */

const fs = require('fs')
const { isId3, id3Size } = require('./probe')

function syncsafe (buf, offset) {
  return ((buf[offset] & 0x7f) << 21) | ((buf[offset + 1] & 0x7f) << 14) | ((buf[offset + 2] & 0x7f) << 7) | (buf[offset + 3] & 0x7f)
}

function encodeSyncsafe (n) {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])
}

/** 解析已有 ID3v2 标签，返回帧列表 */
function parseId3v2 (buf) {
  if (!isId3(buf)) return null
  const version = buf[3]
  const flags = buf[5]
  const size = id3Size(buf)
  const end = Math.min(10 + size, buf.length)
  let pos = 10

  // 扩展头
  if (flags & 0x40) {
    if (version === 4) pos += syncsafe(buf, pos)
    else pos += 4 + buf.readUInt32BE(pos)
  }

  const frames = []
  const headerLen = version === 2 ? 6 : 10
  while (pos + headerLen <= end) {
    const id = buf.toString('latin1', pos, pos + (version === 2 ? 3 : 4))
    if (!/^[A-Z0-9]+$/.test(id)) break
    let frameSize
    if (version === 2) {
      frameSize = (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5]
    } else if (version === 4) {
      frameSize = syncsafe(buf, pos + 4)
    } else {
      frameSize = buf.readUInt32BE(pos + 4)
    }
    if (frameSize <= 0 || pos + headerLen + frameSize > end) break
    const data = buf.subarray(pos + headerLen, pos + headerLen + frameSize)
    frames.push({ id, flags: version === 2 ? 0 : buf.readUInt16BE(pos + (version === 2 ? 3 : 8)), data: Buffer.from(data) })
    pos += headerLen + frameSize
  }

  return { version, flags, frames, totalSize: 10 + size + ((buf[5] & 0x10) ? 10 : 0) }
}

function textFrame (id, text) {
  const body = Buffer.concat([Buffer.from([0x01]), Buffer.from('\ufeff' + text, 'utf16le')])
  return buildFrame(id, body)
}

function usltFrame (lyric, lang = 'eng') {
  // 描述符与正文各自带 UTF-16 BOM，兼容性最好（ffmpeg/iTunes 均按此解析）
  const desc = Buffer.from('\ufeff\0', 'utf16le')
  const body = Buffer.concat([
    Buffer.from([0x01]),
    Buffer.from(lang, 'latin1'),
    desc,
    Buffer.from('\ufeff' + lyric, 'utf16le'),
  ])
  return buildFrame('USLT', body)
}

function apicFrame (picBuf, mime) {
  const mimeBuf = Buffer.from(mime || 'image/jpeg', 'latin1')
  const body = Buffer.concat([
    Buffer.from([0x00]),
    mimeBuf,
    Buffer.from([0x00]),
    Buffer.from([0x03]), // front cover
    Buffer.from([0x00]), // empty description
    picBuf,
  ])
  return buildFrame('APIC', body)
}

function buildFrame (id, body) {
  const header = Buffer.alloc(10)
  header.write(id, 0, 4, 'latin1')
  header.writeUInt32BE(body.length, 4)
  header.writeUInt16BE(0, 8)
  return Buffer.concat([header, body])
}

function buildTag (frames) {
  const body = Buffer.concat(frames)
  const padding = Buffer.alloc(2048)
  const header = Buffer.alloc(10)
  header.write('ID3', 0, 'latin1')
  header[3] = 3 // v2.3
  header[4] = 0
  header[5] = 0
  encodeSyncsafe(body.length + padding.length).copy(header, 6)
  return Buffer.concat([header, body, padding])
}

/** 去掉文件末尾的 ID3v1 标签 */
function stripId3v1 (buf, end) {
  if (end >= 128 && buf.toString('latin1', end - 128, end - 125) === 'TAG') return end - 128
  return end
}

/**
 * 写入 ID3v2 标签
 * @param {string} filePath
 * @param {{title?:string, artist?:string, album?:string, lyric?:string, picture?:{buf:Buffer,mime:string}}} meta
 */
function embed (filePath, meta) {
  const buf = fs.readFileSync(filePath)
  const old = parseId3v2(buf)
  const audioStart = old ? old.totalSize : 0
  const audioEnd = stripId3v1(buf, buf.length)
  const audio = buf.subarray(audioStart, audioEnd)

  const dropIds = new Set(['TIT2', 'TPE1', 'TALB', 'APIC', 'USLT', 'TT2', 'TP1', 'TAL', 'PIC', 'ULT'])
  const kept = []
  if (old) {
    for (const f of old.frames) {
      if (!dropIds.has(f.id)) kept.push(buildFrame(f.id, f.data))
    }
  }

  const frames = []
  if (meta.title) frames.push(textFrame('TIT2', meta.title))
  if (meta.artist) frames.push(textFrame('TPE1', meta.artist))
  if (meta.album) frames.push(textFrame('TALB', meta.album))
  if (meta.lyric) frames.push(usltFrame(meta.lyric))
  if (meta.picture && meta.picture.buf && meta.picture.buf.length) {
    frames.push(apicFrame(meta.picture.buf, meta.picture.mime))
  }

  const tag = buildTag([...frames, ...kept])
  fs.writeFileSync(filePath, Buffer.concat([tag, audio]))
  return { tagSize: tag.length, frames: frames.length }
}

module.exports = { embed, parseId3v2, buildTag, textFrame, usltFrame, apicFrame }
