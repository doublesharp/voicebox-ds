// Robust frame levels keep microphone gain separate from emphasis.
export function cadence(samples: Float32Array, rate: number) {
  const size = Math.max(1, Math.round(rate * 0.02));
  const levels: number[] = [];
  for (let i = 0; i + size <= samples.length; i += size) {
    let sum = 0;
    for (let j = i; j < i + size; j++) sum += samples[j] ** 2;
    levels.push(10 * Math.log10(Math.max(sum / size, 1e-10)));
  }
  if (!levels.length || levels.length > 1550) throw Error('Read a line under 30 seconds.');
  const peak = Math.max(...levels);
  const voiced = levels
    .map((v, i) => (v > Math.max(peak - 32, -60) ? i : -1))
    .filter((i) => i >= 0);
  if (voiced.length < 8) throw Error('Try a clearer recording.');
  const volume = voiced.map((i) => levels[i]).sort((a, b) => a - b);
  let silent = 0,
    pauses = 0;
  for (let i = 1; i < voiced.length; i++) {
    const gap = voiced[i] - voiced[i - 1] - 1;
    if (gap >= 9) {
      silent += gap;
      pauses++;
    }
  }
  const length = voiced[voiced.length - 1] - voiced[0] + 1;
  return {
    duration: length * 0.02,
    pauses,
    pauseRatio: silent / length,
    contrast: volume[Math.floor(volume.length * 0.9)] - volume[Math.floor(volume.length * 0.1)],
  };
}
