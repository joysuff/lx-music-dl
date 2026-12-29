'use strict'

/**
 * 冒烟测试：不需要网络也能验证标签写入逻辑；有网络时额外验证搜索与下载。
 * 运行：node test/smoke.js [--net]
 */

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const { probe } = require('../src/audio/probe')
const id3 = require('../src/audio/id3')
const flac = require('../src/audio/flac')
const m4a = require('../src/audio/m4a')

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lxdl-test-'))

function makePng (w, h) {
  // 构造一个最小的 PNG 头（仅用于尺寸解析测试）
  const buf = Buffer.alloc(64)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'latin1')
  buf.writeUInt32BE(w, 16)
  buf.writeUInt32BE(h, 20)
  buf[24] = 8
  buf[25] = 2
  return buf
}

function testProbe () {
  const flacBuf = Buffer.concat([Buffer.from('fLaC', 'latin1'), Buffer.alloc(64)])
  assert.strictEqual(probe(flacBuf).container, 'flac')

  const m4aBuf = Buffer.alloc(64)
  m4aBuf.writeUInt32BE(32, 0)
  m4aBuf.write('ftypM4A ', 4, 'latin1')
  assert.strictEqual(probe(m4aBuf).container, 'm4a')

  const mp3Buf = Buffer.alloc(64)
  Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1').copy(mp3Buf, 0)
  mp3Buf[20] = 0xff
  mp3Buf[21] = 0xfb
  assert.strictEqual(probe(mp3Buf).container, 'mp3')

  const aacBuf = Buffer.alloc(64)
  aacBuf[0] = 0xff
  aacBuf[1] = 0xf1
  assert.strictEqual(probe(aacBuf).container, 'aac')
  console.log('✓ probe 容器识别')
}

function testId3 () {
  const file = path.join(tmpDir, 'a.mp3')
  const audio = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(2048, 1)])
  fs.writeFileSync(file, audio)

  id3.embed(file, {
    title: '测试歌曲',
    artist: '测试歌手',
    album: '测试专辑',
    lyric: '[00:01.00]第一行\n[00:02.00]第二行',
    picture: { buf: makePng(500, 500), mime: 'image/png' },
  })

  const buf = fs.readFileSync(file)
  assert.strictEqual(buf.toString('latin1', 0, 3), 'ID3')
  const tag = id3.parseId3v2(buf)
  const ids = tag.frames.map(f => f.id)
  for (const id of ['TIT2', 'TPE1', 'TALB', 'APIC', 'USLT']) assert.ok(ids.includes(id), `缺少帧 ${id}`)

  // 二次写入应覆盖而不是叠加
  id3.embed(file, { title: '新标题', lyric: '[00:03.00]新歌词' })
  const tag2 = id3.parseId3v2(fs.readFileSync(file))
  assert.strictEqual(tag2.frames.filter(f => f.id === 'APIC').length, 0, '旧封面应被清除')
  assert.strictEqual(tag2.frames.filter(f => f.id === 'TIT2').length, 1, '标题帧应唯一')
  console.log('✓ MP3 ID3v2 写入/覆盖')
}

function testFlac () {
  const file = path.join(tmpDir, 'b.flac')
  const streamInfo = Buffer.alloc(34)
  const head = Buffer.concat([Buffer.from('fLaC', 'latin1'), Buffer.from([0x00]), Buffer.from([0, 0, 34]), streamInfo])
  const audio = Buffer.alloc(1024, 7)
  fs.writeFileSync(file, Buffer.concat([head, audio]))

  flac.embed(file, {
    title: '测试歌曲',
    artist: '测试歌手',
    album: '测试专辑',
    lyric: '[00:01.00]测试',
    picture: { buf: makePng(400, 400), mime: 'image/png' },
    size: { width: 400, height: 400, depth: 24 },
  })

  const { blocks, audioStart } = flac.parseBlocks(fs.readFileSync(file))
  const types = blocks.map(b => b.type)
  assert.ok(types.includes(4), '缺少 VORBIS_COMMENT')
  assert.ok(types.includes(6), '缺少 PICTURE')
  assert.strictEqual(blocks[blocks.length - 1].last, true, '最后一个块应带 last 标记')
  assert.strictEqual(fs.readFileSync(file).length - audioStart, 1024, '音频数据应完整保留')

  const tags = flac.readTags(file)
  assert.strictEqual(tags.TITLE, '测试歌曲')
  assert.ok(tags.LYRICS.includes('测试'))
  console.log('✓ FLAC 元数据写入')
}

function testM4a () {
  const file = path.join(tmpDir, 'c.m4a')
  // 构造 ftyp + moov(mvhd) + mdat
  const atom = (type, payload) => {
    const h = Buffer.alloc(8)
    h.writeUInt32BE(payload.length + 8, 0)
    h.write(type, 4, 'latin1')
    return Buffer.concat([h, payload])
  }
  const ftyp = atom('ftyp', Buffer.from('M4A mp42', 'latin1'))
  const mvhd = atom('mvhd', Buffer.alloc(100))
  const moov = atom('moov', mvhd)
  const mdat = atom('mdat', Buffer.alloc(512, 3))
  fs.writeFileSync(file, Buffer.concat([ftyp, moov, mdat]))

  m4a.embed(file, {
    title: '测试歌曲',
    artist: '测试歌手',
    album: '测试专辑',
    lyric: '[00:01.00]测试',
    picture: { buf: makePng(300, 300), mime: 'image/png' },
  })

  const buf = fs.readFileSync(file)
  for (const name of ['©nam', '©ART', '©alb', '©lyr', 'covr']) {
    assert.ok(buf.includes(Buffer.from(name, 'latin1')), `缺少 ${name}`)
  }
  assert.ok(buf.includes(Buffer.from('mdat')), 'mdat 应保留')
  console.log('✓ M4A ilst 写入')
}

async function testNetwork () {
  const { createClient } = require('../src/index')
  const client = await createClient({ logger: { info () {}, warn () {} } })
  try {
    const { items } = await client.search('周杰伦 发如雪', { limit: 3 })
    assert.ok(items.length > 0, '搜索应有结果')
    console.log(`✓ 网络搜索（${items.length} 条）`)

    const kw = items.find(i => i.source === 'kw')
    if (kw) {
      const lyric = await client.getLyric(kw)
      assert.ok(lyric.lyric.length > 20, '歌词不应为空')
      console.log('✓ 歌词获取')
    }
  } finally {
    client.close()
  }
}

;(async () => {
  testProbe()
  testId3()
  testFlac()
  testM4a()
  if (process.argv.includes('--net')) {
    await testNetwork()
  } else {
    console.log('（加 --net 参数可运行需要联网的搜索/歌词测试）')
  }
  fs.rmSync(tmpDir, { recursive: true, force: true })
  console.log('\n全部通过')
})().catch(err => {
  console.error('测试失败:', err)
  process.exit(1)
})
