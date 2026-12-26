// iBow 看護記録の自動入力（JSONを貼り付けて使う）
// 保存・提出は押しません。最後に内容を見比べて、ご自分で「保存する」を押してください。
// 免責事項：非公式ツールです。iBowの開発元とは関係ありません。自己責任で使用してください。
// ※このファイルは公開されます。利用者名・職員名は書かないでください。
(() => {
  'use strict';
  const VERSION = '1.1';
  const IDS = 'ibowKiroku.ids'; // 利用者ID → iBow内部の番号（数字だけ。このブラウザに保存）
  if (window.__ibowKiroku) { window.__ibowKiroku.show(); return; }

  // ---------- 小さな道具 ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/[\s\u3000]+/g, ' ').trim();
  const tight = (s) => (s || '').replace(/[\s\u3000]+/g, '');
  const visible = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible);
  const byText = (sel, text, root) => all(sel, root).find((e) => clean(e.textContent) === text);
  class Stop extends Error {}
  let aborted = false;
  const alive = () => { if (aborted) throw new Stop('中止しました。画面は今の状態のままです。'); };

  const isEdit = () => /\/edit\//.test(location.pathname);
  const patientId = () => (location.pathname.match(/\/patient\/(\d+)/) || [])[1] || '';
  let lockedPatient = '';
  const samePatient = () => {
    if (lockedPatient && patientId() !== lockedPatient) {
      throw new Stop('途中で別の利用者の画面に変わったため、止まりました。');
    }
  };

  const dialogs = () => all('.v-dialog--active');
  const loading = () => all('.v-overlay--active').length > 0 && dialogs().length === 0;

  // 条件がそろうまで待つ（決め打ちの秒数では待たない）
  async function until(fn, what, limit = 30000) {
    const end = Date.now() + limit;
    while (Date.now() < end) {
      alive(); samePatient();
      const v = fn();
      if (v) return v;
      await sleep(150);
    }
    throw new Stop(`「${what}」が${limit / 1000}秒待っても確認できないため、止まりました。`);
  }
  // 画面の変化が落ち着くまで待つ
  async function settle(sign, quiet = 900, limit = 30000) {
    const end = Date.now() + limit;
    let last = null, since = Date.now();
    while (Date.now() < end) {
      alive(); samePatient();
      const now = loading() ? `loading${Date.now()}` : sign();
      if (now !== last) { last = now; since = Date.now(); }
      else if (Date.now() - since >= quiet) return;
      await sleep(150);
    }
    throw new Stop('画面の読み込みが終わらないため、止まりました。');
  }

  // ---------- 入力の道具 ----------
  const labelOf = (e) => clean((e.querySelector('label') || {}).textContent).replace(/^\*/, '').trim();
  const box = (id) => { const e = document.querySelector(`input[id="${id}"],textarea[id="${id}"]`); return e && visible(e.closest('.v-input') || e) ? e : null; };
  const wrap = (e) => e.closest('.v-input');
  const shown = (e) => { const t = clean((wrap(e).querySelector('.v-select__selections') || {}).textContent); return t === '未選択' || t === '-' ? '' : t; };
  const menus = () => all('.v-menu__content.menuable__content__active');
  const sign = () => all('.v-input').map((e) => labelOf(e) + ((e.querySelector('input:not([type=hidden]),textarea') || {}).value || '') + tight((e.querySelector('.v-select__selections') || {}).textContent)).join('|');

  function type(e, v) {
    const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    e.focus();
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, v);
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    e.blur();
  }
  async function openMenu(target) {
    if (menus().length) { document.body.click(); await until(() => !menus().length, '前の選択肢が閉じること', 5000); }
    target.scrollIntoView({ block: 'center' });
    await sleep(120);
    target.click();
    const m = await until(() => menus()[0], '選択肢が開くこと', 8000);
    await sleep(300);
    return m;
  }
  // 選択肢から1つ選ぶ。選んだ文字を返す（なければ ''）
  async function choose(e, match) {
    const m = await openMenu(wrap(e).querySelector('.v-input__slot'));
    const list = [...m.querySelectorAll('.v-list-item')].map((x) => ({ x, t: clean(x.textContent) }));
    const hit = list.find((i) => match(i.t));
    const cur = list.find((i) => i.t === (shown(e) || '未選択') || i.t === '-');
    const target = hit || cur;
    if (target) target.x.click(); else document.body.click();
    await until(() => !menus().length, '選択肢が閉じること', 5000);
    if (hit) await until(() => shown(e) === hit.t, `「${hit.t}」が選ばれること`, 8000);
    return hit ? hit.t : '';
  }
  async function pickDate(e, d) {
    const m = await openMenu(e);
    for (let i = 0; ; i++) {
      const hs = [...m.querySelectorAll('.v-date-picker-header__value')];
      const h = tight((hs[hs.length - 1] || {}).textContent).match(/(\d{4})\)?年?(\d{1,2})月/);
      if (!h || i > 24) throw new Stop('訪問日のカレンダーを読み取れず、止まりました。');
      const diff = (d[0] - h[1]) * 12 + d[1] - h[2];
      if (!diff) break;
      const nav = m.querySelectorAll('.v-date-picker-header > button');
      nav[diff > 0 ? nav.length - 1 : 0].click();
      await sleep(550); alive();
    }
    const b = [...m.querySelectorAll('.v-date-picker-table button')].find((x) => tight(x.textContent).replace('日', '') === String(d[2]));
    if (!b || b.disabled) throw new Stop(`訪問日の${d[2]}日を選べず、止まりました。`);
    b.click();
    await until(() => dateOk(e, d), '訪問日が入ること', 8000);
    if (menus().length) document.body.click();
  }
  const dateOk = (e, d) => { const m = e.value.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/); return !!m && m.slice(1).map(Number).join() === d.join(); };

  // ---------- JSONの読み取り ----------
  const KEYS = ['id', 'day', 'start-hh', 'start-mm', 'end-hh', 'end-mm'];
  function parse(text) {
    let s = text.replace(/```(?:json)?/g, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b < a) throw new Stop('JSONが見つかりません。{ から } までを貼り付けてください。');
    s = s.slice(a, b + 1);
    let d;
    try { d = JSON.parse(s); } catch (e1) {
      // 本文の途中に改行がそのまま入っている場合だけ直して読む
      let out = '', q = false, esc = false;
      for (const c of s) {
        if (q && c === '\n') { out += '\\n'; continue; }
        if (q && c === '\r') continue;
        if (c === '"' && !esc) q = !q;
        esc = c === '\\' && !esc; out += c;
      }
      try { d = JSON.parse(out); } catch (e2) { throw new Stop('JSONを読み取れません。途中で切れていないか確かめてください。'); }
    }
    for (const k of Object.keys(d)) d[k] = d[k] == null ? '' : String(d[k]).trim();
    const lack = KEYS.filter((k) => !d[k]);
    if (lack.length) throw new Stop(`JSONに足りない項目があります：${lack.join('、')}`);
    if (KEYS.some((k) => !/^\d+$/.test(d[k]))) throw new Stop('ID・日・時刻に数字以外が入っています。');
    const st = d['start-hh'] * 60 + +d['start-mm'], en = d['end-hh'] * 60 + +d['end-mm'];
    if (+d['start-hh'] > 23 || +d['end-hh'] > 23 || +d['start-mm'] > 59 || +d['end-mm'] > 59 || en <= st) throw new Stop('開始・終了の時刻が正しくありません。');
    d.minutes = en - st;
    return d;
  }
  // 訪問日の候補。今日より先の日なら前月とみなす
  function guessMonth(day) {
    const n = new Date();
    const b = new Date(n.getFullYear(), n.getMonth() - (+day > n.getDate() ? 1 : 0), 1);
    return [b.getFullYear(), b.getMonth() + 1];
  }

  // ---------- 利用者を開く ----------
  const crumbName = () => all('.v-breadcrumbs li').map((e) => clean(e.textContent)).filter((t) => t && !/^[>\/]$/.test(t))[1] || '';
  const readIds = () => { try { return JSON.parse(localStorage.getItem(IDS)) || {}; } catch (e) { return {}; } };
  async function openPatient(id) {
    const known = readIds()[id];
    if (known && patientId() === known) return;
    ui.status('利用者さんを探しています');
    const input = await until(() => { const w = all('.v-input').find((e) => labelOf(e) === '利用者を検索'); return w && w.querySelector('input'); }, '「利用者を検索」の欄');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, id);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.click();
    const hits = () => menus().flatMap((m) => all('.v-list-item', m)).filter((e) => { const t = clean(e.textContent); return t.length > 1 && !t.startsWith('利用者一覧'); });
    // 検索欄を開いた直後は全員の候補が出ることがあるので、IDで絞られるまで待つ
    await until(() => hits().length && hits().length <= 8, `ID ${id} の利用者さんに絞られること`, 20000);
    await settle(() => hits().map((e) => clean(e.textContent)).join('|'), 1200);
    const names = hits().map((e) => clean(e.textContent));
    let i = 0;
    if (names.length > 1) i = await ui.pick(`ID ${id} の候補が${names.length}人います`, names);
    alive();
    const target = hits().find((e) => clean(e.textContent) === names[i]);
    if (!target || names.filter((n) => n === names[i]).length > 1) throw new Stop('候補を1人に決められません。利用者さんを開いてから、もう一度始めてください。');
    target.click();
    await until(() => patientId() && !isEdit() && tight(crumbName()) === tight(names[i]), '利用者さんの画面', 40000);
  }
  async function confirmPatient(id) {
    const ids = readIds(), pid = patientId(), name = await until(crumbName, '利用者さんの氏名');
    if (ids[id] && ids[id] !== pid) throw new Stop(`開いた「${name}」さんは、前に確かめたID ${id} の人と違います。何も入力していません。`);
    if (ids[id]) return name;
    const other = Object.keys(ids).find((k) => ids[k] === pid);
    if (other) throw new Stop(`「${name}」さんは、ID ${other} として確かめた人です。JSONのID（${id}）を確認してください。`);
    const ok = await ui.pick(`ID ${id} は「${name}」さんで合っていますか？（この人では初回だけ聞きます）`, ['合っている', '違う']);
    alive();
    if (ok !== 0) throw new Stop('違う利用者さんのため、止まりました。何も入力していません。');
    ids[id] = pid; localStorage.setItem(IDS, JSON.stringify(ids));
    return name;
  }

  const header = (start, root) => all('.v-expansion-panel-header', root).find((h) => clean(h.textContent).startsWith(start));
  async function openPanel(start, root) {
    const h = header(start, root);
    if (!h) return null;
    const p = h.closest('.v-expansion-panel');
    if (!p.classList.contains('v-expansion-panel--active')) { h.click(); await sleep(450); }
    return p;
  }

  // ---------- 本体 ----------
  const T = ['start-hh', 'start-mm', 'end-hh', 'end-mm'];
  const visit = (k) => box(`basic-info-visit-start-datetime-${k}`);
  const service = (k) => box(`basic-info-service-start-datetime-${k}`);
  const serviceOk = (d) => T.every((k) => service(k) && service(k).value !== '' && +service(k).value === +d[k]);
  const VITAL = { pulse: '脈拍', spo2: 'SpO2', weight: '体重', 'bp-high-right': '血圧 右 収縮', 'bp-low-right': '血圧 右 拡張', 'bp-high-left': '血圧 左 収縮', 'bp-low-left': '血圧 左 拡張' };

  async function run(d, ym) {
    const done = [], warn = [];
    const date = [...ym, +d.day];
    const dt = new Date(date[0], date[1] - 1, date[2]);
    if (dt.getMonth() + 1 !== date[1]) throw new Stop(`${date[1]}月に${date[2]}日はありません。`);
    const time = `${d['start-hh']}:${d['start-mm'].padStart(2, '0')}〜${d['end-hh']}:${d['end-mm'].padStart(2, '0')}`;

    await openPatient(d.id);
    const name = await confirmPatient(d.id);
    lockedPatient = patientId();

    ui.status(`${name}さん：看護記録を開いています`);
    if (!/\/record2$/.test(location.pathname)) {
      (await until(() => byText('[role=tab]', '看護記録'), '「看護記録」タブ')).click();
      await until(() => /\/record2$/.test(location.pathname), '看護記録の一覧', 40000);
    }
    const table = () => all('table').find((t) => [...t.querySelectorAll('th')].some((h) => tight(h.textContent).startsWith('訪問日時')));
    await until(table, '看護記録の一覧表');
    await settle(() => tight(table() ? table().textContent : ''), 1300);
    if ([...table().querySelectorAll('tbody tr')].some((r) => new RegExp(`(^|\\D)${date[1]}月${date[2]}日`).test(tight(r.textContent)))) {
      const a = await ui.pick(`${name}さんには、${date[1]}月${date[2]}日の未提出の記録がすでにあります`, ['それでも新しく作る', 'やめる']);
      alive(); if (a !== 0) throw new Stop('同じ日の記録があるため、やめました。何も入力していません。');
    }
    (await until(() => byText('button', '新しく作成する'), '「新しく作成する」ボタン')).click();
    await until(() => /\/record2\/edit\//.test(location.pathname) && header('基本情報') && header('症状報告'), '看護記録の作成画面', 40000);
    await settle(() => `${all('.v-expansion-panel-header').length}${sign()}`, 1300);

    ui.status(`${name}さん：基本情報を入れています`);
    await openPanel('基本情報');
    const de = await until(() => box('basic-info-visit-start-datetime'), '訪問日時の欄');
    if (!dateOk(de, date)) await pickDate(de, date);
    for (const k of T) type(await until(() => visit(k), '訪問時刻の欄'), d[k].padStart(2, '0'));
    await sleep(300);

    // 訪問者は画面の選択肢から選ぶ（裏側から値だけ入れると、後の計算が動かないことがあるため）
    if (d['staff-id']) {
      const e = await until(() => box('basic-info-staff'), '訪問者の欄');
      let v = null;
      for (let x = e; x && !v; x = x.parentElement) if (x.__vue__ && x.__vue__.items && x.__vue__.getText) v = x.__vue__;
      const it = v && v.items.find((x) => String(v.getValue(x)) === d['staff-id']);
      const text = it && clean(v.getText(it));
      if (!text) warn.push('訪問者が見つかりません。画面で選んでください');
      else { if (shown(e) !== text) await choose(e, (t) => t === text); done.push(`訪問者：${text.split('/')[0]}`); }
    }
    await settle(sign, 900);

    // 提供時間区分：医療は「医療保険訪問」、介護は20分きざみでI5を選ぶ
    const se = box('basic-info-service-time');
    if (se) {
      const n = Math.floor(d.minutes / 20) * 20;
      const got = await choose(se, (t) => t.includes('医療保険訪問') || (t.includes('I5') && new RegExp(`(^|\\D)${n}分`).test(t)));
      if (got) done.push(`提供時間区分：${got}`); else warn.push(`提供時間区分に${n}分の選択肢がありません。画面で選んでください`);
    } else warn.push('提供時間区分の欄が出ていません。画面で確かめてください');
    await settle(sign, 900);

    // 提供時間が出ていなければ、訪問時刻を一度消して入れ直す（手でしていた直し方と同じ）
    const fixService = async () => {
      for (let n = 0; n < 2 && !serviceOk(d); n++) {
        for (const k of T) { type(visit(k), ''); await sleep(120); type(visit(k), d[k].padStart(2, '0')); await sleep(120); }
        await settle(sign, 1000);
      }
    };
    await fixService();

    ui.status(`${name}さん：バイタルと症状を入れています`);
    const hasVital = d['temp-integer'] || Object.keys(VITAL).some((k) => d[k]);
    if (hasVital && !(await openPanel('本日の状態'))) warn.push('バイタルの欄が見つかりません');
    else if (hasVital) {
      await until(() => box('first-vital-pulse'), 'バイタルの欄');
      if (d['temp-integer']) {
        const a = await choose(box('first-vital-temp-integer'), (t) => t === d['temp-integer']);
        const b = await choose(box('first-vital-temp-decimal'), (t) => t === (d['temp-decimal'] || '0'));
        if (!a || !b) warn.push('体温を選べませんでした');
      }
      for (const k of Object.keys(VITAL)) if (d[k]) { const e = box(`first-vital-${k}`); if (e) type(e, d[k]); else warn.push(`${VITAL[k]}の欄が見つかりません`); }
    }

    await openPanel('症状報告');
    if (d['condition-status']) {
      const got = await choose(await until(() => box('condition-condition-div'), '症状の欄'), (t) => t.includes(d['condition-status']));
      if (!got) warn.push('症状の選択肢に、JSONと同じ文がありません。画面で選んでください');
    }
    if (d['condition-comment']) type(await until(() => box('condition-condition'), '症状報告の本文欄'), d['condition-comment']);

    ui.status(`${name}さん：看護内容にチェックを入れています`);
    const want = [...new Set((d.check || '').split(/[,，、]/).map(clean).filter(Boolean))];
    let ticked = [];
    if (want.length) {
      const root = await openPanel('看護内容');
      if (!root) throw new Stop('「看護内容」が見つからず、止まりました。');
      const groups = [];
      for (const g of ['iBow基本', 'リハビリ']) { const p = await openPanel(g, root); if (p) groups.push(p); }
      await sleep(500);
      const labels = groups.flatMap((g) => all('label', g)).filter((l) => !clean(l.textContent).startsWith('上から'));
      // 同じ名前があればそれ1つ。「療養生活の指導（…）」のように分かれている項目は全部
      const find = (w) => { const one = labels.find((l) => clean(l.textContent) === w); return one ? [one] : labels.filter((l) => clean(l.textContent).startsWith(`${w}（`)); };
      const free = [];
      for (const w of want) {
        const ls = find(w);
        if (!ls.length) { free.push(w); continue; }
        for (const l of ls) {
        const c = l.closest('.v-input').querySelector('input[type=checkbox]');
        if (c.getAttribute('aria-checked') !== 'true') { c.click(); await sleep(130); }
        if (c.getAttribute('aria-checked') === 'true') ticked.push(clean(l.textContent)); else warn.push(`「${clean(l.textContent)}」にチェックが入りません（上限は20個です）`);
        }
      }
      if (free.length) {
        const e = box('condition-value');
        if (!e) warn.push(`自由記載欄がなく、入れられません：${free.join('、')}`);
        else {
          const v = [...e.value.split('、').map(clean).filter(Boolean), ...free];
          const s = [...new Set(v)].join('、');
          type(e, s);
          done.push(`自由記載：${free.join('、')}`);
          if (s.length > 144) warn.push(`看護内容の自由記載が${s.length}文字です（上限144文字）`);
        }
      }
      done.push(`チェック：${ticked.length}個`);
    }

    // GAF：前回の点数が出ていれば残し、空なら40
    if (await openPanel('GAF')) {
      const e = box('gaf-local-gaf-score') || all('.v-input').filter((x) => labelOf(x).includes('GAF評価点')).map((x) => x.querySelector('input'))[0];
      if (!e) warn.push('GAFの点数欄が見つかりません');
      else if (/^\d{1,3}$/.test(e.value.trim()) && +e.value >= 1 && +e.value <= 100) done.push(`GAF：前回の${e.value.trim()}のまま`);
      else { type(e, '40'); done.push('GAF：空欄だったので40を入力'); }
    }

    // 観察項目：「前回評価を参照」をオン（すでにオンなら触らない）
    if (await openPanel('観察項目')) {
      const l = all('label').find((x) => clean(x.textContent).includes('前回評価を参照'));
      const s = document.querySelector('[id="observations-inner-copy-recent-evaluation-adl"]') || (l && l.closest('.app-switch, .v-input'));
      const c = s && (s.matches('input') ? s : s.querySelector('input[type=checkbox]'));
      if (!c) warn.push('観察項目に「前回評価を参照」がありません。手で入れてください');
      else {
        if (c.getAttribute('aria-checked') !== 'true' && !(c.getAttribute('aria-checked') == null && c.checked)) c.click();
        await sleep(500); await settle(sign, 900);
        done.push('観察項目：前回評価を参照');
      }
    }
    await settle(sign, 900);
    await fixService();

    // 最後に画面を読み直して見比べる
    const check = () => {
      const bad = [];
      const same = (id, v, label) => { const e = box(id); if (!e || e.value.replace(/\r/g, '') !== v) bad.push(`${label}がJSONと違います`); };
      if (!dateOk(box('basic-info-visit-start-datetime') || { value: '' }, date)) bad.push('訪問日が違います');
      if (T.some((k) => !visit(k) || visit(k).value === '' || +visit(k).value !== +d[k])) bad.push('訪問時刻が違います');
      if (!serviceOk(d)) bad.push('提供時間が出ていないか、訪問時刻と違います。このまま保存しないでください');
      for (const k of Object.keys(VITAL)) if (d[k]) { const e = box(`first-vital-${k}`); if (!e || +e.value !== +d[k]) bad.push(`${VITAL[k]}がJSONと違います`); }
      if (d['temp-integer'] && box('first-vital-temp-integer') && (shown(box('first-vital-temp-integer')) !== d['temp-integer'] || shown(box('first-vital-temp-decimal')) !== (d['temp-decimal'] || '0'))) bad.push('体温がJSONと違います');
      if (d['condition-status'] && box('condition-condition-div') && !shown(box('condition-condition-div')).includes(d['condition-status'])) bad.push('症状の選択がJSONと違います');
      if (d['condition-comment']) same('condition-condition', d['condition-comment'], '症状報告の本文');
      all('.error--text .v-messages__message').forEach((e) => { const t = clean(e.textContent); if (t) bad.push(`iBowの表示：${t}`); });
      return [...new Set(bad)];
    };
    const v = [];
    if (d['temp-integer']) v.push(`体温${d['temp-integer']}.${d['temp-decimal'] || '0'}`);
    if (d.pulse) v.push(`脈拍${d.pulse}`); if (d.spo2) v.push(`SpO2 ${d.spo2}`); if (d.weight) v.push(`体重${d.weight}`);
    for (const [s, j] of [['right', '右'], ['left', '左']]) if (d[`bp-high-${s}`]) v.push(`血圧${j} ${d[`bp-high-${s}`]}/${d[`bp-low-${s}`]}`);
    if (v.length) done.unshift(`バイタル：${v.join('、')}`);
    done.unshift(`訪問：${date[0]}年${date[1]}月${date[2]}日 ${time}（${d.minutes}分）`);
    (header('基本情報') || document.body).scrollIntoView({ block: 'center' });
    ui.result(name, done, warn, check);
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
    const list = (arr, cls) => { const u = el('ul', '', cls); arr.forEach((t) => u.append(el('li', t))); return u; };
    const btn = (text, fn, cls) => { const b = el('button', text, cls); b.onclick = fn; return b; };
    const close = () => { aborted = true; host.remove(); delete window.__ibowKiroku; };
    const paint = (title, ...nodes) => { h1.textContent = title; body.replaceChildren(...nodes.filter(Boolean)); };
    const stop = () => btn('中止', () => { aborted = true; });
    return {
      show: () => { host.style.outline = '4px solid #f5a623'; setTimeout(() => { host.style.outline = ''; }, 900); },
      status: (t) => paint('看護記録の自動入力', el('p', t), el('p', '終わるまで、画面に触らずにお待ちください。', 'small'), stop()),
      pick: (q, options) => new Promise((res) => {
        const timer = setInterval(() => { if (aborted) { clearInterval(timer); res(-1); } }, 200);
        paint('確認してください', el('p', q), ...options.map((o, i) => btn(o, () => { clearInterval(timer); res(i); }, i ? '' : 'main')), stop());
      }),
      start: () => new Promise((res) => {
        const l = el('label', 'JSONを貼り付けてください'); const t = el('textarea'); t.rows = 6; l.append(t);
        const err = el('p', '', 'bad');
        paint('看護記録の自動入力', l, err, btn('次へ', () => { try { const d = parse(t.value); res(d); } catch (e) { err.textContent = e.message; } }, 'main'), btn('閉じる', close), el('p', `保存は自動では押しません。　v${VERSION}`, 'small'));
        setTimeout(() => t.focus(), 50);
      }),
      when: (d) => new Promise((res) => {
        const g = guessMonth(d.day), sel = el('select');
        for (const k of [-1, 0, 1]) { const x = new Date(g[0], g[1] - 1 + k, 1); const o = el('option', `${x.getFullYear()}年${x.getMonth() + 1}月${+d.day}日`); o.value = `${x.getFullYear()}-${x.getMonth() + 1}`; o.selected = k === 0; sel.append(o); }
        const l = el('label', '訪問日'); l.append(sel);
        paint('この内容で始めます', el('p', `ID ${d.id}　${d['start-hh']}:${d['start-mm'].padStart(2, '0')}〜${d['end-hh']}:${d['end-mm'].padStart(2, '0')}（${d.minutes}分）`), l,
          btn('始める', () => res(sel.value.split('-').map(Number)), 'main'), btn('戻る', () => res(null)), btn('閉じる', close));
      }),
      result: function result(name, done, warn, check) {
        const bad = check();
        paint(`${name}さん：${bad.length || warn.length ? '確認が必要です' : '入力できました'}`,
          bad.length && list(bad, 'bad'), warn.length && list(warn, 'note'), list(done),
          el('p', '画面を確かめて、iBowの「保存する」を押してください。', 'small'),
          btn('もう一度確認', () => result(name, done, warn, check), bad.length ? 'main' : ''), btn('閉じる', close));
      },
      fail: (msg) => paint('止まりました', el('p', msg, 'bad'), btn('閉じる', close, 'main')),
    };
  })();
  window.__ibowKiroku = ui;

  (async () => {
    try {
      if (isEdit()) throw new Stop('記録や書類の作成画面が開いています。閉じてから始めてください。');
      let d, ym = null;
      while (!ym) { d = await ui.start(); ym = await ui.when(d); }
      await run(d, ym);
    } catch (e) {
      if (!(e instanceof Stop)) console.error('[ibow-kiroku]', e.message);
      ui.fail(e instanceof Stop ? e.message : `想定外のエラーです：${e.message}`);
    }
  })();
})();
