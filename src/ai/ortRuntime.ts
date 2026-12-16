// Single shared ONNX Runtime (WebAssembly) setup.
// The WASM binary is bundled by Vite from node_modules, so the runtime
// version always matches the JS package (no hand-copied files in /public).
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";

ort.env.wasm.wasmPaths = { wasm: wasmUrl };
ort.env.wasm.numThreads = 1;

export const MODEL_BASE = `${import.meta.env.BASE_URL}models/ai`;
export { ort };
