import { CanvasTexture, LinearFilter, Texture } from 'three';
import { connectExtension } from './extension-source.js';

function textureOptions(options = {}) {
  const { mapping, wrapS, wrapT, magFilter, minFilter, format, type, anisotropy } = options;
  return [mapping, wrapS, wrapT, magFilter, minFilter, format, type, anisotropy];
}

function loaded(element, event, signal, start) {
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const finish = (callback, value) => {
      listeners.abort();
      callback(value);
    };
    const options = { once: true, signal: listeners.signal };
    element.addEventListener(event, () => finish(resolve), options);
    element.addEventListener('error', () => finish(reject, new Error('Media could not load')), options);
    signal.addEventListener('abort', () => finish(reject, signal.reason), options);
    try {
      signal.throwIfAborted();
      start();
    } catch (error) {
      finish(reject, error);
    }
  });
}

async function camera(index) {
  const devices = index == null ? [] : await navigator.mediaDevices.enumerateDevices();
  const device = devices.filter(({ kind }) => kind === 'videoinput')[index];
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: device ? { deviceId: { exact: device.deviceId } } : true,
  });
}

// TriodeSource.tick already uploads the latest frame on the host clock.
function managedVideoTexture(video, options) {
  const texture = new Texture(video, ...textureOptions({
    magFilter: LinearFilter, minFilter: LinearFilter, ...options,
  }));
  texture.isVideoTexture = true;
  texture.generateMipmaps = false;
  texture.update = () => {};
  texture.needsUpdate = true;
  return texture;
}

function disposeVideo(video, stream) {
  stream?.getTracks().forEach((track) => track.stop());
  video.pause();
  video.srcObject = null;
  video.removeAttribute('src');
  video.load();
}

async function videoResource(signal, acquire, url, options) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.loop = !acquire;
  let stream;
  try {
    stream = acquire ? await acquire() : null;
    signal.throwIfAborted();
    await loaded(video, 'loadeddata', signal, () => {
      if (stream) video.srcObject = stream;
      else video.src = url;
    });
    if (video.paused) await video.play();
    signal.throwIfAborted();
    return {
      src: video, tex: managedVideoTexture(video, options), dynamic: true,
      release: () => disposeVideo(video, stream),
    };
  } catch (error) {
    disposeVideo(video, stream);
    throw error;
  }
}

function canvasResource(src, dynamic, options) {
  return { src, tex: new CanvasTexture(src, ...textureOptions(options)), dynamic };
}

export function disposeMedia(resource) {
  resource?.tex?.dispose();
  resource?.release?.();
}

export function applyMedia(slot, resource) {
  const { src = null, tex = null, dynamic = true } = resource ?? {};
  Object.assign(slot, { src, tex, dynamic });
  slot._updateDimensionsFromSource();
}

export function sourceScope(slot, stage, reportError) {
  const view = Object.create(slot);
  return Object.assign(view, {
    getTexture: () => slot.getTexture(),
    init: ({ src, dynamic = true }, options) => stage(() => canvasResource(src, dynamic, options)),
    initCam: (index, options) => stage((signal) => videoResource(signal, () => camera(index), null, options)),
    initScreen: (_index, options) => stage((signal) => videoResource(
      signal, () => navigator.mediaDevices.getDisplayMedia({ video: true }), null, options,
    )),
    initVideo: (url, options) => stage((signal) => videoResource(signal, null, url, options)),
    initExtension: (url, readParameters) => stage(async (signal) => {
      const { canvas, start, release } = await connectExtension(signal, url, readParameters, reportError);
      const resource = canvasResource(canvas, false);
      return {
        ...resource,
        start: () => start(() => { resource.tex.needsUpdate = true; }),
        release,
      };
    }),
    initImage: (url) => stage(async (signal) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      try {
        await loaded(image, 'load', signal, () => { image.src = url; });
        return canvasResource(image, false);
      } catch (error) {
        image.removeAttribute('src');
        throw error;
      }
    }),
    initCanvas: (width = 1000, height = 1000) => {
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width, height });
      stage(() => canvasResource(canvas, true));
      return canvas.getContext('2d');
    },
    clear: () => stage(() => null),
  });
}
