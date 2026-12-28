const $ = (id) => document.getElementById(id);

let activeRoom = new URL(location.href).searchParams.get("room") || "a";
if (!["a", "b", "c"].includes(activeRoom)) activeRoom = "a";
const isGrandmaLinkRoom = activeRoom === "c";

let unlockedKeyMaterial = null;
let lastIv = "";
let currentPayload = null;
let selectedPlanIdx = 0;
let activeViewTab = "action";
let holdingFilter = "all";
let runCounter = 0;

function b64ToBytes(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtUsd(n, signed = false) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const num = Number(n);
  const abs = Math.abs(num).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (signed) return `${num >= 0 ? "+" : "-"}US$${abs}`;
  return `${num < 0 ? "-" : ""}US$${abs}`;
}

function fmtPct(n, signed = true) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const num = Number(n);
  return `${signed && num > 0 ? "+" : ""}${num.toFixed(2)}%`;
}

function syncRoomPills() {
  document.querySelectorAll("#room-selector .room-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.room === activeRoom);
  });
  const url = new URL(location.href);
  url.searchParams.set("room", activeRoom);
  history.replaceState(null, "", url);
}

function lockDesk() {
  unlockedKeyMaterial = null;
  lastIv = "";
  currentPayload = null;
  runCounter++;
  $("pass-input").value = "";
  $("pass-input").type = "password";
  $("reveal-btn").textContent = "顯示";
  $("desk-root").replaceChildren();
  $("desk").hidden = true;
  $("gate").hidden = false;
  $("lock-btn").hidden = true;
  $("gate-feedback").textContent = "";
  $("revision-status").textContent = "";
}

async function decryptBlob(encJson, keyMaterial) {
  if (encJson.v !== 2 || encJson.mode !== "password" || encJson.iterations !== 600000) {
    throw new Error("Invalid cipher spec");
  }
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: encJson.iterations, salt: b64ToBytes(encJson.salt) },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(encJson.iv) },
    key,
    b64ToBytes(encJson.data)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

async function decryptLinkBlob(encJson, base64UrlToken) {
  if (encJson.v !== 2 || encJson.mode !== "link" || !/^[A-Za-z0-9_-]{43}$/.test(base64UrlToken)) {
    throw new Error("Invalid link cipher spec");
  }
  const stdB64 = base64UrlToken.replace(/-/g, "+").replace(/_/g, "/");
  const key = await crypto.subtle.importKey("raw", b64ToBytes(stdB64), "AES-GCM", false, ["decrypt"]);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(encJson.iv) },
    key,
    b64ToBytes(encJson.data)
  );
  return { payload: JSON.parse(new TextDecoder().decode(plainBuf)), key };
}

async function unlockGrandmaByLink() {
  const gen = ++runCounter;
  $("room-selector").hidden = true;
  $("unlock-form").hidden = true;
  $("gate-intro").textContent = "正在開啟嬤嬤專屬港股＋美股報告…";
  $("gate-feedback").textContent = "";

  try {
    const token = new URLSearchParams(location.hash.slice(1)).get("k") || "";
    const resp = await fetch(`./c.enc.json`, { cache: "no-store", credentials: "omit" });
    if (!resp.ok) throw new Error("fetch");
    const enc = await resp.json();
    const { payload, key } = await decryptLinkBlob(enc, token);
    if (gen !== runCounter || payload.room !== "c") return;

    unlockedKeyMaterial = key;
    lastIv = enc.iv;
    currentPayload = payload;
    $("gate").hidden = true;
    $("desk").hidden = false;
    $("lock-btn").hidden = true;
    $("revision-status").textContent = `已更新 · ${payload.built_at_hkt.slice(5, 16).replace("T", " ")} HKT`;
    renderDesk();
  } catch {
    if (gen === runCounter) {
      $("gate-intro").textContent = "嬤嬤專屬報告";
      $("gate-feedback").textContent = "專屬連結不完整（缺少 #k=... 金鑰），請重新點擊完整連結開啟。";
    }
  }
}

async function unlock() {
  const gen = ++runCounter;
  const submitBtn = $("unlock-submit");
  submitBtn.disabled = true;
  $("gate-feedback").textContent = "解密讀取中…";

  try {
    const resp = await fetch(`./${activeRoom}.enc.json`, { cache: "no-store", credentials: "omit" });
    if (!resp.ok) throw new Error("fetch");
    const enc = await resp.json();
    const rawKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode($("pass-input").value.trim()),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    const payload = await decryptBlob(enc, rawKey);
    if (gen !== runCounter) return;
    if (payload.room !== activeRoom) throw new Error("room mismatch");

    unlockedKeyMaterial = rawKey;
    lastIv = enc.iv;
    currentPayload = payload;
    selectedPlanIdx = 0;
    activeViewTab = "action";

    $("pass-input").value = "";
    $("gate").hidden = true;
    $("desk").hidden = false;
    $("lock-btn").hidden = false;
    $("revision-status").textContent = `已解鎖 · 發布於 ${payload.built_at_hkt.slice(5, 16).replace("T", " ")} HKT`;
    renderDesk();
    window.scrollTo(0, 0);
  } catch {
    if (gen === runCounter) {
      $("gate-feedback").textContent = "密碼錯誤或未能讀取加密檔案。";
    }
  } finally {
    if (gen === runCounter) submitBtn.disabled = false;
  }
}

