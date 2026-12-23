// 본사 보고 저장소 — Vercel Blob(공개 저장소).
// Vercel 무료(Hobby) 한도: 고급 작업(put·list·copy) 월 2,000번, 단순 작업(읽기 캐시 미스) 월 10,000번.
// 넘으면 30일 동안 Blob이 끊기므로 list는 쓰지 않는다. 모든 파일을 정해진 주소에 두고(덮어쓰기) 주소로 바로 읽는다.
// 설정 = hs/cfg.json
// 보고 = hs/rep/<주 월요일>/<매장>/<보고종류>.json
// 사진 = hs/photo/<주 월요일>/<매장>/<무작위>.jpg   (보고 JSON에는 사진 주소만)
// 덮어쓴 파일은 CDN에서 최대 60초 동안 예전 내용이 보일 수 있다(앱은 방금 보낸 보고를 기기에 따로 들고 있음).
// 읽기는 주소 뒤에 ?v=시각을 붙여 CDN 사본(아직 없을 때의 '없음' 포함)을 건너뛰고 항상 최신을 읽는다(12/23 시험: 캐시된 '없음' 때문에
// 방금 보낸 보고가 안 보이고 본사 지우기가 실패함). 읽을 때마다 단순 작업 1번이므로, 앱은 열 때가 아니라 본사 보고 탭에서만 서버를 부른다.
// 사진은 3개월(92일) 뒤 자동 삭제(저장 용량 1GB 보호). ttlDays는 60일마다 고급 작업 1번이 더 든다(사진 1장당 +2).
import { put, del } from "@vercel/blob";

export const PHOTO = "hs/photo/";
const CFG_PATH = "hs/cfg.json";
const repPath = (week, s, type) => `hs/rep/${week}/${s}/${type}.json`;

export const DEFAULT_CFG = {
  types: [
    { id: "menu", title: "중점 메뉴 사진", freq: "week", items: ["맑은 우육탕면 (도삭면)", "소롱포", "하가우"] },
  ],
};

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

// 한국 시각 기준 그 주 월요일 'YYYY-MM-DD'
export function weekOf(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600e3);
  const dow = (k.getUTCDay() + 6) % 7;
  const m = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - dow));
  return m.toISOString().slice(0, 10);
}
// 이번 주부터 n주 전까지(최근 순)
export const recentWeeks = (n = 8) => {
  const w0 = new Date(weekOf() + "T00:00:00Z").getTime();
  return Array.from({ length: n }, (_, i) => new Date(w0 - i * 7 * 864e5).toISOString().slice(0, 10));
};
export const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ID_RE = /^[a-z0-9_-]{1,30}$/;

// 저장소 공개 주소: 토큰 vercel_blob_rw_<storeId>_… → https://<storeid 소문자>.public.blob.vercel-storage.com
function base() {
  const m = /^vercel_blob_rw_([A-Za-z0-9]+)_/.exec(process.env.BLOB_READ_WRITE_TOKEN || "");
  if (!m) throw new Error("BLOB_READ_WRITE_TOKEN 형식을 알 수 없음");
  return `https://${m[1].toLowerCase()}.public.blob.vercel-storage.com/`;
}
// 주소로 바로 읽기(목록 조회 없음). 없으면 null
async function getPath(path) {
  try {
    const r = await fetch(base() + path + "?v=" + Date.now(), { cache: "no-store" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
const putJson = (path, obj) => put(path, JSON.stringify(obj), {
  access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60,
});

export async function loadCfg() { return (await getPath(CFG_PATH)) || DEFAULT_CFG; }
export const saveCfg = (cfg) => putJson(CFG_PATH, cfg);

export const loadRep = (week, s, type) => getPath(repPath(week, s, type));
export const saveRep = (rec) => putJson(repPath(rec.week, rec.s, rec.type), rec);

// 한 주의 보고: 매장 × 보고 종류를 주소로 바로 읽음
export async function loadWeek(week, stores, types) {
  const jobs = [];
  for (const s of stores) for (const t of types) jobs.push(loadRep(week, s, t));
  return (await Promise.all(jobs)).filter(Boolean);
}

export async function savePhoto(dataUrl, week, s) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 3 * 1024 * 1024) return null;
  const ext = m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg";
  const b = await put(`${PHOTO}${week}/${s}/p.${ext}`, buf, { access: "public", contentType: m[1], addRandomSuffix: true, ttlDays: 92 });
  return b.url;
}
// 이 매장이 우리 저장소에 올린 사진 주소인지(주는 상관없음: 일요일에 찍고 월요일에 보내도 됨)
export const isOurPhoto = (u, s) => {
  try {
    const x = new URL(u), p = x.pathname.split("/"); // '', hs, photo, week, s, file
    return x.protocol === "https:" && x.hostname.endsWith(".public.blob.vercel-storage.com") && p[1] === "hs" && p[2] === "photo" && WEEK_RE.test(p[3]) && p[4] === s && p.length === 6;
  } catch { return false; }
};

// 본사가 보고 하나를 지움(보고 파일 + 그 사진)
export async function delRep(week, s, type) {
  const rec = await loadRep(week, s, type);
  if (!rec) return false;
  const photos = (rec.items || []).map((x) => x.p).filter((u) => isOurPhoto(u, s));
  await del([base() + repPath(week, s, type), ...photos]);
  return true;
}
