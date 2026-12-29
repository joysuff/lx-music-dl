'use strict'

/** 读取 JPEG / PNG 图片尺寸，用于 FLAC PICTURE 块 */

function imageSize (buf) {
  if (!buf || buf.length < 24) return { width: 0, height: 0, depth: 24 }

  // PNG
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
    const bitDepth = buf[24]
    const colorType = buf[25]
    let depth = bitDepth * 3
    if (colorType === 4 || colorType === 6) depth = bitDepth * 4
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), depth }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let pos = 2
    while (pos + 9 < buf.length) {
      if (buf[pos] !== 0xff) { pos++; continue }
      const marker = buf[pos + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue }
      const len = buf.readUInt16BE(pos + 2)
      const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSOF) {
        const precision = buf[pos + 4]
        return {
          height: buf.readUInt16BE(pos + 5),
          width: buf.readUInt16BE(pos + 7),
          depth: precision * 3,
        }
      }
      pos += 2 + len
    }
  }

  return { width: 0, height: 0, depth: 24 }
}

function formatOf (buf) {
  if (!buf || buf.length < 8) return { mime: 'image/jpeg', ext: '.jpg' }
  if (buf[0] === 0xff && buf[1] === 0xd8) return { mime: 'image/jpeg', ext: '.jpg' }
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return { mime: 'image/png', ext: '.png' }
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: '.webp' }
  if (buf.toString('latin1', 0, 3) === 'GIF') return { mime: 'image/gif', ext: '.gif' }
  return { mime: 'image/jpeg', ext: '.jpg' }
}

module.exports = { imageSize, formatOf }
