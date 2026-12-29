'use strict'

/**
 * 根据文件头判断真实音频容器。
 * 音源的返回并不可靠（例如酷我 320k 实际返回 AAC、QQ 320k 返回 M4A），
 * 因此必须按真实字节判断，再决定扩展名与标签写入方式。
 */

function isId3 (buf) {
  return buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3'
}

function id3Size (buf) {
  // syncsafe integer
  return ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f)
}

/** 跳过 ID3v2 标签，返回第一个音频字节的偏移 */
function skipId3 (buf) {
  if (!isId3(buf)) return 0
  const size = id3Size(buf)
  const footer = (buf[5] & 0x10) ? 10 : 0
  return 10 + size + footer
}

function detectAdts (buf, offset) {
  // ADTS: 12 bit sync 0xFFF, layer == 00
  if (buf.length < offset + 2) return false
  if (buf[offset] !== 0xff) return false
  return (buf[offset + 1] & 0xf6) === 0xf0
}

function detectMpegFrame (buf, offset) {
  if (buf.length < offset + 2) return false
  if (buf[offset] !== 0xff) return false
  const b1 = buf[offset + 1]
  // MPEG audio frame sync: 11111111 111xxxxx，且 layer != 00
  return (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0
}

function probe (buf) {
  if (!buf || buf.length < 12) return { container: 'unknown', ext: '.bin', mime: 'application/octet-stream' }

  if (buf.toString('latin1', 0, 4) === 'fLaC') {
    return { container: 'flac', ext: '.flac', mime: 'audio/flac' }
  }
  if (buf.toString('latin1', 0, 4) === 'OggS') {
    return { container: 'ogg', ext: '.ogg', mime: 'audio/ogg' }
  }
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12)
    return { container: 'm4a', ext: '.m4a', mime: 'audio/mp4', brand }
  }
  if (isId3(buf)) {
    const off = skipId3(buf)
    if (detectAdts(buf, off)) return { container: 'aac', ext: '.aac', mime: 'audio/aac' }
    if (detectMpegFrame(buf, off)) return { container: 'mp3', ext: '.mp3', mime: 'audio/mpeg' }
    // ID3 后数据异常，按 mp3 处理（ID3 可安全前置）
    return { container: 'mp3', ext: '.mp3', mime: 'audio/mpeg' }
  }
  if (detectAdts(buf, 0)) return { container: 'aac', ext: '.aac', mime: 'audio/aac' }
  if (detectMpegFrame(buf, 0)) return { container: 'mp3', ext: '.mp3', mime: 'audio/mpeg' }
  // 兜底：有些文件开头有少量垃圾字节，向后搜索 fLaC / ftyp
  const head = buf.subarray(0, 4096)
  const idx = head.indexOf(Buffer.from('fLaC'))
  if (idx > 0) return { container: 'flac', ext: '.flac', mime: 'audio/flac' }
  return { container: 'unknown', ext: '.bin', mime: 'application/octet-stream' }
}

module.exports = { probe, skipId3, isId3, id3Size }
