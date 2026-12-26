// iBow 看護記録の自動入力（JSONを貼り付けて使う）
// 保存・提出は押しません。最後に内容を見比べて、ご自分で「保存する」を押してください。
// 免責事項：非公式ツールです。iBowの開発元とは関係ありません。自己責任で使用してください。
// ※このファイルは公開されます。利用者名・職員名は書かないでください。
(() => {
  'use strict';
  const VERSION = '2.0';
  const IDS = 'ibowKiroku.ids'; // 利用者ID → iBow内部の番号（数字だけ。このブラウザに保存）

  // 入力中なら二重に始めない。前回の結果が出ているだけなら、閉じて新しく始める
  const running = window.__ibowKiroku;
  if (running && running.busy && running.busy()) { running.show(); return; }
  if (running && running.close) running.close();

  // ---------- 基本の道具 ----------
  class Stop extends Error {}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/[\s\u3000]+/g, ' ').trim();
  const tight = (s) => (s || '').replace(/[\s\u3000]+/g, '');
  const two = (s) => String(s).padStart(2, '0');
  const visible = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible);
  const byText = (sel, text) => all(sel).find((e) => clean(e.textContent) === text);
  const patientId = () => (location.pathname.match(/\/patient\/(\d+)/) || [])[1] || '';
  const isEdit = () => location.pathname.includes('/edit/');

  let aborted = false, busy = false, locked = '';
  const guard = () => {
    if (aborted) throw new Stop('中止しました。');
    if (locked && patientId() !== locked) throw new Stop('途中で別の利用者の画面に変わったため、止まりました。');
  };
  const dialogs = () => all('.v-dialog--active');
  const loading = () => !dialogs().length && all('.v-overlay--active').length > 0;

  // 条件がそろうまで待つ
  async function until(fn, what, limit = 30000) {
    for (const end = Date.now() + limit; Date.now() < end; await sleep(120)) {
      guard();
      const v = fn();
      if (v) return v;
    }
    const d = dialogs()[0];
    throw new Stop(`「${what}」を${limit / 1000}秒待っても確認できず、止まりました。${d ? `iBowの表示：${clean(d.textContent).slice(0, 80)}` : ''}`);
  }
  // 変化が quiet ミリ秒なくなるまで待つ
  async function settle(sign, quiet = 900) {
    let last = null, since = Date.now();
    await until(() => {
      const now = loading() ? null : sign();
      if (now === null || now !== last) { last = now; since = Date.now(); return false; }
      return Date.now() - since >= quiet;
    }, '画面の読み込み');
  }

  // ---------- 入力欄の道具 ----------
  const wrap = (e) => e.closest('.v-input');
  const box = (id) => { const e = document.querySelector(`input[id="${id}"],textarea[id="${id}"]`); return e && visible(wrap(e) || e) ? e : null; };
  const need = (id, what) => until(() => box(id), `${what}の欄`);
  const val = (id) => (box(id) || { value: '' }).value.trim();
  const picked = (e) => { const t = e ? clean((wrap(e).querySelector('.v-select__selections') || {}).textContent) : ''; return t === '未選択' || t === '-' ? '' : t; };
  const isOn = (c) => (c.hasAttribute('aria-checked') ? c.getAttribute('aria-checked') === 'true' : c.checked);
  const form = () => all('.v-input').map((e) => ((e.querySelector('input:not([type=hidden]),textarea') || {}).value || '') + tight(e.textContent)).join('|');
  const menus = () => all('.v-menu__content.menuable__content__active');

  function type(e, v, blur = true) {
    e.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set.call(e, v);
    e.dispatchEvent(new Event('input', { bubbles: true }));
    if (!blur) return;
    e.dispatchEvent(new Event('change', { bubbles: true }));
    e.blur();
  }
  // 利用者検索の候補などが開いたままのことがあるので、新しく開いたものだけを相手にする
  async function openMenu(target) {
    const before = new Set(menus());
    target.scrollIntoView({ block: 'center' });
    await sleep(100);
    target.click();
    const m = await until(() => menus().find((x) => !before.has(x)), '選択肢が開くこと', 8000);
    await sleep(300);
    return m;
  }
  const closed = (m) => until(() => !menus().includes(m), '選択肢が閉じること', 8000);

  // 条件に合う選択肢を選び、その文字を返す。なければ元の選択のままにして '' を返す
  async function choose(e, match) {
    const now = picked(e);
    if (now && match(now)) return now;
    const m = await openMenu(wrap(e).querySelector('.v-input__slot'));
    const list = [...m.querySelectorAll('.v-list-item')].map((x) => ({ x, t: clean(x.textContent) }));
    const hit = list.find((i) => match(i.t));
    const target = hit || list.find((i) => (now ? i.t === now : i.t === '未選択' || i.t === '-'));
    if (!target) throw new Stop('選択肢を選べず、止まりました。');
    target.x.click();
    await closed(m);
    if (!hit) return '';
    await until(() => picked(e) === hit.t, `「${hit.t}」が選ばれること`, 8000);
    return hit.t;
  }
  const dateOf = (s) => (s.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/) || []).slice(1).map(Number).join('-');
  async function pickDate(e, [y, mo, day]) {
    const m = await openMenu(e);
    for (let i = 0; ; i++) {
      const h = tight(([...m.querySelectorAll('.v-date-picker-header__value')].pop() || {}).textContent).match(/(\d{4})\)?年?(\d{1,2})月/);
      if (!h || i > 24) throw new Stop('訪問日のカレンダーを読み取れず、止まりました。');
      const diff = (y - h[1]) * 12 + mo - h[2];
      if (!diff) break;
      const nav = m.querySelectorAll('.v-date-picker-header > button');
      nav[diff > 0 ? nav.length - 1 : 0].click();
      await sleep(550);
      guard();
    }
    const b = [...m.querySelectorAll('.v-date-picker-table button')].find((x) => parseInt(tight(x.textContent), 10) === day);
    if (!b || b.disabled) throw new Stop(`訪問日の${day}日を選べず、止まりました。`);
    b.click();
    await until(() => dateOf(e.value) === `${y}-${mo}-${day}`, '訪問日が入ること', 8000);
    await closed(m);
  }
  const header = (start, root) => all('.v-expansion-panel-header', root).find((h) => clean(h.textContent).startsWith(start));
  async function openPanel(start, root) {
    const h = header(start, root);
    if (!h) return null;
    const p = h.closest('.v-expansion-panel');
    if (!p.classList.contains('v-expansion-panel--active')) { h.click(); await sleep(400); }
    return p;
  }

  // ---------- JSON ----------
  const TIMES = ['start-hh', 'start-mm', 'end-hh', 'end-mm'];
  const VITAL = { pulse: '脈拍', spo2: 'SpO2', weight: '体重', 'bp-high-right': '血圧（右・収縮）', 'bp-low-right': '血圧（右・拡張）', 'bp-high-left': '血圧（左・収縮）', 'bp-low-left': '血圧（左・拡張）' };
  const MUST = ['id', 'day', ...TIMES];
  const NUMBER = [...MUST, 'temp-integer', 'temp-decimal', 'staff-id', ...Object.keys(VITAL)];
  const KNOWN = [...NUMBER, 'check', 'condition-status', 'condition-comment'];

  function parse(text) {
    const s = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    if (!s) throw new Stop('JSONが見つかりません。{ から } までを貼り付けてください。');
    let raw;
    try { raw = JSON.parse(s); } catch (e) {
      // 本文の途中に改行がそのまま入っている場合だけ直して読む
      try { raw = JSON.parse(s.replace(/"(?:[^"\\]|\\[\s\S])*"/g, (q) => q.replace(/\r?\n/g, '\\n'))); }
      catch (e2) { throw new Stop('JSONを読み取れません。途中で切れていないか、2件分になっていないか確かめてください。'); }
    }
    const d = Object.fromEntries(KNOWN.map((k) => [k, String(raw[k] == null ? '' : raw[k]).replace(/\r\n?/g, '\n').trim()]));
    for (const k of NUMBER) d[k] = d[k].normalize('NFKC');
    const lack = MUST.filter((k) => !d[k]);
    if (lack.length) throw new Stop(`JSONに足りない項目があります：${lack.join('、')}`);
    const odd = NUMBER.filter((k) => d[k] && !(MUST.includes(k) ? /^\d+$/ : /^\d+(\.\d+)?$/).test(d[k]));
    if (odd.length) throw new Stop(`数字ではない項目があります：${odd.join('、')}`);
    const [sh, sm, eh, em] = TIMES.map((k) => +d[k]);
    d.minutes = eh * 60 + em - sh * 60 - sm;
    if (sh > 23 || eh > 23 || sm > 59 || em > 59 || d.minutes <= 0) throw new Stop('開始・終了の時刻が正しくありません。');
    d.unknown = Object.keys(raw).filter((k) => !KNOWN.includes(k));
    return d;
  }

  // ---------- 利用者を開く ----------
  const crumb = () => all('.v-breadcrumbs li').map((e) => clean(e.textContent)).filter((t) => t && !/^[>/]$/.test(t))[1] || '';
  async function openPatient(id) {
    let ids = {};
    try { ids = JSON.parse(localStorage.getItem(IDS)) || {}; } catch (e) { /* 読めなければ覚え直す */ }
    if (!ids[id] || ids[id] !== patientId()) {
      ui.status('利用者さんを探しています');
      const input = await until(() => { const l = byText('label', '利用者を検索'); return l && wrap(l).querySelector('input'); }, '「利用者を検索」の欄');
      type(input, id, false);
      input.click();
      const hits = () => menus().flatMap((m) => all('.v-list-item', m)).map((e) => ({ e, t: clean(e.textContent) })).filter((h) => h.t.length > 1 && !h.t.startsWith('利用者一覧'));
      // 検索欄を開いた直後は全員の候補が出ることがあるので、IDで絞られるまで待つ
      await until(() => { const n = hits().length; return n > 0 && n <= 8; }, `ID ${id} の利用者さんに絞られること`, 20000);
      await settle(() => hits().map((h) => h.t).join('|'), 1000);
      const names = hits().map((h) => h.t);
      const name = names.length > 1 ? names[await ui.pick(`ID ${id} の候補が${names.length}人います`, names)] : names[0];
      guard();
      const target = hits().filter((h) => h.t === name);
      if (target.length !== 1) throw new Stop('候補を1人に決められません。同姓同名の方がいないか確かめてください。');
      const from = patientId(), clicked = Date.now();
      target[0].e.click();
      // 同じ氏名の別の人が開いていた場合に備え、画面が切り替わるまで（同じ人なら少し）待つ
      await until(() => patientId() && !isEdit() && !loading() && tight(crumb()) === tight(name) && (patientId() !== from || Date.now() - clicked > 3000), '利用者さんの画面', 40000);
      input.blur();
    }
    const pid = patientId(), name = await until(crumb, '利用者さんの氏名');
    const other = Object.keys(ids).find((k) => k !== id && ids[k] === pid);
    if (other || (ids[id] && ids[id] !== pid)) {
      const a = await ui.pick(`開いたのは「${name}」さんですが、前回までのID ${id} の記憶と合いません${other ? `（ID ${other} として覚えています）` : ''}。この人で合っていますか？`, ['やめる', '合っている（覚え直す）']);
      guard();
      if (a !== 1) throw new Stop('利用者さんが違う可能性があるため、やめました。何も入力していません。');
      if (other) delete ids[other];
    }
    ids[id] = pid;
    try { localStorage.setItem(IDS, JSON.stringify(ids)); } catch (e) { /* 覚えられなくても続ける */ }
    locked = pid;
    return name;
  }

  async function openNewRecord(name, date) {
    ui.status(`${name}さん：看護記録を開いています`);
    if (!location.pathname.endsWith('/record2')) {
      (await until(() => byText('[role=tab]', '看護記録'), '「看護記録」タブ')).click();
      await until(() => location.pathname.endsWith('/record2'), '看護記録の一覧', 40000);
    }
    const table = () => all('table').find((t) => [...t.querySelectorAll('th')].some((h) => tight(h.textContent).startsWith('訪問日時')));
    await until(table, '看護記録の一覧表');
    await settle(() => tight((table() || {}).textContent), 1300);
    const day = new RegExp(`(^|\\D)${date[1]}月${date[2]}日`);
    if ([...table().querySelectorAll('tbody tr')].some((r) => day.test(tight(r.textContent)))) {
      const a = await ui.pick(`${name}さんには、${date[1]}月${date[2]}日の未提出の記録がすでにあります`, ['それでも新しく作る', 'やめる']);
      guard();
      if (a !== 0) throw new Stop('同じ日の記録があるため、やめました。何も入力していません。');
    }
    (await until(() => byText('button', '新しく作成する'), '「新しく作成する」ボタン')).click();
    await until(() => isEdit() && header('基本情報') && header('症状報告'), '看護記録の作成画面', 40000);
    await settle(() => all('.v-expansion-panel-header').length + form(), 1300);
  }

  // ---------- 記録の入力 ----------
  const VISIT = 'basic-info-visit-start-datetime', SERVICE = 'basic-info-service-start-datetime';
  const timesOk = (d, base) => TIMES.every((k) => val(`${base}-${k}`) !== '' && +val(`${base}-${k}`) === +d[k]);

  // 提供時間が出ていなければ、訪問時刻を一度消して入れ直す（手でしていた直し方と同じ）
  async function fixService(d) {
    for (let n = 0; n < 2 && !timesOk(d, SERVICE); n++) {
      for (const k of TIMES) for (const v of ['', two(d[k])]) { type(await need(`${VISIT}-${k}`, '訪問時刻'), v); await sleep(100); }
      await settle(form);
    }
  }

  async function fillBasic(d, date, done, warn) {
    await openPanel('基本情報');
    const e = await need(VISIT, '訪問日時');
    if (dateOf(e.value) !== date.join('-')) await pickDate(e, date);
    for (const k of TIMES) type(await need(`${VISIT}-${k}`, '訪問時刻'), two(d[k]));

    // 訪問者は画面の選択肢から選ぶ（裏側から値だけ入れると、後の計算が動かないことがあるため）
    if (d['staff-id']) {
      const s = await need('basic-info-staff', '訪問者');
      let v = s;
      while (v && !(v.__vue__ && v.__vue__.items && v.__vue__.getText)) v = v.parentElement;
      const item = v && v.__vue__.items.find((x) => String(v.__vue__.getValue(x)) === d['staff-id']);
      const text = item && clean(v.__vue__.getText(item));
      if (text && await choose(s, (t) => t === text)) done.push(`訪問者：${text.split('/')[0]}`);
      else warn.push('訪問者が見つかりません。画面で選んでください');
    }
    await settle(form);

    // 提供時間区分：医療は「医療保険訪問」、介護は20分きざみでI5
    const s = box('basic-info-service-time'), n = Math.floor(d.minutes / 20) * 20;
    const i5 = new RegExp(`I5.*\\D${n}分`);
    const got = s && await choose(s, (t) => t.includes('医療保険訪問') || i5.test(t));
    if (got) done.push(`提供時間区分：${got}`);
    else warn.push(s ? `提供時間区分に${n}分の選択肢がありません。画面で選んでください` : '提供時間区分の欄が出ていません。画面で確かめてください');
    await settle(form);
    await fixService(d);
  }

  async function fillCondition(d, done, warn) {
    const vital = Object.keys(VITAL).filter((k) => d[k]);
    if (d['temp-integer'] || vital.length) {
      await openPanel('本日の状態');
      if (d['temp-integer']) {
        const a = await choose(await need('first-vital-temp-integer', '体温'), (t) => t === d['temp-integer']);
        const b = await choose(await need('first-vital-temp-decimal', '体温'), (t) => t === (d['temp-decimal'] || '0'));
        if (!a || !b) warn.push('体温を選べませんでした');
      }
      for (const k of vital) type(await need(`first-vital-${k}`, VITAL[k]), d[k]);
      const bp = (s) => (d[`bp-high-${s}`] || d[`bp-low-${s}`]) && `${d[`bp-high-${s}`]}/${d[`bp-low-${s}`]}`;
      done.push(`バイタル：${[d['temp-integer'] && `体温${d['temp-integer']}.${d['temp-decimal'] || 0}`, d.pulse && `脈拍${d.pulse}`, d.spo2 && `SpO2 ${d.spo2}`, d.weight && `体重${d.weight}`, bp('right') && `血圧右 ${bp('right')}`, bp('left') && `血圧左 ${bp('left')}`].filter(Boolean).join('、')}`);
    }
    await openPanel('症状報告');
    if (d['condition-status'] && !await choose(await need('condition-condition-div', '症状'), (t) => t.includes(d['condition-status']))) warn.push('症状の選択肢に、JSONと同じ文がありません。画面で選んでください');
    if (d['condition-comment']) type(await need('condition-condition', '症状報告の本文'), d['condition-comment']);
  }

  // 看護内容。戻り値は最後の点検で使う { チェック欄全部, 入れた欄 }
  async function fillCare(d, done, warn) {
    const want = [...new Set(d.check.split(/[,，、]/).map(clean).filter(Boolean))];
    if (!want.length) return { boxes: [], mine: new Set() };
    const root = await openPanel('看護内容');
    if (!root) throw new Stop('「看護内容」が見つからず、止まりました。');
    const boxes = [];
    for (const g of ['iBow基本', 'リハビリ']) {
      const p = await openPanel(g, root);
      if (!p) continue;
      await until(() => all('input[type=checkbox],label', p).length > 1, `「${g}」の項目`);
      for (const l of p.querySelectorAll('label')) {
        const name = clean(l.textContent), c = wrap(l) && wrap(l).querySelector('input[type=checkbox]');
        if (c && name && !name.startsWith('上から')) boxes.push({ name, c });
      }
    }
    const mine = new Set(), free = [];
    for (const w of want) {
      // 同じ名前があればそれ1つ。「療養生活の指導（…）」のように分かれている項目は全部
      const one = boxes.find((b) => b.name === w);
      const hit = one ? [one] : boxes.filter((b) => b.name.startsWith(`${w}（`));
      if (!hit.length) free.push(w);
      for (const b of hit) { if (!isOn(b.c)) { b.c.click(); await sleep(120); } mine.add(b); }
    }
    done.push(`チェック：${mine.size}個`);
    if (free.length) {
      const e = await need('condition-value', '看護内容の自由記載');
      const s = [...new Set([...e.value.split('、').map(clean).filter(Boolean), ...free])].join('、');
      type(e, s);
      done.push(`自由記載：${free.join('、')}`);
      if (s.length > 144) warn.push(`看護内容の自由記載が${s.length}文字です（上限144文字）`);
    }
    return { boxes, mine };
  }

  async function fillRest(done, warn) {
    // GAF：前回の点数が出ていれば残し、空なら40（精神科の利用者さんだけに出る欄）
    if (await openPanel('GAF')) {
      const e = await need('gaf-local-gaf-score', 'GAF評価点'), now = e.value.trim();
      if (/^\d{1,3}$/.test(now) && +now >= 1 && +now <= 100) done.push(`GAF：前回の${now}のまま`);
      else { type(e, '40'); done.push('GAF：空欄だったので40を入力'); }
    }
    // 観察項目：「前回評価を参照」をオン
    if (await openPanel('観察項目')) {
      const l = all('label').find((x) => clean(x.textContent).includes('前回評価を参照'));
      const s = document.getElementById('observations-inner-copy-recent-evaluation-adl') || (l && l.closest('.app-switch,.v-input'));
      const c = s && (s.matches('input') ? s : s.querySelector('input[type=checkbox]'));
      if (c && !isOn(c)) { c.click(); await sleep(400); }
      if (c && isOn(c)) done.push('観察項目：前回評価を参照');
      else warn.push('観察項目の「前回評価を参照」をオンにできません。手で入れてください');
    }
    await settle(form);
  }

  // 最後に画面を読み直して、JSONと見比べる
  function inspect(d, date, care) {
    const bad = [], no = (wrong, text) => { if (wrong) bad.push(text); };
    no(dateOf(val(VISIT)) !== date.join('-'), '訪問日がJSONと違います');
    no(!timesOk(d, VISIT), '訪問時刻がJSONと違います');
    no(!timesOk(d, SERVICE), '提供時間が出ていないか、訪問時刻と違います。このまま保存しないでください');
    no(d['temp-integer'] && `${picked(box('first-vital-temp-integer'))}.${picked(box('first-vital-temp-decimal'))}` !== `${d['temp-integer']}.${d['temp-decimal'] || 0}`, '体温がJSONと違います');
    for (const k of Object.keys(VITAL)) no(d[k] && (val(`first-vital-${k}`) === '' || +val(`first-vital-${k}`) !== +d[k]), `${VITAL[k]}がJSONと違います`);
    no(d['condition-status'] && !picked(box('condition-condition-div')).includes(d['condition-status']), '症状の選択がJSONと違います');
    no(d['condition-comment'] && val('condition-condition') !== d['condition-comment'], '症状報告の本文がJSONと違います');
    const names = (f) => care.boxes.filter(f).map((b) => b.name).join('、');
    const off = names((b) => care.mine.has(b) && !isOn(b.c)), extra = names((b) => !care.mine.has(b) && isOn(b.c));
    no(off, `チェックが入っていません（上限は20個）：${off}`);
    no(extra, `JSONにない項目にもチェックがあります：${extra}`);
    for (const e of all('.error--text .v-messages__message')) no(clean(e.textContent), `iBowの表示：${clean(e.textContent)}`);
    return [...new Set(bad)];
  }

  async function run(d) {
    const now = new Date(), date = [now.getFullYear(), now.getMonth() + 1, +d.day]; // 訪問月はいつも今月
    const day = new Date(date[0], date[1] - 1, date[2]);
    if (day.getMonth() !== now.getMonth()) throw new Stop(`${date[1]}月に${date[2]}日はありません。`);
    const done = [`訪問：${date[0]}年${date[1]}月${date[2]}日 ${d['start-hh']}:${two(d['start-mm'])}〜${d['end-hh']}:${two(d['end-mm'])}（${d.minutes}分）`], warn = [];
    if (day > now) warn.push('訪問日が今日より先になっています');
    if (d.unknown.length) warn.push(`JSONに知らない項目があり、入れていません：${d.unknown.join('、')}`);

    const name = await openPatient(d.id);
    await openNewRecord(name, date);
    ui.status(`${name}さん：基本情報を入れています`);
    await fillBasic(d, date, done, warn);
    ui.status(`${name}さん：バイタルと症状を入れています`);
    await fillCondition(d, done, warn);
    ui.status(`${name}さん：看護内容などを入れています`);
    const care = await fillCare(d, done, warn);
    await fillRest(done, warn);
    await fixService(d);
    const bad = inspect(d, date, care);
    header('基本情報').scrollIntoView({ block: 'center' });
    ui.result(`ID ${d.id}　${name}さん`, done, warn, bad);
  }

  // ---------- 操作パネル ----------
  const ui = (() => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;right:14px;bottom:84px;z-index:2147483000;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      .box{width:350px;max-height:72vh;overflow:auto;background:#fff;color:#223;border:2px solid #00838a;border-radius:10px;padding:14px;font:14px/1.6 "Yu Gothic UI",Meiryo,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.22)}
      h1{font-size:15px;margin:0 0 8px} p{margin:6px 0} ul{margin:4px 0 8px;padding-left:20px}
      button{font:inherit;font-weight:700;padding:7px 12px;margin:6px 6px 0 0;border-radius:7px;border:1px solid #00838a;background:#fff;color:#006a70;cursor:pointer}
      button.main{background:#00838a;color:#fff} button:focus-visible,textarea:focus-visible,input:focus-visible{outline:3px solid #f5a623;outline-offset:1px}
      label{display:block;margin:8px 0} input,select,textarea{font:inherit;width:100%;box-sizing:border-box;padding:6px;border:1px solid #889;border-radius:6px;background:#fff;color:#223}
      .bad{color:#b00020;font-weight:700} .note{background:#fff6dd;padding:6px 8px;border-radius:6px} .small{font-size:12px;color:#556}
    </style><div class="box"><h1></h1><div id="b"></div></div>`;
    document.body.appendChild(host);
    const h1 = root.querySelector('h1'), body = root.querySelector('#b');
    const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
    const list = (arr, cls) => { if (!arr.length) return null; const u = el('ul', '', cls); u.append(...arr.map((t) => el('li', t))); return u; };
    const btn = (text, fn, cls) => { const b = el('button', text, cls); b.onclick = fn; return b; };
    const paint = (title, ...nodes) => { h1.textContent = title; body.replaceChildren(...nodes.filter(Boolean)); };
    let answer = null; // 質問の答えを待っている間だけ入る
    const abort = () => { aborted = true; if (answer) answer(-1); };
    const close = () => { abort(); host.remove(); if (window.__ibowKiroku === api) delete window.__ibowKiroku; };
    const api = {
      close,
      busy: () => busy,
      show: () => { host.style.outline = '4px solid #f5a623'; setTimeout(() => { host.style.outline = ''; }, 900); },
      status: (t) => paint('看護記録の自動入力', el('p', t), el('p', '終わるまで、画面に触らずにお待ちください。', 'small'), btn('中止', abort)),
      pick: (q, options) => new Promise((res) => {
        answer = (i) => { answer = null; res(i); };
        paint('確認してください', el('p', q), ...options.map((o, i) => btn(o, () => answer && answer(i), i ? '' : 'main')), btn('中止', abort));
      }),
      start: () => new Promise((res) => {
        const l = el('label', 'JSONを貼り付けてください'), t = el('textarea'), err = el('p', '', 'bad');
        t.rows = 6; l.append(t);
        const go = () => { try { res(parse(t.value)); } catch (e) { err.textContent = e.message; } };
        paint('看護記録の自動入力', l, err, btn('OK', go, 'main'), btn('閉じる', close), el('p', `保存は自動では押しません。　v${VERSION}`, 'small'));
        setTimeout(() => t.focus(), 50);
      }),
      result: (who, done, warn, bad) => paint(`${who}：${bad.length || warn.length ? '確認が必要です' : '入力できました'}`,
        list(bad, 'bad'), list(warn, 'note'), list(done), el('p', '画面を確かめて、iBowの「保存する」を押してください。', 'small'), btn('閉じる', close, 'main')),
      fail: (msg) => paint('止まりました', el('p', msg, 'bad'), isEdit() && busy && el('p', '途中まで入力した画面が残っています。保存せず、iBowの「キャンセル」で閉じてください。'), btn('閉じる', close, 'main')),
    };
    return api;
  })();
  window.__ibowKiroku = ui;

  (async () => {
    try {
      if (isEdit()) throw new Stop('記録や書類の作成画面が開いています。閉じてから始めてください。');
      const d = await ui.start();
      busy = true;
      await run(d);
    } catch (e) {
      if (!(e instanceof Stop)) console.error('[ibow-kiroku]', e.stack);
      ui.fail(e instanceof Stop ? e.message : `想定外のエラーです：${e.message}`);
    } finally {
      busy = false;
    }
  })();
})();
