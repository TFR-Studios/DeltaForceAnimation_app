/* 管理员后台页面（单文件、无外部依赖）。令牌只保存在浏览器 localStorage。 */
export default `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TFR Studio 授权后台</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #18181b; color: #f2f2f4; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 14px; }
  header { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 16px 22px; border-bottom: 1px solid #3e3e42; background: #232327; position: sticky; top: 0; z-index: 2; }
  header h1 { margin: 0 12px 0 0; font-size: 16px; }
  input { height: 34px; padding: 0 10px; border-radius: 6px; border: 1px solid #4c4c50; background: #2b2b2e; color: #f2f2f4; min-width: 260px; }
  button { height: 34px; padding: 0 14px; border-radius: 6px; border: 1px solid #4c4c50; background: #3a3a3e; color: #f2f2f4; cursor: pointer; }
  button:hover { background: #47474c; }
  button.primary { background: #e2e2e8; color: #1a1a1c; border-color: transparent; }
  button.danger { border-color: #ff99a4; color: #ff99a4; }
  main { padding: 18px 22px 40px; }
  #msg { min-height: 20px; margin-bottom: 10px; color: #9b9ba3; }
  #msg.error { color: #ff99a4; }
  #msg.ok { color: #54d6a4; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 10px 12px; border-bottom: 1px solid #333336; }
  th { color: #9b9ba3; font-weight: 500; white-space: nowrap; }
  .email { font-weight: 600; }
  .sub { color: #9b9ba3; font-size: 12px; margin-top: 2px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; }
  .pill.ok { background: #1f3d33; color: #54d6a4; }
  .pill.locked { background: #4a2a2e; color: #ff99a4; }
  .ips { color: #c3c3c9; font-size: 12px; line-height: 1.6; }
  .empty { color: #9b9ba3; padding: 40px 0; text-align: center; }
  code { color: #c3c3c9; }
</style>
</head>
<body>
<header>
  <h1>TFR Studio 授权后台</h1>
  <input id="token" type="password" placeholder="管理员令牌 (ADMIN_TOKEN)" autocomplete="off">
  <button id="saveToken">保存令牌</button>
  <button id="reload" class="primary">刷新用户</button>
  <span id="count" class="sub"></span>
</header>
<main>
  <div id="msg"></div>
  <div id="list"></div>
</main>
<script>
(function () {
  var tokenInput = document.getElementById('token');
  var msg = document.getElementById('msg');
  var list = document.getElementById('list');
  var count = document.getElementById('count');
  tokenInput.value = localStorage.getItem('tfr_admin_token') || '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  }
  function fmtTime(ms) {
    if (!ms) return '—';
    var d = new Date(Number(ms));
    if (isNaN(d.getTime())) return '—';
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function setMsg(text, state) {
    msg.textContent = text || '';
    msg.className = state || '';
  }
  function api(path, options) {
    var opts = options || {};
    var headers = { 'Content-Type': 'application/json' };
    var token = tokenInput.value.trim();
    if (token) headers.Authorization = 'Bearer ' + token;
    opts.headers = headers;
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      });
    });
  }
  function loadUsers() {
    var token = tokenInput.value.trim();
    if (!token) { setMsg('请先填写管理员令牌', 'error'); return; }
    localStorage.setItem('tfr_admin_token', token);
    setMsg('加载中…');
    api('/api/admin/users').then(function (data) {
      var users = data.users || [];
      count.textContent = '共 ' + users.length + ' 个用户';
      setMsg('已加载 ' + users.length + ' 个用户', 'ok');
      if (!users.length) { list.innerHTML = '<div class="empty">还没有用户登录记录</div>'; return; }
      var rows = users.map(function (u) {
        var ips = (u.ips || []).slice(0, 5).map(function (x) {
          return esc(x.ip) + ' <span class="sub">' + esc(fmtTime(x.at)) + '</span>';
        }).join('<br>') || '—';
        var locked = u.status === 'locked';
        return '<tr>' +
          '<td><div class="email">' + esc(u.email) + '</div>' +
            (u.qq ? '<div class="sub">QQ：' + esc(u.qq) + '</div>' : '') +
            (locked && u.reason ? '<div class="sub">锁定原因：' + esc(u.reason) + '</div>' : '') +
          '</td>' +
          '<td><span class="pill ' + (locked ? 'locked' : 'ok') + '">' + (locked ? '已锁定' : '正常') + '</span></td>' +
          '<td class="ips">' + ips + '</td>' +
          '<td>' + esc(fmtTime(u.lastLoginAt)) + '<div class="sub">登录 ' + esc(u.loginCount || 0) + ' 次</div></td>' +
          '<td class="sub">' + esc(u.lastDevice || '—') + '</td>' +
          '<td>' + (locked
            ? '<button data-unlock="' + esc(u.email) + '">解封</button>'
            : '<button class="danger" data-lock="' + esc(u.email) + '">锁定</button>') + '</td>' +
          '</tr>';
      }).join('');
      list.innerHTML = '<table><thead><tr><th>邮箱 / QQ</th><th>状态</th><th>最近 IP</th><th>最后登录</th><th>设备</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
    }).catch(function (err) {
      setMsg('加载失败：' + err.message, 'error');
      list.innerHTML = '';
    });
  }
  function setLock(email, locked) {
    var reason = '';
    if (locked) {
      reason = window.prompt('锁定原因', '违反用户协议');
      if (reason === null) return;
    }
    setMsg(locked ? '正在锁定…' : '正在解封…');
    api('/api/admin/lock', {
      method: 'POST',
      body: JSON.stringify({ email: email, locked: locked, reason: reason })
    }).then(function () {
      loadUsers();
    }).catch(function (err) {
      setMsg('操作失败：' + err.message, 'error');
    });
  }
  list.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || target.tagName !== 'BUTTON') return;
    if (target.dataset.lock) setLock(target.dataset.lock, true);
    if (target.dataset.unlock) setLock(target.dataset.unlock, false);
  });
  document.getElementById('saveToken').addEventListener('click', function () {
    localStorage.setItem('tfr_admin_token', tokenInput.value.trim());
    setMsg('令牌已保存在本浏览器', 'ok');
  });
  document.getElementById('reload').addEventListener('click', loadUsers);
  tokenInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') loadUsers(); });
  if (tokenInput.value) loadUsers();
})();
</script>
</body>
</html>`;