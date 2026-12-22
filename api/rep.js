// 본사 보고 API (하나의 주소로 처리)
//  GET  /api/rep?op=cfg                      보고 항목 설정 (누구나)
//  GET  /api/rep?op=mine[&week=]             내 매장의 그 주 보고          (x-k: 매장 비밀번호 해시)
//  GET  /api/rep?op=all&week=                전 매장 그 주 보고 + 주 목록   (x-k: 본사)
//  POST /api/rep {op:'submit',type,n,items:[{t,p}],memo}  보고 제출 (매장). p = data:image… 또는 예전 사진 주소
//  POST /api/rep {op:'cfg',cfg}              보고 항목 설정 저장 (본사)
import {
  whoOf, STORES, weekOf, WEEK_RE, ID_RE, loadCfg, saveCfg, loadWeek, listWeeks, savePhoto, isOurPhoto, saveRep,
} from "../lib/rep.js";

const str = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const who = whoOf(req);
    if (req.method === "GET") {
      const op = req.query.op;
      if (op === "cfg") return res.status(200).json({ cfg: await loadCfg(), week: weekOf() });
      const week = WEEK_RE.test(String(req.query.week || "")) ? req.query.week : weekOf();
      if (op === "mine") {
        if (!who || who === "*") return res.status(403).json({ error: "매장 비밀번호가 맞지 않습니다" });
        return res.status(200).json({ week, reps: await loadWeek(week, who) });
      }
      if (op === "all") {
        if (who !== "*") return res.status(403).json({ error: "본사 비밀번호가 필요합니다" });
        const [reps, weeks, cfg] = await Promise.all([loadWeek(week), listWeeks(), loadCfg()]);
        return res.status(200).json({ week, now: weekOf(), weeks, reps, cfg, stores: STORES() });
      }
      return res.status(400).json({ error: "알 수 없는 요청" });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET·POST만 받습니다" });

    let b = req.body;
    if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = null; } }
    if (!b || typeof b !== "object") return res.status(400).json({ error: "형식이 올바르지 않습니다" });

    if (b.op === "cfg") {
      if (who !== "*") return res.status(403).json({ error: "본사 비밀번호가 필요합니다" });
      const types = (Array.isArray(b.cfg && b.cfg.types) ? b.cfg.types : []).slice(0, 10).map((t) => ({
        id: str(t.id, 30).toLowerCase(),
        title: str(t.title, 40),
        freq: t.freq === "day" ? "day" : "week",
        off: !!t.off,
        items: (Array.isArray(t.items) ? t.items : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 20),
      })).filter((t) => ID_RE.test(t.id) && t.title && t.items.length);
      if (!types.length) return res.status(400).json({ error: "보고 항목이 비어 있습니다" });
      const cfg = { types, at: new Date().toISOString() };
      await saveCfg(cfg);
      return res.status(200).json({ ok: true, cfg });
    }

    if (b.op === "submit") {
      if (!who || who === "*") return res.status(403).json({ error: "매장 비밀번호가 맞지 않습니다. 내 설정에서 매장 비밀번호를 다시 넣어 주세요." });
      const cfg = await loadCfg();
      const type = cfg.types.find((t) => t.id === b.type && !t.off);
      if (!type) return res.status(400).json({ error: "지금은 받지 않는 보고입니다" });
      const week = weekOf();
      const given = new Map((Array.isArray(b.items) ? b.items : []).map((x) => [str(x && x.t, 40), x && x.p]));
      const items = [];
      for (const t of type.items) {
        const p = given.get(t);
        if (!p) continue;
        const url = isOurPhoto(p, week, who) ? p : await savePhoto(p, week, who);
        if (url) items.push({ t, p: url });
      }
      if (!items.length) return res.status(400).json({ error: "사진을 한 장 이상 넣어 주세요" });
      const rec = { s: who, n: str(b.n, 20), week, type: type.id, title: type.title, items, need: type.items.length, memo: str(b.memo, 500), at: new Date().toISOString() };
      await saveRep(rec);
      return res.status(200).json({ ok: true, rec });
    }
    return res.status(400).json({ error: "알 수 없는 요청" });
  } catch (e) {
    console.error("rep failed", e);
    return res.status(500).json({ error: "서버에서 처리하지 못했습니다. 잠시 뒤 다시 해 주세요." });
  }
}