async function pollRevision() {
  if (!unlockedKeyMaterial || document.hidden) return;
  const gen = runCounter;
  try {
    const resp = await fetch(`./${activeRoom}.enc.json`, { cache: "no-store", credentials: "omit" });
    if (!resp.ok) return;
    const enc = await resp.json();
    if (gen !== runCounter || enc.iv === lastIv) return;
    let payload;
    if (activeRoom === "c") {
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: b64ToBytes(enc.iv) },
        unlockedKeyMaterial,
        b64ToBytes(enc.data)
      );
      payload = JSON.parse(new TextDecoder().decode(plainBuf));
    } else {
      payload = await decryptBlob(enc, unlockedKeyMaterial);
    }
    if (gen !== runCounter || payload.room !== activeRoom) return;
    lastIv = enc.iv;
    currentPayload = payload;
    $("revision-status").textContent = `已自動更新 · ${payload.built_at_hkt.slice(5, 16).replace("T", " ")} HKT`;
    renderDesk();
  } catch {}
}

function computeSizing(card, entryPrice, maxRiskUsd, minFeeSideUsd, cashAvailable) {
  const stop = Number(card.hard_stop_price);
  const target = Number(card.target_price);
  const feeRate = (card.friction_assumption?.fee_each_side_bps ?? 10) / 10000;
  const slipRate = (card.friction_assumption?.slippage_bps ?? 5) / 10000;
  const minFee = Math.max(0, Number(minFeeSideUsd) || 0);

  if (!Number.isFinite(entryPrice) || entryPrice <= stop || target <= entryPrice) return { valid: false };

  let riskQty = Math.floor(Math.max(0, maxRiskUsd - 2 * minFee) / Math.max(0.01, entryPrice - stop + slipRate * stop));
  while (riskQty > 1) {
    const bf = Math.max(minFee, riskQty * entryPrice * feeRate);
    const sf = Math.max(minFee, riskQty * stop * feeRate);
    if (riskQty * (entryPrice - stop) + bf + sf + riskQty * stop * slipRate <= maxRiskUsd * 1.02) break;
    riskQty -= 1;
  }

  let cashQty = Math.floor((cashAvailable - minFee) / entryPrice);
  while (cashQty > 0) {
    const bf = Math.max(minFee, cashQty * entryPrice * feeRate);
    if (cashQty * entryPrice + bf <= cashAvailable) break;
    cashQty -= 1;
  }
  cashQty = Math.max(0, cashQty);

  const finalQty = Math.max(0, Math.min(riskQty, cashQty));
  const evalQty = finalQty > 0 ? finalQty : 1;

  const buyFee = Math.max(minFee, evalQty * entryPrice * feeRate);
  const sellFee = Math.max(minFee, evalQty * target * feeRate);
  const stopFee = Math.max(minFee, evalQty * stop * feeRate);

  const netRew = evalQty * (target - entryPrice) - buyFee - sellFee;
  const netRsk = evalQty * (entryPrice - stop) + buyFee + stopFee + evalQty * stop * slipRate;
  const realNetR = netRsk > 0 ? netRew / netRsk : 0;

  return {
    valid: true,
    realNetR,
    finalQty,
    riskQty,
    cashLimited: riskQty > cashQty,
    requiredCash: finalQty > 0 ? finalQty * entryPrice + buyFee : 0,
    maxLossUsd: finalQty > 0 ? netRsk : 0,
    plus15RPrice: entryPrice + (1.5 * netRsk) / evalQty,
    freeRollStop: entryPrice + (buyFee + sellFee) / evalQty
  };
}

function fmtHktStamp(iso) {
  if (!iso || typeof iso !== "string") return "—";
  return iso.slice(0, 16).replace("T", " ") + " HKT";
}

