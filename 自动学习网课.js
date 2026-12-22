// ==UserScript==
// @name         自动学习视频
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @description  在Chrome中安装Tampermonkey然后安装该脚本即可打开课程页面，脚本会自动完成学习任务，拦截进度上报并加速播放，无需理会弹窗的“倍速播放”
// @author       t0ur1st
// @match        https://www.gxela.gov.cn/watch*
// @grant        none
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  // ============ 0. 配置 ============
  const SAVE_URL_PATTERN = /\/auth\/user\/study\/progress\/save/;
  const START_URL_PATTERN = /\/auth\/user\/study\/start/;
  const FAKE_PROGRESS = 100;
  const FAKE_THIS_TIME = 60;
  const FAST_FORWARD_STEP = 10;       // 每次快进秒数
  const FAST_FORWARD_INTERVAL = 100;  // 快进间隔 ms

  // ============ 1. 拦截原生弹窗 ============
  const originalAlert = window.alert;
  window.alert = function (message) {
    console.log('[已拦截弹窗 alert]', message);
  };
  window.confirm = function (message) {
    console.log('[已拦截弹窗 confirm]', message);
    return true;
  };

  // ============ 2. 移除自定义 DOM 弹窗 ============
  const POPUP_TEXT = /不能倍速|倍速播放|禁止倍速|检测到倍速/;
  const popupObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        const text = node.innerText || node.textContent || '';
        if (POPUP_TEXT.test(text)) {
          const container =
            node.closest(
              '[class*="modal"], [class*="dialog"], [class*="popup"], [role="dialog"]'
            ) || node;
          container.style.display = 'none';
          container.remove();
          console.log('[自动学习] 已移除弹窗节点');
        }
      }
    }
  });
  popupObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // ============ 3. 隐藏真实倍速 ============
  try {
    const proto = HTMLMediaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
    if (desc && desc.get) {
      Object.defineProperty(proto, 'playbackRate', {
        get: function () {
          return 1.0;
        },
        set: function (_value) {},
        configurable: true,
      });
    }
  } catch (e) {
    console.warn('[自动学习] 无法重写 playbackRate', e);
  }

  // ============ 4. 拦截快进/倍速检测事件 ============
  const origAddEventListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (
      this instanceof HTMLMediaElement &&
      ['ratechange', 'seeking', 'seeked'].includes(type)
    ) {
      if (listener && !listener.__own) {
        console.log(`[自动学习] 已阻止网站监听 video 的 ${type} 事件`);
        return;
      }
    }
    return origAddEventListener.call(this, type, listener, options);
  };

  // ============ 5. 改写进度上报请求体 ============
  function getVideoDuration() {
    const v = document.querySelector('video');
    return v && isFinite(v.duration) && v.duration > 0
      ? Math.floor(v.duration)
      : 999999;
  }

  function rewriteBody(body) {
    if (typeof body !== 'string') return body;
    const dur = getVideoDuration();
    try {
      const data = JSON.parse(body);
      if (data && typeof data === 'object') {
        if ('learnTime' in data) data.learnTime = dur;
        if ('progress' in data) data.progress = FAKE_PROGRESS;
        if ('thisTimeLearnSeconds' in data)
          data.thisTimeLearnSeconds = FAKE_THIS_TIME;
      }
      return JSON.stringify(data);
    } catch (_) {
      if (body.includes('learnTime=')) {
        return body
          .replace(/learnTime=[^&]*/, `learnTime=${dur}`)
          .replace(/progress=[^&]*/, `progress=${FAKE_PROGRESS}`)
          .replace(
            /thisTimeLearnSeconds=[^&]*/,
            `thisTimeLearnSeconds=${FAKE_THIS_TIME}`
          );
      }
      return body;
    }
  }

  // ============ 6. 篡改 progress/save 响应体 ============
  // 把可能触发"已完成"弹窗的字段改成未完成
  function sanitizeResponse(data) {
    if (!data || typeof data !== 'object') return data;

    const patch = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      // 常见完成标记字段
      ['completed', 'isCompleted', 'finished', 'isFinished', 'complete'].forEach(
        (k) => {
          if (k in obj) obj[k] = false;
        }
      );
      // 进度压到 99 以下，避免前端判断 100% 触发完成逻辑
      if ('progress' in obj && typeof obj.progress === 'number') {
        obj.progress = Math.min(obj.progress, 99);
      }
      // 状态字段：常见 1=完成 / 2=完成 等，改成进行中
      if ('status' in obj && (obj.status === 1 || obj.status === 'completed')) {
        obj.status = 0;
      }
      // 嵌套 data 字段
      if (obj.data && typeof obj.data === 'object') patch(obj.data);
      if (obj.result && typeof obj.result === 'object') patch(obj.result);
    };

    patch(data);
    return data;
  }

  // ============ 7. 拦截 XHR ============
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = url;
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const isSave = this.__url && SAVE_URL_PATTERN.test(this.__url);
    if (isSave) {
      body = rewriteBody(body);
      // 拦截响应
      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          console.log('[自动学习] XHR 原始响应:', JSON.parse(JSON.stringify(data)));
          const patched = sanitizeResponse(data);
          Object.defineProperty(this, 'responseText', {
            writable: true,
            value: JSON.stringify(patched),
            configurable: true,
          });
        } catch (e) {
          console.warn('[自动学习] XHR 响应篡改失败', e);
        }
      });
    }
    return origSend.call(this, body);
  };

  // ============ 8. 拦截 fetch（请求 + 响应） ============
  const origFetch = window.fetch;
  window.fetch = function (input, init = {}) {
    const url = typeof input === 'string' ? input : input?.url || '';
    const isSave = SAVE_URL_PATTERN.test(url);

    if (isSave && init.body) {
      init = { ...init, body: rewriteBody(init.body) };
    }

    return origFetch.call(this, input, init).then(async (response) => {
      if (!isSave) return response;
      try {
        const cloned = response.clone();
        const data = await cloned.json();
        console.log('[自动学习] fetch 原始响应:', JSON.parse(JSON.stringify(data)));
        const patched = sanitizeResponse(data);
        return new Response(JSON.stringify(patched), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (e) {
        console.warn('[自动学习] fetch 响应篡改失败', e);
        return response;
      }
    });
  };

  // ============ 9. 加速播放 ============
  function accelerate(video) {
    if (video.__accelerated) return;
    video.__accelerated = true;

    const ownAdd = (type, fn) => {
      fn.__own = true;
      origAddEventListener.call(video, type, fn, true);
    };

    video.play().catch(() => {});

    const timer = setInterval(() => {
      if (video.paused || video.ended) return;
      if (video.duration && isFinite(video.duration)) {
        const next = video.currentTime + FAST_FORWARD_STEP;
        if (next >= video.duration) {
          video.currentTime = video.duration;
          clearInterval(timer);
        } else {
          video.currentTime = next;
        }
      }
    }, FAST_FORWARD_INTERVAL);

    ownAdd('ended', () => clearInterval(timer));
  }

  // ============ 10. 防多视频同时播放检测 ============
  function scanVideos() {
    document.querySelectorAll('video').forEach((v) => {
      accelerate(v);
      const playHandler = () => {
        document.querySelectorAll('video').forEach((other) => {
          if (other !== v && !other.paused) other.pause();
        });
      };
      playHandler.__own = true;
      origAddEventListener.call(v, 'play', playHandler);
    });
  }

  const observer = new MutationObserver(scanVideos);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', scanVideos);
  scanVideos();

  console.log('[自动学习] 脚本已启动（仅用于技术研究）');
})();