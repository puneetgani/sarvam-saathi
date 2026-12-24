export async function play(src) {
  try { await new Audio(src).play(); } catch { throw new Error('Your browser could not play that here.'); }
}

export function browserSpeak(text, language, pace) {
  if (!('speechSynthesis' in window)) throw new Error('No speech here. Add your Sarvam key to hear Bulbul.');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = language || 'hi-IN';
  u.rate = Number(pace || 1);
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

export const readFile = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('Could not read that file.'));
  r.readAsDataURL(file);
});

// Any recording or audio file to mono 16-bit WAV, which every Sarvam audio API takes.
export async function blobToWav(blob, { rate = 22050, maxSeconds = 60 } = {}) {
  const ctx = new AudioContext();
  let buf;
  try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); }
  catch { throw new Error('Could not read that audio.'); }
  finally { ctx.close(); }
  const seconds = Math.min(buf.duration, maxSeconds);
  const off = new OfflineAudioContext(1, Math.max(1, Math.floor(seconds * rate)), rate);
  const src = off.createBufferSource();
  src.buffer = buf; src.connect(off.destination); src.start();
  const samples = (await off.startRendering()).getChannelData(0);

  const size = samples.length * 2;
  const dv = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((c, i) => dv.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); dv.setUint32(4, 36 + size, true); text(8, 'WAVEfmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  text(36, 'data'); dv.setUint32(40, size, true);
  samples.forEach((x, i) => dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
  return { dataUrl: await readFile(new Blob([dv.buffer], { type: 'audio/wav' })), seconds: Math.round(seconds * 10) / 10, fullSeconds: buf.duration };
}
