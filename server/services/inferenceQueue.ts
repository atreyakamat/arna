// Serializes local LLM and Whisper inference calls when sequential mode is enabled
// so local desktops with limited GPU/VRAM do not run both heavy models simultaneously.

let tail: Promise<void> = Promise.resolve();

export async function runSequentialInference<T>(
  sequential: boolean,
  task: () => Promise<T>
): Promise<T> {
  if (!sequential) {
    return task();
  }

  const prev = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => {
    release = resolve;
  });

  await prev;
  try {
    return await task();
  } finally {
    release();
  }
}