function renderActionView(p, plan) {
  const acc = p.account;
  const m = plan.market_regime || {};
  const qMap = p.quotes || {};
  const builtStamp = fmtHktStamp(p.built_at_hkt);
  const planStamp = fmtHktStamp(plan.published_at_hkt || p.built_at_hkt);
  const quoteStamp = fmtHktStamp(p.quotes_updated_at_hkt || p.built_at_hkt);

  const panels = [
    ["SPY 標普", qMap.SPY?.price ?? m.spy?.close, qMap.SPY?.change_pct ?? m.spy?.return_pct, m.spy?.note],
    ["QQQ 納指", qMap.QQQ?.price ?? m.qqq?.close, qMap.QQQ?.change_pct ?? m.qqq?.return_pct, m.qqq?.note],
    ["SMH 晶片", qMap.SMH?.price ?? m.smh?.close, qMap.SMH?.change_pct ?? m.smh?.return_pct, m.smh?.note],
    ["IWM 羅素", qMap.IWM?.price ?? m.iwm?.close, qMap.IWM?.change_pct ?? m.iwm?.return_pct, m.iwm?.note],
    ["VIX 恐慌", qMap["^VIX"]?.price ?? m.vix, qMap["^VIX"]?.change_pct ?? null, "隱含波幅環境"],
    ["US 10Y 債息", `${qMap["^TNX"]?.price ?? m.us10y ?? "—"}%`, null, "無風險利率"]
  ];

  const cards = plan.gamble_cards || [];
  const defaultMinFee = acc.default_min_fee_usd ?? 1.99;
  const defaultRisk = acc.default_max_risk_usd ?? 150;

  return `
    <section class="panel">
      <div class="panel-head">
        <h3>1. ${esc(acc.owner_label)} 彈藥庫 & 倉位健康度</h3>
        <span class="badge badge-cyan">快照基準：${esc(acc.as_of)}</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">帳戶淨值</div>
          <div class="kpi-val num">${esc(acc.nav_display)}</div>
          <div class="kpi-sub">${esc(acc.broker)} · ${acc.positions.length} 隻持倉</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">可用美元真現金（禁 Margin）</div>
          <div class="kpi-val num ${acc.cash_usd < 1200 ? "warn" : "pos"}">${fmtUsd(acc.cash_usd)}</div>
          <div class="kpi-sub">${esc(acc.cash_note || "")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">半導體 / 晶片比重</div>
          <div class="kpi-val num ${acc.chip_weight_pct >= 50 ? "neg" : ""}">${acc.chip_weight_pct !== null ? acc.chip_weight_pct.toFixed(1) + "%" : "—"}</div>
          <div class="kpi-sub">${acc.chip_weight_pct >= 50 ? "&gt;50% 鎖死同向純加倉" : "集中度受控"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">建議單注 Max Risk</div>
          <div class="kpi-val num">${fmtUsd(defaultRisk)}</div>
          <div class="kpi-sub">每邊最低佣預設 US$${defaultMinFee}</div>
        </div>
      </div>
      <div class="verdict-bar"><strong>資金結論：</strong>${esc(plan.bankroll?.cash_verdict || acc.verdict)}</div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>2. 大市 6 面板水溫 & 今晚大事</h3>
        <span class="badge badge-amber">${esc(m.regime_tag || "")}</span>
      </div>
      <div style="font-size:11px;color:var(--muted);margin:-4px 0 8px">報價更新：${esc(quoteStamp)}</div>
      <div class="regime-grid">
        ${panels
          .map(
            ([sym, px, ret, note]) => `
            <div class="regime-cell">
              <div class="sym">${esc(sym)}</div>
              <div class="px num">${esc(px ?? "—")} ${ret !== null && ret !== undefined ? `<span class="${ret >= 0 ? "pos" : "neg"}">${fmtPct(ret)}</span>` : ""}</div>
              <div class="note">${esc(note || "")}</div>
            </div>`
          )
          .join("")}
      </div>
      <p style="margin:10px 0 0;font-size:13px">${esc(m.regime_summary || "")}</p>
      <div class="calendar-strip">
        ${(plan.events_calendar || [])
          .map((ev) => `<div class="cal-pill"><strong>${esc(ev.time_hkt)}</strong> · ${esc(ev.title)}（${esc(ev.impact)}）</div>`)
          .join("")}
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>3. 今日 Top 賭局卡（即時 Real Net R + 保本位試算）</h3>
        <span class="badge badge-green">扣足最低佣金 + 止蝕 5bp 滑價</span>
      </div>
      <div style="font-size:11px;color:var(--muted);margin:-4px 0 10px">策略更新：${esc(planStamp)} ｜ 報價更新：${esc(quoteStamp)}</div>
      <div class="cards-grid" id="cards-host">
        ${cards
          .map((c, idx) => {
            const lq = qMap[c.ticker];
            const lqBadge =
              lq && typeof lq.price === "number"
                ? `<span class="badge ${lq.price > c.max_entry_cap ? "badge-red" : lq.price >= c.trigger_price ? "badge-green" : "badge-cyan"} num">報價 $${lq.price} (${fmtPct(lq.change_pct)})</span>`
                : "";
            return `
              <article class="gamble-card" data-idx="${idx}">
                <div class="card-title">
                  <span class="badge badge-cyan">#${c.priority_rank || idx + 1}</span>
                  <span class="ticker-big">${esc(c.ticker)}</span>
                  <span style="color:var(--muted);font-size:12px">${esc(c.name || "")}</span>
                  <span class="badge badge-amber">Time Stop: ${esc(c.time_stop_sessions)} 日</span>
                  ${lqBadge}
                </div>
                <div style="font-size:11px;color:var(--muted);margin:-4px 0 8px">入場參數更新：${esc(planStamp)} ｜ 報價：${esc(quoteStamp)}</div>
                <div class="levels-grid">
                  <div class="lvl-box lvl-stop"><div class="lbl">Hard Stop</div><div class="val num">${Number(c.hard_stop_price).toFixed(2)}</div></div>
                  <div class="lvl-box lvl-trigger"><div class="lbl">Trigger</div><div class="val num">${Number(c.trigger_price).toFixed(2)}</div></div>
                  <div class="lvl-box lvl-cap"><div class="lbl">Max Cap</div><div class="val num">${Number(c.max_entry_cap).toFixed(2)}</div></div>
                  <div class="lvl-box lvl-target"><div class="lbl">Target</div><div class="val num">${Number(c.target_price).toFixed(2)}</div></div>
                </div>
                <div class="calc-box">
                  <div class="calc-head">
                    <span>Real Net R 試算器</span>
                    <div>
                      <button type="button" class="btn btn-sm preset-px" data-idx="${idx}" data-px="${c.trigger_price}">Trigger</button>
                      <button type="button" class="btn btn-sm preset-px" data-idx="${idx}" data-px="${c.max_entry_cap}">Cap</button>
                    </div>
                  </div>
                  <div class="calc-inputs">
                    <label><span>入場價 ($)</span><input type="number" step="0.01" class="c-entry num" data-idx="${idx}" value="${Number(c.trigger_price).toFixed(2)}" /></label>
                    <label><span>Max Risk ($)</span><input type="number" step="10" class="c-risk num" data-idx="${idx}" value="${defaultRisk}" /></label>
                    <label><span>最低佣/邊 ($)</span><input type="number" step="0.1" class="c-fee num" data-idx="${idx}" value="${defaultMinFee}" /></label>
                  </div>
                  <div class="calc-outputs" id="c-out-${idx}"></div>
                </div>
                <div class="card-notes">
                  <div><strong>觸發條件：</strong>${esc(c.trigger_rule)}</div>
                  ${c.pivot_plan ? `<div><strong>跳空應變：</strong>${esc(c.pivot_plan)}</div>` : ""}
                  <div><strong>時間止蝕：</strong>${esc(c.time_stop_note || "")}</div>
                  <div><strong>催化預期差：</strong>${esc(c.catalyst)}</div>
                  <div><strong>反面風險：</strong>${esc(c.bear_case)}</div>
                </div>
              </article>`;
          })
          .join("")}
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h3>4. 今日避雷區（No-Bet）</h3></div>
      ${(plan.no_bet_list || [])
        .map((nb) => `<div class="nobet-item"><strong>${esc(nb.ticker)}</strong>：${esc(nb.reason)}</div>`)
        .join("")}
    </section>
  `;
}

