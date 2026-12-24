/* ============ 管理页逻辑 ============ */

(function () {
  'use strict';

  let currentUser = '';
  let pendingItems = [];        // { file, dataUrl, status: processing|ready|error, error }
  let processingNow = false;   // 预压缩进行中标记
  let editingId = null;         // 正在内联编辑的照片 id

  const els = {
    whoami: document.getElementById('whoami'),
    modeTag: document.getElementById('modeTag'),
    modeText: document.getElementById('modeText'),
    modeFix: document.getElementById('modeFix'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    uploadList: document.getElementById('uploadList'),
    uploadBtn: document.getElementById('uploadBtn'),
    uploadHint: document.getElementById('uploadHint'),
    grpFields: document.getElementById('grpFields'),
    manageList: document.getElementById('manageList'),
    manageCount: document.getElementById('manageCount'),
    // 设置
    radioLocal: document.getElementById('radioLocal'),
    radioGithub: document.getElementById('radioGithub'),
    tokenInput: document.getElementById('tokenInput'),
    tokenSave: document.getElementById('tokenSave'),
    tokenClear: document.getElementById('tokenClear'),
    tokenState: document.getElementById('tokenState'),
    toast: document.getElementById('toast'),
    msgList: document.getElementById('msgList'),
    msgCount: document.getElementById('msgCount'),
    planPanel: document.getElementById('planPanel'),
    cmtAdminList: document.getElementById('cmtAdminList'),
    cmtCount: document.getElementById('cmtCount'),
    yearFilter: document.getElementById('yearFilter'),
    progressWrap: document.getElementById('progressWrap'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText')
  };

  let toastTimer = null;
  function toast(msg, kind) {
    els.toast.textContent = msg;
    els.toast.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.className = 'toast'; }, 5000);
  }

  /* 操作成功后通知其他标签页（展览页）立即刷新 */
  function notifySync() {
    lsSet('om_sync', String(Date.now()));
  }

  function showProgress(pct, text) {
    if (!els.progressWrap) return;
    els.progressWrap.style.display = 'block';
    els.progressFill.style.width = pct + '%';
    els.progressText.textContent = (text || '') + (pct > 0 ? '（' + pct + '%）' : '');
  }

  /* 全局错误捕获：任何未捕获错误都弹出，便于定位 */
  window.addEventListener('error', function (e) {
    toast('页面出错：' + (e.message || '未知错误') + '（' + (e.filename || '').split('/').pop() + ':' + e.lineno + '）', 'err');
  });
  window.addEventListener('unhandledrejection', function (e) {
    const msg = (e.reason && e.reason.message) ? e.reason.message : '未知错误';
    toast('操作失败：' + msg, 'err');
  });

  /* ---------- 登录守卫 ---------- */

  function guard() {
    currentUser = sessionStorage.getItem('om_session') || '';
    if (!ACCOUNTS[currentUser]) {
      location.href = 'login.html';
      return false;
    }
    els.whoami.textContent = ACCOUNTS[currentUser].name;
    return true;
  }

  /* ---------- 模式显示 ---------- */

  function refreshModeBar() {
    const wantGithub = lsGet(MODE_KEY) === 'github';
    const hasToken = !!lsGet('om_token');

    if (wantGithub && hasToken) {
      els.modeTag.textContent = 'GitHub 实时';
      els.modeTag.className = 'tag github';
      els.modeText.textContent = '照片会写入 GitHub 仓库，任何设备打开展览页都能看到最新内容。';
    } else if (wantGithub) {
      els.modeTag.textContent = 'GitHub 未连接';
      els.modeTag.className = 'tag pending';
      els.modeText.textContent = '⚠️ 这台浏览器里没有 Token（换电脑、清缓存或 Token 过期都会这样）。现在上传只存本机、展览页看不到，评论也发不出去。请粘贴 Token 并保存验证。';
    } else {
      els.modeTag.textContent = '本地演示';
      els.modeTag.className = 'tag local';
      els.modeText.textContent = '照片只存在这台电脑的浏览器里（仅本机可见），配置 GitHub Token 后即可正式上线。';
    }

    if (els.modeFix) els.modeFix.style.display = hasToken ? 'none' : '';

    els.radioLocal.checked = !wantGithub;
    els.radioGithub.checked = wantGithub;
    els.tokenInput.value = lsGet('om_token') || '';
    refreshTokenState();
  }

  function refreshTokenState() {
    const t = lsGet('om_token');
    els.tokenState.innerHTML = t
      ? '<b>已保存 Token</b>（' + t.slice(0, 6) + '…' + t.slice(-4) + '）'
      : '尚未配置 Token。Token 只在你的浏览器里保存，不会发送给任何人。';
  }

  /* ---------- 上传 ---------- */

  function setupDropzone() {
    els.dropzone.addEventListener('click', function () { els.fileInput.click(); });
    els.fileInput.addEventListener('change', function () {
      addFiles(Array.from(els.fileInput.files || []));
      els.fileInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) { e.preventDefault(); els.dropzone.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      els.dropzone.addEventListener(ev, function (e) { e.preventDefault(); els.dropzone.classList.remove('drag'); });
    });
    els.dropzone.addEventListener('drop', function (e) {
      const files = Array.from(e.dataTransfer.files || []).filter(function (f) { return f.type.startsWith('image/'); });
      addFiles(files);
    });
  }

  /* 组式上传：一次多张照片共享一组字段 */
  function renderGroupFields() {
    const today = new Date();
    const iso = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    els.grpFields.innerHTML =
      '<div class="grp-note">💡 一次上传最多 4 张，同一地点、同一段描述</div>' +
      '<div class="up-row">' +
        '<div class="field" style="margin:0"><label>地点</label><input class="input grp-loc" placeholder="例如：成都 · 玉林路"></div>' +
        '<div class="field" style="margin:0"><label>日期</label><input class="input grp-date" type="date" value="' + iso + '"></div>' +
      '</div>' +
      '<div class="field" style="margin:0"><label>想说的话</label><textarea class="input textarea grp-cap" placeholder="这家店的面很香，下次还要一起来。"></textarea></div>' +
      '<div class="field" style="margin:0"><label>种类</label><div class="cat-toggle grp-cats">' +
        CATEGORIES.map(function (c) {
          return '<span class="cat-opt" data-cat="' + c.key + '" style="cursor:pointer">' + c.name + '</span>';
        }).join('') +
      '</div></div>' +
      '<div class="field" style="margin:0"><label>可见性</label>' +
        '<select class="select grp-vis">' +
          '<option value="public" selected>公开（展览页展示）</option>' +
          '<option value="private">仅我可见</option>' +
        '</select>' +
      '</div>';

    els.grpFields.querySelectorAll('.cat-opt').forEach(function (opt) {
      opt.addEventListener('click', function () {
        els.grpFields.querySelectorAll('.cat-opt').forEach(function (o) { o.classList.remove('active'); });
        opt.classList.add('active');
      });
    });
  }

  function addFiles(files) {
    if (!files.length) return;
    const remain = 4 - pendingItems.length;
    if (files.length > remain) {
      toast('一次最多上传 4 张，超出部分已忽略', 'err');
      files = files.slice(0, remain);
      if (!files.length) return;
    }
    files.forEach(function (f) {
      pendingItems.push({ file: f, dataUrl: null, status: 'processing', error: '', exifDate: null });
    });
    renderUploadList();
    updateUploadBtnState();
    processPending();

    // 异步读取第一张照片的 EXIF 拍摄日期，回填到组日期
    if (!els.grpFields.querySelector('.grp-date').value) {
      readExifDate(files[0].file).then(function (d) {
        if (d) els.grpFields.querySelector('.grp-date').value = d;
      });
    }
  }

  function removeFileAt(i) {
    pendingItems.splice(i, 1);
    renderUploadList();
    updateUploadBtnState();
  }

  /* 选照片后立即逐张压缩，处理完成才能上传（避免上传时才压缩出错） */
  async function processPending() {
    if (processingNow) return;
    processingNow = true;
    for (let i = 0; i < pendingItems.length; i++) {
      const item = pendingItems[i];
      if (item.status !== 'processing') continue;
      try {
        showProgress(Math.round(((i + 1) / pendingItems.length) * 100), '处理照片 ' + (i + 1) + '/' + pendingItems.length);
        item.dataUrl = await compressImage(item.file);
        item.status = 'ready';
      } catch (e) {
        item.status = 'error';
        item.error = /\.(hei[cf])$/i.test(item.file.name || '')
          ? 'HEIC（iPhone 原图）浏览器解不了，请在「照片」里导出为 JPG 再上传'
          : e.message;
      }
      renderUploadList();
      updateUploadBtnState();
    }
    processingNow = false;
    updateUploadBtnState();
  }

  function updateUploadBtnState() {
    if (!pendingItems.length) {
      els.uploadBtn.style.display = 'none';
      els.uploadHint.style.display = '';
      els.progressWrap.style.display = 'none';
      return;
    }
    els.uploadBtn.style.display = '';
    els.uploadHint.style.display = 'none';
    const processing = pendingItems.filter(function (i) { return i.status === 'processing'; }).length;
    const ready = pendingItems.filter(function (i) { return i.status === 'ready'; }).length;
    if (processing > 0) {
      els.uploadBtn.disabled = true;
      els.uploadBtn.textContent = '照片处理中…（' + ready + '/' + pendingItems.length + '）';
    } else {
      els.uploadBtn.disabled = false;
      els.uploadBtn.textContent = '全部上传（' + ready + ' 张）';
    }
  }

  function renderUploadList() {
    els.uploadList.innerHTML = '';
    if (!pendingItems.length) return;

    pendingItems.forEach(function (item, i) {
      const el = document.createElement('div');
      el.className = 'upload-item upload-thumb-only';
      el.dataset.i = i;

      const url = URL.createObjectURL(item.file);
      const statusHtml = item.status === 'processing'
        ? '<span class="up-status processing">处理中…</span>'
        : item.status === 'error'
          ? '<span class="up-status error">处理失败：' + esc(item.error) + '</span>'
          : '<span class="up-status ready">✓ 已就绪</span>';

      el.innerHTML =
        '<div class="up-thumb"><img src="' + url + '" alt="预览"></div>' +
        '<div class="up-fields">' + statusHtml +
          '<div style="text-align:right"><button class="btn btn-ghost btn-sm up-remove" type="button">移除</button></div>' +
        '</div>';

      el.querySelector('.up-remove').addEventListener('click', function () { removeFileAt(i); });
      els.uploadList.appendChild(el);
    });
  }

  function collectEntries() {
    const entries = [];
    const loc = els.grpFields.querySelector('.grp-loc').value.trim();
    const date = els.grpFields.querySelector('.grp-date').value;
    const cap = els.grpFields.querySelector('.grp-cap').value.trim();
    const catEl = els.grpFields.querySelector('.cat-opt.active');
    const vis = els.grpFields.querySelector('.grp-vis').value;
    const gid = genId();

    pendingItems.forEach(function (p) {
      if (p.status !== 'ready' || !p.dataUrl) return;
      entries.push({
        dataUrl: p.dataUrl,
        location: loc,
        date: date,
        caption: cap,
        tags: [],
        category: catEl ? catEl.dataset.cat : '',
        visibility: vis,
        groupId: gid,
        author: currentUser
      });
    });
    return entries;
  }

  async function doUpload() {
    if (els.uploadBtn.disabled) return;
    const readyCount = pendingItems.filter(function (i) { return i.status === 'ready'; }).length;
    if (!readyCount) {
      toast('照片尚未处理完成，请稍候再试', 'err');
      return;
    }

    // 没有 Token 时上传写不到线上，本机存的照片展览页同样看不到，直接挡住并引导去配置
    const hasToken = !!lsGet('om_token');
    if (!hasToken) {
      toast('还没配置 GitHub Token，上传写不进线上。先到「存储设置」粘贴 Token 并保存验证', 'err');
      if (els.tokenInput) {
        els.tokenInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        els.tokenInput.focus();
      }
      return;
    }

    els.uploadBtn.disabled = true;
    els.uploadBtn.textContent = '正在准备…';
    try {
      const entries = collectEntries();
      if (!entries.length) { toast('没有可上传的照片', 'err'); return; }

      const prepared = entries.map(function (e) {
        return {
          id: genId(),
          dataUrl: e.dataUrl,
          location: e.location,
          date: e.date,
          caption: e.caption,
          tags: e.tags,
          category: e.category,
          visibility: e.visibility,
          groupId: e.groupId,
          author: e.author
        };
      });

      const result = await uploadPhotos(prepared, function (done, total) {
        const pct = Math.round((done / total) * 100);
        showProgress(pct, '上传照片 ' + done + '/' + total);
        els.uploadBtn.textContent = '上传中 ' + done + '/' + total;
      });
      showProgress(100, '完成');

      pendingItems = [];
      renderUploadList();
      updateUploadBtnState();
      setTimeout(function () { els.progressWrap.style.display = 'none'; }, 2500);

      const n = result.uploaded || 0;
      const failed = result.failed || [];
      if (failed.length) {
        toast('成功 ' + n + ' 张，失败 ' + failed.length + ' 张：' + failed[0].err, 'err');
      } else {
        toast('上传成功 ' + n + ' 张，展览页已更新', 'ok');
      }
      refreshManageList();
      notifySync();
    } catch (err) {
      toast('上传失败：' + err.message, 'err');
    } finally {
      els.uploadBtn.disabled = false;
      updateUploadBtnState();
    }
  }

  /* ---------- 已有照片管理 ---------- */

  let filterYear = 'all';

  function renderYearFilter(allPhotos) {
    const years = {};
    allPhotos.forEach(function (p) {
      const y = (p.date || p.created || '').substring(0, 4);
      if (y) years[y] = true;
    });
    const ys = Object.keys(years).sort().reverse();
    if (filterYear !== 'all' && !years[filterYear]) filterYear = 'all';
    if (!ys.length) {
      els.yearFilter.style.display = 'none';
      els.yearFilter.innerHTML = '';
      return;
    }
    els.yearFilter.style.display = '';
    const html = ['<button class="yr-chip' + (filterYear === 'all' ? ' active' : '') + '" data-y="all">全部</button>']
      .concat(ys.map(function (y) {
        return '<button class="yr-chip' + (filterYear === y ? ' active' : '') + '" data-y="' + y + '">' + y + '</button>';
      })).join('');
    els.yearFilter.innerHTML = html;
    els.yearFilter.querySelectorAll('.yr-chip').forEach(function (btn) {
      btn.addEventListener('click', function () {
        filterYear = btn.dataset.y;
        refreshManageList();
      });
    });
  }

  async function refreshManageList() {
    const allPhotos = await loadPhotos();
    renderYearFilter(allPhotos);
    const photos = filterYear === 'all' ? allPhotos : allPhotos.filter(function (p) {
      return (p.date || p.created || '').substring(0, 4) === filterYear;
    });
    els.manageCount.textContent = '共 ' + photos.length + ' 张';
    els.manageList.innerHTML = '';

    if (!photos.length) {
      els.manageList.innerHTML = '<p style="color:var(--ink-soft);font-size:.88rem;padding:10px 0">还没有照片，先上传第一张吧。</p>';
      return;
    }

    photos.forEach(function (p) {
  
      const item = document.createElement('div');
      item.className = 'manage-item';
      item.dataset.id = p.id;

      const rawUrl = 'https://' + SITE.repoOwner + '.github.io/' + SITE.repoName + '/' + p.file;

      item.innerHTML =
        '<div class="m-thumb"><img src="' + rawUrl + '" alt=""></div>' +
        '<div class="m-info">' +
          '<div class="m-loc">' + esc(p.location || '地点待补充') + (p.category ? ' <span class="cat-badge" data-cat="' + p.category + '">' + categoryName(p.category) + '</span>' : '') + (p.visibility === 'private' ? ' <span class="vis-tag">仅我可见</span>' : '') + '</div>' +
          '<div class="m-cap">' + esc(p.caption || '没有留下文字') + '</div>' +
          '<div class="m-date">' + esc(fmtDate(p.date || p.created)) + ' · 上传于 ' + esc(fmtDateTime(p.created)) + '</div>' +
        '</div>' +
        '<div class="m-ops">' +
          '<button class="btn btn-ghost btn-sm op-edit">编辑</button>' +
          '<button class="btn btn-danger btn-sm op-del">删除</button>' +
        '</div>';

      item.querySelector('.op-del').addEventListener('click', function () {
        if (!confirm('确定删除这张照片吗？')) return;
        const btn = this;
        btn.disabled = true;
        btn.textContent = '删除中…';
        deletePhoto(p.id, currentUser).then(function () {
          toast('已删除，展览页将自动更新', 'ok');
          refreshManageList();
          notifySync();
        }).catch(function (err) {
          toast('删除失败：' + err.message, 'err');
          btn.disabled = false;
          btn.textContent = '删除';
        });
      });

      item.querySelector('.op-edit').addEventListener('click', function () {
        startEdit(p.id, p);
      });

      els.manageList.appendChild(item);
      const mImg = item.querySelector('.m-thumb img');
      mImg.addEventListener('error', function () {
        const cur = mImg.src;
        const m1 = cur.match(/https:\/\/([^/]+)\.github\.io\/([^/]+)\/(.+)/);
        if (m1) { mImg.src = 'https://cdn.jsdelivr.net/gh/' + m1[1] + '/' + m1[2] + '@main/' + m1[3]; return; }
        const m2 = cur.match(/https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^@]+)@main\/(.+)/);
        if (m2) { mImg.src = 'https://raw.githubusercontent.com/' + m2[1] + '/' + m2[2] + '/main/' + m2[3]; return; }
        mImg.style.display = 'none';
      });
      // 本地演示模式下若 IndexedDB 有该照片，用本地图覆盖
      getBlobDB(p.id).then(function (blob) {
        if (blob) item.querySelector('.m-thumb img').src = URL.createObjectURL(blob);
      });
    });
  }

  /* 留言管理 */
  async function refreshMsgList() {
    const msgs = await loadMessages();
    els.msgCount.textContent = '共 ' + msgs.length + ' 条';
    els.msgList.innerHTML = '';
    if (!msgs.length) {
      els.msgList.innerHTML = '<p style="color:var(--ink-soft);font-size:.88rem;padding:10px 0">还没有留言。</p>';
      return;
    }
    msgs.forEach(function (m) {
      const item = document.createElement('div');
      item.className = 'manage-item';
      item.innerHTML =
        '<div class="gb-avatar">' + esc((m.name || '匿').charAt(0)) + '</div>' +
        '<div class="m-info">' +
          '<div class="m-loc">' + esc(m.name || '匿名') + ' <span style="font-weight:400;font-size:.78rem;color:var(--ink-soft)">' + esc(fmtDateTime(m.time)) + '</span></div>' +
          '<div class="m-cap" style="white-space:pre-wrap">' + esc(m.content) + '</div>' +
        '</div>' +
        '<div class="m-ops"><button class="btn btn-danger btn-sm op-msg-del">删除</button></div>';
      item.querySelector('.op-msg-del').addEventListener('click', function () {
        if (!confirm('删除这条留言？')) return;
        deleteMessage(m.id).then(function () {
          toast('留言已删除', 'ok');
          refreshMsgList();
          notifySync();
        }).catch(function (err) { toast('删除失败：' + err.message, 'err'); });
      });
      els.msgList.appendChild(item);
    });
  }

  /* 照片评论管理 */
  async function refreshCmtList() {
    const cmts = await loadAllComments();
    const photos = await loadPhotos();
    els.cmtCount.textContent = '共 ' + cmts.length + ' 条';
    els.cmtAdminList.innerHTML = '';
    if (!cmts.length) {
      els.cmtAdminList.innerHTML = '<p style="color:var(--ink-soft);font-size:.88rem;padding:10px 0">还没有照片评论。</p>';
      return;
    }
    cmts.forEach(function (c) {
      const photo = photos.find(function (p) { return p.id === c.photoId; });
      const loc = photo ? (photo.location || '未命名照片') : '照片';
      const item = document.createElement('div');
      item.className = 'manage-item';
      item.innerHTML =
        '<div class="gb-avatar">评</div>' +
        '<div class="m-info">' +
          '<div class="m-loc">' + esc(loc) + ' <span style="color:' + authorColor(c.author) + ';font-weight:500">' + esc(c.author && ACCOUNTS[c.author] ? authorName(c.author) : '我们') + '</span></div>' +
          '<div class="m-cap" style="white-space:pre-wrap">' + esc(c.content) + '</div>' +
          '<div class="m-date">' + esc(fmtDateTime(c.time)) + '</div>' +
        '</div>' +
        '<div class="m-ops"><button class="btn btn-danger btn-sm op-cmt-del">删除</button></div>';
      item.querySelector('.op-cmt-del').addEventListener('click', function () {
        if (!confirm('删除这条评论？')) return;
        deleteComment(c.id).then(function () {
          toast('评论已删除', 'ok');
          refreshCmtList();
          notifySync();
        }).catch(function (err) { toast('删除失败：' + err.message, 'err'); });
      });
      els.cmtAdminList.appendChild(item);
    });
  }

  /* 周计划 */
  async function refreshPlanPanel() {
    const plans = await loadPlans();
    const cur = plans[0];
    let html = '';

    if (cur) {
      const st = planStatus(cur);
      html += '<div class="pl-cur">';
      html += '<div class="pl-content">' + esc(cur.content) + '</div>';
      html += '<div class="pl-meta">' + esc(authorName(cur.submitter)) + ' 提交 · 截止 ' + esc(fmtDateOnly(cur.deadline)) + '</div>';

      if (st === 'pending') {
        html += '<div class="pl-countdown" id="plCountdown">剩余 ' + fmtCountdown(cur.deadline) + '</div>';
        // 打分（两人均可）
        html += '<div class="pl-score-box"><label>评分（60 分以上合格）</label><div class="pl-score-row">' +
          '<input class="input pl-score" type="number" min="0" max="100" placeholder="打分 0-100">' +
          '<button class="btn btn-primary btn-sm pl-score-btn">提交评分</button></div></div>';
      } else if (st === 'scored') {
        const pass = cur.score >= 60;
        html += '<div class="pl-result ' + (pass ? 'pass' : 'fail') + '">' + cur.score + ' 分 · ' + (pass ? '合格 ✓' : '不合格') + '（' + esc(authorName(cur.scoredBy)) + ' 评）</div>';
      } else {
        html += '<div class="pl-result fail">已过期 · 未评分</div>';
        html += '<div class="pl-score-box"><label>补评分（60 分以上合格）</label><div class="pl-score-row">' +
          '<input class="input pl-score" type="number" min="0" max="100" placeholder="打分 0-100">' +
          '<button class="btn btn-primary btn-sm pl-score-btn">提交评分</button></div></div>';
      }

      // 编辑 + 删除（两人均可）
      html += '<div class="pl-ops">' +
        '<button class="btn btn-ghost btn-sm pl-edit-btn">编辑</button>' +
        '<button class="btn btn-danger btn-sm pl-del-btn">删除</button>' +
      '</div>';
      html += '</div>';
    }

    // 提交新计划（wenlinshu 且无进行中计划）
    if (currentUser === 'wenlinshu' && (!cur || planStatus(cur) !== 'pending')) {
      const def = new Date(Date.now() + 7 * 24 * 3600 * 1000);
      const iso = def.getFullYear() + '-' + String(def.getMonth() + 1).padStart(2, '0') + '-' + String(def.getDate()).padStart(2, '0');
      html += '<div class="pl-new">' +
        '<div class="pl-new-row">' +
          '<div class="field" style="margin:0"><label>目标日期（截止）</label><input class="input pl-new-date" type="date" value="' + iso + '"></div>' +
          '<button class="btn btn-primary pl-submit-btn">提交周计划</button>' +
        '</div>' +
        '<textarea class="input pl-new-content" placeholder="写下本周计划…"></textarea>' +
      '</div>';
    }

    // 过去周计划栏目（历史 + 删除）
    if (plans.length > 1) {
      html += '<div class="pl-hist-title">过去周计划</div>';
      html += '<div class="pl-hist">' + plans.slice(1).map(function (p) {
        const s = planStatus(p);
        const line = s === 'scored' ? (p.score + ' 分 · ' + (p.score >= 60 ? '合格' : '不合格')) : (s === 'expired' ? '已过期未评分' : '进行中');
        return '<div class="pl-hist-item">' +
          '<span class="pl-hist-content">' + esc(p.content) + '</span>' +
          '<span class="pl-hist-score">' + esc(line) + '</span>' +
          '<button class="btn btn-danger btn-sm pl-hist-del" data-id="' + p.id + '">删除</button>' +
        '</div>';
      }).join('') + '</div>';
    }

    els.planPanel.innerHTML = html || '<p style="color:var(--ink-soft)">暂无周计划，wenlinshu 可提交第一个计划。</p>';

    // 打分（两人均可）
    const scoreBtn = els.planPanel.querySelector('.pl-score-btn');
    if (scoreBtn) {
      scoreBtn.addEventListener('click', function () {
        const inp = els.planPanel.querySelector('.pl-score');
        const score = Number(inp.value);
        if (isNaN(score) || score < 0 || score > 100) { toast('请输入 0-100 的分数', 'err'); return; }
        scorePlan(cur.id, score, currentUser).then(function () {
          toast('评分成功', 'ok');
          refreshPlanPanel();
          notifySync();
        }).catch(function (err) { toast('评分失败：' + err.message, 'err'); });
      });
    }

    // 删除当前计划
    const delBtn = els.planPanel.querySelector('.pl-del-btn');
    if (delBtn) {
      delBtn.addEventListener('click', function () {
        if (!confirm('删除这条周计划？')) return;
        deletePlan(cur.id).then(function () {
          toast('已删除', 'ok');
          refreshPlanPanel();
          notifySync();
        }).catch(function (err) { toast('删除失败：' + err.message, 'err'); });
      });
    }

    // 删除历史计划
    els.planPanel.querySelectorAll('.pl-hist-del').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.dataset.id;
        if (!confirm('删除这条历史周计划？')) return;
        deletePlan(id).then(function () {
          toast('已删除', 'ok');
          refreshPlanPanel();
          notifySync();
        }).catch(function (err) { toast('删除失败：' + err.message, 'err'); });
      });
    });

    // 编辑计划（两人均可）
    const editBtn = els.planPanel.querySelector('.pl-edit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', function () {
        startPlanEdit(cur);
      });
    }

    // 提交新计划
    const submitBtn = els.planPanel.querySelector('.pl-submit-btn');
    if (submitBtn) {
      submitBtn.addEventListener('click', function () {
        const content = els.planPanel.querySelector('.pl-new-content').value.trim();
        if (!content) { toast('请填写计划内容', 'err'); return; }
        const dateVal = els.planPanel.querySelector('.pl-new-date').value;
        submitBtn.disabled = true;
        submitBtn.textContent = '提交中…';
        submitPlan(content, currentUser, dateVal).then(function (res) {
          toast(res.synced ? '周计划已提交，倒计时开始' : '周计划已提交（本机）', 'ok');
          refreshPlanPanel();
          notifySync();
        }).catch(function (err) {
          toast('提交失败：' + err.message, 'err');
          submitBtn.disabled = false;
          submitBtn.textContent = '提交周计划';
        });
      });
    }

    // 倒计时实时刷新
    clearInterval(window.__plTimer);
    if (cur && planStatus(cur) === 'pending') {
      window.__plTimer = setInterval(function () {
        const el = document.getElementById('plCountdown');
        if (el) el.textContent = '剩余 ' + fmtCountdown(cur.deadline);
        else clearInterval(window.__plTimer);
      }, 1000);
    }
  }

  function startPlanEdit(plan) {
    const oldBox = els.planPanel.querySelector('.pl-edit');
    if (oldBox) oldBox.remove();

    const dStr = plan.deadline ? fmtDateOnly(plan.deadline) : '';
    const box = document.createElement('div');
    box.className = 'pl-edit';
    box.innerHTML =
      '<div class="field" style="margin:0"><label>计划内容</label><textarea class="input pl-edit-content">' + esc(plan.content || '') + '</textarea></div>' +
      '<div class="pl-edit-row">' +
        '<div class="field" style="margin:0"><label>截止日期</label><input class="input pl-edit-date" type="date" value="' + esc(dStr) + '"></div>' +
        '<button class="btn btn-primary btn-sm pl-edit-save">保存</button>' +
        '<button class="btn btn-ghost btn-sm pl-edit-cancel">取消</button>' +
      '</div>';
    els.planPanel.appendChild(box);

    box.querySelector('.pl-edit-cancel').addEventListener('click', function () { box.remove(); });
    box.querySelector('.pl-edit-save').addEventListener('click', function () {
      const content = box.querySelector('.pl-edit-content').value.trim();
      if (!content) { toast('计划内容不能为空', 'err'); return; }
      const dateVal = box.querySelector('.pl-edit-date').value;
      const btn = box.querySelector('.pl-edit-save');
      btn.disabled = true;
      btn.textContent = '保存中…';
      updatePlan(plan.id, { content: content, deadline: dateVal }, currentUser).then(function () {
        toast('计划已更新', 'ok');
        refreshPlanPanel();
        notifySync();
      }).catch(function (err) {
        toast('保存失败：' + err.message, 'err');
        btn.disabled = false;
        btn.textContent = '保存';
      });
    });
  }

  /* 内联编辑 */
  function startEdit(id, p) {
    editingId = id;
    const items = els.manageList.querySelectorAll('.manage-item');
    items.forEach(function (item) {
      if (item.dataset.id !== id) return;
      const editArea = document.createElement('div');
      editArea.style.cssText = 'grid-column:1/-1;display:flex;flex-direction:column;gap:10px;padding:12px;border-top:1px dashed var(--line)';
      editArea.innerHTML =
        '<div class="up-row" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
          '<div class="field" style="margin:0"><label>地点</label><input class="input e-loc" value="' + esc(p.location || '') + '"></div>' +
          '<div class="field" style="margin:0"><label>日期</label><input class="input e-date" type="date" value="' + esc(p.date || '') + '"></div>' +
        '</div>' +
        '<div class="field" style="margin:0"><label>可见性</label>' +
          '<select class="select e-vis">' +
            '<option value="public"' + (p.visibility === 'private' ? '' : ' selected') + '>公开（展览页展示）</option>' +
            '<option value="private"' + (p.visibility === 'private' ? ' selected' : '') + '>仅我可见（不在展览页展示）</option>' +
          '</select>' +
        '</div>' +
        '<div class="field" style="margin:0"><label>种类</label><div class="cat-toggle e-cats">' +
          '<span class="cat-opt' + (p.category === 'scenery' ? ' active' : '') + '" data-cat="scenery" style="cursor:pointer">美景</span>' +
          '<span class="cat-opt' + (p.category === 'food' ? ' active' : '') + '" data-cat="food" style="cursor:pointer">美食</span>' +
          '<span class="cat-opt' + (p.category === 'us' ? ' active' : '') + '" data-cat="us" style="cursor:pointer">我们</span>' +
          '<span class="cat-opt' + (p.category === 'life' ? ' active' : '') + '" data-cat="life" style="cursor:pointer">生活</span>' +
        '</div></div>' +
        '<div class="field" style="margin:0"><label>想说的话</label><textarea class="input textarea e-cap">' + esc(p.caption || '') + '</textarea></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end">' +
          '<button class="btn btn-ghost btn-sm e-cancel" type="button">取消</button>' +
          '<button class="btn btn-primary btn-sm e-save" type="button">保存修改</button>' +
        '</div>';
      item.appendChild(editArea);

      editArea.querySelectorAll('.cat-opt').forEach(function (opt) {
        opt.addEventListener('click', function () {
          editArea.querySelectorAll('.cat-opt').forEach(function (o) { o.classList.remove('active'); });
          opt.classList.add('active');
        });
      });
      editArea.querySelector('.e-cancel').addEventListener('click', function () { editArea.remove(); editingId = null; });
      editArea.querySelector('.e-save').addEventListener('click', function () {
        const catEl = editArea.querySelector('.cat-opt.active');
        const patch = {
          location: editArea.querySelector('.e-loc').value.trim(),
          date: editArea.querySelector('.e-date').value,
          caption: editArea.querySelector('.e-cap').value.trim(),
          visibility: editArea.querySelector('.e-vis').value,
          category: catEl ? catEl.dataset.cat : ''
        };
        updatePhoto(id, patch, currentUser).then(function () {
          editArea.remove();
          editingId = null;
          toast('已保存', 'ok');
          refreshManageList();
          notifySync();
        }).catch(function (err) { toast('保存失败：' + err.message, 'err'); });
      });
    });
  }

  /* ---------- 设置 ---------- */

