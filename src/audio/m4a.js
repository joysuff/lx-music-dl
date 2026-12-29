'use strict'

/**
 * MP4/M4A 标签写入（moov/udta/meta/ilst）。
 * 只重建 moov，mdat 等大块原样保留，避免整文件重排。
 */

const fs = require('fs')

const CONTAINERS = new Set(['moov', 'udta', 'meta', 'ilst', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts', 'mvex'])

function parseAtoms (buf, start, end) {
  const atoms = []
  let pos = start
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    let headerSize = 8
    if (size === 1) {
      if (pos + 16 > end) break
      size = Number(buf.readBigUInt64BE(pos + 8))
      headerSize = 16
    } else if (size === 0) {
      size = end - pos
    }
    if (size < headerSize || pos + size > end) break

    const atom = { type, start: pos, size, headerSize, raw: buf.subarray(pos, pos + size) }
    if (CONTAINERS.has(type)) {
      const bodyStart = pos + headerSize + (type === 'meta' ? 4 : 0)
      atom.versionFlags = type === 'meta' ? Buffer.from(buf.subarray(pos + headerSize, pos + headerSize + 4)) : null
      atom.children = parseAtoms(buf, bodyStart, pos + size)
    }
    atoms.push(atom)
    pos += size
  }
  return atoms
}

function serializeAtom (atom) {
  if (Buffer.isBuffer(atom)) return atom
  if (!atom.children) return atom.raw
  const body = Buffer.concat(atom.children.map(serializeAtom))
  const vf = atom.type === 'meta' ? (atom.versionFlags || Buffer.alloc(4)) : Buffer.alloc(0)
  const total = body.length + vf.length + 8
  const header = Buffer.alloc(8)
  header.writeUInt32BE(total, 0)
  header.write(atom.type, 4, 'latin1')
  return Buffer.concat([header, vf, body])
}

function makeAtom (type, payload) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(payload.length + 8, 0)
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, payload])
}

function makeContainer (type, children, versionFlags) {
  return { type, children, versionFlags: versionFlags || null, raw: null }
}

function dataAtom (typeCode, payload) {
  const header = Buffer.alloc(16)
  header.writeUInt32BE(payload.length + 16, 0)
  header.write('data', 4, 'latin1')
  header.writeUInt32BE(typeCode, 8)
  header.writeUInt32BE(0, 12)
  return Buffer.concat([header, payload])
}

function textItem (name, value) {
  return makeAtom(name, dataAtom(1, Buffer.from(String(value), 'utf8')))
}

function makeHdlr () {
  const body = Buffer.alloc(4 + 4 + 4 + 12 + 1)
  body.write('mdir', 8, 'latin1')
  body[body.length - 1] = 0
  return makeAtom('hdlr', body)
}

function findAtom (children, type) {
  return children && children.find(a => a.type === type)
}

function setItem (ilst, name, atom) {
  ilst.children = ilst.children || []
  const idx = ilst.children.findIndex(a => a.type === name)
  if (idx >= 0) ilst.children[idx] = atom
  else ilst.children.push(atom)
}

/**
 * @param {string} filePath
 * @param {{title?:string,artist?:string,album?:string,lyric?:string,picture?:{buf:Buffer,mime:string}}} meta
 */
function embed (filePath, meta) {
  const buf = fs.readFileSync(filePath)
  const atoms = parseAtoms(buf, 0, buf.length)
  const moov = findAtom(atoms, 'moov')
  if (!moov || !moov.children) throw new Error('M4A 缺少 moov')

  let udta = findAtom(moov.children, 'udta')
  if (!udta) {
    udta = makeContainer('udta', [])
    moov.children.push(udta)
  }

  let metaAtom = findAtom(udta.children, 'meta')
  if (!metaAtom) {
    metaAtom = makeContainer('meta', [makeHdlr()], Buffer.alloc(4))
    udta.children.push(metaAtom)
  }

  let ilst = findAtom(metaAtom.children, 'ilst')
  if (!ilst) {
    ilst = makeContainer('ilst', [])
    metaAtom.children.push(ilst)
  }

  if (meta.title) setItem(ilst, '©nam', textItem('©nam', meta.title))
  if (meta.artist) setItem(ilst, '©ART', textItem('©ART', meta.artist))
  if (meta.album) setItem(ilst, '©alb', textItem('©alb', meta.album))
  if (meta.lyric) setItem(ilst, '©lyr', textItem('©lyr', meta.lyric))
  if (meta.picture && meta.picture.buf && meta.picture.buf.length) {
    const mime = meta.picture.mime || 'image/jpeg'
    const code = mime.includes('png') ? 14 : 13
    setItem(ilst, 'covr', makeAtom('covr', dataAtom(code, meta.picture.buf)))
  }

  const newMoov = serializeAtom(moov)
  const out = []
  for (const atom of atoms) {
    if (atom === moov) out.push(newMoov)
    else out.push(atom.raw)
  }
  fs.writeFileSync(filePath, Buffer.concat(out))
  return { size: newMoov.length }
}

module.exports = { embed, parseAtoms }
