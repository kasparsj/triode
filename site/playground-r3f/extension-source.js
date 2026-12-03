function extensionUrl(address) {
  const url = new URL(address, document.baseURI);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new TypeError('An extension needs an HTTPS URL or a local HTTP URL.');
  }
  return url.href;
}

function parameterSnapshot(readParameters) {
  const value = readParameters ? readParameters() : {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Extension parameters must be an object.');
  }
  const entries = Object.entries(value);
  if (entries.some(([, parameter]) =>
    !Number.isFinite(parameter) && typeof parameter !== 'string' && typeof parameter !== 'boolean' && parameter !== null)) {
    throw new TypeError('Extension parameters must be scalar values.');
  }
  return Object.fromEntries(entries);
}

function sameParameters(previous, next) {
  return previous !== undefined && Object.keys(previous).length === Object.keys(next).length &&
    Object.keys(next).every(key => Object.hasOwn(previous, key) && Object.is(previous[key], next[key]));
}

export async function connectExtension(signal, address, readParameters, reportError) {
  signal.throwIfAborted();
  const url = extensionUrl(address);
  if (readParameters !== undefined && typeof readParameters !== 'function') {
    throw new TypeError('Expected an extension parameter callback.');
  }
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to create the extension canvas.');

  const iframe = document.createElement('iframe');
  iframe.hidden = true;
  iframe.title = 'Triode extension';
  iframe.referrerPolicy = 'no-referrer';
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.src = url;
  const channel = new MessageChannel();
  const listeners = new AbortController();
  const maxDimension = 4096;
  const timeoutMs = 10000;

  return new Promise((resolve, reject) => {
    let active = true;
    let ready = false;
    let pending = false;
    let lastParameters;
    let animation;
    let timeout;
    let frameUpdated;

    function release() {
      if (!active) return;
      active = false;
      listeners.abort();
      cancelAnimationFrame(animation);
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      iframe.remove();
    }

    function fail(error) {
      if (!active) return;
      release();
      if (ready) reportError(new Error(`The hosted sketch stopped. Run the cue to reconnect. ${error.message}`, { cause: error }));
      else reject(error);
    }

    function setTimeoutForFrame() {
      clearTimeout(timeout);
      timeout = setTimeout(() => fail(new Error('The extension did not return a frame.')), timeoutMs);
    }

    function requestFrame() {
      if (pending) return;
      try {
        const parameters = parameterSnapshot(readParameters);
        if (sameParameters(lastParameters, parameters)) return;
        lastParameters = parameters;
        pending = true;
        if (ready) setTimeoutForFrame();
        channel.port1.postMessage({ type: 'render', parameters });
      } catch (error) {
        fail(error);
      }
    }

    function update() {
      animation = requestAnimationFrame(update);
      requestFrame();
    }

    function start(onFrame) {
      frameUpdated = onFrame;
      if (active && readParameters) animation = requestAnimationFrame(update);
    }

    channel.port1.onmessage = ({ data }) => {
      const bitmap = data?.bitmap;
      try {
        if (!active || !pending) return;
        if (data?.type === 'error') {
          throw new Error(typeof data.message === 'string' ? data.message : 'The extension could not render.');
        }
        if (data?.type !== 'frame' || !(bitmap instanceof ImageBitmap) ||
            !bitmap.width || !bitmap.height || bitmap.width > maxDimension || bitmap.height > maxDimension) {
          throw new Error('The extension returned an invalid frame.');
        }
        if (ready && (canvas.width !== bitmap.width || canvas.height !== bitmap.height)) {
          throw new Error('The hosted sketch changed its frame size.');
        }
        if (!ready) Object.assign(canvas, { width: bitmap.width, height: bitmap.height });
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0);
        clearTimeout(timeout);
        pending = false;
        if (!ready) {
          ready = true;
          // Once prepared, the media slot owns the resource through release().
          listeners.abort();
          resolve({ canvas, start, release });
        }
        frameUpdated?.();
      } catch (error) {
        fail(error);
      } finally {
        if (bitmap instanceof ImageBitmap) bitmap.close();
      }
    };
    channel.port1.onmessageerror = () => fail(new Error('The extension sent an unreadable frame.'));
    const startup = { once: true, signal: listeners.signal };
    iframe.addEventListener('load', () => {
      try {
        // The sandbox gives the frame an opaque origin. Send the port only to this frame.
        iframe.contentWindow.postMessage({ type: 'triode-extension-connect' }, '*', [channel.port2]);
        requestFrame();
      } catch (error) {
        fail(error);
      }
    }, startup);
    iframe.addEventListener('error', () => fail(new Error('The extension page could not load.')), startup);
    signal.addEventListener('abort', () => fail(signal.reason), startup);
    setTimeoutForFrame();
    document.body.append(iframe);
  });
}
