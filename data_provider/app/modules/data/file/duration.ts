// The length of a recording, read from the file itself, so nobody has to type it and it can't be wrong.
// Most formats keep it in their headers (WAV, FLAC, OGG, M4A, and MP3 with a Xing/Info/VBRI header);
// for other MP3s the frames are counted. Covers the formats the file module accepts (validation.ts).

import { detectFormat } from './validation.ts';

const ascii = (data: Buffer, start: number, end: number) => data.subarray(start, end).toString('latin1');

/** Seconds of sound in the recording; null if it isn't an accepted audio format or is too damaged to tell. */
export function audioDuration(data: Buffer): number | null {
  const read = READERS[detectFormat('call_recording', data)?.extension ?? ''];
  try {
    const seconds = read?.(data) ?? null;
    return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch (err) {
    // A field past the end of the file: it is cut off.
    if (err instanceof RangeError) return null;
    throw err;
  }
}

/** By the extension detectFormat gives, so a damaged file of one format is never read as another. */
const READERS: Record<string, (data: Buffer) => number | null> = { wav, flac, ogg, m4a, mp3 };

/** Chunks: 4-letter id, 32-bit size, body. "fmt " has the bytes per second, "data" the sound. */
function wav(d: Buffer): number | null {
  let bytesPerSecond = 0;
  for (let offset = 12; offset + 8 <= d.length; ) {
    const id = ascii(d, offset, offset + 4);
    const size = d.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') bytesPerSecond = d.readUInt32LE(body + 8);
    if (id === 'data') {
      if (!bytesPerSecond) return null;
      // A recorder that was cut off, or that streamed the file, may leave the size unset (0 or all ones):
      // then the sound is the rest of the file. A size past the end means a cut file: count what is there.
      const available = d.length - body;
      return (size === 0 || size === 0xffffffff ? available : Math.min(size, available)) / bytesPerSecond;
    }
    offset = body + size + (size % 2); // chunks are padded to an even size
  }
  return null;
}

/** STREAMINFO, always the first block: the sample rate (20 bits) and the number of samples (36 bits). */
function flac(d: Buffer): number | null {
  if ((d.readUInt8(4) & 0x7f) !== 0) return null;
  const info = 8;
  const rate = (d.readUInt8(info + 10) << 12) | (d.readUInt8(info + 11) << 4) | (d.readUInt8(info + 12) >> 4);
  const samples = (d.readUInt8(info + 13) & 0x0f) * 2 ** 32 + d.readUInt32BE(info + 14);
  // 0 samples: the encoder didn't know the length.
  return rate && samples ? samples / rate : null;
}

/**
 * Vorbis or Opus: the sample rate is in the first packet, and the last page's granule position is the number
 * of samples up to its end. Opus always counts at 48 kHz and starts with "pre-skip" samples that aren't played.
 */
function ogg(d: Buffer): number | null {
  const serial = d.readUInt32LE(14);
  const packet = 27 + d.readUInt8(26); // after the page header and its segment table
  let rate: number;
  let preSkip = 0;
  if (d.readUInt8(packet) === 1 && ascii(d, packet + 1, packet + 7) === 'vorbis') {
    rate = d.readUInt32LE(packet + 12);
  } else if (ascii(d, packet, packet + 8) === 'OpusHead') {
    rate = 48000;
    preSkip = d.readUInt16LE(packet + 10);
  } else {
    return null;
  }
  if (!rate) return null;
  for (let page = d.lastIndexOf('OggS'); page >= 0; page = page > 0 ? d.lastIndexOf('OggS', page - 1) : -1) {
    // Another stream of the same file, or a page cut off at the end.
    if (page + 27 > d.length || d.readUInt32LE(page + 14) !== serial) continue;
    const granule = d.readBigInt64LE(page + 6);
    // -1: no packet ends on this page.
    if (granule >= 0n) return Math.max(0, Number(granule) - preSkip) / rate;
  }
  return null;
}

/** MP4 boxes: moov > mvhd has the time scale (units per second) and the length in those units. */
function m4a(d: Buffer): number | null {
  const moov = findBox(d, 0, d.length, 'moov');
  const mvhd = moov && findBox(d, moov.start, moov.end, 'mvhd');
  if (!mvhd) return null;
  // Version 1 has 64-bit times: version and flags (4), created and modified (8 each), scale (4), length (8).
  const wide = d.readUInt8(mvhd.start) === 1;
  const scale = d.readUInt32BE(mvhd.start + (wide ? 20 : 12));
  const length = wide ? Number(d.readBigUInt64BE(mvhd.start + 24)) : d.readUInt32BE(mvhd.start + 16);
  // All ones: unknown.
  return scale && length !== 0xffffffff ? length / scale : null;
}

/** The body of the first box of this type between start and end. A box: 32-bit size, 4-letter type, body. */
function findBox(d: Buffer, start: number, end: number, type: string): { start: number; end: number } | null {
  for (let offset = start; offset + 8 <= end; ) {
    let size = d.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      size = Number(d.readBigUInt64BE(offset + 8)); // a 64-bit size follows
      header = 16;
    } else if (size === 0) {
      size = end - offset; // to the end of the file
    }
    if (size < header) return null;
    if (ascii(d, offset + 4, offset + 8) === type) return { start: offset + header, end: Math.min(offset + size, end) };
    offset += size;
  }
  return null;
}

