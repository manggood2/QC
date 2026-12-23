// 지난 발주 내역 API (12/23 대표님: 발주표에 최근 발주 내역, 모든 휴대폰·본사에서 보이게, 무료 한도 안에서)
//  GET  /api/ord            내 매장의 최근 발주(x-k: 매장 비밀번호 해시) → {rec}
//  GET  /api/ord?s=s05      본사(x-k: 본사)가 그 매장 발주 보기
//  POST /api/ord {op:'save',d,q,s,n}   어제~3일 뒤 발주 저장(앱은 오늘·내일·모레). q·s = {품목명: 수량}
// 저장 = hs/ord/<매장>.json 하나에 최근 8일만(덮어쓰기). list 안 씀. 같은 내용이면 쓰지 않음(고급 작업 아낌).
// 앱 쪽에서 쓰기는 15분에 한 번까지, 읽기는 30분에 한 번까지만 부름.
import { whoOf, STORES, getPath, putJson } from "../lib/rep.js";

const D_RE = /^\d{4}-\d{2}-\d{2}$/;
const kst = (off = 0) => new Date(Date.now() + 9 * 3600e3 - off * 864e5).toISOString().slice(0, 10);
const path = (s) => `hs/ord/${s}.json`;
const NUM = /^\d{1,6}(\.\d{1,3})?$/;
function clean(m) {
  const o = {};
  if (!m || typeof m !== "object") return o;
  for (const [k, v] of Object.entries(m).slice(0, 400)) {
    const key = String(k).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80);
    const val = String(v == null ? "" : v).trim();
    if (key && NUM.test(val)) o[key] = val;
  }
  return o;
}
const empty = (s) => ({ s, d: {} });

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const who = whoOf(req);
    if (req.method === "GET") {
      let s = who;
      if (who === "*") {
        s = String(req.query.s || "");
        if (!STORES().includes(s)) return res.status(400).json({ error: "매장을 골라 주세요" });
      } else if (!who) return res.status(403).json({ error: "매장 비밀번호가 맞지 않습니다" });
      return res.status(200).json({ rec: (await getPath(path(s))) || empty(s), today: kst() });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET·POST만 받습니다" });
    let b = req.body;
    if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = null; } }
    if (!b || b.op !== "save") return res.status(400).json({ error: "형식이 올바르지 않습니다" });
    if (!who || who === "*") return res.status(403).json({ error: "매장 비밀번호가 맞지 않습니다" });
    const d = String(b.d || "");
    if (!D_RE.test(d) || d < kst(1) || d > kst(-3)) return res.status(400).json({ error: "어제~3일 뒤 발주만 저장합니다" }); // 12/23 22:04 대표님: 오늘~모레 입력(여유 +3일)
    const q = clean(b.q), st = clean(b.s);
    if (!Object.keys(q).length) return res.status(400).json({ error: "발주 수량이 없습니다" });
    const rec = (await getPath(path(who))) || empty(who);
    rec.s = who; rec.d = rec.d && typeof rec.d === "object" ? rec.d : {};
    const old = rec.d[d];
    if (old && JSON.stringify([old.q, old.s]) === JSON.stringify([q, st])) return res.status(200).json({ ok: true, rec, same: true });
    rec.d[d] = { q, s: st, n: String(b.n || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 20), at: new Date().toISOString() };
    const keep = kst(8);
    for (const k of Object.keys(rec.d)) if (!D_RE.test(k) || k < keep) delete rec.d[k];
    await putJson(path(who), rec);
    return res.status(200).json({ ok: true, rec });
  } catch (e) {
    console.error("ord failed", e);
    return res.status(500).json({ error: "서버에서 처리하지 못했습니다. 잠시 뒤 다시 해 주세요." });
  }
}
