import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { audioDuration } from '#app/modules/data/file/duration.ts';

// 1.3 s of a tone, made by ffmpeg's own encoders; the lengths are what ffmpeg reads from them.
// The MP3s are a little longer: the encoder fills its last frame and adds a delay at the start.
const FIXTURES: [string, number][] = [
  ['pcm.wav', 1.3],
  ['alaw-stereo.wav', 1.3],
  ['flac.flac', 1.3],
  ['vorbis.ogg', 1.3],
  ['opus.ogg', 1.3],
  ['aac.m4a', 1.3],
  ['info-tag.mp3', 1.404], // CBR at 16 kHz with an Info header after an ID3 tag
  ['no-tag.mp3', 1.332], // 44.1 kHz stereo, no ID3 or Info: the frames are counted
];

const fixture = (name: string) => readFileSync(new URL(`../fixtures/audio/${name}`, import.meta.url));

describe('audioDuration', () => {
  it('reads the length of every accepted format', () => {
    for (const [name, seconds] of FIXTURES) {
      const read = audioDuration(fixture(name));
      assert.ok(read !== null && Math.abs(read - seconds) < 0.01, `${name}: ${read} instead of ${seconds}`);
    }
  });

  it('counts the sound that is there in a cut-off WAV, and takes the rest of the file when the size is unset', () => {
    const wav = fixture('pcm.wav');
    const sound = wav.indexOf('data') + 8; // after the "data" chunk's id and size
    assert.equal(audioDuration(wav.subarray(0, sound + 8000)), 0.5); // 8 kHz, 16 bits: 16000 bytes a second
    const unset = Buffer.from(wav);
    unset.writeUInt32LE(0, sound - 4);
    assert.equal(audioDuration(unset), 1.3);
  });

  it('gives null for what is not audio or is too damaged to tell', () => {
    assert.equal(audioDuration(Buffer.from('hello, this is text')), null);
    assert.equal(audioDuration(Buffer.alloc(0)), null);
    assert.equal(audioDuration(Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x05abcde', 'latin1')), null);
    // The headers alone: no sound yet, or (M4A) no index of it.
    const wav = fixture('pcm.wav');
    assert.equal(audioDuration(wav.subarray(0, wav.indexOf('data') + 8)), null);
    const m4a = fixture('aac.m4a');
    assert.equal(audioDuration(m4a.subarray(0, m4a.length >> 1)), null);
  });
});
