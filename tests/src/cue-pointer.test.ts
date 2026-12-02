import { expect, it, vi } from 'vitest';
import { createCuePointer } from '../../site/playground-r3f/cue-pointer.js';

it('uses one canvas listener pair while owned and resets on leave or final retirement', async () => {
  const handlers = new Map();
  const canvas = {
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 400, height: 300 }),
    addEventListener: vi.fn((name, handler) => { handlers.set(name, handler); }),
    removeEventListener: vi.fn((name, handler) => {
      expect(handlers.get(name)).toBe(handler);
      handlers.delete(name);
    }),
  };
  const pointer = createCuePointer(canvas);
  pointer.acquire();
  pointer.acquire();
  expect(canvas.addEventListener).toHaveBeenCalledTimes(2);
  handlers.get('pointermove')({ clientX: 450, clientY: 200 });
  expect(pointer.offset).toEqual({ x: 1.5, y: 0.5 });
  handlers.get('pointermove')({ clientX: 200, clientY: 300, isPrimary: false });
  expect(pointer.offset).toEqual({ x: 1.5, y: 0.5 });
  handlers.get('pointerleave')();
  expect(pointer.offset).toEqual({ x: 0, y: 0 });

  pointer.release();
  expect(canvas.removeEventListener).not.toHaveBeenCalled();
  handlers.get('pointermove')({ clientX: 450, clientY: 200 });
  pointer.release();
  expect(handlers.size).toBe(0);
  pointer.acquire();
  await Promise.resolve();
  expect(pointer.offset).toEqual({ x: 1.5, y: 0.5 });
  pointer.release();
  await Promise.resolve();
  expect(pointer.offset).toEqual({ x: 0, y: 0 });
  expect(handlers.size).toBe(0);
});
