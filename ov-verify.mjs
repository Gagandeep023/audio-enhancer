import * as ort from 'onnxruntime-node';
import { readFileSync } from 'node:fs';
const S = '/private/tmp/claude-501/-Users-gaganpulse-Documents-coffee-project-Gagandeep023-audio-enhancer/7e6d966d-4a6c-48fd-adee-66c0813c0fa3/scratchpad/ov';
const BINS = 513, FRAMES = 160;

const load = (f) => { const b = readFileSync(f); return new Float32Array(b.buffer, b.byteOffset, b.byteLength/4); };
const spec = load(S+'/spec_input.f32');     // the exact bytes PyTorch saw
const ptTone = load(S+'/tone_pytorch.f32');
console.log(`input ${spec.length} floats (expect ${BINS*FRAMES})`);

const ex = await ort.InferenceSession.create(S+'/tone_extractor_merged.onnx');
const onnxTone = (await ex.run({ spec: new ort.Tensor('float32', spec, [1,BINS,FRAMES]) })).tone;

let maxAbs=0, sumSq=0, refSq=0;
for (let i=0;i<ptTone.length;i++) {
  const d = Math.abs(onnxTone.data[i]-ptTone[i]);
  if (d>maxAbs) maxAbs=d; sumSq+=d*d; refSq+=ptTone[i]*ptTone[i];
}
console.log('\ntone extractor vs PyTorch, byte-identical input:');
console.log(`  max abs diff   ${maxAbs.toExponential(3)}`);
console.log(`  relative error ${(Math.sqrt(sumSq/refSq)*100).toExponential(3)} %`);
console.log(`  FAITHFUL: ${maxAbs < 1e-4 ? 'YES' : 'NO'}`);
