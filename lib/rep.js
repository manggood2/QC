// 본사 보고 저장소 — Vercel Blob(공개 저장소, 주소는 무작위라 추측 불가).
// 설정   = hs/cfg/<저장시각>.json                       (가장 최근 것만 씀)
// 보고   = hs/rep/<주 월요일>/<매장>/<보고종류>/<저장시각>.json (같은 주·종류를 다시 내면 새 버전, 옛 버전은 지움)
// 사진   = hs/photo/<주 월요일>/<매장>/<무작위>.jpg       (보고 JSON에는 사진 주소만)
import { createHash } from "node:crypto";
import { put, list, del } from "@vercel/blob";

export const CFG = "hs/cfg/";
export const REP = "hs/rep/";
export const PHOTO = "hs/photo/";

export const DEFAULT_CFG = {
  types: [
    { id: "menu", title: "중점 메뉴 사진", freq: "week", items: ["맑은 우육탕면 (도삭면)", "소롱포", "하가우"] },
  ],
};

const pwNorm = (pw) => String(pw || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
export const keyOf = (pw) => createHash("sha256").update("hsrep:" + pwNorm(pw)).digest("hex");

let KEYS = null;
function keys() {
  if (!KEYS) { try { KEYS = JSON.parse(process.env.STORE_KEYS || "{}"); } catch { KEYS = {}; } }
  return KEYS;
}
// 요청의 x-k(비밀번호 해시)로 누구인지: 's01'… 매장, '*' 본사, null 모름
export function whoOf(req) {
  const k = String(req.headers["x-k"] || "");
  if (!/^[0-9a-f]{64}$/.test(k)) return null;
  for (const [s, v] of Object.entries(keys())) if (v === k) return s;
  return null;
}
export const STORES = () => Object.keys(keys()).filter((s) => s !== "*");

// 한국 시각 기준 이번 주 월요일 'YYYY-MM-DD'
export function weekOf(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600e3);
  const dow = (k.getUTCDay() + 6) % 7;
  const m = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - dow));
  return m.toISOString().slice(0, 10);
}
export const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ID_RE = /^[a-z0-9_-]{1,30}$/;

export async function listAll(prefix) {
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}
const getJson = async (url) => {
  try { const r = await fetch(url, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; }
};
const stamp = () => String(Date.now()).padStart(15, "0");
const putJson = (path, obj) => put(path, JSON.stringify(obj), {
  access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60,
});

export async function loadCfg() {
  const b = (await listAll(CFG)).sort((a, z) => (a.pathname < z.pathname ? 1 : -1));
  return (b[0] && (await getJson(b[0].url))) || DEFAULT_CFG;
}
export async function saveCfg(cfg) {
  const old = (await listAll(CFG)).map((b) => b.url);
  await putJson(`${CFG}${stamp()}.json`, cfg);
  if (old.length) await del(old);
}

// 한 주의 보고: 매장·종류마다 가장 최근 버전만. s를 주면 그 매장만.
export async function loadWeek(week, s) {
  const blobs = await listAll(`${REP}${week}/${s ? s + "/" : ""}`);
  const m = new Map();
  for (const b of blobs) {
    const p = b.pathname.slice(REP.length).split("/"); // week, s, type, file
    if (p.length !== 4) continue;
    const key = p[1] + "/" + p[2];
    const prev = m.get(key);
    if (!prev || b.pathname > prev.pathname) m.set(key, b);
  }
  const recs = await Promise.all([...m.values()].map((b) => getJson(b.url)));
  return recs.filter(Boolean);
}
// 보고가 있는 주 목록(최근 순)
export async function listWeeks() {
  const r = await list({ prefix: REP, mode: "folded" });
  return (r.folders || []).map((f) => f.slice(REP.length).replace(/\/$/, "")).filter((w) => WEEK_RE.test(w)).sort().reverse();
}

export async function savePhoto(dataUrl, week, s) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 3 * 1024 * 1024) return null;
  const ext = m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg";
  const b = await put(`${PHOTO}${week}/${s}/p.${ext}`, buf, { access: "public", contentType: m[1], addRandomSuffix: true });
  return b.url;
}
// 이 매장이 우리 저장소에 올린 사진 주소인지(주는 상관없음: 일요일에 찍고 월요일에 보내도 됨)
export const isOurPhoto = (u, s) => {
  try {
    const x = new URL(u), p = x.pathname.split("/"); // '', hs, photo, week, s, file
    return x.protocol === "https:" && x.hostname.endsWith(".public.blob.vercel-storage.com") && p[1] === "hs" && p[2] === "photo" && WEEK_RE.test(p[3]) && p[4] === s && p.length === 6;
  } catch { return false; }
};

export async function saveRep(rec) {
  const dir = `${REP}${rec.week}/${rec.s}/${rec.type}/`;
  const old = (await listAll(dir)).map((b) => b.url);
  await putJson(`${dir}${stamp()}.json`, rec);
  if (old.length) await del(old);
}

// 본사가 보고 하나를 지움(그 보고의 모든 버전 + 사진)
export async function delRep(week, s, type) {
  const blobs = await listAll(`${REP}${week}/${s}/${type}/`);
  if (!blobs.length) return false;
  const latest = blobs.reduce((a, b) => (b.pathname > a.pathname ? b : a));
  const rec = await getJson(latest.url);
  const photos = ((rec && rec.items) || []).map((x) => x.p).filter((u) => isOurPhoto(u, s));
  await del([...blobs.map((b) => b.url), ...photos]);
  return true;
}
