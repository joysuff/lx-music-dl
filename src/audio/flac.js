'use strict'

/**
 * FLAC 元数据写入：Vorbis Comment（标题/艺术家/专辑/歌词）+ PICTURE（封面）
 */

const fs = require('fs')

const BLOCK_STREAMINFO = 0
const BLOCK_VORBIS_COMMENT = 4
const BLOCK_PICTURE = 6

function parseBlocks (buf) {
  if (buf.toString('latin1', 0, 4) !== 'fLaC') throw new Error('不是有效的 FLAC 文件')
  let pos = 4
  const blocks = []
  while (pos + 4 <= buf.length) {
    const header = buf[pos]
    const last = (header & 0x80) !== 0
    const type = header & 0x7f
    const size = buf.readUIntBE(pos + 1, 3)
    if (pos + 4 + size > buf.length) break
    blocks.push({ type, last, data: buf.subarray(pos + 4, pos + 4 + size) })
    pos += 4 + size
    if (last) break
  }
  return { blocks, audioStart: pos }
}

function buildVorbisComment (tags) {
  const vendor = Buffer.from('lx-music-dl', 'utf8')
  const entries = Object.entries(tags)
    .filter(([, v]) => v != null && String(v).length > 0)
    .map(([k, v]) => Buffer.from(`${k.toUpperCase()}=${String(v)}`, 'utf8'))

  const parts = []
  const lenBuf = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }
  parts.push(lenBuf(vendor.length), vendor, lenBuf(entries.length))
  for (const e of entries) parts.push(lenBuf(e.length), e)
  return Buffer.concat(parts)
}

function buildPicture (pic, size) {
  const mime = Buffer.from(pic.mime || 'image/jpeg', 'utf8')
  const desc = Buffer.alloc(0)
  const head = Buffer.alloc(4)
  const parts = []
  const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
  head.writeUInt32BE(3) // front cover
  parts.push(head)
  parts.push(be(mime.length), mime)
  parts.push(be(desc.length), desc)
  parts.push(be(size.width || 0), be(size.height || 0), be(size.depth || 24), be(0))
  parts.push(be(pic.buf.length), pic.buf)
  return Buffer.concat(parts)
}

function blockHeader (type, size, last) {
  const b = Buffer.alloc(4)
  b[0] = (last ? 0x80 : 0) | type
  b.writeUIntBE(size, 1, 3)
  return b
}

/**
 * @param {string} filePath
 * @param {{title?:string,artist?:string,album?:string,lyric?:string,picture?:{buf:Buffer,mime:string},size?:{width:number,height:number,depth:number}}} meta
 */
function embed (filePath, meta) {
  const buf = fs.readFileSync(filePath)
  const { blocks, audioStart } = parseBlocks(buf)

  const tags = {
    TITLE: meta.title,
    ARTIST: meta.artist,
    ALBUM: meta.album,
    LYRICS: meta.lyric,
    ENCODER: 'lx-music-dl',
  }
  const commentBlock = { type: BLOCK_VORBIS_COMMENT, data: buildVorbisComment(tags) }
  const pictureBlock = meta.picture && meta.picture.buf && meta.picture.buf.length
    ? { type: BLOCK_PICTURE, data: buildPicture(meta.picture, meta.size || {}) }
    : null

  // 保留除 VORBIS_COMMENT / PICTURE 之外的块，STREAMINFO 必须在最前
  const kept = blocks.filter(b => b.type !== BLOCK_VORBIS_COMMENT && b.type !== BLOCK_PICTURE)
  const ordered = []
  const streamInfo = kept.find(b => b.type === BLOCK_STREAMINFO)
  if (streamInfo) ordered.push(streamInfo)
  ordered.push(commentBlock)
  if (pictureBlock) ordered.push(pictureBlock)
  for (const b of kept) if (b.type !== BLOCK_STREAMINFO) ordered.push(b)

  const out = [Buffer.from('fLaC', 'latin1')]
  ordered.forEach((b, i) => {
    out.push(blockHeader(b.type, b.data.length, i === ordered.length - 1))
    out.push(b.data)
  })
  out.push(buf.subarray(audioStart))

  fs.writeFileSync(filePath, Buffer.concat(out))
  return { blocks: ordered.length }
}

/** 读取 FLAC 的 Vorbis Comment（用于校验） */
function readTags (filePath) {
  const buf = fs.readFileSync(filePath)
  const { blocks } = parseBlocks(buf)
  const vc = blocks.find(b => b.type === BLOCK_VORBIS_COMMENT)
  if (!vc) return {}
  const data = vc.data
  let pos = 0
  const vendorLen = data.readUInt32LE(pos); pos += 4 + vendorLen
  const count = data.readUInt32LE(pos); pos += 4
  const tags = {}
  for (let i = 0; i < count; i++) {
    const len = data.readUInt32LE(pos); pos += 4
    const str = data.toString('utf8', pos, pos + len); pos += len
    const eq = str.indexOf('=')
    if (eq > 0) tags[str.slice(0, eq).toUpperCase()] = str.slice(eq + 1)
  }
  return tags
}

module.exports = { embed, readTags, parseBlocks }
