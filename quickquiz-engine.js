/*!
 * QuickQuiz 页内搜题引擎 v1.0
 * 纯原生 JS，无依赖，不发起网络请求，不切换标签页/窗口，不改变页面焦点与可见性。
 * 数据由 window.QQ_BANK 提供：[科目, 题型, 题干, 答案字母, 选项数组, 来源]
 * 快捷键 Alt+Q 显示/隐藏面板。
 */
(function () {
  'use strict';

  if (window.__QUICKQUIZ_ENGINE__) {
    window.__QUICKQUIZ_ENGINE__.reload();
    return;
  }

  var QQ = {};
  QQ.VERSION = '1.0';
  QQ.entries = [];
  QQ.exact = Object.create(null);

  QQ.norm = function (s) {
    if (s === null || s === undefined) return '';
    s = String(s).replace(/[\uFF01-\uFF5E]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    });
    return s
      .replace(/[\s\u3000]/g, '')
      .replace(/[()\[\]{}<>《》""''"'`\u3001\u3002\uff0c,\u300a\uff1a:;\uff1f?\uff01!_\-\u2014\u00b7\u2026~@#$%^&*+=|\\/]/g, '')
      .toLowerCase();
  };

  QQ.bigrams = function (n) {
    var out = [];
    if (!n) return out;
    if (n.length === 1) return [n];
    for (var i = 0; i < n.length - 1; i++) out.push(n.slice(i, i + 2));
    return out;
  };

  QQ.dice = function (a, b) {
    if (!a.length || !b.length) return 0;
    var set = Object.create(null), hit = 0;
    for (var i = 0; i < a.length; i++) set[a[i]] = (set[a[i]] || 0) + 1;
    for (var j = 0; j < b.length; j++) {
      if (set[b[j]] > 0) { set[b[j]]--; hit++; }
    }
    return (2 * hit) / (a.length + b.length);
  };

  QQ.keyIndex = function (letter) {
    var c = String(letter || '').trim().toUpperCase().charCodeAt(0);
    return c >= 65 && c <= 90 ? c - 65 : -1;
  };

  QQ.typeOf = function (t) {
    t = String(t || '');
    if (/判断|judge/i.test(t)) return '判断';
    if (/多选|multi/i.test(t)) return '多选';
    if (/单选|single/i.test(t)) return '单选';
    return '';
  };

  QQ.buildIndex = function () {
    var raw = window.QQ_BANK || [];
    QQ.entries = [];
    QQ.exact = Object.create(null);
    for (var i = 0; i < raw.length; i++) {
      var r = raw[i];
      var options = r[4] || [];
      var e = {
        subject: r[0] || '',
        type: r[1] || '',
        stem: r[2] || '',
        answer: r[3] || '',
        options: options,
        source: r[5] || '题库',
        n: QQ.norm(r[2] || ''),
        optsN: options.map(QQ.norm),
        correctTexts: []
      };
      var letters = String(e.answer).split(',');
      for (var j = 0; j < letters.length; j++) {
        var k = QQ.keyIndex(letters[j]);
        if (k >= 0 && k < options.length) e.correctTexts.push(QQ.norm(options[k]));
        else if (/^(正确|错误|对|错)$/.test(letters[j].trim())) e.correctTexts.push(QQ.norm(letters[j].trim()));
      }
      e.bg = QQ.bigrams(e.n);
      var idx = QQ.entries.length;
      QQ.entries.push(e);
      if (e.n) {
        if (!QQ.exact[e.n]) QQ.exact[e.n] = [];
        QQ.exact[e.n].push(idx);
      }
    }
    return QQ.entries.length;
  };

  /* 按选项文本还原答案字母，解决平台打乱选项顺序的问题 */
  QQ.resolveAnswer = function (e, presented) {
    var res = { letters: e.answer, texts: [], matched: 0, total: e.correctTexts.length };
    if (!presented || !presented.length) {
      var ls = String(e.answer).split(',');
      for (var i = 0; i < ls.length; i++) {
        var k = QQ.keyIndex(ls[i]);
        if (k >= 0 && k < e.options.length) res.texts.push(e.options[k]);
      }
      res.matched = res.total;
      return res;
    }
    var pN = presented.map(QQ.norm);
    var keys = [];
    for (var c = 0; c < e.correctTexts.length; c++) {
      var t = e.correctTexts[c];
      var found = -1;
      for (var p = 0; p < pN.length; p++) {
        if (t && pN[p] === t) { found = p; break; }
      }
      if (found < 0 && t) {
        var bt = QQ.bigrams(t), best = 0.72;
        for (var p2 = 0; p2 < pN.length; p2++) {
          var d = QQ.dice(QQ.bigrams(pN[p2]), bt);
          if (d > best) { best = d; found = p2; }
        }
      }
      if (found >= 0 && keys.indexOf(found) < 0) keys.push(found);
    }
    keys.sort(function (a, b) { return a - b; });
    res.letters = keys.map(function (k) { return String.fromCharCode(65 + k); }).join(',');
    res.texts = keys.map(function (k) { return presented[k]; });
    res.matched = keys.length;
    return res;
  };

  QQ.match = function (rawQuestion, presented, type, limit) {
    limit = limit || 5;
    var stem = QQ.cleanStem(rawQuestion || '');
    var nq = QQ.norm(stem);
    var bgq = QQ.bigrams(nq);
    var pool = QQ.exact[nq] || null;
    var list = pool ? pool.slice() : QQ.entries.map(function (_, i) { return i; });
    var typeNorm = QQ.typeOf(type);
    var pN = (presented || []).map(QQ.norm);
    var scored = [];
    for (var i = 0; i < list.length; i++) {
      var idx = list[i], e = QQ.entries[idx], s = 0;
      if (e.n === nq) s += 1000;
      else {
        s += QQ.dice(bgq, e.bg) * 500;
        if (nq.length > 4 && (e.n.indexOf(nq) >= 0 || nq.indexOf(e.n) >= 0)) s += 150;
        if (nq.length >= 8) {
          // 关键词覆盖奖励：题干中 3 字片段命中比例
          var grams = 0, hitG = 0;
          for (var g = 0; g < nq.length - 2; g++) {
            grams++;
            if (e.n.indexOf(nq.slice(g, g + 3)) >= 0) hitG++;
          }
          if (grams) s += (hitG / grams) * 120;
        }
      }
      if (pN.length) {
        var overlap = 0, presentCorr = 0;
        for (var o = 0; o < e.optsN.length; o++) {
          if (e.optsN[o] && pN.indexOf(e.optsN[o]) >= 0) overlap++;
        }
        s += (overlap / Math.max(e.optsN.length, pN.length, 1)) * 300;
        for (var c = 0; c < e.correctTexts.length; c++) {
          if (pN.indexOf(e.correctTexts[c]) >= 0) presentCorr++;
        }
        s += (presentCorr === e.correctTexts.length && e.correctTexts.length > 0) ? 200 : -220;
      }
      if (typeNorm) s += (QQ.typeOf(e.type) === typeNorm) ? 40 : -60;
      scored.push({ e: e, score: s, mapped: QQ.resolveAnswer(e, presented) });
    }
    scored.sort(function (a, b) { return b.score - a.score; });
    var unique = [], keys = Object.create(null);
    for (var u = 0; u < scored.length && unique.length < limit; u++) {
      var c = scored[u];
      var ok = c.e.optsN.slice().sort().join('|');
      var key = c.e.n + '|' + ok;
      if (!keys[key]) { keys[key] = 1; unique.push(c); }
    }
    return unique;
  };

  QQ.cleanStem = function (text) {
    return String(text || '')
      .replace(/答案是[：:][^\n]*/g, '')
      .replace(/^\s*[A-Za-z]\s*[、.．:：)）]\s*.*$/gm, '')
      .replace(/^\s*(正确答案|你的答案|参考答案)[：:]?\s*$/gm, '')
      .trim();
  };

  QQ.parsePasted = function (text) {
    var lines = String(text || '').split(/\r?\n/);
    var stemLines = [], opts = [], map = {};
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) continue;
      var m = /^([A-Za-z])\s*[、.．:：)）]\s*(.+)$/.exec(l);
      if (m) { map[m[1].toUpperCase()] = m[2].trim(); }
      else { stemLines.push(l); }
    }
    var keys = Object.keys(map).sort();
    for (var k = 0; k < keys.length; k++) opts.push(map[keys[k]]);
    return { stem: QQ.cleanStem(stemLines.join(' ')), options: opts };
  };

  /* ---------- DOM 题目提取 ---------- */
  var STEM_SELECTORS = [
    '.review-question', '.question-content', '.paper-draft-q-text',
    '.question-stem', '.question-title', '.preview-body',
    '[class*="question-text"]', '[class*="stem"]'
  ];
  var OPT_CONTAINER_SELECTORS = [
    '.review-options', '.question-options', '.paper-options', '.preview-options',
    '[class*="option-list"]', '[class*="options"]'
  ];
  var OPT_ITEM_SELECTORS = [
    '.review-option', '.question-option', '.paper-option-row', '.preview-option',
    '[class*="option-row"]', '[class*="option-item"]'
  ];
  var TYPE_SELECTORS = ['.type-tag', '.question-tag-type', '[class*="type-tag"]', '[class*="question-type"]'];

  function textOf(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  function findOne(root, selectors) {
    for (var i = 0; i < selectors.length; i++) {
      try {
        var els = root.querySelectorAll(selectors[i]);
        for (var j = 0; j < els.length; j++) if (visible(els[j])) return els[j];
      } catch (err) { /* 忽略非法选择器 */ }
    }
    return null;
  }

  function parseOptionsFromContainer(container) {
    var items = container.querySelectorAll(OPT_ITEM_SELECTORS.join(','));
    if (!items.length) items = container.children;
    var map = {};
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var keyEl = findOne(it, ['.review-option-key', '.option-key', '.paper-option-key', '[class*="option-key"]']);
      var txtEl = findOne(it, ['.review-option-text', '.option-text', '.paper-option-text', '[class*="option-text"]']);
      var key = keyEl ? textOf(keyEl).trim() : '';
      var txt = txtEl ? textOf(txtEl) : textOf(it);
      var km = /^([A-Za-z])$/.exec(key);
      if (!km) {
        var lm = /^\s*([A-Za-z])\s*[、.．:：)）]\s*([\s\S]+)$/.exec(txt);
        if (lm) { km = [null, lm[1]]; txt = lm[2]; }
      }
      if (km && txt) map[km[1].toUpperCase()] = txt.trim();
    }
    var keys = Object.keys(map).sort();
    return keys.map(function (k) { return map[k]; });
  }

  function detectType(el) {
    var t = findOne(el, TYPE_SELECTORS);
    if (t) {
      var s = textOf(t);
      if (/判断|judge/i.test(s)) return '判断题';
      if (/多选|multi/i.test(s)) return '多选题';
      if (/单选|single/i.test(s)) return '单选题';
    }
    var cls = String(el.className || '');
    if (/type-judge|question-judge/.test(cls)) return '判断题';
    if (/type-multi|question-multi/.test(cls)) return '多选题';
    if (/type-single|question-single/.test(cls)) return '单选题';
    var p = el.parentElement;
    if (p && /type-judge|type-multi|type-single/.test(String(p.className || ''))) {
      if (/type-judge/.test(p.className)) return '判断题';
      if (/type-multi/.test(p.className)) return '多选题';
      if (/type-single/.test(p.className)) return '单选题';
    }
    return '';
  }

  QQ.scanPage = function () {
    var out = [], seen = Object.create(null);
    var stems = [];
    for (var i = 0; i < STEM_SELECTORS.length; i++) {
      try {
        var els = document.querySelectorAll(STEM_SELECTORS[i]);
        for (var j = 0; j < els.length; j++) if (visible(els[j])) stems.push(els[j]);
      } catch (err) { /* ignore */ }
    }
    // 兜底：按题干特征扫描通用容器
    if (!stems.length) {
      var all = document.querySelectorAll('div,section,article,li');
      for (var a = 0; a < all.length; a++) {
        var el = all[a], txt = textOf(el);
        if (txt.length < 15 || txt.length > 900) continue;
        if (!/[（(]\s*[）)]|_{2,}/.test(txt)) continue;
        if ((txt.match(/^[A-Za-z]\s*[、.．:：)）]/gm) || []).length < 2) continue;
        stems.push(el);
      }
    }
    for (var s = 0; s < stems.length; s++) {
      var stemEl = stems[s];
      var stem = QQ.cleanStem(textOf(stemEl));
      if (stem.length < 6 || stem.length > 800 || seen[stem]) continue;
      seen[stem] = 1;
      // 向上寻找选项容器
      var optEl = null, anc = stemEl;
      for (var up = 0; up < 4 && anc; up++, anc = anc.parentElement) {
        optEl = findOne(anc, OPT_CONTAINER_SELECTORS);
        if (optEl && optEl !== stemEl) break;
      }
      var opts = optEl ? parseOptionsFromContainer(optEl) : [];
      if (!opts.length) {
        var sib = stemEl.nextElementSibling;
        if (sib && visible(sib)) opts = parseOptionsFromContainer(sib);
      }
      if (!opts.length) {
        // 从父容器文本中解析 A、... B、...
        var pt = textOf(stemEl.parentElement || stemEl);
        var parsed = QQ.parsePasted(pt);
        if (parsed.options.length >= 2) opts = parsed.options;
      }
      out.push({ stem: stem, options: opts, type: detectType(stemEl), el: stemEl });
    }
    return out;
  };

  QQ.pickVisible = function (items) {
    var cx = window.innerWidth / 2, cy = window.innerHeight / 2;
    var best = null, bestScore = Infinity;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!visible(it.el)) continue;
      var r = it.el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      var dist = Math.abs((r.top + r.bottom) / 2 - cy) + Math.abs((r.left + r.right) / 2 - cx) * 0.2;
      if (it.options.length >= 2) dist -= 200;
      if (dist < bestScore) { bestScore = dist; best = it; }
    }
    return best || items[0] || null;
  };

  /* ---------- 页内浮层 UI（Shadow DOM，避免与考试页面样式冲突） ---------- */
  var CSS = [
    ':host{all:initial}',
    '.panel{width:340px;max-width:calc(100vw - 24px);max-height:76vh;display:flex;flex-direction:column;',
    'background:rgba(255,255,255,.97);border:1px solid #d8e3f0;border-radius:10px;',
    'box-shadow:0 10px 32px rgba(15,39,70,.22);font:13px/1.55 "Microsoft YaHei",-apple-system,sans-serif;color:#1e3a5f;overflow:hidden}',
    '.head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#1e3a5f;color:#fff;cursor:move;user-select:none}',
    '.head b{font-size:13px;font-weight:700;flex:1;letter-spacing:.3px}',
    '.head .cnt{font-size:11px;opacity:.8}',
    '.head button{border:0;background:transparent;color:#fff;cursor:pointer;font-size:15px;padding:0 4px;line-height:1}',
    '.body{padding:10px;overflow:auto;flex:1}',
    '.card{border:1px solid #e2eaf3;border-radius:8px;padding:9px;margin-bottom:10px;background:#f8fbff}',
    '.ans{display:flex;align-items:center;gap:8px;margin-bottom:6px}',
    '.badge{background:#e6f7ee;color:#0b7a45;border:1px solid #a9e5c6;border-radius:6px;padding:2px 9px;font-size:15px;font-weight:800;letter-spacing:.5px}',
    '.badge small{font-size:11px;font-weight:600;margin-left:4px}',
    '.meta{font-size:11px;color:#6b829b}',
    '.stem{font-size:12px;color:#24415e;margin:4px 0 6px;word-break:break-all}',
    '.opt{font-size:11px;color:#5a7088;padding:2px 0;word-break:break-all}',
    '.opt.hit{color:#0b7a45;font-weight:700}',
    'input,textarea{width:100%;box-sizing:border-box;border:1px solid #c8d8ea;border-radius:6px;padding:6px 8px;',
    'font:12px/1.5 "Microsoft YaHei",sans-serif;color:#1e3a5f;background:#fff;outline:none}',
    'input:focus,textarea:focus{border-color:#2563eb}',
    '.row{display:flex;gap:6px;margin:6px 0}',
    'button.act{border:0;background:#2563eb;color:#fff;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:12px;font-weight:600}',
    'button.act:hover{background:#1d4ed8}',
    '.hint{font-size:11px;color:#8296ac;margin:4px 0}',
    '.res{border-top:1px dashed #e2eaf3;padding:6px 0;cursor:pointer}',
    '.res:hover{background:#f0f6ff}',
    '.res .t{font-size:11px;color:#0b7a45;font-weight:700}',
    '.res .s{font-size:11px;color:#405a75;word-break:break-all}',
    '.none{color:#b45309;font-size:12px;font-weight:600}'
  ].join('');

  QQ.renderAuto = function (item, results) {
    var box = QQ.ui && QQ.ui.auto;
    if (!box) return;
    var top = results[0];
    if (!top || top.score < 180) {
      box.innerHTML = '<div class="card"><div class="none">未命中题库（可用下方搜索框关键词查找）</div>' +
        '<div class="stem">' + esc(item ? item.stem : '') + '</div></div>';
      return;
    }
    var m = top.mapped, e = top.e;
    var ansText = m.letters ? '答案：' + m.letters : '答案：' + e.answer;
    var detail = m.texts.length ? '（' + esc(m.texts.join(' / ')) + '）' : '';
    var optsHtml = '';
    if (item && item.options.length) {
      for (var i = 0; i < item.options.length; i++) {
        var l = String.fromCharCode(65 + i);
        var hit = m.letters.split(',').indexOf(l) >= 0;
        optsHtml += '<div class="opt' + (hit ? ' hit' : '') + '">' + l + '. ' + esc(item.options[i]) + '</div>';
      }
    } else {
      for (var j = 0; j < e.options.length; j++) {
        var lj = String.fromCharCode(65 + j);
        var hitj = m.letters.split(',').indexOf(lj) >= 0;
        optsHtml += '<div class="opt' + (hitj ? ' hit' : '') + '">' + lj + '. ' + esc(e.options[j]) + '</div>';
      }
    }
    var pct = Math.min(100, Math.round(top.score / 12.2));
    box.innerHTML = '<div class="card">' +
      '<div class="ans"><span class="badge">' + esc(ansText) + '</span>' +
      '<span class="meta">' + esc(e.subject) + ' · ' + esc(e.type) + ' · 匹配 ' + pct + '%</span></div>' +
      '<div class="stem">' + esc(detail) + '</div>' +
      '<div class="stem" style="color:#6b829b">' + esc(e.stem) + '</div>' +
      (optsHtml ? '<div style="border-top:1px solid #e2eaf3;margin-top:6px;padding-top:5px">' + optsHtml + '</div>' : '') +
      '<div class="meta" style="margin-top:5px">来源：' + esc(e.source) + '</div></div>';
  };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  QQ.renderSearch = function (kw) {
    var list = QQ.ui && QQ.ui.list;
    if (!list) return;
    var parts = QQ.norm(kw).split(/\s+/).filter(Boolean);
    if (!parts.length) { list.innerHTML = ''; return; }
    var hits = [];
    for (var i = 0; i < QQ.entries.length && hits.length < 10; i++) {
      var e = QQ.entries[i], hay = e.n + ' ' + e.optsN.join(' ') + ' ' + QQ.norm(e.subject);
      var ok = true;
      for (var p = 0; p < parts.length; p++) if (hay.indexOf(parts[p]) < 0) { ok = false; break; }
      if (ok) hits.push(e);
    }
    if (!hits.length) { list.innerHTML = '<div class="hint">无匹配题目</div>'; return; }
    var html = '';
    for (var h = 0; h < hits.length; h++) {
      var q = hits[h];
      html += '<div class="res" data-i="' + QQ.entries.indexOf(q) + '">' +
        '<div class="t">' + esc(q.answer) + ' · ' + esc(q.subject) + ' · ' + esc(q.type) + '</div>' +
        '<div class="s">' + esc(q.stem.slice(0, 110)) + '</div></div>';
    }
    list.innerHTML = html;
    var nodes = list.querySelectorAll('.res');
    for (var n = 0; n < nodes.length; n++) {
      nodes[n].addEventListener('click', function () {
        var e = QQ.entries[parseInt(this.getAttribute('data-i'), 10)];
        QQ.renderAuto({ stem: e.stem, options: e.options }, [{ e: e, score: 1220, mapped: QQ.resolveAnswer(e, null) }]);
      });
    }
  };

  QQ.showAnswer = function (stem, options, type) {
    var results = QQ.match(stem, options, type, 3);
    QQ.renderAuto({ stem: stem, options: options || [] }, results);
    return results[0] || null;
  };

  QQ.ensureHost = function () {
    if (!QQ.ui || !QQ.ui.host) return false;
    if (!QQ.ui.host.isConnected) {
      (document.documentElement || document.body).appendChild(QQ.ui.host);
    }
    return true;
  };

  QQ.show = function (force) {
    QQ.ensureHost();
    if (!QQ.ui) return false;
    QQ.ui.host.style.display = 'block';
    if (force !== true) return true;
    QQ.autoScan();
    return true;
  };

  QQ.toggle = function () {
    QQ.ensureHost();
    if (!QQ.ui) return false;
    var h = QQ.ui.host;
    h.style.display = h.style.display === 'none' ? 'block' : 'none';
    if (h.style.display === 'block') QQ.autoScan();
    return true;
  };

  QQ.debug = function () {
    var frames = [];
    try {
      for (var i = 0; i < frames.length; i++) {}
      var fs = document.querySelectorAll('iframe');
      for (var j = 0; j < fs.length; j++) frames.push(fs[j].src || '(about:blank)');
    } catch (e) {}
    var csp = '';
    try {
      var m = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
      csp = m ? m.getAttribute('content') : '(无 meta CSP)';
    } catch (e) {}
    var info = {
      version: QQ.VERSION,
      url: location.href,
      bankCount: QQ.entries.length,
      hasBank: !!window.QQ_BANK,
      hostExists: !!QQ.ui && !!QQ.ui.host,
      hostConnected: !!QQ.ui && !!QQ.ui.host && QQ.ui.host.isConnected,
      hostDisplay: QQ.ui && QQ.ui.host ? QQ.ui.host.style.display : null,
      detectedQuestions: QQ.scanPage().length,
      frames: frames,
      csp: csp,
      lastError: window.__QUICKQUIZ_ERROR__ || null
    };
    try { console.log('[QuickQuiz 诊断]', info); } catch (e) {}
    return info;
  };

  QQ.initUI = function () {
    var existing = document.getElementById('qq-host');
    if (existing && existing.shadowRoot) { QQ.ui = QQ.ui || null; return; }
    if (existing) existing.remove();
    var host = document.createElement('div');
    host.id = 'qq-host';
    host.style.cssText = 'position:fixed;top:14px;right:14px;z-index:2147483647;';
    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + CSS + '</style>' +
      '<div class="panel" id="p">' +
      '<div class="head" id="h"><b>快速搜题</b><span class="cnt" id="cnt"></span>' +
      '<button id="min" title="收起">−</button><button id="close" title="关闭">×</button></div>' +
      '<div class="body" id="b">' +
      '<div id="auto"></div>' +
      '<input id="q" placeholder="关键词搜题，空格分隔" />' +
      '<div id="list"></div>' +
      '<div class="hint" style="margin-top:8px">粘贴题目+选项（可含乱序）自动还原答案：</div>' +
      '<textarea id="paste" rows="3" placeholder="题干&#10;A、选项一&#10;B、选项二"></textarea>' +
      '<div class="row"><button class="act" id="do">匹配答案</button><button class="act" id="re" style="background:#64748b">重新识别页面</button></div>' +
      '</div></div>';
    (document.documentElement || document.body).appendChild(host);

    QQ.ui = {
      host: host, panel: root.getElementById('p'), head: root.getElementById('h'),
      auto: root.getElementById('auto'), q: root.getElementById('q'),
      list: root.getElementById('list'), paste: root.getElementById('paste'),
      cnt: root.getElementById('cnt')
    };
    QQ.ui.cnt.textContent = QQ.entries.length + ' 题 · Alt+Q';
    QQ.renderAuto(null, []);

    root.getElementById('min').addEventListener('click', function () {
      var b = root.getElementById('b');
      b.style.display = b.style.display === 'none' ? 'block' : 'none';
    });
    root.getElementById('close').addEventListener('click', function () {
      host.style.display = 'none';
    });
    root.getElementById('do').addEventListener('click', function () {
      var p = QQ.parsePasted(QQ.ui.paste.value);
      if (p.stem) QQ.showAnswer(p.stem, p.options, '');
    });
    root.getElementById('re').addEventListener('click', function () {
      QQ._lastKey = '';
      QQ.autoScan();
    });
    var qt = null;
    QQ.ui.q.addEventListener('input', function () {
      clearTimeout(qt);
      var v = QQ.ui.q.value;
      qt = setTimeout(function () { QQ.renderSearch(v); }, 120);
    });

    // 拖拽浮层
    var drag = null;
    QQ.ui.head.addEventListener('pointerdown', function (ev) {
      if (ev.target.tagName === 'BUTTON') return;
      var r = host.getBoundingClientRect();
      drag = { x: ev.clientX - r.left, y: ev.clientY - r.top };
      QQ.ui.head.setPointerCapture(ev.pointerId);
    });
    QQ.ui.head.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var x = Math.max(0, Math.min(window.innerWidth - 100, ev.clientX - drag.x));
      var y = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - drag.y));
      host.style.left = x + 'px';
      host.style.top = y + 'px';
      host.style.right = 'auto';
    });
    QQ.ui.head.addEventListener('pointerup', function () { drag = null; });

    // 捕获阶段监听，避免被考试页的 keydown stopPropagation 拦截
    window.addEventListener('keydown', function (ev) {
      var isQ = (ev.code === 'KeyQ') || (ev.key === 'q' || ev.key === 'Q');
      if (isQ && ((ev.altKey && !ev.ctrlKey) || (ev.ctrlKey && ev.shiftKey))) {
        ev.preventDefault();
        ev.stopPropagation();
        QQ.toggle();
      }
    }, true);
  };

  QQ.autoScan = function () {
    if (!QQ.ensureHost()) return;
    var items = QQ.scanPage();
    var item = QQ.pickVisible(items);
    if (!item) return;
    var key = QQ.norm(item.stem) + '|' + item.options.map(QQ.norm).join('|');
    if (key === QQ._lastKey) return;
    QQ._lastKey = key;
    QQ.renderAuto(item, QQ.match(item.stem, item.options, item.type, 3));
  };

  QQ.scheduleScan = function () {
    clearTimeout(QQ._timer);
    QQ._timer = setTimeout(function () {
      try { QQ.autoScan(); } catch (e) { window.__QUICKQUIZ_ERROR__ = String(e); }
    }, 180);
  };

  QQ.reload = function () {
    QQ.buildIndex();
    QQ._lastKey = '';
    QQ.initUI();
    if (QQ.ui) QQ.ui.cnt.textContent = QQ.entries.length + ' 题 · Alt+Q';
    QQ.autoScan();
    return QQ.entries.length;
  };

  QQ.init = function () {
    try {
      window.__QUICKQUIZ_ERROR__ = null;
      QQ.buildIndex();
      QQ.initUI();
      if (typeof MutationObserver !== 'undefined') {
        new MutationObserver(QQ.scheduleScan).observe(document.documentElement || document.body, {
          childList: true, subtree: true, characterData: true
        });
      }
      window.addEventListener('scroll', QQ.scheduleScan, true);
      QQ.autoScan();
      try { console.log('[QuickQuiz] 已加载 ' + QQ.entries.length + ' 题，Alt+Q 显隐，诊断：__QUICKQUIZ_ENGINE__.debug()'); } catch (e) {}
    } catch (e) {
      window.__QUICKQUIZ_ERROR__ = String(e && e.stack || e);
      try { console.error('[QuickQuiz] 初始化失败：', e); } catch (ignored) {}
    }
  };

  window.__QUICKQUIZ_ENGINE__ = QQ;
  if (window.QQ_BANK) QQ.init();
})();