function renderPaperView(p) {
  const pt = p.paper_trade;
  if (!pt) return `<section class="panel">暫無模擬盤數據</section>`;
  const st = pt.stats || {};

  return `
    <section class="panel">
      <div class="panel-head">
        <h3>Antigravity 獨立賭徒模擬盤（${esc(pt.protocol_id)}）</h3>
        <span class="badge badge-green">100% 事前凍結 · 計足最低 US$1.99/邊 + 5bp 滑價</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">模擬總淨值（NAV）</div>
          <div class="kpi-val num ${pt.total_return_pct >= 0 ? "pos" : "neg"}">${fmtUsd(pt.nav_usd)} (${fmtPct(pt.total_return_pct)})</div>
          <div class="kpi-sub">初始本金：${fmtUsd(pt.starting_cash_usd)}（自 ${esc(pt.inception_session)}）</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">現金總額 / 未凍結彈藥</div>
          <div class="kpi-val num">${fmtUsd(pt.unencumbered_cash_usd)}</div>
          <div class="kpi-sub">總現金 ${fmtUsd(pt.cash_usd)}（掛單預留 ${fmtUsd(pt.reserved_cash_usd)}）</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">已平倉勝率</div>
          <div class="kpi-val num">${st.win_rate_pct !== null ? st.win_rate_pct + "%" : "待首筆平倉"}</div>
          <div class="kpi-sub">已平倉 ${st.closed_count} 宗（${st.wins_count} 勝 / ${st.losses_count} 負）</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">實現盈虧比 / 每宗淨期望</div>
          <div class="kpi-val num">${st.payoff_ratio !== null ? st.payoff_ratio + "x" : "N/A"} / ${st.net_expectancy_usd !== null ? fmtUsd(st.net_expectancy_usd, true) : "N/A"}</div>
          <div class="kpi-sub">+1.5R 自動推保本 · 週五未達 +1.5R 平倉</div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h3>待觸發事前凍結掛單（Queued Prospective Orders · ${pt.queued_orders.length} 張）</h3>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>代碼 / 交易日</th>
              <th class="num">股數</th>
              <th class="num">Trigger–Cap</th>
              <th class="num">Hard Stop</th>
              <th class="num">+1.5R → 保本位</th>
              <th class="num">Target (預估 R)</th>
              <th>事前凍結時間 & 催化邏輯</th>
            </tr>
          </thead>
          <tbody>
            ${
              pt.queued_orders.length
                ? pt.queued_orders
                    .map(
                      (o) => `
                  <tr>
                    <td><strong>${esc(o.ticker)}</strong><br><small style="color:var(--muted)">${esc(o.session)}</small></td>
                    <td class="num">${o.qty}</td>
                    <td class="num">$${o.trigger_usd.toFixed(2)}–$${o.cap_usd.toFixed(2)}</td>
                    <td class="num neg">$${o.initial_stop_usd.toFixed(2)}</td>
                    <td class="num pos">$${o.plus_15r_usd.toFixed(2)} → $${o.free_roll_stop_usd.toFixed(2)}</td>
                    <td class="num pos">$${o.target_usd.toFixed(2)} (${o.planned_net_r}R)</td>
                    <td><span class="badge badge-cyan">凍結於 ${esc(o.recorded_at.slice(5, 16).replace("T", " "))} HKT</span><div style="margin-top:4px">${esc(o.catalyst)}</div></td>
                  </tr>`
                    )
                    .join("")
                : `<tr><td colspan="7" style="color:var(--muted)">目前無待觸發掛單</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h3>持倉中模擬單（Open · ${pt.open_positions.length}） & 歷史已結算紀錄（Closed · ${pt.closed_trades.length}）</h3></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>狀態</th>
              <th>代碼</th>
              <th class="num">股數</th>
              <th class="num">入場價</th>
              <th class="num">現價 / 出場價</th>
              <th class="num">現時止蝕</th>
              <th class="num">淨盈虧 (扣費滑價)</th>
            </tr>
          </thead>
          <tbody>
            ${pt.open_positions
              .map(
                (o) => `
              <tr>
                <td><span class="badge badge-green">持有中 ${o.is_free_roll ? "· 已推保本" : ""}</span></td>
                <td><strong>${esc(o.ticker)}</strong></td>
                <td class="num">${o.qty}</td>
                <td class="num">$${o.fill_price_usd.toFixed(2)}</td>
                <td class="num">$${o.mark_price_usd.toFixed(2)}</td>
                <td class="num">$${o.active_stop_usd.toFixed(2)}</td>
                <td class="num ${o.unrealized_pnl_usd >= 0 ? "pos" : "neg"}">${fmtUsd(o.unrealized_pnl_usd, true)}</td>
              </tr>`
              )
              .join("")}
            ${pt.closed_trades
              .map(
                (c) => `
              <tr>
                <td><span class="badge">${esc(c.exit_reason)}</span></td>
                <td><strong>${esc(c.ticker)}</strong></td>
                <td class="num">${c.qty}</td>
                <td class="num">$${c.entry_price_usd.toFixed(2)}</td>
                <td class="num">$${c.exit_price_usd.toFixed(2)}</td>
                <td class="num">—</td>
                <td class="num ${c.net_pnl_usd >= 0 ? "pos" : "neg"}">${fmtUsd(c.net_pnl_usd, true)}</td>
              </tr>`
              )
              .join("")}
            ${(pt.cancelled_orders || [])
              .map(
                (x) => `
              <tr>
                <td><span class="badge badge-amber">紀律取消 (${esc(x.session)})</span></td>
                <td><strong>${esc(x.ticker)}</strong></td>
                <td class="num">${x.qty}</td>
                <td class="num">$${x.trigger_usd.toFixed(2)}–$${x.cap_usd.toFixed(2)}</td>
                <td class="num">${x.observed_price_usd ? `$${x.observed_price_usd}` : "—"}</td>
                <td class="num">$${x.initial_stop_usd.toFixed(2)}</td>
                <td style="font-size:11px;color:var(--muted)">${esc(x.reason || "條件未達")}</td>
              </tr>`
              )
              .join("")}
            ${
              !pt.open_positions.length && !pt.closed_trades.length && !(pt.cancelled_orders || []).length
                ? `<tr><td colspan="7" style="color:var(--muted)">首日（2026-12-04）掛單已於美股開市前事前凍結，將於正式盤 5m K 線完成後自動按規則結算。</td></tr>`
                : ""
            }
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderHoldingsView(p, plan) {
  const rows = p.account.positions || [];
  const rotMap = Object.fromEntries((plan.rotation_candidates || []).map((r) => [r.ticker, r]));

  const merged = rows.map((pos) => {
    const r = rotMap[pos.ticker] || {};
    return {
      ...pos,
      bucket: r.bucket || "watch_threshold",
      action_condition: r.action_condition || pos.watch_note || "按既定區間觀察。"
    };
  });

  const filtered = holdingFilter === "all" ? merged : merged.filter((m) => m.bucket === holdingFilter);
  const badgeMap = {
    core_hold: `<span class="badge badge-green">核心坐貨</span>`,
    watch_threshold: `<span class="badge badge-amber">觀察臨界</span>`,
    rotation_atm: `<span class="badge badge-red">換馬提款機</span>`
  };

  return `
    <section class="panel">
      <div class="panel-head">
        <h3>${esc(p.account.owner_label)} 現倉紅綠燈 & 換馬抽水表</h3>
        <div class="nav-tabs" id="h-filter-tabs">
          <button type="button" class="btn btn-sm ${holdingFilter === "all" ? "btn-primary" : ""}" data-hf="all">全部 (${merged.length})</button>
          <button type="button" class="btn btn-sm ${holdingFilter === "rotation_atm" ? "btn-primary" : ""}" data-hf="rotation_atm">換馬提款機</button>
          <button type="button" class="btn btn-sm ${holdingFilter === "watch_threshold" ? "btn-primary" : ""}" data-hf="watch_threshold">觀察臨界</button>
          <button type="button" class="btn btn-sm ${holdingFilter === "core_hold" ? "btn-primary" : ""}" data-hf="core_hold">核心坐貨</button>
        </div>
      </div>
      <div style="font-size:11px;color:var(--muted);margin:-4px 0 10px">持倉快照：${esc(p.account.as_of || "—")} ｜ 報價更新：${esc(fmtHktStamp(p.quotes_updated_at_hkt || p.built_at_hkt))} ｜ 頁面發布：${esc(fmtHktStamp(p.built_at_hkt))}</div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>代碼</th>
              <th class="num">股數 / 報價</th>
              <th class="num">市值</th>
              <th class="num">浮盈虧</th>
              <th>分類 & 動作條件</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map(
                (r) => `
              <tr>
                <td><strong>${esc(r.ticker)}</strong></td>
                <td class="num">${r.qty}<br><small style="color:var(--muted)">${r.price ? `$${Number(r.price).toFixed(2)}` : ""}</small></td>
                <td class="num">${fmtUsd(r.value_usd)}</td>
                <td class="num ${(r.unrealized_pnl_usd ?? 0) >= 0 ? "pos" : "neg"}">${fmtUsd(r.unrealized_pnl_usd, true)}<br><small>${r.unrealized_pnl_pct !== null && r.unrealized_pnl_pct !== undefined ? fmtPct(r.unrealized_pnl_pct) : ""}</small></td>
                <td>${badgeMap[r.bucket] || ""} <div style="margin-top:4px">${esc(r.action_condition)}</div></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderRulesView() {
  return `
    <section class="panel">
      <div class="panel-head"><h3>v1.2 開市前 30 秒戰前速查 & 三階出場鐵律</h3></div>
      <div class="cards-grid">
        <div class="gamble-card">
          <strong>落單前 5 問（有一條唔過即停手）</strong>
          <ol style="margin:6px 0 0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:6px">
            <li><strong>真現金夠唔夠？</strong> 嚴禁用未授權 Margin；板塊 &gt;50% 鎖死同向純加倉。</li>
            <li><strong>扣最低佣金仲有冇 &ge;2.0R？</strong> 唔拆碎單交雙倍最低佣金，集中火力打最靚 1 張卡。</li>
            <li><strong>有冇撞正 21:30 數據 / 23:00 聽證？</strong> 公佈前唔偷步市價衝，等完成 5m/15m 棒。</li>
            <li><strong>開市價有冇飛過 Max Cap？</strong> 高開過 Cap 即停手，只等回踩企穩，唔回頭就棄單。</li>
            <li><strong>Hard Stop 掛實未？</strong> 輸幾多美金落單前已知，絕不改口變長揸。</li>
          </ol>
        </div>
        <div class="gamble-card">
          <strong>三階動態出場 & 熔斷器</strong>
          <ul style="margin:6px 0 0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:6px">
            <li><strong>0R → +1.0R（呼吸期）</strong>：維持 Hard Stop，唔貼太近俾正常洗盤掃走。</li>
            <li><strong>達 +1.5R（零風險免費飛）</strong>：即將止蝕推上「買入價＋來回佣金」，杜絕贏變輸。</li>
            <li><strong>達 Target（+2.0R~3.0R）</strong>：事件/反彈單或細倉一鍵全走；大注突破單可食半留半。</li>
            <li><strong>週五收市前（04:45 HKT）</strong>：浮盈不足 +1.5R 純短炒單原則平倉，唔盲賭週末跳空。</li>
            <li><strong>熔斷器</strong>：單晚連輸 2R 即熄機；連輸 3 筆下單 Max Risk 自動縮半（0.5x）。</li>
          </ul>
        </div>
      </div>
    </section>
  `;
}

function wireInteractiveCalculators(p, plan) {
  const host = document.getElementById("cards-host");
  if (!host) return;
  const cards = plan.gamble_cards || [];
  const cashAvail = p.account.cash_usd || 0;

  const updateOne = (idx) => {
    const c = cards[idx];
    const entryEl = host.querySelector(`.c-entry[data-idx="${idx}"]`);
    const riskEl = host.querySelector(`.c-risk[data-idx="${idx}"]`);
    const feeEl = host.querySelector(`.c-fee[data-idx="${idx}"]`);
    const outEl = document.getElementById(`c-out-${idx}`);
    const res = computeSizing(c, Number(entryEl.value), Number(riskEl.value), Number(feeEl.value), cashAvail);
    if (!res.valid) {
      outEl.innerHTML = `<div style="color:var(--muted)">入場價須介乎止蝕與目標之間</div>`;
      return;
    }
    const cls = res.realNetR >= 2.0 ? "pos" : res.realNetR >= 1.6 ? "warn" : "neg";
    outEl.innerHTML = `
      <div class="calc-stat"><div class="lbl">扣最低佣 Real Net R</div><div class="val num ${cls}">${res.realNetR.toFixed(2)}R</div></div>
      <div class="calc-stat"><div class="lbl">建議股數 ${res.cashLimited ? "(受真現金限)" : ""}</div><div class="val num">${res.finalQty} 股 <small style="color:var(--muted)">(風險容許 ${res.riskQty})</small></div></div>
      <div class="calc-stat"><div class="lbl">動用現金 / 最多實輸</div><div class="val num">${fmtUsd(res.requiredCash)} / <span class="neg">${fmtUsd(res.maxLossUsd)}</span></div></div>
      <div class="calc-stat"><div class="lbl">+1.5R 推保本價</div><div class="val num pos">$${res.plus15RPrice.toFixed(2)} → 移 $${res.freeRollStop.toFixed(2)}</div></div>
    `;
  };

  cards.forEach((_, i) => updateOne(i));
  host.querySelectorAll(".c-entry, .c-risk, .c-fee").forEach((inp) =>
    inp.addEventListener("input", () => updateOne(Number(inp.dataset.idx)))
  );
  host.querySelectorAll(".preset-px").forEach((btn) =>
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      host.querySelector(`.c-entry[data-idx="${idx}"]`).value = Number(btn.dataset.px).toFixed(2);
      updateOne(idx);
    })
  );
}

