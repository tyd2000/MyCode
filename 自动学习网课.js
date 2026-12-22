// ==UserScript==
// @name         自动学习视频
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  在Chrome中安装Tampermonkey然后安装该脚本即可打开课程页面，脚本会自动完成学习任务，拦截进度上报并加速播放，无需理会弹窗的“倍速播放”
// @author       t0ur1st
// @match        https://www.gxela.gov.cn/watch*
// @grant        none
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  // ---- 配置 ----
  const SAVE_URL_PATTERN = /\/auth\/user\/study\/progress\/save/;
  const START_URL_PATTERN = /\/auth\/user\/study\/start/;
  const FAKE_LEARN_TIME = 999;      // 上报的 learnTime（秒）
  const FAKE_PROGRESS = 100;           // 上报的 progress（百分比）
  const FAKE_THIS_TIME = 60;           // 上报的 thisTimeLearnSeconds
  const FAST_FORWARD_STEP = 10;        // 每次快进秒数
  const FAST_FORWARD_INTERVAL = 100;   // 快进间隔（ms）

  // ---- 工具：解析并改写请求体 ----
  function getVideoDuration() {
    const v = document.querySelector('video');
    return v && isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : 999999;
  }

  function rewriteBody(body) {
    if (typeof body !== 'string') return body;
    const dur = getVideoDuration();
    try {
      const data = JSON.parse(body);
      if (data && typeof data === 'object') {
        if ('learnTime' in data) data.learnTime = dur;
        if ('progress' in data) data.progress = FAKE_PROGRESS;
        if ('thisTimeLearnSeconds' in data) data.thisTimeLearnSeconds = FAKE_THIS_TIME;
      }
      return JSON.stringify(data);
    } catch (_) {
      if (body.includes('learnTime=')) {
        return body
          .replace(/learnTime=[^&]*/, `learnTime=${dur}`)
          .replace(/progress=[^&]*/, `progress=${FAKE_PROGRESS}`)
          .replace(/thisTimeLearnSeconds=[^&]*/, `thisTimeLearnSeconds=${FAKE_THIS_TIME}`);
      }
      return body;
    }
  }

  // ---- 拦截 XMLHttpRequest ----
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__url = url;
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__url && SAVE_URL_PATTERN.test(this.__url)) {
      body = rewriteBody(body);
    }
    return origSend.call(this, body);
  };

  // ---- 拦截 fetch ----
  const origFetch = window.fetch;
  window.fetch = function (input, init = {}) {
    const url = typeof input === 'string' ? input : input?.url || '';
    if (SAVE_URL_PATTERN.test(url) && init.body) {
      init = { ...init, body: rewriteBody(init.body) };
    }
    return origFetch.call(this, input, init);
  };

  // ---- 加速视频播放 ----
  function accelerate(video) {
    if (video.__accelerated) return;
    video.__accelerated = true;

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

    video.addEventListener('ended', () => clearInterval(timer));
  }

  // ---- 防多视频同时播放检测 ----
  function scanVideos() {
    document.querySelectorAll('video').forEach((v) => {
      accelerate(v);
      v.addEventListener('play', () => {
        document.querySelectorAll('video').forEach((other) => {
          if (other !== v && !other.paused) other.pause();
        });
      });
    });
  }

  const observer = new MutationObserver(scanVideos);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', scanVideos);
  scanVideos();

  console.log('[自动学习脚本]已启动');
})();