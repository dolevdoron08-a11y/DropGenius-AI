// Puts the program that runs the free voice in the browser (ONNX Runtime Web, MIT) where the browser can load it.
import { copyFileSync, mkdirSync } from "node:fs"; import { createRequire } from "node:module"; import path from "node:path";
const from = path.dirname(createRequire(import.meta.url).resolve("onnxruntime-web")); mkdirSync("public/voice", { recursive: true });
for (const f of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) copyFileSync(path.join(from, f), path.join("public/voice", f));