/* 带 Token 的 fetch，统一超时 */
function ghAuthFetch(url, t, opts) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 12000);
  const headers = Object.assign({
    Authorization: 'Bearer ' + t,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  }, (opts && opts.headers) || {});
  return fetch(url, Object.assign({}, opts || {}, { headers: headers, signal: ctrl.signal }))
    .then(function (r) { clearTimeout(timer); return r; })
    .catch(function (e) { clearTimeout(timer); throw e; });
}

/* 真写一次：建临时分支 → 写探针文件 → 删分支。不碰 main，也不碰任何真实数据。
   只查 /user 不够——Token 能登录不代表有 moment 的 Contents 写权限（曾因此“验证通过”却上传 403）。 */
async function probeWrite(t) {
  const base = 'https://api.github.com/repos/' + SITE.repoOwner + '/' + SITE.repoName;
  const head = await ghAuthFetch(base + '/git/ref/heads/main', t);
  if (!head.ok) return { ok: false, reason: '读不到 main 分支（' + head.status + '）' };
  const sha = (await head.json()).object.sha;
  const branch = 'om-token-check-' + Date.now();
  const create = await ghAuthFetch(base + '/git/refs', t, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'refs/heads/' + branch, sha: sha })
  });
  if (!create.ok) {
    return { ok: false, reason: create.status === 403
      ? '这个 Token 没有 moment 仓库的写权限 —— 去 GitHub 编辑该 Token，把 Contents 设为 Read and write'
      : '建临时分支失败（' + create.status + '）' };
  }
  let putStatus = 0;
  try {
    const put = await ghAuthFetch(base + '/contents/.om-token-check.txt', t, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'token write check', content: btoa('ok'), branch: branch })
    });
    putStatus = put.status;
    if (put.ok) return { ok: true };
  } finally {
    try { await ghAuthFetch(base + '/git/refs/heads/' + branch, t, { method: 'DELETE' }); } catch (e) {}
  }
  return { ok: false, reason: putStatus === 403
    ? '这个 Token 没有 moment 仓库的写权限 —— 去 GitHub 编辑该 Token，把 Contents 设为 Read and write'
    : '写入测试失败（' + putStatus + '）' };
}

  function setupSettings() {
    if (els.modeFix) {
      els.modeFix.addEventListener('click', function () {
        if (!els.tokenInput) return;
        els.tokenInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        els.tokenInput.focus();
      });
    }

    els.radioLocal.addEventListener('change', function () {
      if (!els.radioLocal.checked) return;
      if (lsGet('om_token')) {
        if (!confirm('切换为本地演示模式后，将不再写入 GitHub。确定切换吗？')) { refreshModeBar(); return; }
      }
      setMode('local');
      refreshModeBar();
      toast('已切换为本地演示模式', 'ok');
      refreshManageList();
    });

    els.radioGithub.addEventListener('change', function () {
      if (!els.radioGithub.checked) return;
      setMode('github');
      refreshModeBar();
      if (!lsGet('om_token')) {
        toast('请粘贴 GitHub Token 并保存验证', 'err');
        els.tokenInput.focus();
        els.tokenInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      toast('已连接 GitHub，此后上传会实时同步', 'ok');
      refreshManageList();
    });

    els.tokenSave.addEventListener('click', async function () {
      const t = els.tokenInput.value.trim();
      if (!t) { toast('Token 不能为空', 'err'); return; }
      els.tokenSave.disabled = true;
      els.tokenSave.textContent = '验证中…';
      const v = await verifyToken(t);
      els.tokenSave.disabled = false;
      els.tokenSave.textContent = '保存并验证';
      if (!v.ok) {
        toast('没保存：' + v.reason, 'err');
        return;
      }
      setToken(t);
      toast('Token 有效且能写入 moment ✓（' + v.login + '）', 'ok');
      setMode('github');
      refreshModeBar();
      refreshManageList();
    });

    /* 验证 Token：① 身份 ② 看得到 moment 仓库 ③ 真的能写 */
    async function verifyToken(t) {
      let meRes = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          meRes = await ghAuthFetch('https://api.github.com/user', t);
          break;
        } catch (e) {
          if (attempt === 2) {
            const reason = e.name === 'AbortError' ? '连接超时' : (e.message || '网络异常');
            return { ok: false, reason: '无法连接 GitHub：' + reason + '。请确认浏览器能打开 api.github.com，并检查代理/拦截插件' };
          }
        }
      }
      if (meRes.status === 401) return { ok: false, reason: 'Token 无效（401），已过期或被撤销' };
      if (!meRes.ok) return { ok: false, reason: 'GitHub 返回 ' + meRes.status };
      const me = await meRes.json().catch(function () { return {}; });

      const base = 'https://api.github.com/repos/' + SITE.repoOwner + '/' + SITE.repoName;
      let repoRes;
      try { repoRes = await ghAuthFetch(base, t); } catch (e) { return { ok: false, reason: '连不上 GitHub，请重试' }; }
      if (repoRes.status === 404) return { ok: false, reason: '这个 Token 看不到 ' + SITE.repoOwner + '/' + SITE.repoName + '（检查 Repository access）' };
      if (!repoRes.ok) return { ok: false, reason: '读取仓库失败（' + repoRes.status + '）' };

      try {
        const probe = await probeWrite(t);
        if (!probe.ok) return probe;
      } catch (e) {
        return { ok: false, reason: '写入测试失败：' + (e.message || '网络异常') };
      }
      return { ok: true, login: me.login || 'OK' };
    }

    els.tokenClear.addEventListener('click', function () {
      if (!confirm('清除已保存的 Token？')) return;
      lsDel(TOKEN_KEY);
      setMode('local');
      refreshModeBar();
      toast('已清除 Token，切换为本地演示模式', 'ok');
      refreshManageList();
    });
  }

  /* 打开管理页时自检已保存的 Token：401 = 失效；能登录但不能写 = 明确提示（只读 Token 上传必失败） */
  async function checkTokenHealth() {
    const t = lsGet(TOKEN_KEY);
    if (!t) return;
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: 'Bearer ' + t }
      });
      if (res.status === 401) {
        els.modeTag.textContent = 'Token 已失效';
        els.modeTag.className = 'tag pending';
        els.modeText.textContent = '⚠️ 已保存的 Token 被 GitHub 拒绝（401），多半已过期或被撤销。现在上传和评论都会失败，请重新生成 Token 后粘贴。';
        if (els.modeFix) {
          els.modeFix.textContent = '重新粘贴 Token';
          els.modeFix.style.display = '';
        }
        toast('已保存的 Token 失效了（401），请重新生成', 'err');
        return;
      }
      if (!res.ok) return;

      const probe = await probeWrite(t).catch(function (e) { return { ok: false, reason: e.message || '网络异常' }; });
      if (!probe.ok) {
        els.modeTag.textContent = 'Token 不能写';
        els.modeTag.className = 'tag pending';
        els.modeText.textContent = '⚠️ Token 能登录，但写入被拒绝，上传会失败。' + probe.reason + '。改好后回这里点「保存并验证」。';
        if (els.modeFix) {
          els.modeFix.textContent = '重新验证';
          els.modeFix.style.display = '';
        }
        toast('Token 能登录但没有写权限，上传会失败：把 Contents 设为 Read and write', 'err');
      }
    } catch (e) {
      /* 网络异常不打扰，真实操作时还会再报一次 */
    }
  }

  /* ---------- 工具 ---------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------- 启动 ---------- */

  function init() {
    if (!guard()) return;
    refreshModeBar();
    setupDropzone();
    renderGroupFields();
    setupSettings();
    refreshManageList();
    refreshMsgList();
    refreshPlanPanel();
    refreshCmtList();
    checkTokenHealth();
  }

  /* 关键按钮用事件委托，即使初始化某步出错也能响应 */
  document.addEventListener('click', function (e) {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#uploadBtn')) { doUpload(); return; }
    if (t.closest('#logoutBtn')) {
      sessionStorage.removeItem('om_session');
      sessionStorage.removeItem('om_session_name');
      location.href = 'index.html';
    }
  });

  try {
    init();
  } catch (err) {
    toast('初始化出错：' + err.message, 'err');
  }
})();
