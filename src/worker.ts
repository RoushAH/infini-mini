import { generateHole } from './solver';

// Hole generation + par solving runs here so the game never stutters.
self.onmessage = (e: MessageEvent<{ id: number; seed: number }>) => {
  const hole = generateHole(e.data.seed);
  (self as unknown as Worker).postMessage({ id: e.data.id, hole });
};
