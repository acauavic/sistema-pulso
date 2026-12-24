// A trilha de som de um vídeo MP4/MOV, tirada no próprio navegador: lê o índice do arquivo e copia só os trechos de som (AAC, sem
// recomprimir), cerca de 1 a 2% do tamanho. A fila de envios manda isso na frente e a transcrição anda enquanto o vídeo sobe.
// Só cobre o caso comum (uma trilha AAC, arquivo com índice). Qualquer outra coisa dá erro, e o servidor tira o áudio depois, como sempre.
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.PulsoTrilha = make(); }(typeof self !== 'undefined' ? self : this, () => {
  'use strict';
  const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const MAX_INDEX = 96 * 1024 * 1024;
  const no = (why) => { throw new Error(`trilha: ${why}`); };
  const read = async (file, a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const u64 = (v, at) => v.getUint32(at) * 2 ** 32 + v.getUint32(at + 4);
  const type = (v, at) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

  // As caixas entre `from` e `to`: [{ t, a, b }] (a e b: onde o conteúdo começa e acaba).
  function boxes(v, from, to) {
    const out = [];
    for (let p = from; p + 8 <= to;) {
      let size = v.getUint32(p); let head = 8;
      if (size === 1) { size = u64(v, p + 8); head = 16; } else if (size === 0) size = to - p;
      if (size < head || p + size > to) break;
      out.push({ t: type(v, p + 4), a: p + head, b: p + size }); p += size;
    }
    return out;
  }
  const child = (v, box, ...path) => path.reduce((b, t) => b && boxes(v, b.a, b.b).find((x) => x.t === t), box);

  async function readIndex(file) {
    for (let p = 0; p + 8 <= file.size;) {
      const v = await read(file, p, Math.min(file.size, p + 16)); let size = v.getUint32(0);
      if (size === 1) size = u64(v, 8); else if (size === 0) size = file.size - p;
      if (size < 8) no('arquivo fora do padrão');
      if (type(v, 4) === 'moov') { if (size > MAX_INDEX) no('índice grande demais'); return read(file, p, p + size); }
      p += size;
    }
    return no('sem índice');
  }

  // A configuração do AAC, dentro do esds: [tipo, taxa, canais].
  function aacConfig(v, esds) {
    let p = esds.a + 4;
    const desc = (tag) => { if (v.getUint8(p) !== tag) no('som em outro formato'); p += 1; for (let i = 0; i < 4; i += 1) { p += 1; if (!(v.getUint8(p - 1) & 0x80)) break; } };
    desc(3); const flags = v.getUint8(p + 2); p += 3;
    if (flags & 0x80) p += 2; if (flags & 0x40) p += 1 + v.getUint8(p); if (flags & 0x20) p += 2;
    desc(4); if (v.getUint8(p) !== 0x40) no('som em outro formato'); p += 13;
    desc(5); const bits = v.getUint16(p); const kind = bits >> 11; const rate = (bits >> 7) & 15; const channels = (bits >> 3) & 15;
    if (kind < 1 || kind > 4 || rate >= RATES.length || channels < 1 || channels > 7) no('variação de AAC não coberta');
    return { kind, rate, channels };
  }

  function track(v) {
    const moov = boxes(v, 0, v.byteLength)[0];
    if (child(v, moov, 'mvex')) no('arquivo fragmentado');
    const sound = boxes(v, moov.a, moov.b).filter((b) => { const h = b.t === 'trak' && child(v, b, 'mdia', 'hdlr'); return h && type(v, h.a + 8) === 'soun'; });
    if (sound.length !== 1) no(`${sound.length} trilhas de som`);
    const scale = (() => { const m = child(v, moov, 'mvhd'); return v.getUint32(m.a + (v.getUint8(m.a) === 1 ? 20 : 12)); })();
    const elst = child(v, sound[0], 'edts', 'elst');
    if (elst && v.getUint32(elst.a + 4)) { // som que começa depois da imagem: os tempos sairiam fora do lugar
      const wide = v.getUint8(elst.a) === 1; const dur = wide ? u64(v, elst.a + 8) : v.getUint32(elst.a + 8); const start = v.getInt32(elst.a + (wide ? 16 : 12));
      if (start === -1 && dur / scale > 0.2) no('som atrasado em relação à imagem');
    }
    const mdhd = child(v, sound[0], 'mdia', 'mdhd'); const wide = v.getUint8(mdhd.a) === 1;
    const seconds = (wide ? u64(v, mdhd.a + 24) : v.getUint32(mdhd.a + 16)) / v.getUint32(mdhd.a + (wide ? 20 : 12));
    const stbl = child(v, sound[0], 'mdia', 'minf', 'stbl'); const entry = boxes(v, child(v, stbl, 'stsd').a + 8, child(v, stbl, 'stsd').b)[0];
    if (!entry || entry.t !== 'mp4a') no('som em outro formato');
    const extra = { 0: 0, 1: 16, 2: 36 }[v.getUint16(entry.a + 8)] ?? no('som em outro formato');
    const inside = { a: entry.a + 28 + extra, b: entry.b };
    const esds = child(v, inside, 'esds') || child(v, inside, 'wave', 'esds') || no('sem a configuração do som');
    const stsz = child(v, stbl, 'stsz') || no('índice em outro formato'); const stsc = child(v, stbl, 'stsc');
    const co = child(v, stbl, 'stco'); const co64 = child(v, stbl, 'co64');
    const same = v.getUint32(stsz.a + 4); const samples = v.getUint32(stsz.a + 8); const sizeOf = (i) => same || v.getUint32(stsz.a + 12 + i * 4);
    const chunks = v.getUint32((co || co64).a + 4); const offsetOf = (i) => (co ? v.getUint32(co.a + 8 + i * 4) : u64(v, co64.a + 8 + i * 8));
    const runs = v.getUint32(stsc.a + 4); const list = [];
    for (let c = 0, r = 0, s = 0; c < chunks && s < samples; c += 1) {
      while (r + 1 < runs && v.getUint32(stsc.a + 8 + (r + 1) * 12) <= c + 1) r += 1;
      const n = Math.min(v.getUint32(stsc.a + 12 + r * 12), samples - s); const sizes = [];
      for (let i = 0; i < n; i += 1) sizes.push(sizeOf(s + i));
      list.push({ at: offsetOf(c), sizes, bytes: sizes.reduce((x, y) => x + y, 0) }); s += n;
    }
    const aac = aacConfig(v, esds);
    const got = (list.reduce((n, c) => n + c.sizes.length, 0) * 1024) / RATES[aac.rate];
    if (!seconds || Math.abs(got - seconds) > Math.max(1, seconds * 0.02)) no('duração não confere');
    return { ...aac, chunks: list, seconds };
  }

  // Cada quadro de som ganha um cabeçalho ADTS de 7 bytes: vira um .aac que qualquer FFmpeg lê, em qualquer ponto.
  async function frames(file, t, c) {
    const src = new Uint8Array(await file.slice(c.at, c.at + c.bytes).arrayBuffer());
    if (src.length !== c.bytes) no('arquivo incompleto');
    const out = new Uint8Array(c.bytes + c.sizes.length * 7); let i = 0; let o = 0;
    for (const size of c.sizes) {
      const len = size + 7; if (len > 8191) no('quadro grande demais');
      out.set([0xff, 0xf1, ((t.kind - 1) << 6) | (t.rate << 2) | (t.channels >> 2), ((t.channels & 3) << 6) | (len >> 11), (len >> 3) & 255, ((len & 7) << 5) | 31, 0xfc], o);
      out.set(src.subarray(i, i + size), o + 7); i += size; o += len;
    }
    return out;
  }

  // -> { seconds, parts } (parts: os pedaços do .aac, na ordem, cada um com uns `partBytes`; nada fica inteiro na memória)
  async function open(file, partBytes = 8 * 1024 * 1024) {
    const t = track(await readIndex(file));
    async function* parts() {
      let buf = []; let size = 0;
      for (let i = 0; i < t.chunks.length; i += 8) {
        for (const f of await Promise.all(t.chunks.slice(i, i + 8).map((c) => frames(file, t, c)))) { buf.push(f); size += f.length; }
        if (size >= partBytes) { yield new Blob(buf); buf = []; size = 0; }
      }
      if (size) yield new Blob(buf);
    }
    return { seconds: t.seconds, parts: parts() };
  }
  return { open };
}));
