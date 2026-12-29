/*!
 * QuickQuiz 页内搜题引擎 v1.1
 * 纯原生 JS，无依赖，不发起网络请求，不切换标签页/窗口，不改变页面焦点与可见性。
 * 数据由 window.QQ_BANK 提供：[科目, 题型, 题干, 答案字母, 选项数组, 来源]
 * 快捷键 Alt+Q 显示/隐藏面板；自动答题仅通过浮层按钮启停（不使用快捷键）。
 */
(function () {
  'use strict';

  if (window.__QUICKQUIZ_ENGINE__) {
    window.__QUICKQUIZ_ENGINE__.reload();
    return;
  }

  var QQ = {};
  QQ.VERSION = '1.1';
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
    var seen = Object.create(null);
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
      // 去重：归一化题干 + 排序后的选项文本集合（选项顺序无关）
      var sig = e.n + '|' + e.optsN.slice().sort().join('|');
      if (seen[sig]) continue;
      seen[sig] = 1;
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
    '.review-question', '.question-text', '[class*="question-text"]',
    '.question-stem', '[class*="question-stem"]', '.question-title', '.paper-draft-q-text',
    '.question-content', '.preview-body', '[class*="stem"]'
  ];
  var OPT_CONTAINER_SELECTORS = [
    '.review-options', '.question-options', '.paper-options', '.preview-options',
    '.el-radio-group', '.el-checkbox-group', '.judge-buttons',
    '[class*="option-list"]', '[class*="option-group"]', '[class*="options"]'
  ];
  var OPT_ITEM_SELECTORS = [
    '.review-option', '.question-option', '.paper-option-row', '.preview-option',
    '.el-radio', '.el-checkbox', '.judge-buttons button',
    '[class*="option-row"]', '[class*="option-item"]', '[class*="option-label"]'
  ];
  var OPT_KEY_SELECTORS = [
    '.review-option-key', '.option-key', '.paper-option-key', '[class*="option-key"]'
  ];
  var OPT_TEXT_SELECTORS = [
    '.review-option-text', '.option-text', '.paper-option-text',
    '.el-radio__label', '.el-checkbox__label', '[class*="option-text"]'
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
    var arr = [], hasLetter = false;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!visible(it)) continue;
      var keyEl = findOne(it, OPT_KEY_SELECTORS);
      var txtEl = findOne(it, OPT_TEXT_SELECTORS);
      var key = keyEl ? textOf(keyEl).trim() : '';
      var txt = txtEl ? textOf(txtEl) : textOf(it);
      var km = /^([A-Za-z])$/.exec(key);
      if (!km) {
        var lm = /^\s*([A-Za-z])\s*[、.．:：)）]\s*([\s\S]+)$/.exec(txt);
        if (lm) { km = [null, lm[1]]; txt = lm[2]; }
      }
      if (km) hasLetter = true;
      arr.push({ key: km ? km[1].toUpperCase() : '', text: txt.trim() });
    }
    var map = {};
    if (hasLetter) {
      for (var a = 0; a < arr.length; a++) {
        if (!arr[a].text) continue;
        map[arr[a].key || String.fromCharCode(65 + a)] = arr[a].text;
      }
    } else {
      // 无字母前缀时按 DOM 顺序分配 A/B/C/D（与按键 1/2/3/4 一一对应）
      for (var b = 0; b < arr.length; b++) {
        if (!arr[b].text || arr[b].text.length > 300) continue;
        map[String.fromCharCode(65 + Object.keys(map).length)] = arr[b].text;
      }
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
      var all = document.querySelectorAll('div,section,article,li,p');
      for (var a = 0; a < all.length; a++) {
        var el = all[a], txt = textOf(el);
        if (txt.length < 15 || txt.length > 900) continue;
        if (!/[（(]\s*[）)]|_{2,}/.test(txt)) continue;
        if ((txt.match(/^[A-Za-z]\s*[、.．:：)）]/gm) || []).length < 2) continue;
        stems.push(el);
      }
    }
    // 兜底 2：单题页面的最小题干容器（含填空或括号特征）
    if (!stems.length) {
      var cands = document.querySelectorAll('div,section,article,p,li');
      for (var c = 0; c < cands.length; c++) {
        var ce = cands[c], ct = textOf(ce);
        if (ct.length < 12 || ct.length > 500) continue;
        if (!/[（(]\s*[）)]|_{2,}/.test(ct)) continue;
        var nested = false;
        for (var k = 0; k < ce.children.length; k++) {
          var kt = textOf(ce.children[k]);
          if (kt.length >= 12 && /[（(]\s*[）)]|_{2,}/.test(kt)) { nested = true; break; }
        }
        if (!nested) stems.push(ce);
      }
    }
    for (var s = 0; s < stems.length; s++) {
      var stemEl = stems[s];
      // 若已被更高优先级选择器收录的子题干包含在内，跳过外层容器
      var covered = false;
      for (var q = 0; q < s; q++) {
        if (stems[q] && stemEl !== stems[q] && stemEl.contains(stems[q])) { covered = true; break; }
      }
      if (covered) continue;
      var stem = QQ.cleanStem(textOf(stemEl));
      if (stem.length < 6 || stem.length > 800 || seen[stem]) continue;
      seen[stem] = 1;
      // 向上寻找选项容器
      var optEl = null, anc = stemEl;
      for (var up = 0; up < 6 && anc; up++, anc = anc.parentElement) {
        optEl = findOne(anc, OPT_CONTAINER_SELECTORS);
        if (optEl && optEl !== stemEl && !optEl.contains(stemEl)) break;
        optEl = null;
      }
      var opts = optEl ? parseOptionsFromContainer(optEl) : [];
      if (!opts.length) {
        var sib = stemEl.nextElementSibling;
        if (sib && visible(sib)) opts = parseOptionsFromContainer(sib);
      }
      if (!opts.length && stemEl.parentElement) {
        var psib = stemEl.parentElement.nextElementSibling;
        if (psib && visible(psib)) opts = parseOptionsFromContainer(psib);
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
    '.none{color:#b45309;font-size:12px;font-weight:600}',
    '.autobox{border:1px solid #c7d9ef;border-radius:8px;padding:8px;margin-bottom:10px;background:#eff6ff}',
    '.autobox .ttl{font-size:12px;font-weight:700;color:#1e3a5f;margin-bottom:6px;display:flex;justify-content:space-between}',
    '.autobox .ttl span{font-size:10px;font-weight:500;color:#6b829b}',
    'select{border:1px solid #c8d8ea;border-radius:6px;padding:4px 5px;font:11px/1.4 "Microsoft YaHei",sans-serif;color:#1e3a5f;background:#fff}',
    'button.act.on{background:#0b7a45}',
    'button.act.on:hover{background:#09683b}',
    'button.act.stop{background:#c2410c}',
    '.status{font-size:11px;color:#37536f;margin-top:6px;line-height:1.45;word-break:break-all}'
  ].join('');

  /* 可信度分级：基于 2083 题乱序回归 + 4601 条对抗样本标定
     level 3 高可信(100%)：题干精确一致 + 选项集合完全一致 + 得分 >=1470
     level 2 中可信(>=95%)：得分 >=1310 且选项覆盖率 >=0.95
     level 1 低可信(>=90%)：得分 >=1310 且选项覆盖率 >=0.74  */
  QQ.confidence = function (r, rawStem, presented) {
    if (!r || !r.e) return { level: 0, pct: 0, label: '未达标', exact: false, ov: 0, score: 0 };
    var e = r.e, score = r.score || 0, pN = (presented || []).map(QQ.norm);
    var ov = 0;
    for (var i = 0; i < e.optsN.length; i++) {
      if (e.optsN[i] && pN.indexOf(e.optsN[i]) >= 0) ov++;
    }
    ov = e.optsN.length ? ov / e.optsN.length : 0;
    var exact = QQ.norm(rawStem || '') === e.n;
    if (exact && ov >= 1 && score >= 1470) return { level: 3, pct: 100, label: '高可信', exact: exact, ov: ov, score: score };
    if (score >= 1310 && ov >= 0.95) return { level: 2, pct: 95, label: '中可信', exact: exact, ov: ov, score: score };
    if (score >= 1310 && ov >= 0.74) return { level: 1, pct: 90, label: '低可信', exact: exact, ov: ov, score: score };
    return { level: 0, pct: 0, label: '未达标', exact: exact, ov: ov, score: score };
  };

  QQ.renderAuto = function (item, results) {
    var box = QQ.ui && QQ.ui.auto;
    if (!box) return;
    var top = results[0];
    if (!top || top.score < 180) {
      box.innerHTML = '<div class="card"><div class="none">未命中题库（可用下方搜索框关键词查找）</div>' +
        '<div class="stem">' + esc(item ? item.stem : '') + '</div></div>';
      return;
    }
    var conf = QQ.confidence(top, item ? item.stem : '', item ? item.options : []);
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
    var trust = conf.level ? conf.label + ' ' + conf.pct + '%' : '未达可信阈值（不建议自动作答）';
    box.innerHTML = '<div class="card">' +
      '<div class="ans"><span class="badge">' + esc(ansText) + '</span>' +
      '<span class="meta">' + esc(e.subject) + ' · ' + esc(e.type) + ' · ' + esc(trust) + '</span></div>' +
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
      autoRunning: QQ.auto.running,
      autoAnswered: QQ.auto.answered,
      autoMinLevel: QQ.auto.minLevel,
      frames: frames,
      csp: csp,
      lastError: window.__QUICKQUIZ_ERROR__ || null
    };
    try { console.log('[QuickQuiz 诊断]', info); } catch (e) {}
    return info;
  };

  /* ---------- 自动答题（页内键盘模拟，不切换窗口/焦点） ---------- */
  QQ.auto = {
    running: false,
    runId: 0,
    delay: 420,
    minLevel: 3,
    keyMode: 'digit',
    answered: 0,
    missed: 0,
    stalls: 0,
    lastKey: '',
    step: 'idle',
    current: '',
    message: '未开启',
    timer: null
  };

  function makeKeyEvent(type, key, code, keyCode) {
    var ev = new KeyboardEvent(type, {
      key: key, code: code, bubbles: true, cancelable: true, composed: true,
      location: 0, repeat: false, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false
    });
    try {
      Object.defineProperty(ev, 'keyCode', { get: function () { return keyCode; } });
      Object.defineProperty(ev, 'which', { get: function () { return keyCode; } });
    } catch (e) { /* 只读属性忽略 */ }
    return ev;
  }

  QQ.keyTarget = function () {
    var ae = document.activeElement;
    var bad = !ae || !ae.dispatchEvent || ae.isConnected === false;
    if (!bad && QQ.ui && QQ.ui.host && (ae === QQ.ui.host || QQ.ui.host.contains(ae))) bad = true;
    if (!bad && ae !== document.body && ae !== document.documentElement) {
      try { if (getComputedStyle(ae).visibility === 'hidden') bad = true; } catch (e) {}
    }
    if (bad) return document.body || document.documentElement || document;
    return ae;
  };

  QQ.fireKey = function (key, code, keyCode) {
    var target = QQ.keyTarget();
    if (!target || !target.dispatchEvent) target = document;
    target.dispatchEvent(makeKeyEvent('keydown', key, code, keyCode));
    target.dispatchEvent(makeKeyEvent('keyup', key, code, keyCode));
  };

  /* 单选切多选后旧焦点元素常被销毁，需重新把焦点落到当前题或 body（不切换窗口/标签页） */
  QQ.focusForAnswer = function (item) {
    try {
      var t = QQ.keyTarget();
      if (t === document.body || t === document.documentElement) {
        if (item && item.el && item.el.isConnected !== false) {
          var root = item.el.parentElement || item.el;
          var cands = root.querySelectorAll('input,button,[tabindex],label,[class*="option"]');
          for (var i = 0; i < cands.length && i < 40; i++) {
            var c = cands[i];
            if (c.isConnected === false || typeof c.focus !== 'function') continue;
            var r = c.getBoundingClientRect ? c.getBoundingClientRect() : null;
            if (r && r.width > 0 && r.height > 0) {
              c.focus({ preventScroll: true });
              if (document.activeElement === c) return;
            }
          }
        }
        if (document.body && typeof document.body.focus === 'function') {
          document.body.focus({ preventScroll: true });
        }
      }
    } catch (e) { /* 页面禁止 focus 时忽略，仍由 fireKey 派发到 body */ }
  };

  QQ.answerKeyDef = function (index, mode) {
    if (mode === 'letter') {
      var l = String.fromCharCode(65 + index);
      return { key: l, code: 'Key' + l, keyCode: 65 + index };
    }
    return { key: String(index + 1), code: 'Digit' + (index + 1), keyCode: 49 + index };
  };

  QQ.autoRender = function () {
    var A = QQ.auto;
    if (!QQ.ui || !QQ.ui.status) return;
    if (QQ.ui.autoBtn) {
      QQ.ui.autoBtn.textContent = A.running ? '停止自动答题' : '开启自动答题';
      QQ.ui.autoBtn.className = 'act ' + (A.running ? 'stop' : 'on');
    }
    QQ.ui.status.textContent = '已答 ' + A.answered + ' · 未命中 ' + A.missed +
      ' · ' + (A.running ? '运行中' : '已停止') + (A.message ? ' · ' + A.message : '');
  };

  QQ.autoStop = function (msg) {
    var A = QQ.auto;
    A.running = false;
    A.runId++;
    clearTimeout(A.timer);
    A.timer = null;
    A.step = 'idle';
    if (msg) A.message = msg;
    QQ.autoRender();
    try { console.log('[QuickQuiz 自动答题] ' + A.message); } catch (e) {}
  };

  QQ.autoStart = function () {
    var A = QQ.auto;
    if (A.running) return true;
    A.running = true;
    A.runId++;
    A.answered = 0;
    A.missed = 0;
    A.stalls = 0;
    A.optWait = 0;
    A.lastKey = '';
    A.current = '';
    A.message = '等待识别当前题目';
    A.step = 'scan';
    QQ.autoRender();
    QQ.autoStep();
    return true;
  };

  QQ.autoToggle = function () {
    if (QQ.auto.running) QQ.autoStop('手动停止');
    else QQ.autoStart();
    return QQ.auto.running;
  };

  /* 焦点丢失时的兜底派发：直接向 body 发送事件，保证冒泡到 document/window */
  QQ.fireDirect = function (key, code, keyCode) {
    var t = document.body || document.documentElement || document;
    if (!t || !t.dispatchEvent) return;
    t.dispatchEvent(makeKeyEvent('keydown', key, code, keyCode));
    t.dispatchEvent(makeKeyEvent('keyup', key, code, keyCode));
  };

  QQ.autoStep = function () {
    var A = QQ.auto;
    if (!A.running) return;
    var rid = A.runId;
    try {
      var items = QQ.scanPage();
      var item = QQ.pickVisible(items);
      if (!item || !item.stem) {
        A.stalls++;
        A.message = '未识别到题干（' + A.stalls + '/10）';
        QQ.autoRender();
        if (A.stalls >= 10) { QQ.autoStop('连续未识别到题干，已自动暂停'); return; }
        A.timer = setTimeout(QQ.autoStep, Math.max(300, A.delay));
        return;
      }
      var key = QQ.norm(item.stem) + '|' + item.options.map(QQ.norm).join('|');
      if (key === A.lastKey) {
        A.stalls++;
        A.message = '等待翻页…（' + A.stalls + '/12）';
        QQ.autoRender();
        // 单选切多选等场景焦点元素易被销毁，等待 2/6 次时补发一次 →
        if (A.stalls === 2 || A.stalls === 6) {
          QQ.fireDirect('ArrowRight', 'ArrowRight', 39);
          A.message = '等待翻页，已补发 →（' + A.stalls + '/12）';
          QQ.autoRender();
        }
        if (A.stalls >= 12) { QQ.autoStop('翻页后题干未变化，已自动暂停'); return; }
        A.timer = setTimeout(QQ.autoStep, Math.max(300, A.delay));
        return;
      }
      // 切换题型后选项可能异步渲染，等待至多 6 次再判定
      if (item.options.length < 2) {
        A.optWait = (A.optWait || 0) + 1;
        if (A.optWait <= 6) {
          A.message = '等待选项渲染…（' + A.optWait + '/6）';
          QQ.autoRender();
          A.timer = setTimeout(QQ.autoStep, 140);
          return;
        }
        A.optWait = 0;
        QQ.renderAuto(item, []);
        QQ.autoStop('页面未渲染出选项（' + item.stem.slice(0, 30) + '…），已暂停，请检查焦点后重试');
        return;
      }
      A.optWait = 0;
      var res = QQ.match(item.stem, item.options, item.type, 2);
      var top = res[0];
      var conf = QQ.confidence(top, item.stem, item.options);
      if (!top || conf.level < A.minLevel) {
        A.missed++;
        A.lastKey = key;
        QQ.renderAuto(item, res);
        QQ.autoStop('可信度不足（' + conf.label + ' ' + conf.pct + '%），已暂停，请手动作答');
        return;
      }
      var idxs = [], ls = String(top.mapped.letters || '').split(',');
      for (var i = 0; i < ls.length; i++) {
        var idx = QQ.keyIndex(ls[i]);
        if (idx >= 0 && idx < 8 && idxs.indexOf(idx) < 0) idxs.push(idx);
      }
      if (!idxs.length) { QQ.autoStop('答案无法映射为按键，已暂停'); return; }
      idxs.sort(function (x, y) { return x - y; });
      A.lastKey = key;
      A.stalls = 0;
      A.current = item.stem.slice(0, 48);
      A.message = conf.label + ' ' + conf.pct + '% · 按 ' + idxs.map(function (x) { return x + 1; }).join('+') + ' → 下一题';
      QQ.renderAuto(item, res);
      QQ.autoRender();
      A.step = 'answer';
      QQ.focusForAnswer(item);
      var settle = QQ.typeOf(item.type) === '多选' ? 140 : 60;
      var pressIndex = function (n) {
        if (!A.running || A.runId !== rid) return;
        if (n >= idxs.length) {
          A.timer = setTimeout(function () {
            if (!A.running || A.runId !== rid) return;
            A.answered++;
            A.step = 'next';
            QQ.fireKey('ArrowRight', 'ArrowRight', 39);
            A.message = '已按 → 下一题 · 已答 ' + A.answered;
            QQ.autoRender();
            A.timer = setTimeout(QQ.autoStep, Math.max(260, A.delay));
          }, 110);
          return;
        }
        var k = QQ.answerKeyDef(idxs[n], A.keyMode);
        QQ.fireKey(k.key, k.code, k.keyCode);
        A.timer = setTimeout(function () { pressIndex(n + 1); }, 100);
      };
      A.timer = setTimeout(function () { pressIndex(0); }, settle);
    } catch (e) {
      window.__QUICKQUIZ_ERROR__ = String(e && e.stack || e);
      QQ.autoStop('自动答题异常：' + e);
    }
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
      '<div class="autobox">' +
      '<div class="ttl">自动答题 <span>仅按钮启停 · 不自动交卷</span></div>' +
      '<div class="row" style="margin:0"><button class="act on" id="autoBtn">开启自动答题</button>' +
      '<select id="autoDelay" title="每题间隔"><option value="260">快 260ms</option><option value="420" selected>中 420ms</option><option value="700">慢 700ms</option><option value="1200">极慢 1.2s</option></select>' +
      '</div>' +
      '<div class="row" style="margin:6px 0 0">' +
      '<select id="autoMode" title="选项按键"><option value="digit" selected>数字键 1-4</option><option value="letter">字母键 A-D</option></select>' +
      '<select id="autoMin" title="可信度等级"><option value="3" selected>高可信 100%</option><option value="2">中可信 95%</option><option value="1">低可信 90%</option></select>' +
      '</div>' +
      '<div class="status" id="status"></div>' +
      '</div>' +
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
      cnt: root.getElementById('cnt'), status: root.getElementById('status'),
      autoBtn: root.getElementById('autoBtn')
    };
    QQ.ui.cnt.textContent = QQ.entries.length + ' 题 · Alt+Q';
    QQ.renderAuto(null, []);
    QQ.autoRender();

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
    QQ.ui.autoBtn.addEventListener('click', function () { QQ.autoToggle(); });
    root.getElementById('autoDelay').addEventListener('change', function () {
      QQ.auto.delay = parseInt(this.value, 10) || 420;
    });
    root.getElementById('autoMode').addEventListener('change', function () {
      QQ.auto.keyMode = this.value;
    });
    root.getElementById('autoMin').addEventListener('change', function () {
      QQ.auto.minLevel = parseInt(this.value, 10) || 3;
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

    // 捕获阶段监听，避免被考试页的 keydown stopPropagation 拦截；仅绑定面板显隐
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
    QQ.autoStop('脚本重载，自动答题已停止');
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
