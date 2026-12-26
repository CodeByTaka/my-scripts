// iBow 書類の土台づくり（1人用・確認版）
// 開いている利用者の「月次報告書」1つと「看護計画書」2つを入力し、保存の前で必ず止まります。
// 「提出する」「削除する」「AI自動作成」は押しません。
// 免責事項：非公式ツールです。iBowの開発元とは関係ありません。自己責任で使用してください。
// ※このファイルは公開されます。利用者名・職員名は書かないでください（初回にブラウザへ登録します）。
(() => {
  'use strict';
  const VERSION = '1.5';
  const STORE = 'ibowShorui.settings';
  if (window.__ibowShorui) { window.__ibowShorui.show(); return; }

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

  const isEdit = () => /\/(report|plan)\/edit\//.test(location.pathname);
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

  // ---------- 入力欄 ----------
  const labelOf = (e) => clean((e.querySelector('label') || {}).textContent).replace(/^\*/, '').trim();
  const fields = (name) => all('.v-input').filter((e) => labelOf(e) === name);
  const field = (name) => {
    const f = fields(name);
    if (f.length !== 1) throw new Stop(`「${name}」の欄が${f.length ? '複数あり' : '見つからず'}、止まりました。`);
    return f[0];
  };
  const inputValue = (e) => ((e.querySelector('input:not([type=hidden])') || {}).value || '').trim();
  const selected = (name) => {
    const t = clean((field(name).querySelector('.v-select__selections') || {}).textContent);
    return t === '未選択' ? '' : t;
  };
  const formSign = () => all('.v-input').map((e) =>
    labelOf(e) + inputValue(e) + tight((e.querySelector('.v-select__selections') || {}).textContent)).join('|');
  const menus = () => all('.v-menu__content.menuable__content__active');

  async function openMenu(target) {
    // 利用者検索の候補などが開いたままのことがあるので、新しく開いたものだけを相手にする
    const before = new Set(menus());
    target.scrollIntoView({ block: 'center' });
    await sleep(150);
    target.click();
    const m = await until(() => menus().find((x) => !before.has(x)), '選択肢が開くこと', 8000);
    await sleep(350);
    return m;
  }
  const items = (m) => [...m.querySelectorAll('.v-list-item')].map((e) => ({ e, text: clean(e.textContent) }));

  async function readStaff(name) {
    const m = await openMenu(field(name).querySelector('.v-input__slot'));
    const list = items(m).map((x) => x.text).filter((t) => t && t !== '未選択');
    const cur = items(m).find((x) => x.text === (selected(name) || '未選択'));
    if (cur) cur.e.click();
    await until(() => !menus().includes(m), '選択肢が閉じること', 8000);
    return list.map((full) => {
      const p = full.split('/');
      return { full, sei: p[0].trim().split(' ')[0], job: p[p.length - 1].trim() };
    });
  }
  async function choose(name, full) {
    if (selected(name) === full) return;
    const m = await openMenu(field(name).querySelector('.v-input__slot'));
    const hit = items(m).filter((x) => x.text === (full || '未選択'));
    if (hit.length !== 1) throw new Stop(`「${name}」で選ぶ職員を1人に決められず、止まりました。`);
    hit[0].e.click();
    await until(() => selected(name) === full, `「${name}」が選ばれること`, 8000);
    await until(() => !menus().includes(m), '選択肢が閉じること', 8000);
    await settle(formSign, 500);
  }

  const ymd = (s) => { const m = (s || '').match(/(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?/); return m ? m.slice(1).filter(Boolean).map(Number).join('-') : ''; };
  const key = (d) => d.join('-');
  const jp = (d) => `${d[0]}年${d[1]}月${d[2] ? `${d[2]}日` : ''}`;

  // カレンダーで選ぶ。d は [年, 月] または [年, 月, 日]
  async function pick(el, name, d) {
    if (ymd(inputValue(el)) === key(d)) return;
    const m = await openMenu(el.querySelector('input:not([type=hidden])'));
    for (let i = 0; ; i++) {
      if (i > 60) throw new Stop(`「${name}」のカレンダーを目的の月まで動かせず、止まりました。`);
      const heads = [...m.querySelectorAll('.v-date-picker-header__value')];
      const h = tight((heads[heads.length - 1] || {}).textContent).match(/(\d{4})\)?年?(?:(\d{1,2})月)?/);
      if (!h) throw new Stop(`「${name}」のカレンダーを読み取れず、止まりました。`);
      const diff = d[2] ? (d[0] - h[1]) * 12 + d[1] - Number(h[2] || NaN) : d[0] - h[1];
      if (Number.isNaN(diff)) throw new Stop(`「${name}」のカレンダーの月を読み取れず、止まりました。`);
      if (!diff) break;
      const nav = m.querySelectorAll('.v-date-picker-header > button');
      nav[diff > 0 ? nav.length - 1 : 0].click();
      await sleep(550);
      alive();
    }
    const want = d[2] ? `${d[2]}日` : `${d[1]}月`;
    const b = [...m.querySelectorAll('.v-date-picker-table button')].find((x) => tight(x.textContent) === want || tight(x.textContent) === String(d[2] || d[1]));
    if (!b || b.disabled) throw new Stop(`「${name}」で${want}を選べず、止まりました。`);
    b.click();
    await until(() => ymd(inputValue(el)) === key(d), `「${name}」に${jp(d)}が入ること`, 8000);
    await until(() => !menus().includes(m), 'カレンダーが閉じること', 8000);
    await settle(formSign, 700);
  }

  // ---------- 画面の移動 ----------
  const KINDS = {
    report: { title: '月次報告書', path: '/report-group/report', month: '報告月', authors: ['作成者1', '作成者2'] },
    plan: { title: '看護計画書', path: '/report-group/plan', month: '計画月', authors: ['作成者①', '作成者②'] },
  };
  const listSign = () => all('table').filter((t) => t.querySelector('th')).map((t) => tight(t.textContent)).join('|');

  async function goList(kind) {
    const k = KINDS[kind];
    if (!/\/report-group\//.test(location.pathname)) {
      (await until(() => byText('[role=tab]', '書類'), '「書類」タブ')).click();
      await until(() => /\/report-group\//.test(location.pathname), '書類の画面');
    }
    if (!location.pathname.endsWith(k.path)) {
      (await until(() => byText('.sidebar-item', k.title), `「${k.title}」のメニュー`)).click();
      await until(() => location.pathname.endsWith(k.path), `「${k.title}」の一覧`);
    }
    await until(() => listTable(k), `「${k.title}」の一覧表`);
  }
  const headers = (t) => [...t.querySelectorAll('th')].map((x) => tight(x.textContent));
  const listTable = (k) => all('table').find((t) => headers(t).some((h) => h.startsWith(k.month)));
  // 「令和8年12月」「2026年12月」のどちらも読む
  const monthOf = (s) => {
    const t = tight(s);
    let m = t.match(/令和(元|\d{1,2})年(\d{1,2})月/);
    if (m) return `${2018 + (m[1] === '元' ? 1 : Number(m[1]))}-${Number(m[2])}`;
    m = t.match(/(\d{4})年(\d{1,2})月/);
    return m ? `${m[1]}-${Number(m[2])}` : '';
  };
  // 一覧の記載日。読めない文字が入っていたら止まる
  const dayOf = (s) => {
    const t = tight(s);
    if (!t || t === '-') return '';
    const d = t.match(/月(\d{1,2})日/);
    if (!d || !monthOf(t)) throw new Stop('一覧の「記載日」を読み取れない行があり、止まりました。');
    return `${monthOf(t)}-${Number(d[1])}`;
  };
  // 一覧が2ページ以上あるか（「1/2」のような表示）
  const manyPages = () => all('button,span,div').some((e) => {
    if (e.closest('table') || !listTable(KINDS.report) && !listTable(KINDS.plan)) return false;
    const m = tight(e.textContent).match(/^(\d+)\/(\d+)$/); return !!m && Number(m[2]) > 1;
  }) || all('.v-pagination').some((e) => e.querySelectorAll('.v-pagination__item').length > 1);
  async function findRows(kind, tab, month) {
    const k = KINDS[kind];
    const t = await until(() => byText('.v-tab', tab), `「${tab}」のタブ`);
    t.click();
    await until(() => byText('.v-tab', tab).className.includes('tab-active') || byText('.v-tab', tab).className.includes('tab--active'), `「${tab}」の表示`);
    await settle(listSign, 1500);
    const table = listTable(k);
    const col = headers(table).findIndex((h) => h.startsWith(k.month));
    const rows = [...table.querySelectorAll('tbody tr')].filter((r) => r.children.length > col && r.children.length > 1);
    if (rows.some((r) => !monthOf(r.children[col].textContent))) throw new Stop(`一覧の「${k.month}」を読み取れない行があり、止まりました。`);
    const dc = headers(table).findIndex((h) => h.startsWith('記載日'));
    if (kind === 'plan' && dc < 0) throw new Stop('一覧に「記載日」の列が見つからず、止まりました。');
    const hit = rows.filter((r) => monthOf(r.children[col].textContent) === key(month));
    return hit.map((row) => ({ row, date: kind === 'plan' ? dayOf(row.children[dc].textContent) : '' }));
  }

  async function openPanels() {
    for (const title of ['報告月', '担当者', '作成者', '記載日']) {
      const h = byText('.v-expansion-panel-header', title);
      if (!h) throw new Stop(`「${title}」の見出しが見つからず、止まりました。`);
      if (!h.closest('.v-expansion-panel').classList.contains('v-expansion-panel--active')) { h.click(); await sleep(400); }
    }
  }
  async function waitForm(kind) {
    await until(() => isEdit(), '作成画面', 40000);
    if (kind === 'report') {
      await until(() => byText('.v-expansion-panel-header', '記載日'), '作成画面の表示', 40000);
      await settle(() => all('.v-expansion-panel-header').length + formSign(), 1200);
      await openPanels();
    }
    await until(() => fields(KINDS[kind].month).length === 1 && fields('記載日').length === 1 && fields('担当者1').length === 1, '入力欄の表示', 40000);
    await settle(formSign, 1500);
  }

  // 自分で開いた作成画面を、保存せずに閉じる
  async function discard(kind) {
    const b = byText('button', 'キャンセル');
    if (!b) throw new Stop('「キャンセル」ボタンが見つからず、止まりました。');
    ui.status('保存せずに閉じています');
    b.click();
    let quiet = 0; // 2つ目の確認が遅れて出ることがあるので、少しの間出ないことまで確かめる
    await until(() => {
      const d = dialogs().find((x) => /キャンセルします。よろしいですか|変更した内容が破棄されます。よろしいですか/.test(tight(x.textContent)));
      if (d) { const ok = byText('button', 'OK', d); if (ok && !ok.dataset.pressed) { ok.dataset.pressed = '1'; ok.click(); setTimeout(() => { delete ok.dataset.pressed; }, 1200); } quiet = 0; return false; }
      if (isEdit() || dialogs().length) { quiet = 0; return false; }
      quiet = quiet || Date.now();
      return Date.now() - quiet > 1800;
    }, '一覧に戻ること', 40000);
    await until(() => listTable(KINDS[kind]), '一覧表');
  }

  // ---------- 担当者・作成者の決めごと ----------
  const isNurse = (s) => /^(看護師|保健師|専門看護師)$/.test(s.job);
  const isRehab = (s) => /^(PT|OT|ST|理学療法士|作業療法士|言語聴覚士)$/.test(s.job);
  const oneBySei = (staff, sei, what) => {
    const hit = staff.filter((s) => s.sei === sei);
    if (hit.length !== 1) throw new Stop(`${what}「${sei}」が職員の選択肢に${hit.length ? '複数いる' : 'いない'}ため、止まりました。`);
    return hit[0];
  };
  // 画面上部の担当者（苗字だけ）を読む
  function headerStaff(staff) {
    const row = document.querySelector('#receipt') && document.querySelector('#receipt').parentElement;
    if (!row) return [];
    const names = new Set(staff.map((s) => s.sei));
    let best = [];
    for (const e of all('*', row)) {
      const w = (e.innerText || '').split(/[\s\u3000]+/).filter(Boolean);
      if (w.length && w.every((x) => names.has(x)) && w.length > best.length) best = w;
    }
    return [...new Set(best)];
  }
  function decide(staff, cfg) {
    const me = oneBySei(staff, cfg.me, 'あなた');
    const manager = oneBySei(staff, cfg.manager, '管理者');
    const sei = headerStaff(staff);
    if (!sei.length) throw new Stop('画面上部の担当者を読み取れず、止まりました。');
    if (!sei.includes(cfg.me)) throw new Stop('画面上部の担当者にあなたがいないため、止まりました。');
    const team = sei.map((x) => oneBySei(staff, x, '担当者'));
    if (team.length === 1) team.push(manager);
    if (team.length > 4) throw new Stop('担当者が5人以上いるため、止まりました。');
    const others = team.filter((s) => s !== me);
    const nurses = others.filter(isNurse);
    // 相手の作成者：看護師が1人ならその人、いなければ管理者、2人以上なら画面で選んでもらう
    const partner = nurses.length === 1 ? nurses[0] : nurses.length === 0 ? manager : null;
    return { me, manager, team, partner, otherRehab: others.filter(isRehab) };
  }

  // ---------- 1つの書類 ----------
  async function doOne(job, cfg, log) {
    const { kind, month, date } = job;
    const k = KINDS[kind];
    ui.status(`${job.name}：一覧を確認しています`);
    await goList(kind);
    const notes = [];
    // 計画書は同じ計画月に「1日付（月の途中の依頼なら依頼日付）」と「末日付」があるので、記載日も合わせて見分ける
    const mine = (x) => kind === 'report' || x.date === key(date);
    const pair = (x) => kind === 'plan' && !mine(x) && x.date.startsWith(`${key(month)}-`); // 同じ月の、もう片方の計画書
    const midMonth = (x) => job.topics && pair(x) && x.date !== key(job.other);
    const done = await findRows(kind, '提出済み', month);
    if (done.some(mine)) return log(job.name, '提出済みのため、何もしていません');
    if (done.some(midMonth)) return log(job.name, '月の途中の日付の計画書が提出済みのため、何もしていません');
    const odd = done.filter((x) => !pair(x));
    if (odd.length) notes.push(`提出済みに、同じ計画月で記載日が違う計画書があります（${odd.map((x) => x.date.replace(/-/g, '/') || '記載日なし').join('、')}）。重複しないか確かめてください`);
    if (manyPages()) notes.push('提出済みの一覧が2ページ以上あります。見たのは1ページ目だけです');
    const draft = await findRows(kind, '未提出', month);
    if (!draft.some(mine) && draft.some(midMonth)) return log(job.name, '月の途中の日付の計画書が作成済みのため、何もしていません');
    const open = draft.filter((x) => !pair(x));
    let rows = open.filter(mine);
    if (!rows.length && open.length) {
      rows = open;
      notes.push('記載日が予定と違う、作成済みの計画書を開いています。直してよい書類か確かめてください');
    }
    if (rows.length > 1) return log(job.name, `要確認：当てはまる未提出の書類が${rows.length}つあります`);
    const isNew = rows.length === 0;
    const opener = isNew ? byText('button', '新しく作成する') : byText('button', '編集', rows[0].row) || byText('a', '編集', rows[0].row);
    if (!opener) throw new Stop(`「${isNew ? '新しく作成する' : '編集'}」ボタンが見つからず、止まりました。`);
    ui.status(`${job.name}：${isNew ? '新しく作っています' : '作成済みの書類を点検しています'}`);
    opener.click();
    await waitForm(kind);

    const staff = await readStaff('担当者1');
    const plan = decide(staff, cfg);
    const changes = [];
    const note = (label, from, to) => { if (from !== to) changes.push(`${label}：${from || '空欄'} → ${to || '空欄'}`); };
    const person = (full) => (full ? full.split('/')[0] : '');

    // 1) 対象月
    const mf = field(k.month);
    if (isNew) { note(k.month, inputValue(mf), jp(month)); await pick(mf, k.month, month); }
    else if (ymd(inputValue(mf)) !== key(month)) throw new Stop(`開いた書類の${k.month}が一覧と違うため、止まりました。`);

    // 2) 記載日（入れると欄が増えるので、作成者より先に入れて落ち着くまで待つ）
    const df = field('記載日');
    if (ymd(inputValue(df)) !== key(date)) { note('記載日', inputValue(df), jp(date)); await pick(df, '記載日', date); }
    await settle(formSign, 1200);

    // 3) 担当者（画面上部の全員）
    const slots = ['担当者1', '担当者2', '担当者3', '担当者4'];
    {
      const before = slots.map(selected);
      const want = plan.team.map((s) => s.full);
      let after = before.slice();
      if (isNew) {
        const same = before.filter(Boolean).length === want.length && want.every((x) => before.includes(x));
        if (!same) after = slots.map((_, i) => want[i] || '');
      } else {
        for (const x of want.filter((y) => !before.includes(y))) {
          const i = after.indexOf('');
          if (i < 0) notes.push(`担当者の欄に空きがなく、${person(x)}を追加できません`);
          else after[i] = x;
        }
        // 前回の担当者が残っている可能性は、消さずに知らせる
        const extra = before.filter((x) => x && !want.includes(x));
        if (extra.length) notes.push(`上部の担当者にいない人が入っています：${extra.map(person).join('、')}`);
      }
      for (let i = 0; i < 4; i++) { note(slots[i], person(before[i]), person(after[i])); await choose(slots[i], after[i]); }
    }

    // 4) 課題の年月日（翌月の計画書だけ・何個でも）
    if (job.topics) {
      const n = fields('対象年月日').length;
      let changed = 0;
      for (let i = 0; i < n; i++) {
        const f = fields('対象年月日')[i];
        if (ymd(inputValue(f)) !== key(date)) { await pick(f, '対象年月日', date); changed++; }
      }
      if (changed) changes.push(`療養上の課題の年月日：${n}個中${changed}個を${jp(date)}に変更`);
      if (!n) notes.push('「療養上の課題・支援内容・評価」が1つもありません');
    }

    // 5) 作成者
    const [a1, a2] = k.authors;
    const old = [selected(a1), selected(a2)];
    const who = (full) => staff.find((s) => s.full === full);
    const hasNurse = (list) => list.some((x) => who(x) && isNurse(who(x)));
    const team = plan.team.map((s) => s.full);
    let authors = old.slice(), manual = '';
    if (isNew || (!old[0] && !old[1])) {
      if (plan.partner) authors = [plan.me.full, plan.partner.full];
      else { authors = [plan.me.full, '']; manual = '担当の看護師が2人以上います。もう1人の作成者を画面で選んでください'; }
      if (isNew && plan.otherRehab.length) notes.push(`${plan.otherRehab.map((s) => s.sei).join('、')}さんも担当です。任せる場合は「保存せず次へ」を押してください`);
    } else if (old.includes(plan.me.full)) {
      if (!hasNurse(old)) manual = '作成者に看護師がいません。画面で選んでください';
    } else if (old[0] && !old[1]) {
      if (hasNurse(old)) authors = [old[0], plan.me.full];
      else manual = '作成者が看護師以外の1人だけです。もう1人を画面で選んでください';
    } else if (!(old[0] && old[1] && hasNurse(old) && old.some((x) => who(x) && isRehab(who(x))) && old.every((x) => team.includes(x)))) {
      manual = '作成者にあなたがいません。このままでよいか、画面で確認してください';
    } // 看護師1・リハ職1が担当者から選ばれていれば、あなたがいなくてもそのまま
    if (authors[0] !== old[0] && authors[0] === old[1]) await choose(a2, ''); // 一時的な重複を避ける
    note('作成者（上）', person(old[0]), person(authors[0])); await choose(a1, authors[0]);
    note('作成者（下）', person(old[1]), person(authors[1])); await choose(a2, authors[1]);
    await settle(formSign, 900);

    if (!isNew && !changes.length && !manual && !notes.length) {
      await discard(kind);
      return log(job.name, '作成済み・直すところなし');
    }

    // 保存前の点検（画面を読み直す）
    const check = () => {
      const bad = [];
      const safe = (fn) => { try { fn(); } catch (e) { bad.push(e.message); } };
      safe(() => { if (ymd(inputValue(field(k.month))) !== key(month)) bad.push(`${k.month}が${jp(month)}ではありません`); });
      safe(() => { if (ymd(inputValue(field('記載日'))) !== key(date)) bad.push(`記載日が${jp(date)}ではありません`); });
      safe(() => {
        const now = [selected(a1), selected(a2)];
        if (manual) { if (!now[0] || !now[1]) bad.push('作成者が2人そろっていません'); else if (!hasNurse(now)) bad.push('作成者に看護師がいません'); }
        else if (now[0] !== authors[0] || now[1] !== authors[1]) bad.push('作成者が予定と違います');
        if (now[0] && now[0] === now[1]) bad.push('作成者が重複しています');
      });
      safe(() => { const now = slots.map(selected); const lack = team.filter((x) => !now.includes(x)); if (lack.length) bad.push(`担当者に${lack.map(person).join('、')}がいません`); });
      if (job.topics && fields('対象年月日').some((f) => ymd(inputValue(f)) !== key(date))) bad.push(`課題の年月日に${jp(date)}以外があります`);
      all('.error--text .v-messages__message').forEach((e) => { const t = clean(e.textContent); if (t) bad.push(`iBowの表示：${t}`); });
      return [...new Set(bad)];
    };

    for (;;) {
      const bad = check();
      const act = await ui.ask({
        title: `${job.name}：${isNew ? '新規' : '作成済みを修正'}`,
        changes, notes: manual ? [manual, ...notes] : notes, bad, trial: job.trial,
      });
      alive(); samePatient();
      if (!isEdit()) throw new Stop('作成画面が閉じられていたため、止まりました。');
      if (act === 'skip') { await discard(kind); return log(job.name, job.trial ? 'お試しで入力し、保存せずに閉じました' : '保存せずに閉じました'); }
      if (job.trial || act === 'recheck' || check().length) continue; // お試しでは保存に進まない
      const save = byText('button', '保存する');
      if (!save || save.disabled) throw new Stop('「保存する」を押せないため、止まりました。');
      ui.status(`${job.name}：保存しています。iBowに確認が出たら、内容を見て答えてください`);
      save.click(); // 押すのは1回だけ。反応がなくても押し直さない
      const end = Date.now() + 120000;
      let failed = false;
      while (isEdit() || dialogs().length) {
        alive(); samePatient();
        if (Date.now() > end) throw new Stop('保存できたか確認できません。もう一度実行する前に、一覧を見てください。');
        if (!dialogs().length && !loading() && Date.now() > end - 112000 && check().length) { failed = true; break; }
        await sleep(200);
      }
      if (failed) continue;
      await goList(kind);
      const found = (await findRows(kind, '未提出', month)).filter(mine);
      if (found.length !== 1) throw new Stop(`保存後の一覧に${jp(month)}の書類が${found.length}つあります。一覧を確認してください。`);
      return log(job.name, isNew ? '新しく作って保存しました' : '直して保存しました');
    }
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
      button.main{background:#00838a;color:#fff} button:focus-visible,input:focus-visible{outline:3px solid #f5a623;outline-offset:1px}
      label{display:block;margin:8px 0} input,select{font:inherit;width:100%;box-sizing:border-box;padding:6px;border:1px solid #889;border-radius:6px;background:#fff;color:#223}
      .bad{color:#b00020;font-weight:700} .note{background:#fff6dd;padding:6px 8px;border-radius:6px} .small{font-size:12px;color:#556}
    </style><div class="box"><h1></h1><div id="b"></div></div>`;
    document.body.appendChild(host);
    const h1 = root.querySelector('h1'), body = root.querySelector('#b');
    const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
    const list = (arr, cls) => { const u = el('ul', '', cls); arr.forEach((t) => u.append(el('li', t))); return u; };
    const btn = (text, fn, cls) => { const b = el('button', text, cls); b.onclick = fn; return b; };
    const close = () => { aborted = true; host.remove(); delete window.__ibowShorui; };
    const paint = (title, ...nodes) => { h1.textContent = title; body.replaceChildren(...nodes.filter(Boolean)); };
    const api = {
      show: () => { host.style.outline = '4px solid #f5a623'; setTimeout(() => { host.style.outline = ''; }, 900); },
      status: (t) => paint('書類の土台づくり', el('p', t), el('p', '終わるまで、画面に触らずにお待ちください。', 'small'), btn('中止', () => { aborted = true; })),
      ask: (o) => new Promise((res) => {
        const timer = setInterval(() => { if (aborted) { clearInterval(timer); res('abort'); } }, 200);
        const go = (v) => () => { clearInterval(timer); res(v); };
        paint(o.title,
          el('p', o.changes.length ? '入力した内容' : '変えたところはありません'), o.changes.length && list(o.changes),
          o.notes.length && list(o.notes, 'note'),
          o.bad.length && el('p', '画面で直してから「もう一度確認」を押してください', 'bad'), o.bad.length && list(o.bad, 'bad'),
          el('p', '本文は自動では変えていません。画面を見て確かめてください。', 'small'),
          o.trial && el('p', 'お試しなので保存できません。確かめたら「保存せず次へ」を押してください。', 'note'),
          !o.bad.length && !o.trial && btn('保存して次へ', go('save'), 'main'),
          o.bad.length && btn('もう一度確認', go('recheck'), 'main'),
          btn('保存せず次へ', go('skip')), btn('中止', () => { aborted = true; }));
      }),
      settings: (cur) => new Promise((res) => {
        const mk = (t, v, hint) => { const l = el('label', t); const i = el('input'); i.value = v || ''; i.placeholder = hint; l.append(i); return [l, i]; };
        const [l1, me] = mk('あなたの苗字', cur.me, '例：山田');
        const [l2, mg] = mk('管理者の苗字', cur.manager, '例：佐藤');
        const [l3, ex] = mk('対象外の利用者名（読点で区切る）', (cur.exclude || []).join('、'), 'ダミーの利用者など');
        const err = el('p', '', 'bad');
        paint('最初の設定', el('p', 'このブラウザにだけ保存されます。', 'small'), l1, l2, l3, err,
          btn('保存', () => {
            const v = { me: tight(me.value), manager: tight(mg.value), exclude: ex.value.split(/[、,，]/).map(tight).filter(Boolean) };
            if (!v.me || !v.manager) { err.textContent = '苗字を2つとも入れてください'; return; }
            localStorage.setItem(STORE, JSON.stringify(v)); res(v);
          }, 'main'), btn('閉じる', close));
      }),
      start: (cfg) => new Promise((res) => {
        const now = new Date();
        const sel = el('select');
        for (const d of [-1, 0, 1]) {
          const x = new Date(now.getFullYear(), now.getMonth() + d, 1);
          const o = el('option', `${x.getFullYear()}年${x.getMonth() + 1}月${d === 1 ? '（お試し・保存しない）' : ''}`); o.value = `${x.getFullYear()}-${x.getMonth() + 1}`; o.selected = d === 0; sel.append(o);
        }
        const l = el('label', '操作月'); l.append(sel);
        paint('書類の土台づくり', el('p', '月次報告書と、操作月・翌月の看護計画書を用意します。保存の前に毎回止まります。'), l,
          btn('始める', () => res({ month: sel.value.split('-').map(Number), trial: sel.selectedIndex === 2 }), 'main'), btn('設定', () => res({ settings: true })), btn('閉じる', close),
          el('p', `あなた：${cfg.me}　管理者：${cfg.manager}　v${VERSION}`, 'small'));
      }),
      done: (title, results, msg) => paint(title, msg && el('p', msg, 'bad'), results.length && list(results), btn('閉じる', close, 'main')),
    };
    return api;
  })();
  window.__ibowShorui = ui;

  // ---------- 全体 ----------
  (async () => {
    const results = [];
    const log = (name, text) => { results.push(`${name}：${text}`); };
    try {
      let cfg = null;
      try { cfg = JSON.parse(localStorage.getItem(STORE)); } catch (e) { /* 読めなければ設定し直す */ }
      if (!cfg || !cfg.me || !cfg.manager) cfg = await ui.settings(cfg || {});
      let s;
      while ((s = await ui.start(cfg)).settings) cfg = await ui.settings(cfg);

      if (!patientId()) throw new Stop('利用者さんの画面を開いてから始めてください。');
      if (isEdit()) throw new Stop('書類の作成画面が開いています。閉じてから始めてください。');
      lockedPatient = patientId();
      const crumb = await until(() => all('.v-breadcrumbs li').map((e) => tight(e.textContent)).filter((t) => t && !/^[>\/]$/.test(t))[1], '利用者さんの氏名');
      if ((cfg.exclude || []).includes(crumb)) throw new Stop('この利用者さんは対象外に設定されています。');

      const [y, m] = s.month;
      const next = m === 12 ? [y + 1, 1] : [y, m + 1];
      const end = [y, m, new Date(y, m, 0).getDate()];
      const jobs = [
        { name: `月次報告書 ${m}月`, kind: 'report', month: [y, m], date: end },
        { name: `看護計画書 ${m}月（${m}/${end[2]}付）`, kind: 'plan', month: [y, m], date: end, other: [y, m, 1] },
        { name: `看護計画書 ${next[1]}月（${next[1]}/1付）`, kind: 'plan', month: next, date: [...next, 1], other: [...next, new Date(next[0], next[1], 0).getDate()], topics: true },
      ];
      for (const j of jobs) await doOne({ ...j, trial: s.trial }, cfg, log);
      ui.done('終わりました', results);
    } catch (e) {
      if (!(e instanceof Stop)) console.error('[ibow-shorui]', e);
      ui.done('止まりました', results, e instanceof Stop ? e.message : `想定外のエラーです：${e.message}`);
    }
  })();
})();
