// ==UserScript==
// @name         自动学习视频
// @namespace    http://tampermonkey.net/
// @version      1.0.5
// @description  在Chrome中安装Tampermonkey然后安装该脚本即可打开课程页面，点击播放后自动完成学习任务
// @author       t0ur1st
// @match        https://www.gxela.gov.cn/watch*
// @grant        none
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  if (window.__studyScriptLoaded) {
    console.log('[自动学习] 脚本已加载，跳过重复执行');
    return;
  }
  window.__studyScriptLoaded = true;

  // ============ 0. 配置 ============
  const SAVE_URL_PATTERN = /\/auth\/user\/study\/progress\/save/;
  const FAKE_PROGRESS = 100;
  const FAKE_THIS_TIME = 60;
  const PLAYBACK_RATE = 7;
  const FAST_FORWARD_STEP = 20;
  const FAST_FORWARD_INTERVAL = 100;

  window.__studyDone = false;
  let xhrLogged = false;

  // ============ 1. 拦截原生弹窗 ============
  window.alert = function (message) {
    console.log('[已拦截弹窗 alert]', message);
  };
  window.confirm = function (message) {
    console.log('[已拦截弹窗 confirm]', message);
    return true;
  };

  // ============ 2. 移除自定义 DOM 弹窗 ============
  const POPUP_TEXT = /不能倍速|倍速播放|禁止倍速|检测到倍速|未完整看完|不能快进/;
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
  if (document.documentElement) {
    popupObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  // ============ 3. 隐藏真实倍速 ============
  let nativePlaybackRateGetter = null;
  let nativePlaybackRateSetter = null;
  try {
    const proto = HTMLMediaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
    if (desc && desc.get && desc.set) {
      nativePlaybackRateGetter = desc.get;
      nativePlaybackRateSetter = desc.set;
      Object.defineProperty(proto, 'playbackRate', {
        get: function () {
          return 1.0;
        },
        set: function (value) {
          console.log('[自动学习] 忽略网站设置 playbackRate =', value);
        },
        configurable: true,
      });
    }
  } catch (e) {
    console.warn('[自动学习] 无法重写 playbackRate', e);
  }

  // ============ 4. 保存原生 currentTime setter ============
  let nativeCurrentTimeGetter = null;
  let nativeCurrentTimeSetter = null;
  try {
    const proto = HTMLMediaElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'currentTime');
    if (desc && desc.get && desc.set) {
      nativeCurrentTimeGetter = desc.get;
      nativeCurrentTimeSetter = desc.set;
    }
  } catch (e) {}

  // ============ 4.1 拦截检测事件 + play/pause ============
  const origAddEventListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (
      this instanceof HTMLMediaElement &&
      ['ratechange', 'seeking', 'seeked', 'timeupdate', 'play', 'pause'].includes(type)
    ) {
      if (listener && !listener.__own) {
        console.log(`[自动学习] 已阻止网站监听 video 的 ${type} 事件`);
        return;
      }
    }
    return origAddEventListener.call(this, type, listener, options);
  };

  ['onratechange', 'onseeking', 'onseeked', 'ontimeupdate', 'onplay', 'onpause'].forEach((prop) => {
    try {
      Object.defineProperty(HTMLMediaElement.prototype, prop, {
        get: function () {
          return null;
        },
        set: function () {
          console.log(`[自动学习] 已阻止网站设置 ${prop}`);
        },
        configurable: true,
      });
    } catch (e) {}
  });

  // ============ 4.2 伪装 currentTime：防止网站检测快进 ============
  let fakeCurrentTime = 0;
  let lastRealTime = 0;
  try {
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
      get: function () {
        if (nativeCurrentTimeGetter) {
          try {
            const real = nativeCurrentTimeGetter.call(this);
            if (Math.abs(real - lastRealTime) > 2) {
              fakeCurrentTime = lastRealTime + 0.5;
            } else {
              fakeCurrentTime = real;
              lastRealTime = real;
            }
            return fakeCurrentTime;
          } catch (_) {}
        }
        return fakeCurrentTime;
      },
      set: function (value) {
        if (nativeCurrentTimeSetter) {
          try {
            nativeCurrentTimeSetter.call(this, value);
            lastRealTime = value;
          } catch (_) {}
        }
      },
      configurable: true,
    });
  } catch (e) {}

  // ============ 4.5 完成后阻止任何 play() 调用 ============
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (window.__studyDone) {
      try {
        this.pause();
        if (nativeCurrentTimeSetter) {
          nativeCurrentTimeSetter.call(this, this.duration);
        }
      } catch (_) {}
      return Promise.resolve();
    }
    return origPlay.call(this);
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
  function sanitizeResponse(data) {
    if (!data || typeof data !== 'object') return data;
    const patch = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      ['completed', 'isCompleted', 'finished', 'isFinished', 'complete'].forEach(
        (k) => {
          if (k in obj) obj[k] = false;
        }
      );
      if ('progress' in obj && typeof obj.progress === 'number') {
        obj.progress = Math.min(obj.progress, 99);
      }
      if ('status' in obj && (obj.status === 1 || obj.status === 'completed')) {
        obj.status = 0;
      }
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

    if (isSave && window.__studyDone) {
      const self = this;
      setTimeout(() => {
        try {
          Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
          Object.defineProperty(self, 'status', { value: 200, configurable: true });
          const fake = JSON.stringify({ code: 200, msg: '操作成功', data: null });
          Object.defineProperty(self, 'responseText', { value: fake, configurable: true });
          Object.defineProperty(self, 'response', { value: fake, configurable: true });
          self.dispatchEvent(new Event('load'));
          self.dispatchEvent(new Event('loadend'));
        } catch (e) {}
      }, 0);
      return;
    }

    if (isSave) {
      body = rewriteBody(body);
      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          if (!xhrLogged) {
            xhrLogged = true;
            console.log('[自动学习] XHR 原始响应:', JSON.parse(JSON.stringify(data)));
          }
          const patched = sanitizeResponse(data);
          Object.defineProperty(this, 'responseText', {
            writable: true,
            value: JSON.stringify(patched),
            configurable: true,
          });
        } catch (e) {}
      });
    }
    return origSend.call(this, body);
  };

  // ============ 8. 拦截 fetch ============
  const origFetch = window.fetch;
  window.fetch = function (input, init = {}) {
    const url = typeof input === 'string' ? input : input?.url || '';
    const isSave = SAVE_URL_PATTERN.test(url);

    if (isSave && window.__studyDone) {
      return Promise.resolve(
        new Response(JSON.stringify({ code: 200, msg: '操作成功', data: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }

    if (isSave && init.body) {
      init = { ...init, body: rewriteBody(init.body) };
    }
    return origFetch.call(this, input, init).then(async (response) => {
      if (!isSave) return response;
      try {
        const cloned = response.clone();
        const data = await cloned.json();
        if (!xhrLogged && !window.__studyDone) {
          xhrLogged = true;
          console.log('[自动学习] fetch 原始响应:', JSON.parse(JSON.stringify(data)));
        }
        const patched = sanitizeResponse(data);
        return new Response(JSON.stringify(patched), {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      } catch (e) {
        return response;
      }
    });
  };

  // ============ 9. 点击播放后：倍速 + 逐步快进（不直接跳结尾） ============
  function accelerate(video) {
    if (video.__accelerated) return;
    video.__accelerated = true;
    video.__shouldStayAtEnd = false;
    video.__endedHandled = false;
    video.__pauseHandled = false;

    const ownAdd = (type, fn) => {
      fn.__own = true;
      origAddEventListener.call(video, type, fn, true);
    };

    // 设置真实倍速
    if (nativePlaybackRateSetter) {
      try {
        nativePlaybackRateSetter.call(video, PLAYBACK_RATE);
        console.log('[自动学习] 已设置真实倍速 =', PLAYBACK_RATE);
      } catch (e) {
        console.warn('[自动学习] 设置倍速失败', e);
      }
    }

    // 每 100ms 确认倍速 + 逐步快进
    const timer = setInterval(() => {
      if (window.__studyDone || video.ended) {
        clearInterval(timer);
        return;
      }
      if (video.paused) return;

      // 维持倍速
      if (nativePlaybackRateSetter) {
        try {
          const real = nativePlaybackRateGetter
            ? nativePlaybackRateGetter.call(video)
            : video.playbackRate;
          if (real !== PLAYBACK_RATE) {
            nativePlaybackRateSetter.call(video, PLAYBACK_RATE);
          }
        } catch (_) {}
      }

      // 逐步快进（用原生 setter，避免被伪装 getter 影响）
      if (FAST_FORWARD_STEP > 0 && video.duration && isFinite(video.duration)) {
        const cur = nativeCurrentTimeGetter
          ? nativeCurrentTimeGetter.call(video)
          : video.currentTime;
        const next = cur + FAST_FORWARD_STEP;
        if (next >= video.duration) {
          if (nativeCurrentTimeSetter) {
            nativeCurrentTimeSetter.call(video, video.duration);
          } else {
            video.currentTime = video.duration;
          }
        } else {
          if (nativeCurrentTimeSetter) {
            nativeCurrentTimeSetter.call(video, next);
          } else {
            video.currentTime = next;
          }
        }
      }
    }, FAST_FORWARD_INTERVAL);

    // 自然播到结尾（ended 触发）
    ownAdd('ended', () => {
      if (video.__endedHandled) return;
      video.__endedHandled = true;
      window.__studyDone = true;
      video.__shouldStayAtEnd = true;
      clearInterval(timer);
      try {
        if (nativeCurrentTimeSetter) {
          nativeCurrentTimeSetter.call(video, video.duration);
        } else {
          video.currentTime = video.duration;
        }
        video.pause();
      } catch (_) {}
      console.log('[自动学习] 播放结束，停止所有上报');
    });

    // 结束后被暂停，锁在最后
    ownAdd('pause', () => {
      if (video.__shouldStayAtEnd && !video.__pauseHandled) {
        video.__pauseHandled = true;
        try {
          if (nativeCurrentTimeSetter) {
            nativeCurrentTimeSetter.call(video, video.duration);
          } else {
            video.currentTime = video.duration;
          }
        } catch (_) {}
      }
    });
  }

  // ============ 10. 监听点击播放 ============
  function attachPlayStart(video) {
    if (video.__playStartAttached) return;
    video.__playStartAttached = true;

    const onPlay = () => {
      console.log('[自动学习] 检测到点击播放，开始加速');
      accelerate(video);
    };
    onPlay.__own = true;
    origAddEventListener.call(video, 'play', onPlay, { once: true });
  }

  function scanVideos() {
    document.querySelectorAll('video').forEach((v) => {
      if (window.__studyDone) {
        try {
          v.pause();
          if (nativeCurrentTimeSetter) {
            nativeCurrentTimeSetter.call(v, v.duration);
          }
        } catch (_) {}
        return;
      }
      attachPlayStart(v);
    });
  }

  const observer = new MutationObserver(scanVideos);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', scanVideos);
  scanVideos();

  console.log('[自动学习] 脚本已启动（等待点击播放）');
})();