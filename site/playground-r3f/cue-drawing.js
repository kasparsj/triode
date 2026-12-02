import { Signal } from '../../src/graph/index.js';

export function bindDrawing(scope, outputs, renderDrawing) {
  scope.draw = (style, count, { position, size = 1, color = scope.solid(1, 1, 1) } = {}) => {
    if (style !== 'loop' && style !== 'dots') throw new TypeError('draw expects "loop" or "dots"');
    const dimensions = Array.isArray(count) ? count : [count, 1];
    if ((Array.isArray(count) && style !== 'dots') || dimensions.length !== 2 ||
        !Number.isSafeInteger(dimensions[0]) || dimensions[0] < 1 ||
        !Number.isSafeInteger(dimensions[1]) || dimensions[1] < 1) {
      throw new RangeError('draw expects a positive count, or [width, height] for dots');
    }
    if (!(position instanceof Signal)) throw new TypeError('draw expects a position signal');
    const [width, height] = dimensions;
    const loop = style === 'loop';
    return {
      out(output = outputs[0]) {
        if (loop) renderDrawing('path', { count: width, closed: true, position, color }, output);
        else renderDrawing('points', { width, height, position, size, color }, output);
      },
    };
  };

  scope.trail = (source, { fade = 0.05 } = {}) => {
    if (!outputs.includes(source)) throw new TypeError('trail expects a source output');
    if (typeof fade !== 'function' && !(Number.isFinite(fade) && fade >= 0 && fade <= 1)) {
      throw new RangeError('trail fade must be a number from 0 to 1 or a live callback');
    }
    return {
      out(output = outputs[0]) {
        if (!outputs.includes(output)) throw new TypeError('trail expects a destination output');
        scope.src(output).blend(scope.solid(0, 0, 0, 1), fade).layer(scope.src(source)).out(output);
      },
    };
  };
}