function renderGrandmotherDesk(p) {
  const acc = p.account;
  const hkm = acc.hk_market || {};
  const fmtMoney = (val, ccy, signed = false) => {
    const abs = Math.abs(Number(val || 0)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const pre = ccy === "HKD" ? "HK$" : "US$";
    if (signed) return `${val >= 0 ? "+" : "-"}${pre}${abs}`;
    return `${val < 0 ? "-" : ""}${pre}${abs}`;
  };

  return `
    <div class="gm-shell">
      <section class="panel">
        <div class="panel-head">
          <h2>${esc(acc.owner_label)}</h2>
          <span class="badge badge-green" style="font-size:15px;padding:5px 12px">特大字清晰版</span>
        </div>
        <p style="margin:0 0 12px;color:var(--muted);font-size:18px">
          基準：${esc(acc.as_of)}<br>
          總資產參考：<strong>HK$${Number(acc.nav_hkd).toLocaleString("en-US")}</strong> ｜ 港元現金：<strong>HK$${Number(acc.cash_hkd).toLocaleString("en-US")}</strong>（總現金折合 HK$${Number(acc.total_cash_hkd_equiv).toLocaleString("en-US")}）
        </p>
        <div class="gm-alert">${esc(acc.open_orders_warning)}</div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h3>一、港股大市 & 現有 ${(acc.hk_positions || []).length} 隻港股行動表</h3>
          <span class="badge badge-cyan" style="font-size:15px;padding:4px 10px">港股時間 09:30–12:00 / 13:00–16:00</span>
        </div>
        <div style="font-size:13px;color:var(--muted);margin:-4px 0 10px">更新時間：${esc(fmtHktStamp(p.built_at_hkt))}</div>
        <div class="gm-hk-banner" style="margin-bottom:14px">
          <strong>恒生指數：</strong><span class="num">${Number(hkm.hsi?.price || 0).toLocaleString("en-US")} (${fmtPct(hkm.hsi?.change_pct)})</span> ｜
          <strong>國企指數：</strong><span class="num">${Number(hkm.hsce?.price || 0).toLocaleString("en-US")} (${fmtPct(hkm.hsce?.change_pct)})</span>
          <div style="margin-top:6px">${esc(hkm.summary || "")}</div>
        </div>
        <div class="table-wrap">
          <table class="gm-table">
            <thead>
              <tr>
                <th>港股名稱 / 代碼</th>
                <th>手數（股數）</th>
                <th class="num">最新收市價</th>
                <th class="num">帳面賺蝕</th>
                <th>明確建議動作</th>
              </tr>
            </thead>
            <tbody>
              ${(acc.hk_positions || [])
                .map(
                  (r) => `
                <tr>
                  <td><strong>${esc(r.name)}</strong><br><span class="num" style="color:var(--muted);font-size:17px">${esc(r.ticker)}.HK</span></td>
                  <td><strong>${esc(r.lot_display)}</strong></td>
                  <td class="num">HK$${Number(r.price).toFixed(2)}<br><small style="color:var(--muted)">成本 HK$${Number(r.cost).toFixed(2)}</small></td>
                  <td class="num ${r.upnl >= 0 ? "pos" : "neg"}"><strong>${fmtMoney(r.upnl, "HKD", true)}</strong><br><small>(${fmtPct(r.upct)})</small></td>
                  <td>
                    <span class="gm-pill ${r.tone === "warn" ? "gm-pill-warn" : "gm-pill-hold"}">${esc(r.action)}</span>
                    <div style="margin-top:6px;font-size:18px">${esc(r.note)}</div>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h3>二、港股新機會觀察表（按現有 HK$${Number(acc.cash_hkd).toLocaleString("en-US")} 港元現金度身篩選）</h3>
        </div>
        <div style="font-size:13px;color:var(--muted);margin:-4px 0 10px">更新時間：${esc(fmtHktStamp(p.built_at_hkt))}</div>
        <div class="table-wrap">
          <table class="gm-table">
            <thead>
              <tr>
                <th>港股候選</th>
                <th class="num">最新價</th>
                <th class="num">入場 1 手金額</th>
                <th>買唔買得起 & 操作建議</th>
              </tr>
            </thead>
            <tbody>
              ${(acc.hk_watch_ideas || [])
                .map(
                  (w) => `
                <tr>
                  <td><strong>${esc(w.name)}</strong><br><span class="num" style="color:var(--muted);font-size:17px">${esc(w.ticker)}.HK</span></td>
                  <td class="num">HK$${Number(w.price_hkd).toFixed(2)}</td>
                  <td class="num"><strong>HK$${Number(w.one_lot_cost_hkd).toLocaleString("en-US")}</strong><br><small style="color:var(--muted)">每手 ${w.lot_shares} 股</small></td>
                  <td>
                    <span class="gm-pill ${w.affordable ? "gm-pill-hold" : "gm-pill-skip"}">${esc(w.verdict)}</span>
                    <div style="margin-top:6px;font-size:18px">${esc(w.plan)}</div>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h3>三、現有 ${(acc.us_positions || []).length} 隻美股行動表（按股數買賣）</h3>
        </div>
        <div style="font-size:13px;color:var(--muted);margin:-4px 0 10px">更新時間：${esc(fmtHktStamp(p.built_at_hkt))}</div>
        <div class="table-wrap">
          <table class="gm-table">
            <thead>
              <tr>
                <th>美股代碼</th>
                <th>現有股數</th>
                <th class="num">最新參考價</th>
                <th class="num">帳面賺蝕</th>
                <th>明確建議動作</th>
              </tr>
            </thead>
            <tbody>
              ${(acc.us_positions || [])
                .map(
                  (r) => `
                <tr>
                  <td><strong>${esc(r.ticker)}</strong></td>
                  <td><strong>${esc(r.lot_display)}</strong></td>
                  <td class="num">US$${Number(r.price).toFixed(2)}<br><small style="color:var(--muted)">成本 US$${Number(r.cost).toFixed(2)}</small></td>
                  <td class="num ${r.upnl >= 0 ? "pos" : "neg"}"><strong>${fmtMoney(r.upnl, "USD", true)}</strong><br><small>(${fmtPct(r.upct)})</small></td>
                  <td>
                    <span class="gm-pill ${r.tone === "warn" ? "gm-pill-warn" : "gm-pill-hold"}">${esc(r.action)}</span>
                    <div style="margin-top:6px;font-size:18px">${esc(r.note)}</div>
                  </td>
                </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderDesk() {
  if (!currentPayload) return;
  if (currentPayload.room === "c") {
    $("desk-root").innerHTML = renderGrandmotherDesk(currentPayload);
    return;
  }
  const p = currentPayload;
  const plans = p.plans || [];
  const plan = plans[selectedPlanIdx] || plans[0] || {};

  const bodyHtml =
    activeViewTab === "action"
      ? renderActionView(p, plan)
      : activeViewTab === "paper"
        ? renderPaperView(p)
        : activeViewTab === "holdings"
          ? renderHoldingsView(p, plan)
          : renderRulesView();

  $("desk-root").innerHTML = `
    <div class="hero-head">
      <div>
        <h2>${esc(p.account.owner_label)} · 賭徒實戰與模擬室</h2>
        <div class="hero-sub">加密構建：${esc(p.built_at_hkt.slice(0, 16).replace("T", " "))} HKT ｜ 獨立於 Codex Folio Room</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <select id="plan-date-sel" style="width:auto">
          ${plans.map((pl, i) => `<option value="${i}" ${i === selectedPlanIdx ? "selected" : ""}>方案 ${esc(pl.session_date)}</option>`).join("")}
        </select>
        <div class="nav-tabs" id="main-tabs">
          <button type="button" class="nav-tab ${activeViewTab === "action" ? "active" : ""}" data-tab="action">今晚實戰卡</button>
          <button type="button" class="nav-tab ${activeViewTab === "paper" ? "active" : ""}" data-tab="paper">Antigravity 模擬盤 ($10K)</button>
          <button type="button" class="nav-tab ${activeViewTab === "holdings" ? "active" : ""}" data-tab="holdings">現倉紅綠燈</button>
          <button type="button" class="nav-tab ${activeViewTab === "rules" ? "active" : ""}" data-tab="rules">v1.2 戰前速查</button>
        </div>
      </div>
    </div>
    ${bodyHtml}
  `;

  $("plan-date-sel")?.addEventListener("change", (e) => {
    selectedPlanIdx = Number(e.target.value);
    renderDesk();
  });

  $("main-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-tab");
    if (!btn) return;
    activeViewTab = btn.dataset.tab;
    renderDesk();
  });

  $("h-filter-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-hf]");
    if (!btn) return;
    holdingFilter = btn.dataset.hf;
    renderDesk();
  });

  if (activeViewTab === "action") {
    wireInteractiveCalculators(p, plan);
  }
}

// ---- Boot ----
document.querySelectorAll("#room-selector .room-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeRoom = btn.dataset.room;
    syncRoomPills();
    $("gate-feedback").textContent = "";
  });
});

$("unlock-form").addEventListener("submit", (e) => {
  e.preventDefault();
  unlock();
});

$("reveal-btn").addEventListener("click", () => {
  const show = $("pass-input").type === "password";
  $("pass-input").type = show ? "text" : "password";
  $("reveal-btn").textContent = show ? "隱藏" : "顯示";
  $("reveal-btn").setAttribute("aria-pressed", String(show));
});

$("lock-btn").addEventListener("click", () => {
  lockDesk();
  $("pass-input").focus();
});

window.addEventListener("pagehide", lockDesk);
window.addEventListener("pageshow", (e) => {
  if (e.persisted && isGrandmaLinkRoom) unlockGrandmaByLink();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) pollRevision();
});
setInterval(pollRevision, 60000);

syncRoomPills();
if (isGrandmaLinkRoom) {
  unlockGrandmaByLink();
}
