import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

export const ACK_MARKER = "\u001eT3_HEARD\u001e";

// The operator attests that this exact recording only says "I heard you."
export function loadGeminiAcknowledgment(env: NodeJS.ProcessEnv): Int16Array {
  const path = env.T3_GEMINI_ACK_PCM_PATH ?? "";
  const expected = env.T3_GEMINI_ACK_PCM_SHA256 ?? "";
  if (!path.startsWith("/") || !/^[a-f0-9]{64}$/.test(expected)) {
    throw new Error("Gemini Live requires an approved acknowledgment recording and SHA-256.");
  }
  try {
    const info = NodeFS.statSync(path);
    if (!info.isFile() || !info.size || info.size > 96_000 || info.size % 2) throw new Error();
    const pcm = NodeFS.readFileSync(path);
    if (
      pcm.length !== info.size ||
      NodeCrypto.createHash("sha256").update(pcm).digest("hex") !== expected
    )
      throw new Error();
    const samples = new Int16Array(pcm.length / 2);
    for (let index = 0; index < samples.length; index++)
      samples[index] = pcm.readInt16LE(index * 2);
    return samples;
  } catch {
    throw new Error("The approved Gemini acknowledgment recording failed local verification.");
  }
}
