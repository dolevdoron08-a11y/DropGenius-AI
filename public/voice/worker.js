// The free voice (Kokoro, Apache 2.0), working on this device. It gets sounds to say, and gives back plain sound.
import * as ort from "./ort.wasm.min.mjs";
ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
let session, style;
async function pack(part, size, tell) { // kept on this device, so it's downloaded one time
  const url = `/api/voice-pack/${part}`, box = await caches.open("dg-voice-1").catch(() => null), old = await box?.match(url); if (old) return old.arrayBuffer();
  const r = await fetch(url); if (!r.ok) throw new Error("no voice"); const total = Number(r.headers.get("content-length")) || size, parts = []; let got = 0; for (const s = r.body.getReader(); ; ) { const { done, value } = await s.read(); if (done) break; parts.push(value); got += value.length; tell?.(got / total); } if (r.headers.get("content-length") && got !== total) throw new Error("cut off");
  const b = new Blob(parts); await box?.put(url, new Response(b)).catch(() => {}); return b.arrayBuffer();
}
self.onmessage = async ({ data: { id, tokens, speed } }) => {
  try {
    if (!session) { style ??= new Float32Array(await pack("style", 522240)); const m = await pack("model", 12e7, (x) => self.postMessage({ load: x })); session = await ort.InferenceSession.create(m, { executionProviders: ["wasm"] }); }
    if (!tokens) return self.postMessage({ id, ready: true }); const n = Math.min(tokens.length, 509), x = [0, ...tokens.slice(0, 509), 0], [a, b, c] = session.inputNames;
    const o = await session.run({ [a]: new ort.Tensor("int64", BigInt64Array.from(x, BigInt), [1, x.length]), [b]: new ort.Tensor("float32", style.slice(n * 256, (n + 1) * 256), [1, 256]), [c]: new ort.Tensor("float32", new Float32Array([speed]), [1]) }), pcm = new Float32Array(o[session.outputNames[0]].data);
    self.postMessage({ id, pcm }, [pcm.buffer]);
  } catch (e) { self.postMessage({ id, error: String(e?.message ?? e) }); }
};