// Kilobits per second by bitrate index (0 is "free", 15 is invalid), for MPEG 1 and for MPEG 2 and 2.5, by layer.
const BITRATES = {
  mpeg1: {
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  },
  mpeg2: {
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  },
} as const;

type Frame = { bytes: number; samples: number; rate: number; mpeg1: boolean; mono: boolean };

/** The MPEG audio frame header at offset (11 set sync bits, version, layer, bitrate, rate...), or null. */
function mp3Frame(d: Buffer, offset: number): Frame | null {
  if (offset + 4 > d.length || d.readUInt8(offset) !== 0xff) return null;
  const [b1, b2, b3] = [d.readUInt8(offset + 1), d.readUInt8(offset + 2), d.readUInt8(offset + 3)];
  const version = (b1 >> 3) & 3; // 0: MPEG 2.5, 1: reserved, 2: MPEG 2, 3: MPEG 1
  const layer = 4 - ((b1 >> 1) & 3); // the bits count down: 3 is layer I
  const bitrateIndex = b2 >> 4;
  const rateIndex = (b2 >> 2) & 3;
  if ((b1 & 0xe0) !== 0xe0 || version === 1 || layer === 4 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) {
    return null;
  }
  const mpeg1 = version === 3;
  const rate = [44100, 48000, 32000][rateIndex]! / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const bitsPerSecond = BITRATES[mpeg1 ? 'mpeg1' : 'mpeg2'][layer as 1 | 2 | 3][bitrateIndex]! * 1000;
  const samples = layer === 1 ? 384 : layer === 2 || mpeg1 ? 1152 : 576;
  const padding = (b2 >> 1) & 1;
  const bytes =
    layer === 1
      ? (Math.floor((12 * bitsPerSecond) / rate) + padding) * 4
      : Math.floor(((samples / 8) * bitsPerSecond) / rate) + padding;
  return { bytes, samples, rate, mpeg1, mono: b3 >> 6 === 3 };
}

function mp3(d: Buffer): number | null {
  // ID3v2 tags before the sound: "ID3", version (2), flags, size in 4 bytes of 7 bits; a footer adds 10 more.
  let offset = 0;
  while (ascii(d, offset, offset + 3) === 'ID3') {
    const size = [6, 7, 8, 9].reduce((sum, i) => sum * 128 + (d.readUInt8(offset + i) & 0x7f), 0);
    offset += 10 + size + (d.readUInt8(offset + 5) & 0x10 ? 10 : 0);
  }
  const first = findFrame(d, offset);
  if (first === null) return null;
  const head = mp3Frame(d, first)!;

  // Encoders write the number of frames into the first one: Xing (VBR) or Info (CBR) after the side info,
  // or VBRI 32 bytes after the header.
  const xing = first + 4 + (head.mpeg1 ? (head.mono ? 17 : 32) : head.mono ? 9 : 17);
  const tag = ascii(d, xing, xing + 4);
  if ((tag === 'Xing' || tag === 'Info') && d.readUInt32BE(xing + 4) & 1) {
    return (d.readUInt32BE(xing + 8) * head.samples) / head.rate;
  }
  if (ascii(d, first + 36, first + 40) === 'VBRI') return (d.readUInt32BE(first + 50) * head.samples) / head.rate;

  // Otherwise count the frames one by one: with a varying bitrate their sizes differ. A tag or garbage ends it.
  let samples = 0;
  for (let at = first, frame: Frame | null = head; frame; frame = mp3Frame(d, at)) {
    samples += frame.samples;
    at += frame.bytes;
  }
  return samples / head.rate;
}

/** The first frame header from offset on that the next frame confirms: two bytes looking like one can be chance. */
function findFrame(d: Buffer, from: number): number | null {
  for (let at = d.indexOf(0xff, from); at >= 0; at = d.indexOf(0xff, at + 1)) {
    const frame = mp3Frame(d, at);
    if (frame && (at + frame.bytes + 4 > d.length || mp3Frame(d, at + frame.bytes))) return at;
  }
  return null;
}
