import type { PlatformOSType } from "react-native";

import type { ComputerSpaceMobileAccess } from "../../state/computerSpace";

export interface ComputerSpaceStreamConfiguration {
  readonly access: ComputerSpaceMobileAccess;
  readonly background: string;
  readonly maxFps?: number;
}

export type ComputerSpaceViewerPhase =
  | "connecting"
  | "live"
  | "reconnecting"
  | "unconfigured"
  | "unavailable"
  | "error";

export type ComputerSpaceWebViewMessage =
  | {
      readonly type: "status";
      readonly phase: ComputerSpaceViewerPhase;
      readonly detail?: string;
    }
  | {
      readonly type: "metadata";
      readonly label?: string;
      readonly width?: number;
      readonly height?: number;
      readonly interactive?: boolean;
    }
  | { readonly type: "unauthorized" }
  | { readonly type: "retry" };

export function computerSpaceBaseUrl(viewerPlatform: PlatformOSType, _httpBase: string): string {
  // Android WebView exposes WebCodecs VideoDecoder only in a secure context.
  if (viewerPlatform === "android") return "https://localhost/";
  return "file:///";
}

export function withComputerSpaceQueryParams(
  url: string,
  query: Readonly<Record<string, string>>,
): string {
  const entries = Object.entries(query);
  if (entries.length === 0) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}${new URLSearchParams(entries).toString()}`;
}

export function parseComputerSpaceWebViewMessage(data: string): ComputerSpaceWebViewMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    if (typeof message !== "object" || message === null || !("type" in message)) return null;
    if (message.type === "unauthorized" || message.type === "retry") {
      return { type: message.type };
    }
    if (
      message.type === "status" &&
      "phase" in message &&
      (message.phase === "connecting" ||
        message.phase === "live" ||
        message.phase === "reconnecting" ||
        message.phase === "unconfigured" ||
        message.phase === "unavailable" ||
        message.phase === "error")
    ) {
      return {
        type: "status",
        phase: message.phase,
        ...("detail" in message && typeof message.detail === "string"
          ? { detail: message.detail }
          : {}),
      };
    }
    if (message.type === "metadata") {
      const record = message as Record<string, unknown>;
      return {
        type: "metadata",
        ...(typeof record.label === "string" && record.label.length > 0
          ? { label: record.label }
          : {}),
        ...(typeof record.width === "number" && Number.isFinite(record.width) && record.width > 0
          ? { width: Math.round(record.width) }
          : {}),
        ...(typeof record.height === "number" && Number.isFinite(record.height) && record.height > 0
          ? { height: Math.round(record.height) }
          : {}),
        ...(typeof record.interactive === "boolean" ? { interactive: record.interactive } : {}),
      };
    }
  } catch {
    return null;
  }
  return null;
}

const VIEWER_RUNTIME_SCRIPT = String.raw`
(function () {
  var AUDIO_MAGIC = [0x52, 0x41, 0x55, 0x32];
  var socket = null;
  var decoder = null;
  var stopped = false;
  var reconnectTimer = null;
  var reconnectAttempts = 0;
  var inputSequence = 0;
  var inputAllowed = false;
  var frameWidth = 1280;
  var frameHeight = 800;
  var awaitingKeyframe = true;
  var currentCodecEpoch = null;
  var canvas = null;
  var ctx = null;
  var keyboardInput = null;
  var activeTouchId = null;
  var twoFingerLastY = null;

  function post(payload) {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function withQuery(url, query) {
    var keys = Object.keys(query || {});
    if (keys.length === 0) return url;
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      parts.push(encodeURIComponent(keys[i]) + "=" + encodeURIComponent(String(query[keys[i]])));
    }
    return url + (url.indexOf("?") >= 0 ? "&" : "?") + parts.join("&");
  }

  function closeDecoder() {
    if (decoder) {
      try { decoder.close(); } catch {}
      decoder = null;
    }
  }

  function closeSocket() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      var s = socket;
      socket = null;
      s.onopen = null;
      s.onmessage = null;
      s.onerror = null;
      s.onclose = null;
      try { s.close(); } catch {}
    }
  }

  function ensureDecoder(width, height) {
    if (typeof VideoDecoder !== "function") {
      post({ type: "status", phase: "error", detail: "WebCodecs H.264 decoding is unavailable in this WebView." });
      return null;
    }
    if (decoder && decoder.state === "configured") return decoder;
    closeDecoder();
    decoder = new VideoDecoder({
      output: function (frame) {
        try {
          var w = frame.displayWidth || frame.codedWidth || frameWidth;
          var h = frame.displayHeight || frame.codedHeight || frameHeight;
          if (w > 0 && h > 0 && (w !== frameWidth || h !== frameHeight)) {
            frameWidth = w;
            frameHeight = h;
            if (canvas) {
              canvas.width = w;
              canvas.height = h;
            }
            post({ type: "metadata", width: w, height: h });
          }
          if (ctx && canvas) {
            if (canvas.width !== frameWidth || canvas.height !== frameHeight) {
              canvas.width = frameWidth;
              canvas.height = frameHeight;
            }
            ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
          }
        } finally {
          frame.close();
        }
      },
      error: function () {
        awaitingKeyframe = true;
        closeDecoder();
        requestKeyframe();
      }
    });
    decoder.configure({
      codec: "avc1.42E01F",
      codedWidth: width || frameWidth,
      codedHeight: height || frameHeight,
      optimizeForLatency: true
    });
    return decoder;
  }

  function requestKeyframe() {
    if (socket && socket.readyState === 1) {
      try { socket.send(JSON.stringify({ type: "request_keyframe", payload: {} })); } catch {}
    }
  }

  function sendEvents(events) {
    if (!inputAllowed || !socket || socket.readyState !== 1 || !events.length) return;
    var first = inputSequence;
    inputSequence += events.length;
    try {
      socket.send(JSON.stringify({
        type: "interactive_input",
        payload: { first_sequence: first, events: events }
      }));
    } catch {}
  }

  function clientToNormalized(clientX, clientY) {
    if (!canvas) return null;
    var rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    var scale = Math.min(rect.width / frameWidth, rect.height / frameHeight);
    var fittedW = frameWidth * scale;
    var fittedH = frameHeight * scale;
    var offsetX = rect.left + (rect.width - fittedW) / 2;
    var offsetY = rect.top + (rect.height - fittedH) / 2;
    var nx = Math.max(0, Math.min(1, (clientX - offsetX) / fittedW));
    var ny = Math.max(0, Math.min(1, (clientY - offsetY) / fittedH));
    return { x: nx, y: ny };
  }

  function decodeBinaryFrame(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes.byteLength < 8) return null;
    var isAudio = true;
    for (var i = 0; i < 4; i++) {
      if (bytes[i] !== AUDIO_MAGIC[i]) { isAudio = false; break; }
    }
    if (isAudio) return null;
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var headerLen = view.getUint32(0);
    var payloadLen = view.getUint32(4);
    if (8 + headerLen + payloadLen !== bytes.byteLength) return null;
    try {
      var headerText = new TextDecoder().decode(bytes.subarray(8, 8 + headerLen));
      return { header: JSON.parse(headerText), payload: bytes.subarray(8 + headerLen) };
    } catch {
      return null;
    }
  }

  function bindInput(surface) {
    surface.addEventListener("pointerdown", function (ev) {
      if (ev.pointerType === "touch") return;
      var pt = clientToNormalized(ev.clientX, ev.clientY);
      if (!pt) return;
      var btn = ev.button === 2 ? "right" : ev.button === 1 ? "middle" : "left";
      sendEvents([
        { kind: "pointer", phase: "move", button: null, x_normalized: pt.x, y_normalized: pt.y, modifiers: [] },
        { kind: "pointer", phase: "down", button: btn, x_normalized: pt.x, y_normalized: pt.y, modifiers: [] }
      ]);
    });
    surface.addEventListener("pointermove", function (ev) {
      if (ev.pointerType === "touch") return;
      var pt = clientToNormalized(ev.clientX, ev.clientY);
      if (!pt) return;
      sendEvents([
        { kind: "pointer", phase: "move", button: null, x_normalized: pt.x, y_normalized: pt.y, modifiers: [] }
      ]);
    });
    surface.addEventListener("pointerup", function (ev) {
      if (ev.pointerType === "touch") return;
      var pt = clientToNormalized(ev.clientX, ev.clientY);
      if (!pt) return;
      var btn = ev.button === 2 ? "right" : ev.button === 1 ? "middle" : "left";
      sendEvents([
        { kind: "pointer", phase: "up", button: btn, x_normalized: pt.x, y_normalized: pt.y, modifiers: [] }
      ]);
    });
    surface.addEventListener("touchstart", function (ev) {
      ev.preventDefault();
      if (ev.touches.length === 2) {
        activeTouchId = null;
        twoFingerLastY = (ev.touches[0].clientY + ev.touches[1].clientY) / 2;
        return;
      }
      if (ev.touches.length === 1) {
        var t = ev.touches[0];
        activeTouchId = t.identifier;
        var pt = clientToNormalized(t.clientX, t.clientY);
        if (!pt) return;
        sendEvents([
          { kind: "pointer", phase: "move", button: null, x_normalized: pt.x, y_normalized: pt.y, modifiers: [] },
          { kind: "pointer", phase: "down", button: "left", x_normalized: pt.x, y_normalized: pt.y, modifiers: [] }
        ]);
      }
    }, { passive: false });
    surface.addEventListener("touchmove", function (ev) {
      ev.preventDefault();
      if (ev.touches.length === 2 && twoFingerLastY !== null) {
        var midY = (ev.touches[0].clientY + ev.touches[1].clientY) / 2;
        var midX = (ev.touches[0].clientX + ev.touches[1].clientX) / 2;
        var dy = (midY - twoFingerLastY) * 2;
        twoFingerLastY = midY;
        var pt = clientToNormalized(midX, midY);
        if (pt && Math.abs(dy) >= 1) {
          sendEvents([{
            kind: "scroll",
            x_normalized: pt.x,
            y_normalized: pt.y,
            delta_x: 0,
            delta_y: dy,
            phase: "none",
            momentum_phase: "none",
            precise: true
          }]);
        }
        return;
      }
      if (activeTouchId !== null) {
        for (var i = 0; i < ev.touches.length; i++) {
          if (ev.touches[i].identifier === activeTouchId) {
            var movePt = clientToNormalized(ev.touches[i].clientX, ev.touches[i].clientY);
            if (movePt) {
              sendEvents([{
                kind: "pointer",
                phase: "move",
                button: null,
                x_normalized: movePt.x,
                y_normalized: movePt.y,
                modifiers: []
              }]);
            }
            break;
          }
        }
      }
    }, { passive: false });
    surface.addEventListener("touchend", function (ev) {
      ev.preventDefault();
      if (ev.touches.length < 2) twoFingerLastY = null;
      if (activeTouchId !== null) {
        for (var i = 0; i < ev.changedTouches.length; i++) {
          if (ev.changedTouches[i].identifier === activeTouchId) {
            var upPt = clientToNormalized(ev.changedTouches[i].clientX, ev.changedTouches[i].clientY);
            activeTouchId = null;
            if (upPt) {
              sendEvents([{
                kind: "pointer",
                phase: "up",
                button: "left",
                x_normalized: upPt.x,
                y_normalized: upPt.y,
                modifiers: []
              }]);
            }
            break;
          }
        }
      }
    }, { passive: false });
    surface.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var pt = clientToNormalized(ev.clientX, ev.clientY);
      if (!pt) return;
      sendEvents([{
        kind: "scroll",
        x_normalized: pt.x,
        y_normalized: pt.y,
        delta_x: ev.deltaX,
        delta_y: ev.deltaY,
        phase: "none",
        momentum_phase: "none",
        precise: ev.deltaMode === 0
      }]);
    }, { passive: false });
  }

  function bindKeyboard(el) {
    el.addEventListener("input", function () {
      var val = el.value;
      if (val && val.length > 0) {
        sendEvents([{ kind: "text_commit", text: val }]);
        el.value = "";
      }
    });
    el.addEventListener("keydown", function (ev) {
      var k = ev.key === " " ? "space" : String(ev.key || "").toLowerCase();
      if (!k || k === "unidentified" || k === "process") return;
      var mods = [];
      if (ev.shiftKey) mods.push("shift");
      if (ev.ctrlKey) mods.push("control");
      if (ev.altKey) mods.push("option");
      if (ev.metaKey) mods.push("command");
      if (k.length === 1 && mods.length === 0) return;
      ev.preventDefault();
      sendEvents([
        { kind: "key", key: k, state: "down", modifiers: mods, repeat: Boolean(ev.repeat) },
        { kind: "key", key: k, state: "up", modifiers: mods, repeat: false }
      ]);
    });
  }

  function connect(config) {
    if (stopped) return;
    post({ type: "status", phase: reconnectAttempts > 0 ? "reconnecting" : "connecting" });
    var statusUrl = withQuery(config.access.statusUrl, config.access.query);
    fetch(statusUrl, {
      credentials: config.access.credentials ? "include" : "omit",
      headers: { Accept: "application/json" }
    })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          post({ type: "unauthorized" });
          return null;
        }
        if (!res.ok) {
          post({ type: "status", phase: "unavailable", detail: "Computer Space status returned HTTP " + res.status + "." });
          return null;
        }
        return res.json();
      })
      .then(function (body) {
        if (stopped || !body) return;
        if (body.health === "not-configured") {
          post({ type: "status", phase: "unconfigured", detail: "No Computer Space is configured on this environment." });
          return;
        }
        if (body.health === "unauthorized") {
          post({ type: "status", phase: "unavailable", detail: "Computer Space authorization failed." });
          return;
        }
        if (body.health !== "ok") {
          post({ type: "status", phase: "unavailable", detail: "Computer Space is currently unreachable." });
          return;
        }
        if (body.target && typeof body.target.label === "string") {
          post({ type: "metadata", label: body.target.label, interactive: Boolean(body.canOperate) });
        }
        openMediaSocket(config);
      })
      .catch(function (err) {
        if (stopped) return;
        scheduleReconnect(config, (err && err.message) || "Could not reach Computer Space.");
      });
  }

  function scheduleReconnect(config, detail) {
    if (stopped) return;
    reconnectAttempts += 1;
    if (reconnectAttempts > 5) {
      post({ type: "status", phase: "error", detail: detail || "Computer Space stream disconnected." });
      return;
    }
    post({ type: "status", phase: "reconnecting", detail: detail });
    var delay = Math.min(10000, 1000 * Math.pow(2, reconnectAttempts - 1));
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect(config);
    }, delay);
  }

  function openMediaSocket(config) {
    if (stopped) return;
    closeSocket();
    var query = Object.assign({}, config.access.query || {});
    if (config.maxFps) query.maxFps = String(config.maxFps);
    var wsUrl = withQuery(config.access.mediaWsUrl, query);
    var ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    socket = ws;
    inputSequence = 0;
    awaitingKeyframe = true;
    currentCodecEpoch = null;

    ws.onopen = function () {
      reconnectAttempts = 0;
      requestKeyframe();
    };

    ws.onmessage = function (ev) {
      if (stopped || ws !== socket) return;
      if (typeof ev.data === "string") {
        var msg = null;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "session_opened" && msg.payload) {
          var geom = msg.payload.geometry;
          if (geom && geom.width_px > 0 && geom.height_px > 0) {
            frameWidth = Math.round(geom.width_px);
            frameHeight = Math.round(geom.height_px);
            if (canvas) {
              canvas.width = frameWidth;
              canvas.height = frameHeight;
            }
          }
          inputAllowed = msg.payload.policy === "allow_activation";
          post({
            type: "metadata",
            width: frameWidth,
            height: frameHeight,
            interactive: inputAllowed
          });
          post({ type: "status", phase: "live" });
          requestKeyframe();
          return;
        }
        if (msg.type === "error" && msg.payload) {
          if (msg.payload.code === "input_sequence_gap" && typeof msg.payload.expected_sequence === "number") {
            inputSequence = msg.payload.expected_sequence;
            return;
          }
          post({ type: "status", phase: "error", detail: msg.payload.message || "Computer Space stream error." });
        }
        return;
      }

      if (ev.data instanceof ArrayBuffer) {
        var frame = decodeBinaryFrame(ev.data);
        if (!frame || !frame.header || frame.header.direction !== "video" || !frame.header.message) return;
        var meta = frame.header.message;
        if (currentCodecEpoch !== null && meta.codec_epoch !== currentCodecEpoch) {
          closeDecoder();
          awaitingKeyframe = true;
        }
        currentCodecEpoch = meta.codec_epoch;
        if (awaitingKeyframe && !meta.keyframe) {
          requestKeyframe();
          return;
        }
        var dec = ensureDecoder(meta.width_px, meta.height_px);
        if (!dec) return;
        awaitingKeyframe = false;
        try {
          dec.decode(new EncodedVideoChunk({
            type: meta.keyframe ? "key" : "delta",
            timestamp: typeof meta.capture_timestamp_us === "number" ? meta.capture_timestamp_us : Math.round(performance.now() * 1000),
            data: frame.payload
          }));
          if (ws.readyState === 1 && typeof meta.sequence === "number") {
            ws.send(JSON.stringify({
              type: "frame_ack",
              payload: { sequence: meta.sequence, decode_queue: dec.decodeQueueSize || 0 }
            }));
          }
          post({ type: "status", phase: "live" });
        } catch {
          awaitingKeyframe = true;
          closeDecoder();
          requestKeyframe();
        }
      }
    };

    ws.onerror = function () {};
    ws.onclose = function (ev) {
      if (stopped || ws !== socket) return;
      socket = null;
      if (ev.code === 4401 || ev.code === 4403) {
        post({ type: "unauthorized" });
        return;
      }
      if (ev.code === 4503) {
        post({ type: "status", phase: "unavailable", detail: "Computer Space is unavailable." });
        return;
      }
      scheduleReconnect(config, "Computer Space connection closed.");
    };
  }

  window.T3ComputerSpace = {
    start: function (config) {
      stopped = false;
      document.body.style.background = config.background || "#000";
      canvas = document.getElementById("cs-canvas");
      ctx = canvas.getContext("2d");
      keyboardInput = document.getElementById("cs-kbd");
      bindInput(canvas);
      bindKeyboard(keyboardInput);
      connect(config);
    },
    stop: function () {
      stopped = true;
      closeSocket();
      closeDecoder();
    },
    focusKeyboard: function () {
      if (keyboardInput) {
        keyboardInput.focus();
      }
    },
    blurKeyboard: function () {
      if (keyboardInput) {
        keyboardInput.blur();
      }
    },
    requestKeyframe: function () {
      requestKeyframe();
    },
    sendKey: function (key, modifiers) {
      var mods = Array.isArray(modifiers) ? modifiers : [];
      sendEvents([
        { kind: "key", key: String(key).toLowerCase(), state: "down", modifiers: mods, repeat: false },
        { kind: "key", key: String(key).toLowerCase(), state: "up", modifiers: mods, repeat: false }
      ]);
    }
  };
})();
`;

export function computerSpaceDocument(configuration: string): string {
  const safeConfiguration = configuration.replace(/</g, "\\u003c");
  const safeScript = VIEWER_RUNTIME_SCRIPT.replace(/<\/script/gi, "<\\/script");
  const failure = `window.ReactNativeWebView.postMessage(JSON.stringify({type:"status",phase:"error",detail:"Computer Space viewer stopped unexpectedly."}));`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
  #cs-stage { position: fixed; inset: 0; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  #cs-canvas { width: 100%; height: 100%; object-fit: contain; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; display: block; }
  #cs-kbd { position: fixed; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; border: 0; padding: 0; font-size: 16px; }
</style></head><body><div id="cs-stage"><canvas id="cs-canvas" width="1280" height="800"></canvas><textarea id="cs-kbd" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea></div><script>window.addEventListener("error",function(){${failure}});window.addEventListener("unhandledrejection",function(){${failure}});\n${safeScript}\ntry{window.T3ComputerSpace.start(${safeConfiguration});}catch{${failure}}</script></body></html>`;
}
