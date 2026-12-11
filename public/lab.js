// 시뮬레이션실 — 의존성 없는 바닐라 JS.
// 미리보기는 sandbox="allow-scripts"만 준 iframe(srcdoc)으로 실행한다.
// allow-same-origin을 주지 않으므로 미리보기 코드는 오피스 문서·쿠키·
// localStorage에 닿지 못하고, 부모와 postMessage로도 대화하지 않는다.
(function () {
  'use strict';

  var STORE_KEY = 'claude-office-lab-saves-v1';

  var editor = document.getElementById('editor');
  var preview = document.getElementById('preview');
  var msg = document.getElementById('lab-msg');
  var exportMsg = document.getElementById('export-msg');
  var templateSel = document.getElementById('template');
  var saveName = document.getElementById('save-name');
  var savesList = document.getElementById('saves');
  var appName = document.getElementById('app-name');

  // ── 시작 템플릿 3개 ──
  var TEMPLATES = {
    blank: '<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>내 앱</title>\n<style>\n  body { font-family: system-ui, sans-serif; margin: 0; padding: 2rem; background: #f3efe6; color: #1f2328; }\n  h1 { color: #d97757; }\n  button { font: inherit; padding: .5rem 1rem; border: 0; border-radius: 8px; background: #d97757; color: #fff; cursor: pointer; }\n</style>\n</head>\n<body>\n<h1>안녕하세요 👋</h1>\n<p>여기서 시작하세요.</p>\n<button id="btn" type="button">눌러 보기</button>\n<p id="out"></p>\n<script>\n  document.getElementById(\'btn\').addEventListener(\'click\', function () {\n    document.getElementById(\'out\').textContent = \'잘 눌렀어요!\';\n  });\n<\/script>\n</body>\n</html>\n',

    landing: '<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>우리 서비스</title>\n<style>\n  body { font-family: system-ui, sans-serif; margin: 0; background: #fffdf8; color: #1f2328; }\n  .hero { text-align: center; padding: 4rem 1rem; background: #f3efe6; }\n  .hero h1 { font-size: 2rem; margin: 0 0 .5rem; }\n  .hero p { color: #6b7280; }\n  .cta { display: inline-block; margin-top: 1rem; padding: .7rem 1.4rem; border-radius: 999px; background: #d97757; color: #fff; text-decoration: none; }\n  .feats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; padding: 2rem; }\n  .feat { border: 1px solid #e4ddcf; border-radius: 12px; padding: 1rem; }\n</style>\n</head>\n<body>\n<section class="hero">\n  <h1>우리 서비스</h1>\n  <p>한 줄로 설명하는 서비스 소개 문구입니다.</p>\n  <a class="cta" href="#">지금 시작하기</a>\n</section>\n<section class="feats">\n  <div class="feat"><b>특징 하나</b><p>왜 좋은지 한 줄로 적습니다.</p></div>\n  <div class="feat"><b>특징 둘</b><p>왜 좋은지 한 줄로 적습니다.</p></div>\n  <div class="feat"><b>특징 셋</b><p>왜 좋은지 한 줄로 적습니다.</p></div>\n</section>\n</body>\n</html>\n',

    dashboard: '<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>대시보드</title>\n<style>\n  body { font-family: system-ui, sans-serif; margin: 0; background: #f3efe6; color: #1f2328; }\n  header { background: #fffdf8; border-bottom: 1px solid #e4ddcf; padding: 1rem; font-weight: 700; }\n  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 1rem; padding: 1rem; }\n  .card { background: #fffdf8; border: 1px solid #e4ddcf; border-radius: 12px; padding: 1rem; }\n  .card b { font-size: 1.6rem; display: block; }\n  .card span { color: #6b7280; font-size: .85rem; }\n</style>\n</head>\n<body>\n<header>📊 대시보드</header>\n<div class="grid">\n  <div class="card"><b>128</b><span>오늘 방문</span></div>\n  <div class="card"><b>12</b><span>새 주문</span></div>\n  <div class="card"><b>98%</b><span>만족도</span></div>\n  <div class="card"><b>3</b><span>처리할 일</span></div>\n</div>\n</body>\n</html>\n'
  };

  function say(text) { msg.textContent = text; }
  function sayExport(text) { exportMsg.textContent = text; }

  // ── 실행: 편집기 내용을 샌드박스 iframe에 srcdoc으로 넣는다 ──
  function run() {
    preview.srcdoc = editor.value;
    say('실행했습니다. 미리보기는 샌드박스 안에서만 돕니다.');
  }

  document.getElementById('run').addEventListener('click', run);

  document.getElementById('load-template').addEventListener('click', function () {
    var key = templateSel.value;
    if (editor.value.trim() && editor.value !== TEMPLATES[key]) {
      if (!window.confirm('편집기 내용을 템플릿으로 바꾸겠습니까? 저장하지 않은 내용은 사라집니다.')) return;
    }
    editor.value = TEMPLATES[key];
    run();
    say('템플릿을 불러왔습니다: ' + templateSel.options[templateSel.selectedIndex].text);
  });

  // ── 저장 / 불러오기 / 삭제 (localStorage, 이 브라우저에만 저장) ──
  function readSaves() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : {};
      return data && typeof data === 'object' ? data : {};
    } catch (e) {
      return {};
    }
  }

  function writeSaves(data) {
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      say('저장에 실패했습니다. 브라우저 저장 공간을 확인하세요.');
      return false;
    }
  }

  function renderSaves() {
    var data = readSaves();
    var names = Object.keys(data).sort();
    savesList.textContent = '';
    if (!names.length) {
      var empty = document.createElement('li');
      empty.textContent = '저장한 실험이 아직 없습니다.';
      savesList.appendChild(empty);
      return;
    }
    names.forEach(function (name) {
      var item = document.createElement('li');
      var label = document.createElement('span');
      label.textContent = name;
      var when = document.createElement('time');
      when.textContent = data[name].savedAt ? new Date(data[name].savedAt).toLocaleString('ko-KR') : '';
      var loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'mini ghost';
      loadBtn.textContent = '불러오기';
      loadBtn.addEventListener('click', function () {
        if (editor.value.trim() && editor.value !== data[name].code) {
          if (!window.confirm('편집기 내용을 저장된 실험으로 바꾸겠습니까?')) return;
        }
        editor.value = data[name].code;
        run();
        say('불러왔습니다: ' + name);
      });
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini ghost';
      delBtn.textContent = '삭제';
      delBtn.addEventListener('click', function () {
        if (!window.confirm('삭제하겠습니까? ' + name)) return;
        var all = readSaves();
        delete all[name];
        writeSaves(all);
        renderSaves();
        say('삭제했습니다: ' + name);
      });
      item.appendChild(label);
      item.appendChild(when);
      item.appendChild(loadBtn);
      item.appendChild(delBtn);
      savesList.appendChild(item);
    });
  }

  document.getElementById('save').addEventListener('click', function () {
    var name = saveName.value.trim();
    if (!name) { say('저장할 이름을 입력하세요.'); saveName.focus(); return; }
    var all = readSaves();
    if (all[name] && !window.confirm('같은 이름이 이미 있습니다. 덮어쓰겠습니까?')) return;
    all[name] = { code: editor.value, savedAt: new Date().toISOString() };
    if (writeSaves(all)) {
      renderSaves();
      say('저장했습니다: ' + name);
    }
  });

  // ── 내보내기 ──
  function download(filename, content, type) {
    var blob = new Blob([content], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function fileBase(name) {
    return (name || 'app').trim().toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  }

  // PWA용 index.html: manifest 링크 + 서비스 워커 등록을 넣어 준다.
  function withPwaHooks(html, name) {
    var out = html;
    if (!/rel=["']manifest["']/i.test(out)) {
      if (/<\/head>/i.test(out)) {
        out = out.replace(/<\/head>/i, '  <link rel="manifest" href="manifest.webmanifest">\n</head>');
      } else {
        out = '<link rel="manifest" href="manifest.webmanifest">\n' + out;
      }
    }
    if (!/serviceWorker/i.test(out)) {
      var reg = '<script>\n  if (\'serviceWorker\' in navigator) {\n    window.addEventListener(\'load\', function () {\n      navigator.serviceWorker.register(\'sw.js\');\n    });\n  }\n<\/script>\n';
      if (/<\/body>/i.test(out)) {
        out = out.replace(/<\/body>/i, reg + '</body>');
      } else {
        out += '\n' + reg;
      }
    }
    if (/<title>/i.test(out)) {
      out = out.replace(/<title>[^<]*<\/title>/i, '<title>' + name.replace(/</g, '&lt;') + '</title>');
    }
    return out;
  }

  document.getElementById('export-html').addEventListener('click', function () {
    var name = appName.value.trim() || '클로드 오피스 Lab 앱';
    download(fileBase(name) + '.html', editor.value, 'text/html;charset=utf-8');
    sayExport('단일 HTML 파일을 받았습니다. 브라우저로 열면 바로 실행됩니다.');
  });

  document.getElementById('export-pwa').addEventListener('click', function () {
    var name = appName.value.trim() || '클로드 오피스 Lab 앱';
    var base = fileBase(name);

    var manifest = {
      name: name,
      short_name: name.length > 12 ? name.slice(0, 12) : name,
      description: '클로드 오피스 시뮬레이션실에서 만든 앱',
      start_url: '.',
      scope: '.',
      display: 'standalone',
      background_color: '#f3efe6',
      theme_color: '#d97757'
    };

    var sw = '/* ' + name + ' — 오프라인 캐시용 서비스 워커 */\n' +
      'var CACHE = ' + JSON.stringify(base + '-v1') + ';\n' +
      'var FILES = [\'./\', \'./index.html\', \'./manifest.webmanifest\'];\n' +
      'self.addEventListener(\'install\', function (e) {\n' +
      '  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));\n' +
      '});\n' +
      'self.addEventListener(\'activate\', function (e) {\n' +
      '  e.waitUntil(caches.keys().then(function (keys) {\n' +
      '    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));\n' +
      '  }));\n' +
      '});\n' +
      'self.addEventListener(\'fetch\', function (e) {\n' +
      '  e.respondWith(caches.match(e.request).then(function (hit) { return hit || fetch(e.request); }));\n' +
      '});\n';

    // 브라우저가 여러 다운로드를 막지 않도록 조금씩 나눠 받는다.
    download('index.html', withPwaHooks(editor.value, name), 'text/html;charset=utf-8');
    setTimeout(function () {
      download('manifest.webmanifest', JSON.stringify(manifest, null, 2) + '\n', 'application/manifest+json');
    }, 400);
    setTimeout(function () {
      download('sw.js', sw, 'text/javascript;charset=utf-8');
      sayExport('PWA 파일 3개(index.html, manifest.webmanifest, sw.js)를 받았습니다. 한 폴더에 모아 HTTPS(또는 localhost)로 서빙하면 설치할 수 있습니다. 브라우저가 다운로드를 막았다면 다시 눌러 주세요.');
    }, 800);
  });

  // 초기 상태: 빈 앱 셸 템플릿으로 시작
  editor.value = TEMPLATES.blank;
  renderSaves();
  run();
})();
