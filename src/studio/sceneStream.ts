import { isScenePreview, type ScenePreview } from "./scene.ts";

// A network chunk can split a Chinese character or contain several records.
// The final record is mandatory, even after a successful preview.
export async function readSceneStream(
  response: Response,
  onPreview: (preview: ScenePreview) => void,
) {
  if (!response.body) throw new TypeError("现场分析中断，请重试。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const data = JSON.parse(line);
        if (Number.isInteger(data.status)) return data;
        if (isScenePreview(data.preview)) onPreview(data.preview);
      }
    }
    throw new TypeError("现场分析中断，请重试。");
  } finally {
    reader.releaseLock();
  }
}
