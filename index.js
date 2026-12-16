// Switter — 캐릭터들이 쓰는 짧은 글 SNS (SillyTavern 확장)
// - 서버 없이 실리 안에서만 돌아가요. 글 생성은 고른 연결 프로필로 (프리셋 프롬프트는 안 넣음).
// - 캐릭터는 실리 본편 최근 대화·카드에 연결된 로어북·연결된 페르소나를 참고해요 (읽기만).
// - Switter에 올라온 글은 본편 프롬프트에 넣지 않아요.

import { world_info } from '../../../world-info.js';
import { getCharaFilename } from '../../../utils.js';
import { user_avatar } from '../../../personas.js';   // 지금 페르소나 (실시간 바인딩)

const MODULE = 'switter';
const STORE_KEY = 'switter:v1';
const ctx = () => SillyTavern.getContext();
const lf = () => SillyTavern.libs?.localforage || window.localforage;

// 글 올리기 기본 프롬프트 (설정 → 글 프롬프트에서 고칠 수 있음)
const DEFAULT_POST_PROMPT = `Show who {{char}} is online purely through their public social media activity. Posts, replies, reposts, and silent reactions like likes — each one reveals {{char}}'s tone, platform habits, which account they use, and what they choose to share.`;

// 우리 확장 형식 (프롬프트 뒤에 항상 붙음: 이 형식이라야 화면에 올라감)
const APP_RULES = `# Format
Write {{char}}'s activity on the app right now: 1 to 3 items, separated by a line with only ***. Usually one Original Post; sometimes a Reply, Repost or Like instead or as well.
## Original Post
**{{char}}** @{{handle}} · {{clock}}
post content
[Link: optional title or URL]
## Thread follow-up (an Original Post that continues one of {{char}}'s own posts)
[Thread: #number]
post content
— only when that thing has a believable result or change by now (hours or days later). Stay consistent with what the thread already said and add what's new.
## Reply
[Reply: #number @username]
reply content
## Repost
[Repost: #number @username]
optional comment
## Like
[Like: #number @username]
## Bio (optional, at most once)
[Action: Updated bio | "new bio"] — only if {{char}} would really change their bio now (their life or mood changed). The bio is {{char}}'s own self-introduction in their own words, not a description of them. Most of the time, leave the bio alone.
# Rules
- Only public-facing, platform-native content a standard user could see.
- Reply, Repost and Like only posts shown in [Timeline], using that post's #number and its author's @username exactly. Never invent other accounts. Don't reply to posts marked "no reply".
- Someone marked "stranger" is a random account to {{char}}: {{char}} only knows what's public (their name, @username, bio, posts). React to that however {{char}} would — tease, argue, flirt, ignore — but never act like they've met or know private things about them. If {{char}}'s own notes mention someone with the same first name, that's a different person.
- No [Media:] lines. Hashtags only if {{char}} would really use them.
- What {{char}} posts comes from their life, personality and the main story, including {{user}} and their relationship — shared the way {{char}} would actually show it in public.
- Don't repeat {{char}}'s recent posts or their wording, and don't post again about the subjects in [Already posted about] — pick a different subject and angle.
- Replies under {{char}}'s posts are things {{char}} has read. They can stay on {{char}}'s mind and color what comes next (mood, a jab, a subtweet, a follow-up), the way {{char}} would really take them — or be shrugged off, if that's {{char}}.
- Current time where {{char}} lives: {{time}}.
- {{lang}}
- Output only the activity in this format. No notes, no explanations.`;

const DEFAULTS = {
    auto: true,            // 알아서 올리기
    profile: '',           // 연결 프로필 id ('' = 지금 연결)
    lang: 'English',       // 기본 글 언어
    translate: true,       // 한국어 번역 같이 받기 (글 언어가 한국어가 아닐 때)
    showKo: true,          // 번역 보이기
    memoryMsgs: 20,        // 본편 최근 대화 몇 개 참고
    lore: true,            // 캐릭터 로어북 참고
    activeStart: 8,        // 이 시간대에만 알아서 올림
    activeEnd: 24,
    theme: 'auto',         // auto | light | dark
    postPrompt: '',        // '' = 기본 프롬프트
    trPrompt: '',          // '' = 기본 번역 프롬프트
    inject: [],            // 추가 시스템 프롬프트 [{ id, text, pos: before|after|depth, depth, order, on }]
};

// ───────────────────────── 저장 ─────────────────────────
let db = { accounts: {}, posts: [], rels: {}, me: { name: '', handle: '', bio: '' } };
let saveTimer = null;
let loadFailed = false;   // 불러오기 실패: 빈 데이터로 원래 것을 덮어쓰지 않음
let gen = 0;              // 글 모두 지우기 등으로 올라감 → 그 전에 시작한 생성은 버림
async function loadDb() {
    for (let i = 0; i < 3; i++) {
        try {
            const v = await lf().getItem(STORE_KEY);
            if (v && typeof v === 'object') db = { accounts: {}, posts: [], rels: {}, me: { name: '', handle: '', bio: '' }, ...v };
            loadFailed = false;
            return;
        } catch (e) { console.warn('[Switter] 불러오기 실패', e); loadFailed = true; await new Promise((r) => setTimeout(r, 500)); }
    }
    toast('Switter 데이터를 못 불러왔어요. 새로고침해 주세요. (원래 데이터는 그대로 둬요)');
}
let saving = Promise.resolve(), saveFails = 0;
function writeDb() {
    if (loadFailed) return Promise.resolve();
    clearTimeout(saveTimer); saveTimer = null;
    const snap = JSON.parse(JSON.stringify(db));   // 순서대로 하나씩 (늦게 끝난 옛 저장이 새 것을 덮지 않게)
    saving = saving.then(() => lf().setItem(STORE_KEY, snap)).then(() => { saveFails = 0; }, (e) => {
        console.warn('[Switter] 저장 실패', e);
        if (++saveFails <= 3) saveTimer = setTimeout(writeDb, 1000 * saveFails);
        else toast('Switter 저장에 실패했어요. 브라우저 저장 공간을 확인해 주세요.');
    });
    return saving;
}
function saveDb() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeDb, 300);
}
function settings() {
    const all = ctx().extensionSettings;
    all[MODULE] = { ...DEFAULTS, ...(all[MODULE] || {}) };
    return all[MODULE];
}
function setSetting(k, v) { settings()[k] = v; ctx().saveSettingsDebounced(); }

// ───────────────────────── 도우미 ─────────────────────────
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi, def) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : def);
const charByKey = (key) => ctx().characters.find((c) => c.avatar === key);
// 실리가 카드를 가볍게만 불러 둔 경우(shallow) 전체 내용을 불러옴
async function full(...keys) {
    const c = ctx();
    for (const k of keys) {
        const i = c.characters.findIndex((x) => x.avatar === k);
        if (i >= 0 && c.characters[i].shallow) { try { await c.unshallowCharacter(i); } catch { /* 그대로 */ } }
    }
}
const meName = () => db.me.name || ctx().name1 || 'User';
const meHandle = () => db.me.handle || (meName().toLowerCase().replace(/[^a-z0-9_]/g, '') || 'me');
const cleanHandle = (h) => String(h || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_.]/g, '').slice(0, 20);
function parseJSON(raw) {
    const t = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
    const a = t.indexOf('{'), b = t.lastIndexOf('}'), la = t.indexOf('[');
    if (la >= 0 && (a < 0 || la < a)) {   // [ ... ] 로만 답한 경우 (답글 목록)
        try { const arr = JSON.parse(t.slice(la, t.lastIndexOf(']') + 1)); if (Array.isArray(arr)) return { replies: arr, handles: arr }; } catch { /* 아래로 */ }
    }
    if (a < 0 || b <= a) return {};
    try { return JSON.parse(t.slice(a, b + 1)); } catch { return {}; }
}
// JSON 답: 필요한 값이 없으면 한 번 더 받고, 그래도 없으면 오류
async function askJSON(system, user, len, temp, need) {
    for (let i = 0; i < 2; i++) {
        const j = parseJSON(await llm(system, user, len, temp));
        if (j[need] != null && j[need] !== '') return j;
    }
    throw new Error('모델 답을 읽지 못했어요');
}
const validTz = (z) => { try { return !!z && !!new Intl.DateTimeFormat('en-US', { timeZone: String(z) }); } catch { return false; } };

// ── 페르소나: 계정 설정에서 고른 것 → 캐릭터에 연결된 페르소나 → 지금 페르소나 ──
function connectedPersona(key) {
    const pu = ctx().powerUserSettings || {};
    return Object.entries(pu.persona_descriptions || {}).find(([, d]) => d?.connections?.some((c) => c.type === 'character' && c.id === key))?.[0] || '';
}
function personaFor(key) {
    const pu = ctx().powerUserSettings || {};
    const pick = db.accounts[key]?.persona;
    const avatar = (pick && pu.personas?.[pick] ? pick : '') || connectedPersona(key);
    if (avatar && pu.personas?.[avatar]) return { avatar, name: pu.personas[avatar], desc: pu.persona_descriptions?.[avatar]?.description || '' };
    const cur = user_avatar || '';
    return { avatar: cur, name: ctx().name1 || 'User', desc: pu.persona_descriptions?.[cur]?.description || pu.persona_description || '' };
}
function fill(text, ch) {
    const u = ch ? personaFor(ch.avatar).name : meName();
    return String(text || '').replace(/\{\{char\}\}/gi, ch?.name || '').replace(/\{\{user\}\}/gi, u);
}
function cardText(ch, max = 3000) {
    const parts = [ch.description, ch.personality, ch.scenario].map((x) => fill(x, ch).trim()).filter(Boolean);
    return parts.join('\n\n').slice(0, max);
}
const avatarUrl = (key) => (key === 'me' ? db.me.avatar || personaAvatar() : ctx().getThumbnailUrl('avatar', key));
// 사진을 256px 정사각형으로 줄여서 저장 (브라우저 저장소)
function shrinkImage(file) {
    return new Promise((ok, no) => {
        const img = new Image();
        img.onload = () => {
            const n = 256, cv = document.createElement('canvas'); cv.width = cv.height = n;
            const sz = Math.min(img.naturalWidth, img.naturalHeight);
            cv.getContext('2d').drawImage(img, (img.naturalWidth - sz) / 2, (img.naturalHeight - sz) / 2, sz, sz, 0, 0, n, n);
            URL.revokeObjectURL(img.src);
            ok(cv.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => no(new Error('사진을 못 읽었어요'));
        img.src = URL.createObjectURL(file);
    });
}
function personaAvatar() {
    const a = user_avatar || '';
    return a ? ctx().getThumbnailUrl('persona', a) : '';
}
function who(key) {
    if (key === 'me') return { key, name: meName(), handle: meHandle() };
    const a = db.accounts[key];
    const ch = charByKey(key);
    if (ch && a && a.name !== ch.name) { a.name = ch.name; saveDb(); }
    return { key, name: ch?.name || a?.name || key.replace(/\.[a-z]+$/i, ''), gone: !ch, handle: a?.handle || (ch?.name || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '') };
}
function keyByHandle(h) {
    const x = cleanHandle(h);
    if (!x) return null;
    if (x === meHandle().toLowerCase()) return 'me';
    return Object.keys(db.accounts).find((k) => db.accounts[k].handle.toLowerCase() === x) || null;
}
// 아이디 중복 (대소문자 무시, 내 계정 포함). except = 자기 자신
function handleTaken(h, except) {
    const x = cleanHandle(h);
    if (!x) return false;
    if (except !== 'me' && x === meHandle().toLowerCase()) return true;
    return Object.keys(db.accounts).some((k) => k !== except && String(db.accounts[k].handle || '').toLowerCase() === x);
}
function freeHandle(h, except) {
    let x = cleanHandle(h) || 'user', i = 2;
    const base = x.slice(0, 17);
    while (handleTaken(x, except)) x = `${base}${i++}`;
    return x;
}

// ───────────────────────── 모델 호출 ─────────────────────────
let mainBusy = false;   // 본편 답장 만드는 중에는 알아서 올리기 쉼
let queue = Promise.resolve();
// 추가 시스템 프롬프트: 시스템 맨 앞 / 시스템 맨 뒤 / 내용 안 깊이 N (끝에서 N번째 묶음 앞). 같은 자리는 순서 작은 것부터
function withInject(system, user) {
    const list = (settings().inject || []).filter((x) => x && x.on !== false && String(x.text || '').trim())
        .map((x, i) => ({ ...x, i })).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a.i - b.i);
    if (!list.length) return [system, user];
    const txt = (pos) => list.filter((x) => (x.pos || 'after') === pos).map((x) => String(x.text).trim());
    const before = txt('before'), after = txt('after');
    let sys = [...before, system, ...after].join('\n\n');
    const deep = list.filter((x) => x.pos === 'depth');
    let usr = user;
    if (deep.length) {
        const parts = String(user).split(/\n\n(?=\[)/);
        const at = new Map();
        for (const x of deep) {
            const d = Math.max(0, Math.min(parts.length, Math.round(Number(x.depth) || 0)));
            const idx = parts.length - d;
            at.set(idx, [...(at.get(idx) || []), String(x.text).trim()]);
        }
        const out = [];
        for (let i = 0; i <= parts.length; i++) { if (at.has(i)) out.push(...at.get(i)); if (i < parts.length) out.push(parts[i]); }
        usr = out.join('\n\n');
    }
    return [sys, usr];
}
function llm(system, user, len = 700, temp, { raw = false } = {}) {
    if (!raw) [system, user] = withInject(system, user);
    // 한 번에 하나씩 (본편 연결을 같이 쓰니까)
    // 생각하는 모델은 생각에 토큰을 먼저 써서 짧게 주면 빈 답이 옴 → 넉넉히, 비면 한 번 더 길게
    const run = async () => {
        let out = '';
        for (const n of [Math.max(len, 2000), Math.max(len * 3, 6000)]) {
            try { out = await once(n); } catch (e) { if (!/no message generated|empty/i.test(String(e?.message || e))) throw e; out = ''; }
            if (out) break;
        }
        if (!out) throw new Error('모델이 빈 답을 줬어요');
        return out;
    };
    const once = async (len) => {
        const c = ctx();
        const id = settings().profile;
        let r;
        if (id && c.ConnectionManagerRequestService) {
            // 연결 프로필의 API·모델만 쓰고, 프로필에 묶인 프리셋 프롬프트는 넣지 않음
            r = await c.ConnectionManagerRequestService.sendRequest(id,
                [{ role: 'system', content: system }, { role: 'user', content: user }], len,
                { includePreset: false, stream: false, extractData: true }, temp != null ? { temperature: temp } : {});
            r = typeof r === 'string' ? r : r?.content ?? '';
        } else {
            r = await c.generateRaw({ systemPrompt: system, prompt: user, responseLength: len });
        }
        return String(r || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
}

// ── 언어: 캐릭터마다 ('' = 기본 글 언어). 한국어는 번역 없음 ──
const LANGS = { '': '기본 설정대로', English: '영어', Korean: '한국어', Japanese: '일본어', Chinese: '중국어', Spanish: '스페인어', French: '프랑스어', German: '독일어', Italian: '이탈리아어', Portuguese: '포르투갈어', Russian: '러시아어' };
const langOf = (key) => (key === 'me' ? 'Korean' : db.accounts[key]?.lang || settings().lang || 'English');
const isKorean = (l) => /^(korean|한국어)$/i.test(String(l).trim());
const needKo = (key) => settings().translate && !isKorean(langOf(key));
const koOnly = (t) => { const h = (String(t).match(/[가-힣]/g) || []).length, a = (String(t).match(/[A-Za-z぀-ヿ一-鿿]/g) || []).length; return h > 0 && h / (h + a) > 0.85; };

// 한국어 번역 (여러 줄 한 번에)
const DEFAULT_TR_PROMPT = `Translate posts and replies from a short-post app (like Twitter) into Korean, the way a Korean user would actually write them on Korean Twitter.
- Match each writer's voice: casual posts become casual 반말 internet Korean; only polite or formal accounts use 존댓말. Keep their personality — blunt, playful, cold, flirty, smug, awkward.
- Slang, swearing, memes and abbreviations: use natural Korean equivalents of the same strength (e.g. laughing → ㅋㅋ, shock → 헐/와). Don't tone anything down, and don't explain jokes.
- Translate the meaning and feeling, not word by word. Don't add, drop or soften anything.
- Keep @usernames, #hashtags, emoji, URLs and people's names exactly as written.`;
const TR_FORMAT = `Input lines are numbered; " / " marks a line break. Output the same numbers, one translated line each (keep " / " for line breaks), nothing else.`;
function readTr(raw, todo) {
    const t = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```[a-z]*\n?/gi, '');
    let cur = null;
    const got = new Map();
    for (const line0 of t.split('\n')) {
        const line = line0.replace(/\*\*/g, '').trim();
        if (!line) continue;
        const m = line.match(/^(?:\[(\d+)\]|(\d+)\s*[.):：\-]|#(\d+)[.:]?)\s*(.*)$/);
        if (m) { cur = Number(m[1] || m[2] || m[3]); got.set(cur, m[4].trim()); }
        else if (cur && got.has(cur)) got.set(cur, `${got.get(cur)} / ${line}`);   // 줄을 나눠 답한 경우
    }
    if (!got.size && todo.length === 1 && /[가-힣]/.test(t)) got.set(1, t.trim());   // 번호 없이 한 줄만
    for (const [n, v] of got) { const x = todo[n - 1]; if (x && v && /[가-힣]/.test(v)) x.ko = v.replace(/^["“]|["”]$/g, '').replace(/ \/ /g, '\n').trim(); }
}
async function translate(items) {
    let todo = items.filter((x) => x.text && !x.ko && needKo(x.by) && !koOnly(x.text));
    for (let i = 0; i < 2 && todo.length; i++) {
        try {
            const raw = await llm((settings().trPrompt || DEFAULT_TR_PROMPT) + '\n\n' + TR_FORMAT, todo.map((x, j) => `${j + 1}. ${x.text.replace(/\n/g, ' / ')}`).join('\n'), Math.max(600, 300 + todo.reduce((n, x) => n + x.text.length, 0) * 3), 0.3, { raw: true });
            readTr(raw, todo);
        } catch (e) { console.warn('[Switter] 번역 실패', e); }
        todo = todo.filter((x) => !x.ko);   // 빠진 것만 한 번 더
    }
}

// ───────────────────────── 본편 기억 (읽기만) ─────────────────────────
const storyCache = new Map();   // key → { at, text }
async function recentStory(key) {
    const n = Number(settings().memoryMsgs) || 0;
    const ch = charByKey(key);
    if (!ch || n <= 0) return '';
    const c = ctx();
    let msgs = null;
    if (c.characterId !== undefined && c.characters[c.characterId]?.avatar === key && !c.groupId) {
        msgs = c.chat;
    } else {
        const ck = `${key}#${ch.chat}#${n}`;
        const hit = storyCache.get(ck);
        if (hit && Date.now() - hit.at < 10 * 60_000) return hit.text;
        if (!ch.chat) return '';
        try {
            const r = await fetch('/api/chats/get', {
                method: 'POST', headers: c.getRequestHeaders(), cache: 'no-cache',
                body: JSON.stringify({ ch_name: ch.name, file_name: ch.chat, avatar_url: ch.avatar }),
            });
            msgs = r.ok ? await r.json() : [];
        } catch { msgs = []; }
    }
    const U = personaFor(key).name;
    const lines = (msgs || []).filter((m) => m && typeof m.mes === 'string' && !m.is_system).slice(-n)
        .map((m) => `${m.is_user ? m.name || U : m.name || ch.name}: ${m.mes.replace(/\s+/g, ' ').slice(0, 500)}`);
    const text = lines.join('\n').slice(-6000);
    if (!(c.characterId !== undefined && c.characters[c.characterId]?.avatar === key && !c.groupId)) storyCache.set(`${key}#${ch.chat}#${n}`, { at: Date.now(), text });
    return text;
}

// ───────────────────────── 로어북 (카드에 연결된 것 + 추가 로어북) ─────────────────────────
// 늘 켜진 항목 + 키워드가 걸린 항목만 (실리처럼 키워드 검색)
const bookCache = new Map();   // name → { at, entries }
async function loadBook(name) {
    const hit = bookCache.get(name);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.entries;
    let entries = [];
    try {
        const data = await ctx().loadWorldInfo(name);
        entries = Object.values(data?.entries || {}).filter((e) => e && !e.disable && String(e.content || '').trim());
    } catch { /* 없는 로어북 */ }
    bookCache.set(name, { at: Date.now(), entries });
    return entries;
}
function booksOf(ch) {
    const books = [];
    if (ch.data?.extensions?.world) books.push(ch.data.extensions.world);
    try {
        const file = getCharaFilename(ctx().characters.indexOf(ch));
        const extra = world_info?.charLore?.find((e) => e.name === file)?.extraBooks || [];
        books.push(...extra);
    } catch { /* 추가 로어북 없음 */ }
    return [...new Set(books.filter(Boolean))];
}
function keyHit(key, text, e) {
    const k = String(key || '').trim();
    if (!k) return false;
    const re = k.match(/^\/(.+)\/([a-z]*)$/i);
    if (re) { try { return new RegExp(re[1], re[2]).test(text); } catch { return false; } }
    const cs = e.caseSensitive === true;
    const hay = cs ? text : text.toLowerCase(), needle = cs ? k : k.toLowerCase();
    if (e.matchWholeWords === false || !/^[\w\s'-]+$/.test(needle)) return hay.includes(needle);
    return new RegExp(`(?:^|\\W)${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\W)`).test(hay);
}
async function loreFor(ch, scan, max = 2500) {
    if (!settings().lore) return '';
    const picked = [];
    for (const name of booksOf(ch)) {
        for (const e of await loadBook(name)) {
            const keys = Array.isArray(e.key) ? e.key : [];
            let on = e.constant === true || keys.some((k) => keyHit(k, scan, e));
            const sec = Array.isArray(e.keysecondary) ? e.keysecondary.filter(Boolean) : [];
            if (on && !e.constant && e.selective && sec.length) {
                const hits = sec.filter((k) => keyHit(k, scan, e)).length;
                const logic = Number(e.selectiveLogic) || 0;   // 0 AND ANY · 1 NOT ALL · 2 NOT ANY · 3 AND ALL
                on = logic === 0 ? hits > 0 : logic === 1 ? hits < sec.length : logic === 2 ? hits === 0 : hits === sec.length;
            }
            if (on) picked.push(e);
        }
    }
    picked.sort((a, b) => (b.order ?? 100) - (a.order ?? 100));
    let out = '';
    for (const e of picked) {
        const t = fill(e.content, ch).trim();
        if (out.length + t.length > max) continue;
        out += (out ? '\n\n' : '') + t;
    }
    return out;
}
// ── 캐릭터끼리 관계: 프로필 → 관계에서 고름 (두 사람 같은 값) ──
// 고르지 않았으면 카드에 상대 이름이 나올 때만 아는 사이로 봄
const REL_TYPES = { family: ['가족', 'family'], close: ['친한 친구', 'close friend'], friend: ['친구', 'friend'], coworker: ['동료', 'colleague / teammate'], acq: ['아는 사이', 'acquaintance'], stranger: ['모르는 사이', 'stranger'], hostile: ['적대감', 'hostile — they dislike each other'] };
const relKey = (a, b) => `${a}>${b}`;
const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 상대의 풀네임: 카드 이름에 성이 있으면 그대로, 없으면 상대 자기 카드에서 "이름 성" 꼴을 찾음
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const fullNameCache = new Map();
function fullNameOf(ch) {
    const name = String(ch.name || '').trim();
    if (CJK.test(name)) return name.length >= 3 ? name : '';   // 한·중·일 이름: 세 글자 이상 통째로만
    const parts = name.split(/\s+/);
    if (parts.length >= 2) return name;
    if (fullNameCache.has(ch.avatar)) return fullNameCache.get(ch.avatar);
    const text = [ch.description, ch.personality, ch.scenario].join('\n');
    const cnt = new Map();
    for (const m of text.matchAll(new RegExp(`\\b${reEsc(name)}\\s+([A-Z][a-z]{2,})\\b`, 'g'))) cnt.set(m[1], (cnt.get(m[1]) || 0) + 1);
    const best = [...cnt.entries()].sort((x, y) => y[1] - x[1])[0];
    const full = best ? `${name} ${best[0]}` : '';
    fullNameCache.set(ch.avatar, full);
    return full;
}
// a의 카드에 b가 (동명이인이 아닌) 같은 사람으로 나오는 문장. 같은 사람인지 모르면 ''
function fromCard(a, b) {
    const ca = charByKey(a), cb = charByKey(b);
    if (!ca || !cb) return '';
    const full = fullNameOf(cb);
    if (!full) return '';
    const text = fill([ca.description, ca.personality, ca.scenario].join('\n'), ca);
    const sur = CJK.test(full) ? '' : full.split(/\s+/).slice(-1)[0];
    const pats = [full, ...(sur && sur.length >= 3 ? [sur] : [])];
    const re = CJK.test(full) ? new RegExp(reEsc(full)) : new RegExp(`(^|[^A-Za-z])(${pats.map(reEsc).join('|')})(?![A-Za-z])`, 'i');
    const hit = text.split(/\n+|(?<=[.!?])\s+/).map((x) => x.replace(/^[\s\-*•#]+/, '').trim()).find((x) => re.test(x));
    return hit ? hit.slice(0, 200) : '';
}
// 이름만 같고 같은 사람인지 모르는 경우 (관계 화면 안내용)
function sameNameOnly(a, b) {
    const ca = charByKey(a), cb = charByKey(b);
    if (!ca || !cb || fromCard(a, b)) return false;
    const first = String(cb.name || '').trim().split(/\s+/)[0];
    if (first.length < 2) return false;
    const text = [ca.description, ca.personality, ca.scenario].join('\n');
    return CJK.test(first) ? text.includes(first) : new RegExp(`(^|[^A-Za-z])${reEsc(first)}(?![A-Za-z])`, 'i').test(text);
}
const relType = (a, b) => { const t = db.rels?.[relKey(a, b)]; return typeof t === 'string' && REL_TYPES[t] ? t : ''; };
const relVer = new Map();   // 두 사람 관계를 바꾼 횟수 (생성 도중 바뀌면 그 답글은 버림)
const pairKey = (a, b) => [a, b].sort().join('|');
function setRelType(a, b, t) {
    db.rels ||= {};
    for (const k of [relKey(a, b), relKey(b, a)]) { if (REL_TYPES[t]) db.rels[k] = t; else delete db.rels[k]; }
    relVer.set(pairKey(a, b), (relVer.get(pairKey(a, b)) || 0) + 1);
    // 아직 안 보인 두 사람 사이 답글(과 거기 달린 답글)은 옛 관계로 쓴 거라 지움
    const now = Date.now();
    const byId = new Map(db.posts.map((p) => [p.id, p]));
    const kill = db.posts.filter((r) => r.parentId && r.at > now && [a, b].includes(r.by) && [a, b].includes(byId.get(r.parentId)?.by ?? byId.get(r.rootId)?.by)).map((r) => r.id);
    if (kill.length) kill.forEach(removePost);
    saveDb();
}
function knows(a, b) {
    const t = relType(a, b);
    if (a === 'me' || b === 'me') return !!t && t !== 'stranger';
    if (t) return t !== 'stranger';
    return !!(fromCard(a, b) || fromCard(b, a));
}
// 프롬프트용: "close friend — (카드 문장)"
function relLine(a, b) {
    const t = relType(a, b);
    const card = a !== 'me' && b !== 'me' ? fromCard(a, b) : '';
    const base = t ? REL_TYPES[t][1] : 'they know each other';
    return card ? `${base} (${charByKey(a).name}'s notes: ${card})` : base;
}

// ───────────────────────── 계정 ─────────────────────────
const ACCOUNT = `Make a social media account for this character, as if they really used a short-post app (like Twitter) in their own world.
- handle: the username THEY would pick — it should feel like them (personality, nickname, hobby, humor, ego). Not just name+numbers. Lowercase letters/numbers/underscores/dots, 4–20 chars, no @.
- bio: the self-introduction they'd actually type into their own profile — what THEY choose to say about themselves (school/job/team, a quip, a motto, interests, emoji, or something deliberately vague), in their own words and typing style, {{lang}}, under 100 chars. Not an outside description of their personality, not a list of traits about them.
Answer with JSON only: {"handle":"","bio":""}`;
const HANDLES = `Suggest usernames this character would make for themselves on a short-post app (like Twitter). Each should feel like THEM — personality, nicknames, hobbies, in-jokes, ego or humor — varied in style, not just their name plus numbers. Lowercase, letters/numbers/underscores/dots, 4–20 chars, no @.
Answer with JSON only: {"handles":["...","...","...","...","..."]}`;
const HABITS = `Decide this character's habits on a short-post app (like Twitter), based on their personality, life and world.
- "known": chance (0–100) they reply to a post by someone they know. Chatty, social, teasing, protective, attention-loving people reply a lot (40–80); busy, private, cold, shy or proud people rarely (5–25).
- "stranger": chance (0–30) they reply to a post by a stranger. 0 if they'd never talk to strangers online; higher only for very outgoing, nosy, argumentative or friendly people.
- "perDay": how many posts a day they'd usually make (0–6, halves allowed). 0 for someone who basically never posts; 0.5 = every other day.
- "followers": how many followers their account would realistically have. Judge fame inside THEIR world (a school, team or family famous there counts, even if fictional). Influencer, celebrity or star athlete: tens of thousands to millions; popular student: a few hundred to a few thousand; private or quiet: a few dozen to a couple hundred.
- "home": where they live — city/town or area AND country; never leave out the country.
- "tz": IANA time zone for that place (e.g. America/Chicago), "" if it's a fictional world without one.
- "why": one short, natural Korean sentence (plain 한국어, no made-up words) explaining the numbers.
Answer with JSON only: {"known":0,"stranger":0,"perDay":1,"followers":0,"home":"","tz":"","why":""}`;

async function aboutText(key) {
    const ch = charByKey(key);
    const lore = await loreFor(ch, [ch.name, ch.description, ch.personality, 'home, city, country, school, job, family'].join('\n'), 2000);
    return [`[About ${ch.name}]\n${cardText(ch, 4000)}`, lore && `[World notes]\n${lore}`].filter(Boolean).join('\n\n');
}
async function makeAccount(key) {
    await full(key);
    const ch = charByKey(key);
    if (!ch) throw new Error('캐릭터를 찾을 수 없어요');
    const j = await askJSON(ACCOUNT.replace('{{lang}}', langOf(key)), `[${ch.name}]\n${cardText(ch)}`, 400, 0.8, 'handle');
    return { handle: freeHandle(cleanHandle(j.handle || ch.name) || `user${Math.floor(rand(1000, 9999))}`, key), bio: String(j.bio || '').slice(0, 160) };
}
async function decideHabits(key) {
    const a = db.accounts[key];
    if (!a) return;
    const j = await askJSON(HABITS, await aboutText(key), 500, 0.4, 'known');
    a.replyKnown = Math.round(clamp(j.known, 0, 100, 30));
    a.replyStranger = Math.round(clamp(j.stranger, 0, 30, 5));
    a.perDayRec = Math.round(clamp(j.perDay, 0, 6, 2) * 2) / 2;
    if (!a.perDaySet) a.perDay = a.perDayRec;
    a.followers = Math.round(clamp(j.followers, 0, 50_000_000, 150));
    a.home = String(j.home || '').slice(0, 80);
    a.tz = validTz(j.tz) ? j.tz : '';
    a.why = String(j.why || '').slice(0, 200);
    saveDb();
}
// 글 언어를 바꾸면 소개도 그 언어로 (뜻·말투 그대로)
const REBIO = `Rewrite this social media bio in {{lang}}, the way this person would write it themselves in that language. Keep the meaning, tone, emoji and length. Output only the bio.`;
async function rewriteBio(key) {
    const a = db.accounts[key], ch = charByKey(key);
    if (!a?.bio || !ch) return;
    view.busy = 'bio:' + key; render();
    try {
        const t = String(await llm(REBIO.replace('{{lang}}', langOf(key)), `[${ch.name}]\n${cardText(ch, 1500)}\n\n[Bio]\n${a.bio}`, 300, 0.5)).replace(/^["“]|["”]$/g, '').trim();
        if (t && t.length <= 200) { a.bio = t; saveDb(); }
    } finally { view.busy = ''; }
}
async function suggestHandles(key) {
    const ch = charByKey(key);
    const j = await askJSON(HANDLES, `[${ch.name}]\n${cardText(ch)}`, 300, 1, 'handles');
    return (Array.isArray(j.handles) ? j.handles : []).map(cleanHandle).filter((h) => h.length >= 3 && !handleTaken(h, key)).slice(0, 6);
}
async function follow(key) {
    if (db.accounts[key]) return db.accounts[key];
    const acc = await makeAccount(key);
    if (db.accounts[key]) return db.accounts[key];
    acc.handle = freeHandle(acc.handle, key);
    db.accounts[key] = { ...acc, name: charByKey(key)?.name || '', auto: true, perDay: 2, followers: 150, replyKnown: 30, replyStranger: 5, home: '', tz: '', why: '', lang: '', followedAt: Date.now(), nextAt: Date.now() + rand(20, 120) * 60_000 };
    saveDb();
    // 활동·답글 성향도 같이 정하고 끝냄 (팔로우 버튼이 그동안 돌아감)
    try { await decideHabits(key); } catch (e) { console.warn('[Switter] 성향 정하기 실패', e); toast('활동·답글 성향은 못 정했어요. 계정 설정에서 다시 정하기를 눌러 주세요.'); }
    return db.accounts[key];
}
// 팔로우 끊기: 고른 관계와 이미 보인 글은 남기고, 아직 안 보인(예약된) 글·답글은 지움
function unfollow(key) {
    delete db.accounts[key];
    const now = Date.now();
    db.posts.filter((p) => p.by === key && p.at > now).map((p) => p.id).forEach(removePost);
    saveDb();
}
// 생성이 끝났을 때: 그 사이 팔로우를 끊었거나 다시 팔로우했거나 글을 다 지웠으면 버림
const stamp = (key) => ({ gen, f: key === 'me' ? 'me' : db.accounts[key]?.followedAt });
const still = (key, s) => s.gen === gen && (key === 'me' || (db.accounts[key] && db.accounts[key].followedAt === s.f));

// ───────────────────────── 활동 만들기 (글·답글·재게시·좋아요·소개 바꾸기) ─────────────────────────
function localTime(a, opts) {
    try { return new Intl.DateTimeFormat('en-US', { ...opts, ...(a?.tz ? { timeZone: a.tz } : {}) }).format(new Date()); } catch { return new Intl.DateTimeFormat('en-US', opts).format(new Date()); }
}
// 남들이 최근에 올린 글 (답글·리포스트·좋아요 대상)
function timelineFor(key) {
    const now = Date.now();
    return db.posts.filter((p) => !p.parentId && p.by !== key && p.at <= now && now - p.at < 3 * 86400_000 && (p.text || p.repostOf))
        .sort((a, b) => b.at - a.at).slice(0, 8);
}
const threadOf = (p) => p.threadId || p.id;   // 같은 일을 이어 쓴 글 묶음 (첫 글 id)
const excerpt = (p) => String(p.text || db.posts.find((x) => x.id === p.repostOf)?.text || '').replace(/\s+/g, ' ').slice(0, 140);
// 대상 글: 모델에게 보여 준 타임라인 번호로만 (아이디가 적혀 있으면 맞는지도 봄). 못 찾으면 없음
function targetOf(it, tl) {
    const p = it.num >= 1 ? tl[it.num - 1] : null;
    if (!p) return null;
    if (it.target && keyByHandle(it.target) && keyByHandle(it.target) !== p.by) return null;
    return db.posts.includes(p) ? p : null;   // 그 사이 지워졌으면 취소
}
// 이 사람이 이 글에 답글을 달아도 되나: 아는 사이 % / 모르는 사이 % (0이면 안 됨)
function replyChance(k, toKey) {
    const a = db.accounts[k];
    if (!a) return 0;
    return knows(k, toKey) ? a.replyKnown ?? 30 : a.replyStranger ?? 5;
}
const rolled = (pct) => pct > 0 && Math.random() * 100 < pct;
const repliedTo = (k, postId) => db.posts.some((x) => x.by === k && x.parentId === postId);   // 예약된 답글 포함
// 형식대로 쓴 글을 항목으로 나눠 읽기
function parseActivity(raw) {
    const items = [];
    const blocks = String(raw).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```[a-z]*\n?/gi, '').split(/^\s*(?:\*{3,}|-{3,}|_{3,})\s*$/m);
    for (const b of blocks) {
        const lines = b.split('\n').map((l) => l.trim()).filter(Boolean)
            .filter((l) => !/^#{1,6}\s/.test(l))
            .filter((l) => !/^\*\*[^*]+\*\*\s*@\S+/.test(l) && !/^@\S+\s*·/.test(l));   // 머리줄 (**이름** @아이디 · 시간)
        if (!lines.length) continue;
        const it = { type: 'post', target: '', num: 0, body: [], quote: [], actions: [], link: '' };
        for (const l of lines) {
            let m;
            if ((m = l.match(/^\[(Reply|Repost|Like)\s*:\s*(?:#(\d+))?\s*@?([^\]\s]*)\s*\]/i))) { it.type = m[1].toLowerCase(); it.num = m[2] ? Number(m[2]) : 0; it.target = m[3]; const rest = l.slice(m[0].length).trim(); if (rest) it.body.push(rest); }
            else if ((m = l.match(/^\[Action\s*:\s*([^\]]+)\]$/i))) it.actions.push(m[1].trim());
            else if ((m = l.match(/^\[Link\s*:\s*([^\]]+)\]$/i))) it.link = m[1].trim();
            else if ((m = l.match(/^\[Thread\s*:\s*#?(\d+)\s*\]/i))) { it.thread = Number(m[1]); const rest = l.slice(m[0].length).trim(); if (rest) it.body.push(rest); }
            else if (/^\[Media\s*:/i.test(l)) continue;
            else if (/^>/.test(l)) it.quote.push(l.replace(/^>\s*/, '').replace(/^["“]|["”]$/g, ''));
            else it.body.push(l);
        }
        items.push(it);
    }
    return items;
}

async function draft(key, force = false) {
    await full(key, ...Object.keys(db.accounts));
    const ch = charByKey(key), a = db.accounts[key];
    if (!ch || !a) throw new Error('팔로우한 캐릭터만 글을 쓸 수 있어요');
    const story = await recentStory(key);
    const U = personaFor(key).name;
    const now0 = Date.now();
    const ownAll = db.posts.filter((p) => p.by === key && !p.parentId && p.text && p.at <= now0).sort((x, y) => x.at - y.at);
    const mine = ownAll.slice(-8);
    const older = ownAll.slice(0, -8).filter((p) => now0 - p.at < 7 * 86400_000).slice(-20);
    const ago = (t) => { const h = (now0 - t) / 3600_000; return h < 1 ? `${Math.max(1, Math.round(h * 60))}m ago` : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`; };
    const label = (k) => `@${who(k).handle}${k === key ? ' (you)' : knows(key, k) ? ` (${who(k).name}, ${relLine(key, k)})` : ` (${who(k).name}, stranger)`}`;
    const st = stamp(key);
    const under = (id) => db.posts.filter((r) => r.rootId === id && r.parentId && r.at <= now0).sort((x, y) => x.at - y.at).slice(-6);
    const mineText = mine.map((p, i) => `#${i + 1} (${ago(p.at)}) ${p.text.replace(/\n/g, ' / ')}${under(p.id).map((r) => `\n   ↳ ${label(r.by)}: ${r.text.replace(/\n/g, ' / ')}`).join('')}`).join('\n');
    // 남의 글에 내가 단 답글에 붙은 반응
    const myReplies = db.posts.filter((r) => r.by === key && r.parentId && now0 - r.at < 3 * 86400_000);
    const answered = myReplies.map((r) => ({ r, got: db.posts.filter((x) => x.parentId === r.id && x.by !== key && x.at <= now0) })).filter((x) => x.got.length).slice(-4)
        .map(({ r, got }) => { const root = db.posts.find((p) => p.id === r.rootId); return `On ${root ? `${label(root.by)}'s post "${excerpt(root).slice(0, 80)}"` : 'a post'}, you replied: ${r.text}${got.map((g) => `\n   ↳ ${label(g.by)}: ${g.text}`).join('')}`; }).join('\n');
    const tl = timelineFor(key);
    const canReply = new Set(tl.filter((p) => !repliedTo(key, p.id) && rolled(replyChance(key, p.by))).map((p) => p.id));
    const handle = (k) => who(k).handle;
    const scan = [story.slice(-2500), a.bio, mine.map((p) => p.text).join('\n'), tl.map(excerpt).join('\n')].join('\n');
    const lore = await loreFor(ch, scan);
    const persona = personaFor(key);
    const fillAll = (t) => t.replace(/\{\{char\}\}/g, ch.name).replace(/\{\{user\}\}/g, U).replace(/\{\{handle\}\}/g, a.handle);
    const sys = fillAll((settings().postPrompt || DEFAULT_POST_PROMPT) + '\n\n' + APP_RULES)
        .replace('{{clock}}', localTime(a, { hour: '2-digit', minute: '2-digit', hour12: false }))
        .replace('{{time}}', localTime(a, { weekday: 'long', hour: 'numeric', minute: '2-digit' }))
        .replace('{{lang}}', `Write in ${langOf(key)}.`)
        + (force ? '\n- Post something now: at least one Original Post.' : '');
    const user = [
        `[About ${ch.name}]\n${cardText(ch)}`,
        lore && `[World notes]\n${lore}`,
        persona.desc && `[${U} — the person ${ch.name} talks with in the main story]\n${fill(persona.desc, ch).slice(0, 1200)}`,
        `[${ch.name}'s account] @${a.handle}${a.home ? ` · lives in ${a.home}` : ''}\nBio: ${a.bio || '(empty)'}`,
        story && `[Recent events in ${ch.name}'s life — the main story]\n${story}`,
        `[${ch.name}'s recent posts (#number for a thread follow-up) and the replies under them — don't repeat]\n${mineText || '(none yet)'}`,
        older.length && `[Already posted about this week — pick something else]\n${older.map((p) => `- ${excerpt(p).slice(0, 70)}`).join('\n')}`,
        answered && `[Replies to ${ch.name}'s replies on others' posts]\n${answered}`,
        tl.length && `[Timeline — recent posts by others]\n${tl.map((p, i) => `#${i + 1} @${handle(p.by)} (${who(p.by).name}, ${knows(key, p.by) ? relLine(key, p.by) : `stranger${p.by === 'me' ? '' : ''} — only their public profile${p.by === 'me' && db.me.bio ? ` (bio: "${db.me.bio}")` : p.by !== 'me' && db.accounts[p.by]?.bio ? ` (bio: "${db.accounts[p.by].bio}")` : ''}`})${canReply.has(p.id) ? '' : ' [no reply]'}: ${excerpt(p)}`).join('\n')}`,
    ].filter(Boolean).join('\n\n');
    const raw = await llm(sys, user, 900, 0.95);
    if (!still(key, st)) return null;   // 그 사이 팔로우를 끊었거나 글을 다 지움
    const items = parseActivity(raw).slice(0, 3);
    const made = [];
    const now = Date.now();
    let t = now;
    let bioDone = false;
    for (const it of items) {
        const body = it.body.join('\n').trim().slice(0, 1000);
        // 바이오 바꾸기 (글 올릴 때 한 번까지)
        for (const act of it.actions) {
            const m = act.match(/^Updated bio\s*\|\s*["“]?(.+?)["”]?$/i);
            if (m && !bioDone) { a.bio = m[1].slice(0, 160); bioDone = true; }
        }
        if (it.type === 'like') {
            const p = targetOf(it, tl);
            if (p) { if (p.by === 'me' && !p.likedBy?.includes(key)) notify(key, `${who(key).name}님이 내 글을 좋아해요`, p.text); p.likedBy = [...new Set([...(p.likedBy || []), key])]; }
            continue;
        }
        if (it.type === 'reply') {
            const p = targetOf(it, tl);
            if (!p || !body || !canReply.has(p.id) || repliedTo(key, p.id)) continue;   // 확률에 안 걸린 글·이미 단 글에는 안 담
            const r = { id: uid(), by: key, text: body, ko: '', at: (t += 1000), parentId: p.id, rootId: p.id, likes: Math.round(rand(0, 8)) };
            db.posts.push(r); made.push(r);
            continue;
        }
        if (it.type === 'repost') {
            const p = targetOf(it, tl);
            if (!p || db.posts.some((x) => x.by === key && x.repostOf === (p.repostOf && !p.text ? p.repostOf : p.id))) continue;
            const r = { id: uid(), by: key, text: body, ko: '', repostOf: p.repostOf && !p.text ? p.repostOf : p.id, at: (t += 1000), likes: body ? Math.round((a.followers || 100) * rand(0.005, 0.04)) : 0 };
            db.posts.push(r); made.push(r);
            continue;
        }
        if (!body) continue;
        const prev = it.thread && mine[it.thread - 1];
        const post = { id: uid(), by: key, text: body, ko: '', link: it.link.slice(0, 200), at: (t += 1000), likes: Math.round((a.followers || 100) * rand(0.01, 0.08)), ...(prev ? { threadId: threadOf(prev) } : {}) };
        db.posts.push(post); made.push(post);
    }
    if (!made.length && !items.some((it) => it.type === 'like') && !bioDone) return null;
    await translate(made.filter((p) => p.text));
    if (!still(key, st)) { made.forEach((p) => removePost(p.id)); return null; }
    saveDb();
    render();
    checkNotes();
    for (const p of made) if (!p.parentId && p.text) planReplies(p).catch((e) => console.warn('[Switter] 답글 실패', e));
    return made[0] || { id: '' };
}

// ───────────────────────── 답글 ─────────────────────────
const REPLIES = `Write the replies that appear under this post on a short-post app (like Twitter), in the posters' own world.
- Each person listed (other than the poster) replies once, in their own voice, the way THEY see the poster — and the poster answers {{backs}}.
- Reply to what the post actually says, as public replies, true to how each person and the poster see each other.
- Someone marked "stranger" has never met the poster and only knows what's public (name, @username, bio, this post and thread). They react the way that person would to a random account — teasing, arguing, flirting, nosy or friendly, in their own voice — but never as if they've met or know private things. If their own notes mention someone with the same first name as the poster, that's a different person.
- Everyone talks the way their relationship really is: family like family, coworkers like coworkers — never like strangers when they know each other. When the poster answers a reply, they answer that specific person as who that person is to them.
- Each reply: 1–2 short sentences, under 200 characters, in that person's language (shown with each person), casual like real replies. No hashtags.
- Never write for anyone not listed.
Answer with JSON only: {"replies":[{"by":"username","to":"post" or the number of the reply being answered (1-based),"text":""}]}`;
const MAX_REPLIES = 5;
// 누가 답글을 다나: 캐릭터마다 자기 % (아는 사이 / 모르는 사이)로 따로 굴림. @로 부른 사람은 늘. 많으면 5명까지
// 글쓴이가 받아칠지도 글쓴이의 %로 한 사람씩 굴림 (2개까지)
function pickRepliers(post) {
    const text = post.text || '';
    const pool = Object.keys(db.accounts).filter((k) => k !== post.by && charByKey(k) && !repliedTo(k, post.id));
    const tagged = pool.filter((k) => new RegExp(`@${reEsc(db.accounts[k].handle)}(?![\\w.])`, 'i').test(text));
    const passed = pool.filter((k) => !tagged.includes(k) && rolled(replyChance(k, post.by))).sort(() => Math.random() - 0.5);
    const keys = [...tagged, ...passed].slice(0, Math.max(MAX_REPLIES, tagged.length));
    const backTo = post.by === 'me' ? [] : keys.filter((k) => rolled(replyChance(post.by, k))).slice(0, 2);
    return { keys, backTo };
}
const planning = new Set();   // 같은 글에 답글 만들기가 겹치지 않게
const pubInfo = (k) => `@${who(k).handle} (${who(k).name})${k === 'me' ? (db.me.bio ? ` — bio: "${db.me.bio}"` : '') : db.accounts[k]?.bio ? ` — bio: "${db.accounts[k].bio}"` : ''}`;
async function planReplies(post) {
    if (planning.has(post.id)) return;
    planning.add(post.id);
    try { await makeReplies(post); } finally { planning.delete(post.id); }
}
async function makeReplies(post) {
    await full(post.by, ...Object.keys(db.accounts));
    const { keys, backTo } = pickRepliers(post);
    if (!keys.length) return;
    const st = Object.fromEntries([post.by, ...keys].map((k) => [k, stamp(k)]));
    const ver = Object.fromEntries(keys.map((k) => [k, relVer.get(pairKey(k, post.by)) || 0]));
    const poster = who(post.by);
    const posterCh = charByKey(post.by);
    const mePost = post.by === 'me';
    const shown = post.text || excerpt(post);
    const earlier = post.threadId ? db.posts.filter((p) => p.id !== post.id && !p.parentId && threadOf(p) === post.threadId && p.at < post.at && visible(p)).sort((x, y) => x.at - y.at).map((p) => `- ${p.text}`).join('\n') : '';
    const postPart = `${earlier ? `[Earlier posts in this thread by @${poster.handle}]\n${earlier}\n\n` : ''}[The post by @${poster.handle}]\n${shown}`;
    // 로어북: 아는 사람은 글+이름으로, 모르는 사람은 글로만 (상대 이름으로 동명이인 항목이 걸리지 않게)
    const lore = async (k, scan) => (settings().lore && k !== 'me' ? await loreFor(charByKey(k), scan, 800).catch(() => '') : '');
    const known = keys.filter((k) => knows(k, post.by)), strangers = keys.filter((k) => !known.includes(k));
    const self = async (k, how, scan) => { const ch = charByKey(k), l = await lore(k, scan); return `### @${db.accounts[k].handle} (${ch.name}) — writes in ${langOf(k)}${how}\n${cardText(ch, 1200)}${l ? `\nBackground: ${l}` : ''}`; };
    const posterSelf = async (people) => {
        if (mePost) return `${pubInfo('me')} — the poster`;
        const sees = people.map((k) => `- @${db.accounts[k].handle} (${who(k).name}): ${knows(post.by, k) ? relLine(post.by, k) : 'a stranger — never met, only their public profile: ' + pubInfo(k)}`).join('\n');
        const l = await lore(post.by, `${post.text || ''}\n${people.filter((k) => knows(post.by, k)).map((k) => who(k).name).join(' ')}`);
        return `### @${poster.handle} (${poster.name}) — the poster — writes in ${langOf(post.by)}\nHow ${poster.name} sees the people replying:\n${sees}\n${cardText(posterCh, 1200)}${l ? `\nBackground: ${l}` : ''}`;
    };
    const backLine = (list) => (list.length ? `the replies from ${list.map((k) => '@' + db.accounts[k].handle).join(' and ')} (one answer each)` : 'none of them (the poster writes nothing)');
    const out = [];
    const take = (j, allowed) => {
        const mine = [], byIdx = [];
        for (const r of (Array.isArray(j.replies) ? j.replies : [])) {
            const by = keyByHandle(r.by);
            const text = String(r.text || '').trim().replace(/^["“]|["”]$/g, '');
            let m = null;
            if (by && text && allowed.includes(by)) {
                if (by === post.by) {
                    const to = Number(r.to) >= 1 ? byIdx[Number(r.to) - 1] : null;   // "to" = 몇 번째 답글에 (1부터)
                    const target = to && to.by !== post.by && backTo.includes(to.by) ? to : mine.find((x) => x.by !== post.by && backTo.includes(x.by) && !mine.some((y) => y.parentId === x.id));
                    if (target && !mine.some((y) => y.by === post.by && y.parentId === target.id)) m = { by, text, parentId: target.id, after: target };
                } else if (!mine.some((y) => y.by === by) && !out.some((y) => y.by === by)) m = { by, text, parentId: post.id };   // 한 사람 한 번
            }
            if (m) { m.id = uid(); mine.push(m); }
            byIdx.push(m);
        }
        out.push(...mine);
        return mine;
    };
    // ① 아는 사람들 (+ 내 글이면 다 같이): 글쓴이 카드까지 보고, 글쓴이가 그중 받아침
    const groupA = mePost ? keys : known;
    if (groupA.length) {
        const backsA = backTo.filter((k) => groupA.includes(k));
        const user = `[The people]\n${await posterSelf(groupA)}\n\n${(await Promise.all(groupA.map((k) => self(k, knows(k, post.by) ? ` — ${who(k).name} and ${poster.name}: ${relLine(k, post.by)}` : ' — stranger', knows(k, post.by) ? `${post.text || ''}\n${poster.name}` : post.text || '')))).join('\n\n')}\n\n${postPart}`;
        const j = await askJSON(REPLIES.replace('{{backs}}', backLine(backsA)), user, 1000, 0.85, 'replies');
        take(j, [...groupA, ...(backsA.length ? [post.by] : [])]);
    }
    // ② 모르는 사람들: 글쓴이는 공개 정보만 (카드·로어북은 안 보임)
    if (!mePost && strangers.length) {
        const user = `[The people]\n### ${pubInfo(post.by)} — the poster (public profile only)\n\n${(await Promise.all(strangers.map((k) => self(k, ' — stranger', post.text || '')))).join('\n\n')}\n\n${postPart}`;
        const j = await askJSON(REPLIES.replace('{{backs}}', 'none (the poster writes nothing here)'), user, 800, 0.85, 'replies');
        const got = take(j, strangers);
        // ③ 글쓴이가 모르는 사람 답글에 받아침: 그 사람은 공개 정보만
        const backsB = got.filter((x) => backTo.includes(x.by));
        if (backsB.length) {
            const u2 = `[The people]\n${await posterSelf(backsB.map((x) => x.by))}\n\n${postPart}\n\n[Replies from strangers — you only know their public profiles]\n${backsB.map((x, i) => `${i + 1}. ${pubInfo(x.by)}: ${x.text}`).join('\n')}`;
            const j2 = await askJSON(`Write the poster's replies back to these strangers on a short-post app (like Twitter), in the poster's own voice and language. One reply to each, 1–2 short sentences, under 200 characters. They are random accounts the poster has never met: react however the poster would (tease, ignore the vibe, flirt, argue, thank), but no familiarity. No hashtags.\nAnswer with JSON only: {"replies":[{"by":"${poster.handle}","to":1,"text":""}]}`, u2, 600, 0.85, 'replies').catch(() => ({}));
            for (const r of (Array.isArray(j2.replies) ? j2.replies : [])) {
                const tgt = backsB[Number(r.to) - 1];
                const text = String(r.text || '').trim();
                if (!tgt || !text || out.some((y) => y.by === post.by && y.parentId === tgt.id)) continue;
                out.push({ id: uid(), by: post.by, text, parentId: tgt.id, after: tgt });
            }
        }
    }
    // 그 사이 글이 지워졌거나, 팔로우를 끊었거나, 관계를 바꿨거나, 글을 다 지웠으면 그 답글은 버림
    if (!db.posts.some((p) => p.id === post.id)) return;
    const ok = (x) => still(x.by, st[x.by] || stamp(x.by)) && (x.by === post.by || (ver[x.by] === (relVer.get(pairKey(x.by, post.by)) || 0) && !repliedTo(x.by, post.id)));
    let t = Math.max(Date.now(), post.at);
    const final = [];
    for (const x of out.filter((y) => y.by !== post.by)) { if (!ok(x)) continue; t += rand(2, 40) * 60_000; x.at = t; final.push(x); }   // 시간 차를 두고 달림
    for (const x of out.filter((y) => y.by === post.by)) { if (!ok(x) || !final.includes(x.after)) continue; x.at = x.after.at + rand(2, 15) * 60_000; final.push(x); }
    if (!final.length) return;
    const rows = final.map((x) => ({ id: x.id, by: x.by, text: x.text.slice(0, 500), ko: '', at: Math.round(x.at), parentId: x.parentId, rootId: post.id, likes: Math.round(rand(0, 12)) }));
    await translate(rows);
    if (!db.posts.some((p) => p.id === post.id) || rows.some((r) => !still(r.by, st[r.by] || stamp(r.by)))) return;
    db.posts.push(...rows);
    saveDb();
    render();
}

// 내가 답글을 달면: 그 글(답글)의 주인이 답함
const ANSWER = `You are {{name}} (@{{handle}}) on a short-post app (like Twitter) in your own world. Someone replied to you. Write your one reply back.
- {{who}}
- Reply to what they actually said; stay consistent with what you said before in this thread.
- Their reply may be written in Korean, but treat it exactly as if they wrote in your language. Never mention, notice or react to Korean, translation or what language anyone uses, and never echo or translate their words back.
- 1–2 short sentences, under 200 characters, in {{lang}}. Only public-facing. No hashtags.
- If {{name}} would just ignore it, answer with only: -
Write only the reply.`;
async function userReply(targetId, text) {
    const target = db.posts.find((p) => p.id === targetId);
    if (!target) return;
    const rootId = target.rootId || target.id;
    const mine = { id: uid(), by: 'me', text, ko: '', at: Date.now(), parentId: target.id, rootId, likes: 0 };
    db.posts.push(mine);
    saveDb();
    render();
    if (target.by === 'me' || !charByKey(target.by) || !db.accounts[target.by]) return;
    const ch = charByKey(target.by), a = db.accounts[target.by];
    // 대댓은 확률: 아는 사이면 '아는 사람 답글'+30, 모르는 사이면 '모르는 사람 답글'+20 (%)
    const known = knows(target.by, 'me');
    // 대댓 확률: 내게 직접 온 답글이라 자기 %보다 조금 더 (아는 사이 +30, 모르는 사이 +20). 0%로 정했으면 안 함
    const pct = known ? a.replyKnown ?? 30 : a.replyStranger ?? 5;
    const chance = pct <= 0 ? 0 : known ? Math.min(95, pct + 30) : Math.min(80, pct + 20);
    if (!rolled(chance)) return;
    const st = stamp(target.by);
    const chain = [];
    for (let x = target; x; x = x.parentId ? db.posts.find((y) => y.id === x.parentId) : null) chain.unshift(x);
    const sys = ANSWER.replace(/\{\{name\}\}/g, ch.name).replace(/\{\{handle\}\}/g, a.handle)
        .replace('{{who}}', known ? `@${meHandle()} is ${meName()} — to ${ch.name}: ${relLine(target.by, 'me')}. Answer the way ${ch.name} would answer them.` : `@${meHandle()} is someone on the app you don't know personally${db.me.bio ? ` (their bio: "${db.me.bio}")` : ''} — a random account; you only know what's public. Answer the way ${ch.name} would answer a random account (tease, argue, flirt, brush off — whatever fits), but never as if you've met.`)
        .replace('{{lang}}', langOf(target.by));
    const user = `[About you]\n${cardText(ch, 2000)}\n\n[Thread]\n${chain.map((x) => `@${who(x.by).handle}: ${x.text || excerpt(x)}`).join('\n')}\n@${meHandle()}: ${text}`;
    const reply = String(await llm(sys, user, 300, 0.85)).replace(/^["“]|["”]$/g, '').replace(/^@\S+:\s*/, '').trim();
    if (!reply || /^[-–—.]+$/.test(reply) || reply.length > 400) return;
    const r = { id: uid(), by: target.by, text: reply, ko: '', at: Date.now() + rand(1, 6) * 60_000, parentId: mine.id, rootId, likes: Math.round(rand(0, 5)) };
    await translate([r]);
    if (!still(target.by, st) || !db.posts.some((p) => p.id === mine.id) || repliedTo(target.by, mine.id)) return;   // 그 사이 지웠거나 끊음
    db.posts.push(r);
    saveDb();
    render();
}
function userPost(text) {
    const post = { id: uid(), by: 'me', text, ko: '', at: Date.now(), likes: 0 };
    db.posts.push(post);
    saveDb();
    render();
    planReplies(post).catch((e) => toast(`답글을 못 만들었어요: ${e.message}`));
}
function removePost(id) {
    const kill = new Set([id]);
    let grew = true;
    while (grew) { grew = false; for (const p of db.posts) if ((p.parentId && kill.has(p.parentId) || p.repostOf && kill.has(p.repostOf) && !p.text) && !kill.has(p.id)) { kill.add(p.id); grew = true; } }
    db.posts = db.posts.filter((p) => !kill.has(p.id));
    saveDb();
}

// ───────────────────────── 알림 (아이폰 알림처럼 위에 뜸, 누르면 닫힘) ─────────────────────────
let noteBox = null;
function notify(by, title, body) {
    if (panel && !panel.hidden) return;   // Switter를 보고 있으면 안 띄움
    if (!noteBox) { noteBox = document.createElement('div'); noteBox.id = 'switter-notes'; document.body.appendChild(noteBox); }
    const el = document.createElement('div');
    el.className = 'swn';
    el.innerHTML = `<div class="swn-top"><span class="swn-app">${MARK}</span><span class="swn-name">SWITTER</span><span class="swn-time">방금</span></div>
        <div class="swn-body"><div><b>${esc(title)}</b>${body ? `<span>${esc(String(body).replace(/\s+/g, ' ').slice(0, 120))}</span>` : ''}</div></div>`;
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    el.addEventListener('click', close);
    setTimeout(close, 9000);
    noteBox.prepend(el);
    while (noteBox.children.length > 3) noteBox.lastChild.remove();
}
// 보이게 된 새 글·답글을 알림으로 (답글은 시간 차를 두고 달리니까 때가 되면)
function checkNotes() {
    const now = Date.now();
    const since = db.ntAt || now;
    db.ntAt = now;
    if (since >= now) return;
    const fresh = db.posts.filter((p) => p.by !== 'me' && p.at > since && p.at <= now).sort((a, b) => a.at - b.at).slice(-3);
    for (const p of fresh) {
        const n = who(p.by).name;
        const root = db.posts.find((x) => x.id === p.rootId);
        const parent = db.posts.find((x) => x.id === p.parentId);
        if (!p.parentId) notify(p.by, p.repostOf && !p.text ? `${n}님이 재게시했어요` : `${n}님이 새 글을 올렸어요`, p.text || excerpt(p));
        else if (parent?.by === 'me' && parent.id !== p.rootId) notify(p.by, `${n}님이 내 답글에 답했어요`, p.text);
        else if (root?.by === 'me') notify(p.by, `${n}님이 내 글에 답글을 달았어요`, p.text);
    }
    saveDb();
}

// ───────────────────────── 알아서 올리기 ─────────────────────────
let ticking = false;
async function tick() {
    const s = settings();
    if (!s.auto || ticking || mainBusy) return;
    const h = new Date().getHours();
    const on = s.activeStart <= s.activeEnd ? h >= s.activeStart && h < s.activeEnd : h >= s.activeStart || h < s.activeEnd;
    if (!on) return;
    const due = Object.entries(db.accounts).filter(([k, a]) => a.auto && a.perDay > 0 && charByKey(k) && (a.nextAt || 0) <= Date.now()).sort((x, y) => x[1].nextAt - y[1].nextAt)[0];
    if (!due) return;
    const [key, a] = due;
    ticking = true;
    a.nextAt = Date.now() + 15 * 60_000;   // 도는 동안 다시 안 잡히게
    try {
        await draft(key);   // 글 대신 좋아요·재게시만 해도 성공
        if (db.accounts[key]) { db.accounts[key].fails = 0; db.accounts[key].nextAt = Date.now() + (24 / Math.max(0.2, a.perDay || 2)) * 3600_000 * rand(0.5, 1.5); }
    } catch (e) {
        console.warn('[Switter] 글 실패', e);
        if (db.accounts[key]) { const f = (db.accounts[key].fails || 0) + 1; db.accounts[key].fails = f; db.accounts[key].nextAt = Date.now() + Math.min(120, 15 * 2 ** (f - 1)) * 60_000; }
    } finally { ticking = false; saveDb(); }
}

// ───────────────────────── 화면 ─────────────────────────
// 화면 쌓기: home / thread / profile / find / settings / prompt, 위에 시트(pick·compose·edit)
let view = { stack: [{ t: 'home' }], sheet: null, replyTo: null, busy: '', ideas: [], replyOpen: false };
let panel = null;
function toast(msg) { (window.toastr || console).info?.(msg, 'Switter'); }
const top_ = () => view.stack[view.stack.length - 1];
function go(page) { view.stack.push(page); view.replyTo = null; render(true); }
function back() { if (view.stack.length > 1) view.stack.pop(); view.replyTo = null; render(true); }
function home() { view.stack = [{ t: 'home' }]; view.replyTo = null; render(true); }

// 로고 (mark.png, 흰 바탕 검은 모양 → 글자색으로 칠하는 마스크로)
const MARK_URL = new URL('./mark.png', import.meta.url).href;
const MARK = '<span class="sw-logo" aria-label="Switter"></span>';
const LOGO = MARK;
(function makeMask() {
    const img = new Image();
    img.onload = () => {
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        const g = cv.getContext('2d');
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, cv.width, cv.height);
        for (let i = 0; i < d.data.length; i += 4) {
            const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3;
            d.data[i] = d.data[i + 1] = d.data[i + 2] = 0;
            d.data[i + 3] = 255 - lum;   // 검은 곳만 보이게
        }
        g.putImageData(d, 0, 0);
        document.documentElement.style.setProperty('--sw-mark', `url("${cv.toDataURL()}")`);
    };
    img.src = MARK_URL;
})();
const I = {
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg>',
    home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" class="fill"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    me: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.5 18.5c1.2-2 3.2-3 5.5-3s4.3 1 5.5 3"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
    reply: '<svg viewBox="0 0 24 24"><path d="M4 11.5a7.5 7 0 0 1 7.5-7h1A7.5 7 0 0 1 20 11.5 7.5 7 0 0 1 12.5 18.5H11l-5 3v-4.2A7 7 0 0 1 4 11.5z"/></svg>',
    rt: '<svg viewBox="0 0 24 24"><path d="M7 4L4 7l3 3M4 7h11a3 3 0 0 1 3 3v2M17 20l3-3-3-3M20 17H9a3 3 0 0 1-3-3v-2"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10C19.5 15.4 12 20 12 20z"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24"><path d="M6 3.5h12v17l-6-4.2-6 4.2z"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 13v6h14v-6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3" class="fill"/><circle cx="12" cy="12" r="1.3" class="fill"/><circle cx="19" cy="12" r="1.3" class="fill"/></svg>',
    pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2"/></svg>',
    pinned: '<svg viewBox="0 0 24 24"><path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/></svg>',
    pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    sliders: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    // 설정 아이콘 (색 사각형 안)
    at: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.6"/><path d="M15.6 12v1.4a2.6 2.6 0 0 0 5.2 0V12a8.8 8.8 0 1 0-3.4 6.9"/></svg>',
    text: '<svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h9"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" class="fill"/></svg>',
    plane: '<svg viewBox="0 0 24 24"><path d="M21 3L3 10.5l7 2.5 2.5 7z" class="fill"/></svg>',
    cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
    people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M14.5 15c2.6-.4 5 .9 5.8 4"/></svg>',
    house: '<svg viewBox="0 0 24 24"><path d="M4 11l8-6.5 8 6.5v8.5H4z" class="fill"/></svg>',
    bubbles: '<svg viewBox="0 0 24 24"><path d="M3.5 10a6 5 0 0 1 12 0 6 5 0 0 1-6 5H8l-3.5 2.5V13.6A4.8 4.8 0 0 1 3.5 10z" class="fill"/><path d="M17.5 8.5a5 4.5 0 0 1 3 4.1 4.6 4.6 0 0 1-1 2.8V18l-2.6-1.6"/></svg>',
    globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z"/></svg>',
    plug: '<svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M5 4.5h5.5A2.5 2.5 0 0 1 13 7v13a2 2 0 0 0-2-2H5zM19 4.5h-3.5A2.5 2.5 0 0 0 13 7"/><path d="M19 4.5V18h-6"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    trans: '<svg viewBox="0 0 24 24"><path d="M4 6h9M8.5 4v2c0 4-2 7-4.5 8.5M6.5 10c1.3 2 3.2 3.4 5.5 4M13 20l3.5-9 3.5 9M14.2 17h4.6"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6z"/><path d="M9 12h6M9 16h6"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" class="fill"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 4h4M7 7l1 13h8l1-13"/></svg>',
};
const ic = (k, cls = '') => `<span class="sw-ic ${cls}">${I[k]}</span>`;
const sq = (k, color) => `<span class="sw-sq" style="background:${color}">${ic(k)}</span>`;   // 설정 줄 색 사각형 아이콘

function count(n) {
    n = Number(n) || 0;
    if (n < 10000) return n.toLocaleString();
    const man = n / 10000;
    return man < 100 ? `${Math.floor(man * 10) / 10}만`.replace('.0만', '만') : `${Math.floor(man)}만`;
}
function agoKo(t) {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return '방금';
    if (s < 3600) return `${Math.floor(s / 60)}분`;
    const d = new Date(t), now = new Date();
    if (s < 86400 && d.toDateString() === now.toDateString()) return `${Math.floor(s / 3600)}시간`;
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '어제';
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}
const visible = (p) => p.at <= Date.now();
const repliesUnder = (id) => db.posts.filter((p) => p.rootId === id && visible(p));
const av = (key, size, link = true) => `<img class="sw-av" style="width:${size}px;height:${size}px" src="${esc(avatarUrl(key))}" ${link ? `data-profile="${esc(key)}"` : ''} onerror="this.classList.add('none')">`;

function openPanel() {
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'switter-panel';
        document.body.appendChild(panel);
        panel.addEventListener('click', onClick);
        panel.addEventListener('scroll', onScroll, true);
    }
    applyTheme();
    panel.hidden = false;
    render(true);
}
function closePanel() { if (panel) panel.hidden = true; }
function applyTheme() {
    if (!panel) return;
    const t = settings().theme;
    const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    panel.classList.toggle('sw-dark', dark);
}
// 홈: 내리면 머리가 올라가 숨고, 올리면 다시 내려옴
let lastY = 0;
function onScroll(e) {
    const sc = e.target;
    if (!sc.classList?.contains('sw-feed')) return;
    const head = panel.querySelector('.sw-head');
    if (!head) return;
    const y = sc.scrollTop, d = y - lastY;
    lastY = y;
    if (y < 40 || d < -4) head.classList.remove('hide');
    else if (d > 4) head.classList.add('hide');
}

// ── 글 한 줄 (피드·프로필·스레드 공통) ──
function quoteCard(p) {
    if (!p) return '<div class="sw-quote gone">지워진 게시물이에요</div>';
    const w = who(p.by);
    return `<div class="sw-quote" data-open="${esc(p.id)}">
        <div class="sw-name small">${av(p.by, 18, false)}<b>${esc(w.name)}</b><span class="sw-h">@${esc(w.handle)} · ${agoKo(p.at)}</span></div>
        <div class="sw-text small">${esc(p.text)}</div>
        ${p.ko && settings().showKo ? `<div class="sw-ko small">${esc(p.ko)}</div>` : ''}
    </div>`;
}
function postRow(p0, { inThread = false, lineBelow = false } = {}) {
    const s = settings();
    // 그냥 리포스트(글 없이): 원래 글을 보여 주고 위에 "누가 재게시"
    const plainRt = p0.repostOf && !p0.text;
    const p = plainRt ? db.posts.find((x) => x.id === p0.repostOf) : p0;
    if (!p) return '';
    const w = who(p.by);
    const liked = !!p.liked;
    const likes = (p.likes || 0) + (p.likedBy?.length || 0) + (liked ? 1 : 0);
    const replies = repliesUnder(p.id).length;
    const rts = db.posts.filter((x) => x.repostOf === p.id).length;
    const iRt = db.posts.some((x) => x.repostOf === p.id && x.by === 'me');
    const top = plainRt ? `<div class="sw-ctx">${ic('rt')} ${esc(who(p0.by).name)}님이 재게시함</div>` : '';
    return `<article class="sw-post${inThread ? ' in' : ''}${top ? ' ctx' : ''}" ${inThread ? '' : `data-open="${esc(p.id)}"`}>
        ${top}
        <div class="sw-row">
        <div class="sw-left">${av(p.by, 38)}${lineBelow ? '<div class="sw-vline"></div>' : ''}</div>
        <div class="sw-main${lineBelow ? ' gap' : ''}">
            <div class="sw-name"><b data-profile="${esc(p.by)}">${esc(w.name)}</b><span class="sw-h">@${esc(w.handle)}</span><span class="sw-t">· ${agoKo(p.at)}</span><span class="sw-more" data-del="${esc(plainRt ? p0.id : p.id)}">${ic('more')}</span></div>
            ${p.text ? `<div class="sw-text">${esc(p.text)}</div>` : ''}
            ${p.ko && s.showKo ? `<div class="sw-ko">${esc(p.ko)}</div>` : ''}
            ${p.link ? `<div class="sw-link">${ic('link')}<span>${esc(p.link)}</span></div>` : ''}
            ${p.repostOf ? quoteCard(db.posts.find((x) => x.id === p.repostOf)) : ''}
            <div class="sw-acts">
                <span class="sw-act" data-reply="${esc(p.id)}">${ic('reply')}<i>${replies ? count(replies) : ''}</i></span>
                <span class="sw-act rt${iRt ? ' on' : ''}" data-rt="${esc(p.id)}">${ic('rt')}<i>${rts ? count(rts) : ''}</i></span>
                <span class="sw-act like${liked ? ' on' : ''}" data-like="${esc(p.id)}">${ic('heart', liked ? 'filled' : '')}<i>${likes ? count(likes) : ''}</i></span>
                <span class="sw-sp"></span>
                <span class="sw-act off">${ic('bookmark')}</span>
                <span class="sw-act off">${ic('share')}</span>
            </div>
        </div>
        </div>
    </article>`;
}
// 스레드 아래 답글 한 줄
function replyRow(r) {
    const w = who(r.by);
    const parent = db.posts.find((x) => x.id === r.parentId);
    const s = settings();
    return `<div class="sw-reply">
        ${av(r.by, 32)}
        <div class="sw-main">
            <div class="sw-name small"><b data-profile="${esc(r.by)}">${esc(w.name)}</b><span class="sw-h">@${esc(w.handle)} · ${agoKo(r.at)}</span><span class="sw-more" data-del="${esc(r.id)}">${ic('more')}</span></div>
            ${parent ? `<div class="sw-to">@${esc(who(parent.by).handle)}에게 답글</div>` : ''}
            <div class="sw-text small">${esc(r.text)}</div>
            ${r.ko && s.showKo ? `<div class="sw-ko small">${esc(r.ko)}</div>` : ''}
            <span class="sw-mini" data-replyto="${esc(r.id)}">답글</span>
        </div>
    </div>`;
}

const navbar = (title, right = '') => `<div class="sw-nav"><span class="sw-btn" data-back="1">${ic('back')}</span><b>${esc(title)}</b><span class="sw-navr">${right}</span></div>`;

function homePage() {
    const list = db.posts.filter((p) => !p.parentId && visible(p)).sort((a, b) => b.at - a.at).slice(0, 100);
    return `<div class="sw-head">
            <span class="sw-btn" data-act="close" title="닫기">${ic('back')}</span>
            <span class="sw-mark" data-act="home">${LOGO}</span>
            <span class="sw-btn ghost"></span>
        </div>
        <div class="sw-scroll sw-feed">
            <div class="sw-headpad"></div>
            ${list.length ? list.map((p) => postRow(p) + '<div class="sw-line"></div>').join('') : `<div class="sw-empty"><b>아직 조용해요</b><span>캐릭터를 팔로우하면 그때부터 가끔 일상 글을 올려요.</span><button class="sw-pill solid" data-go="find">팔로우할 캐릭터 찾기</button></div>`}
            <div style="height:90px"></div>
        </div>
        <button class="sw-fab" data-act="pick" title="글 쓰기">${ic('plus')}</button>`;
}

function threadPosts(id) {
    const p = db.posts.find((x) => x.id === id);
    if (!p) return [];
    const tid = threadOf(p);
    return db.posts.filter((x) => !x.parentId && visible(x) && threadOf(x) === tid).sort((a, b) => a.at - b.at);
}
function threadPage(id) {
    const posts = threadPosts(id);
    if (!posts.length) return navbar('스레드') + '<div class="sw-empty">글이 없어요</div>';
    const target = view.replyTo && db.posts.find((p) => p.id === view.replyTo);
    return `${navbar('스레드')}
        <div class="sw-scroll">
            ${posts.map((p, i) => {
                const replies = repliesUnder(p.id).sort((a, b) => a.at - b.at);
                return postRow(p, { inThread: true, lineBelow: i < posts.length - 1 && !replies.length }) + (replies.length ? replies.map(replyRow).join('') + '<div class="sw-line"></div>' : i === posts.length - 1 ? '<div class="sw-line"></div>' : '');
            }).join('')}
            <div style="height:20px"></div>
        </div>
        <div class="sw-composer">
            ${target ? `<div class="sw-to">@${esc(who(target.by).handle)}에게 답글 <span class="sw-x" data-replyto="">✕</span></div>` : ''}
            <div class="sw-crow"><textarea id="sw-reply" rows="1" placeholder="답글 달기"></textarea><button class="sw-pill solid" data-act="reply">답글</button></div>
        </div>`;
}

function profilePage(key) {
    const w = who(key);
    const a = db.accounts[key];
    const ch = charByKey(key);
    const own = db.posts.filter((p) => p.by === key && !p.parentId && visible(p)).sort((x, y) => y.at - x.at);
    const posts = own;
    const busy = view.busy === key;
    return `${navbar(w.name)}
        <div class="sw-scroll">
            <div class="sw-prof">
                <div class="sw-prow">${av(key, 72, false)}${!ch && a ? `<button class="sw-pill" data-follow="${esc(key)}">팔로우 끊기</button>` : ''}${ch ? `<button class="sw-pill ${a ? '' : 'solid'}" data-follow="${esc(key)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="sw-spin"></span>' : a ? '팔로잉' : '팔로우'}</button>` : ''}</div>
                <div class="sw-pname">${esc(w.name)}</div>
                <div class="sw-h">@${esc(w.handle)}</div>
                ${(key === 'me' ? db.me.bio : a?.bio) ? `<div class="sw-bio">${esc(key === 'me' ? db.me.bio : a.bio)}</div>` : ''}
                ${a?.home ? `<div class="sw-meta">${ic('pin')} ${esc(a.home)}</div>` : ''}
                <div class="sw-stats">${a ? `<span><b>${count(a.followers)}</b> 팔로워</span>` : ''}<span><b>${own.length}</b> 게시물</span></div>
                ${a && !ch ? `<div class="sw-meta">실리에서 카드가 지워진 캐릭터예요. 쓴 글은 남아 있고, 더 글을 쓰거나 답글을 달지 않아요.</div>` : ''}
                ${a && ch ? `<div class="sw-pills">
                    <button class="sw-pill" data-now="${esc(key)}" ${view.busy === 'now:' + key ? 'disabled' : ''}>${view.busy === 'now:' + key ? '<span class="sw-spin"></span> 쓰는 중' : ic('pen') + ' 지금 글 쓰게 하기'}</button>
                    <button class="sw-pill" data-edit="${esc(key)}">${ic('sliders')} 계정 설정</button>
                    <button class="sw-pill" data-go="rels" data-key="${esc(key)}">${ic('people')} 관계</button>
                </div>` : ''}
                ${key === 'me' ? `<div class="sw-pills"><button class="sw-pill" data-edit="me">${ic('sliders')} 프로필 수정</button><button class="sw-pill" data-go="rels" data-key="me">${ic('people')} 관계</button></div>` : ''}
            </div>
            <div class="sw-line"></div>
            ${posts.length ? posts.map((p) => postRow(p) + '<div class="sw-line"></div>').join('') : `<div class="sw-empty small">${a || key === 'me' ? '아직 올린 글이 없어요.' : '팔로우하면 그때부터 글을 올려요.'}</div>`}
        </div>`;
}

function findPage() {
    const q = (view.q || '').toLowerCase();
    const chars = ctx().characters.filter((c) => c?.avatar && (!q || c.name.toLowerCase().includes(q) || db.accounts[c.avatar]?.handle.includes(q)))
        .sort((x, y) => (db.accounts[y.avatar] ? 1 : 0) - (db.accounts[x.avatar] ? 1 : 0) || x.name.localeCompare(y.name));
    const gone = Object.keys(db.accounts).filter((k) => !charByKey(k));
    const hs = Object.keys(db.accounts).map((k) => String(db.accounts[k].handle || '').toLowerCase());
    const dup = [...new Set(hs.filter((h, i) => h && (hs.indexOf(h) !== i || h === meHandle().toLowerCase())))];
    return `${navbar('찾기')}
        <div class="sw-searchbar">${ic('search')}<input id="sw-q" placeholder="캐릭터 검색" value="${esc(view.q || '')}"></div>
        <div class="sw-scroll">
            ${dup.length ? `<div class="sw-note">같은 아이디를 쓰는 계정이 있어요: ${dup.map((h) => '@' + esc(h)).join(', ')} · 계정 설정에서 하나를 바꿔 주세요.</div>` : ''}
            ${gone.map((k) => `<div class="sw-acc">${av(k, 40)}<div class="sw-acc-main" data-profile="${esc(k)}"><b>${esc(who(k).name)}</b><span class="sw-h">@${esc(who(k).handle)} · 카드 삭제됨</span></div><button class="sw-pill sm" data-follow="${esc(k)}">팔로우 끊기</button></div>`).join('')}
            ${chars.map((c) => {
                const a = db.accounts[c.avatar];
                const busy = view.busy === c.avatar;
                return `<div class="sw-acc">
                    ${av(c.avatar, 40)}
                    <div class="sw-acc-main" data-profile="${esc(c.avatar)}"><b>${esc(c.name)}</b>${a ? `<span class="sw-h">@${esc(a.handle)}</span>` : ''}</div>
                    ${a ? `<span class="sw-btn" data-edit="${esc(c.avatar)}">${ic('gear')}</span>` : ''}
                    <button class="sw-pill sm ${a ? '' : 'solid'}" data-follow="${esc(c.avatar)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="sw-spin"></span>' : a ? '팔로잉' : '팔로우'}</button>
                </div>`;
            }).join('')}
        </div>`;
}

// ── iOS 설정처럼: 회색 바탕, 둥근 묶음, 색 사각형 아이콘, 초록 스위치 ──
const cell = (icon, color, label, ctl = '', sub = '') => `<label class="sw-cell">${sq(icon, color)}<span class="sw-cl"><span class="sw-lt">${label}</span>${sub ? `<small>${sub}</small>` : ''}</span>${ctl}</label>`;
const group = (title, cells, foot = '') => `${title ? `<div class="sw-gh">${title}</div>` : ''}<div class="sw-card">${cells}</div>${foot ? `<div class="sw-gf">${foot}</div>` : '<div class="sw-gap"></div>'}`;
const opt = (v, t, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(t)}</option>`;

function settingsPage() {
    const s = settings();
    let profiles = [];
    try { profiles = ctx().ConnectionManagerRequestService?.getSupportedProfiles() || []; } catch { /* 연결 관리자 꺼짐 */ }
    const tog = (k) => `<input type="checkbox" class="sw-switch" data-set="${k}" ${s[k] ? 'checked' : ''}>`;
    return `${navbar('설정')}
        <div class="sw-scroll sw-grouped">
            ${group('연결', cell('plug', '#5856d6', '연결 프로필', `<select data-set="profile">${opt('', '지금 연결 그대로', s.profile)}${profiles.map((p) => opt(p.id, p.name, s.profile)).join('')}</select>`)
                + `<div class="sw-cell link" data-go="inject">${sq('doc', '#5856d6')}<span class="sw-cl"><span class="sw-lt">시스템 프롬프트 추가</span><small>${(s.inject || []).filter((x) => x.on !== false && String(x.text || '').trim()).length ? `${(s.inject || []).filter((x) => x.on !== false && String(x.text || '').trim()).length}개 켜짐` : '없음'}</small></span>${ic('chev', 'chev')}</div>`, '프로필의 API·모델만 쓰고, 프로필의 프리셋 프롬프트는 넣지 않아요. 넣고 싶은 지시는 시스템 프롬프트 추가에 적어 주세요.')}
            ${group('참고', cell('bubbles', '#34c759', '본편 최근 대화', `<input type="number" min="0" max="100" data-set="memoryMsgs" value="${s.memoryMsgs}">`, '개수 · 0이면 안 봐요')
                + cell('book', '#a2845e', '캐릭터 로어북', tog('lore'), '카드에 연결된 로어북 · 늘 켜진 항목과 키워드 걸린 항목'), '페르소나는 캐릭터에 연결된 것을 쓰고, 없으면 계정 설정에서 고른 것을 써요.')}
            ${group('올리기', cell('plane', '#007aff', '알아서 올리기', tog('auto'), '실리가 켜져 있을 때')
                + cell('clock', '#ff9500', '활동 시간', `<span class="sw-range" title="내 기기 시각 기준"><input type="number" min="0" max="23" data-set="activeStart" value="${s.activeStart}">~<input type="number" min="1" max="24" data-set="activeEnd" value="${s.activeEnd}">시</span>`)
                + `<div class="sw-cell link" data-go="prompt" data-key="post">${sq('doc', '#8e8e93')}<span class="sw-cl"><span class="sw-lt">글 프롬프트</span><small>${s.postPrompt ? '고친 프롬프트' : '기본'}</small></span>${ic('chev', 'chev')}</div>`, '활동 시간은 내 기기 시각이에요 (23~2시처럼 자정을 넘겨도 돼요). 글 속 시각은 캐릭터가 사는 곳 시각이에요.')}
            ${group('언어', cell('globe', '#30b0c7', '기본 글 언어', `<input data-set="lang" value="${esc(s.lang)}" placeholder="English">`, '캐릭터마다 계정 설정에서 따로')
                + cell('trans', '#5ac8fa', '한국어 번역 받기', tog('translate'))
                + cell('eye', '#64d2ff', '번역 보이기', tog('showKo'))
                + `<div class="sw-cell link" data-go="prompt" data-key="tr">${sq('doc', '#8e8e93')}<span class="sw-cl"><span class="sw-lt">번역 프롬프트</span><small>${s.trPrompt ? '고친 프롬프트' : '기본'}</small></span>${ic('chev', 'chev')}</div>`)}
            ${group('화면', cell('moon', '#1c1c1e', '테마', `<select data-set="theme">${opt('auto', '시스템 따라', s.theme)}${opt('light', '밝게', s.theme)}${opt('dark', '어둡게', s.theme)}</select>`))}
            ${group('', `<div class="sw-cell link danger" data-act="wipe">${sq('trash', '#ff3b30')}<span class="sw-cl">글 모두 지우기</span></div>`, 'Switter 글은 본편 프롬프트에 들어가지 않아요.')}
        </div>`;
}
function relsPage(k) {
    const others = [...(k === 'me' ? [] : ['me']), ...Object.keys(db.accounts).filter((x) => x !== k && charByKey(x))];
    const me = who(k).name;
    const rows = others.map((o) => {
        const t = relType(k, o);
        const card = fromCard(k, o) || fromCard(o, k);
        return `<div class="sw-cell">${av(o, 30, false)}<span class="sw-cl"><span class="sw-lt">${esc(who(o).name)}</span><small>@${esc(who(o).handle)}${!t && card ? ' · 카드에 나와서 아는 사이로 봐요' : !t && o !== 'me' && k !== 'me' && (sameNameOnly(k, o) || sameNameOnly(o, k)) ? ' · 카드에 같은 이름이 있지만 같은 사람인지 몰라서 모르는 사이로 봐요' : ''}</small></span>
            <select data-rel="${esc(k)}|${esc(o)}">${opt('', '-', t)}${Object.entries(REL_TYPES).map(([v, [ko]]) => opt(v, ko, t)).join('')}</select></div>`;
    }).join('');
    return `${navbar(`${me}의 관계`)}
        <div class="sw-scroll sw-grouped">
            ${others.length ? group(k === 'me' ? '팔로우한 캐릭터' : '계정', rows, `고르면 두 사람 모두 같은 관계가 돼요. '-'는 카드에 상대 풀네임(성까지)이 나오면 아는 사이, 아니면 모르는 사이로 봐요. 내 계정은 고른 관계만 써요.`) : '<div class="sw-empty small">팔로우한 다른 캐릭터가 없어요.</div>'}
        </div>`;
}
const PROMPTS = {
    post: { title: '글 프롬프트', key: 'postPrompt', def: () => DEFAULT_POST_PROMPT, note: '{{char}}는 캐릭터 이름, {{user}}는 그 캐릭터의 페르소나 이름으로 바뀌어요. 뒤에 Switter 형식(글·답글·재게시·좋아요·소개 바꾸기)과 규칙이 늘 붙어요.' },
    tr: { title: '번역 프롬프트', key: 'trPrompt', def: () => DEFAULT_TR_PROMPT, note: '글 언어가 한국어가 아닌 글·답글을 한국어로 옮길 때 써요. 뒤에 번호 형식 규칙이 늘 붙어요.' },
};
const promptOf = () => PROMPTS[top_().key] || PROMPTS.post;
function promptPage() {
    const s = settings(), P = promptOf();
    return `${navbar(P.title, `<span class="sw-textbtn" data-act="prompt-reset">기본값</span>`)}
        <div class="sw-scroll sw-grouped">
            <div class="sw-card pad"><textarea id="sw-prompt" class="sw-prompt" spellcheck="false">${esc(s[P.key] || P.def())}</textarea></div>
            <div class="sw-gf">${P.note}</div>
            <div class="sw-pills center"><button class="sw-pill solid" data-act="prompt-save">저장</button></div>
        </div>`;
}

const POS = { before: '시스템 맨 앞', after: '시스템 맨 뒤', depth: '내용 안 (깊이)' };
function injectPage() {
    const list = settings().inject || [];
    const rows = list.map((x, i) => `<div class="sw-card pad sw-inj">
            <textarea class="sw-prompt small" data-inj="${i}" data-f="text" spellcheck="false" placeholder="넣을 지시">${esc(x.text || '')}</textarea>
            <div class="sw-injrow">
                <select data-inj="${i}" data-f="pos">${Object.entries(POS).map(([v, t]) => opt(v, t, x.pos || 'after')).join('')}</select>
                <label>깊이 <input type="number" min="0" max="20" data-inj="${i}" data-f="depth" value="${Number(x.depth) || 0}" ${(x.pos || 'after') === 'depth' ? '' : 'disabled'}></label>
                <label>순서 <input type="number" min="-999" max="999" data-inj="${i}" data-f="order" value="${Number(x.order) || 0}"></label>
                <input type="checkbox" class="sw-switch" data-inj="${i}" data-f="on" ${x.on !== false ? 'checked' : ''}>
                <span class="sw-textbtn danger" data-act="inj-del" data-i="${i}">지우기</span>
            </div>
        </div>`).join('');
    return `${navbar('시스템 프롬프트 추가', `<span class="sw-textbtn" data-act="inj-add">추가</span>`)}
        <div class="sw-scroll sw-grouped">
            ${rows || '<div class="sw-empty small">아직 없어요. 오른쪽 위 추가를 눌러 주세요.</div>'}
            <div class="sw-gf">Switter가 모델을 부를 때마다 넣어요 (번역은 빼고). 시스템 맨 앞·맨 뒤는 Switter 시스템 프롬프트 앞뒤에, 내용 안은 캐릭터 정보·타임라인 같은 내용 묶음 사이에 넣어요. 깊이 0은 맨 끝, 1은 마지막 묶음 바로 앞이에요. 같은 자리에서는 순서 숫자가 작은 것부터 들어가요.</div>
        </div>`;
}
function personaGroup(k, a) {
    const pu = ctx().powerUserSettings || {};
    const conn = connectedPersona(k);
    const names = Object.entries(pu.personas || {}).sort((x, y) => String(x[1]).localeCompare(String(y[1])));
    const def = conn ? `연결된 페르소나 (${pu.personas?.[conn] || conn})` : `지금 페르소나 (${ctx().name1 || ''})`;
    return group('페르소나', cell('people', '#ff9500', '{{user}}', `<select data-acc="${esc(k)}" data-field="persona">${opt('', def, a.persona || '')}${names.map(([av, n]) => opt(av, n, a.persona || '')).join('')}</select>`),
        conn ? '캐릭터에 연결된 페르소나를 써요. 여기서 고르면 그걸 써요.' : '연결된 페르소나가 없어요. 이 캐릭터와 이어 줄 페르소나를 골라 주세요.');
}
function editSheet(k) {
    if (k === 'me') {
        return `<div class="sw-sheet-bar"><span class="sw-textbtn" data-act="sheet-close">취소</span><b>프로필 수정</b><span class="sw-textbtn bold" data-act="save-me">저장</span></div>
            <div class="sw-grouped">
            <div class="sw-meav">${av('me', 72, false)}<input type="file" id="sw-me-av" accept="image/*" hidden><span class="sw-textbtn" data-act="me-avatar">사진 바꾸기</span>${db.me.avatar ? '<span class="sw-textbtn danger" data-act="me-avatar-reset">페르소나 사진으로</span>' : ''}</div>
            ${group('', cell('text', '#8e8e93', '이름', `<input id="sw-me-name" value="${esc(db.me.name)}" placeholder="${esc(ctx().name1 || '')}">`)
                + cell('at', '#007aff', '아이디', `<input id="sw-me-handle" value="${esc(db.me.handle)}" placeholder="${esc(meHandle())}">`)
                + cell('text', '#8e8e93', '소개', `<input id="sw-me-bio" value="${esc(db.me.bio)}">`), '이름을 비우면 지금 페르소나 이름, 사진을 안 고르면 지금 페르소나 사진을 써요. 관계를 고르지 않은 캐릭터는 내 계정을 모르는 사람으로 대해요.')}
            </div>`;
    }
    const a = db.accounts[k];
    if (!a) { view.sheet = null; return ''; }
    const ch = charByKey(k);
    const f = (field, type = 'text', extra = '') => `<input type="${type}" ${extra} data-acc="${esc(k)}" data-field="${field}" value="${esc(a[field] ?? '')}">`;
    const t = (field) => `<input type="checkbox" class="sw-switch" data-acc="${esc(k)}" data-field="${field}" ${a[field] ? 'checked' : ''}>`;
    const ideas = view.ideas?.length ? `<div class="sw-chips">${view.ideas.map((h) => `<span class="sw-chip${a.handle === h ? ' on' : ''}" data-handle="${esc(h)}">@${esc(h)}</span>`).join('')}</div>` : '';
    const busyH = view.busy === 'handles:' + k, busyR = view.busy === 're:' + k;
    return `<div class="sw-sheet-bar"><span></span><b>계정 설정</b><span class="sw-textbtn bold" data-act="sheet-close">완료</span></div>
        <div class="sw-grouped">
        ${group('계정', cell('at', '#007aff', '아이디', f('handle'))
            + `<label class="sw-cell top">${sq('text', '#8e8e93')}<textarea class="sw-inline" rows="2" placeholder="소개" data-acc="${esc(k)}" data-field="bio">${esc(a.bio)}</textarea></label>`
            + `<div class="sw-cell link" data-handles="${esc(k)}">${sq('spark', '#af52de')}<span class="sw-cl accent">${esc(ch?.name || '')}가 지은 것 같은 아이디 추천</span>${busyH ? '<span class="sw-spin"></span>' : ''}</div>`
            + ideas)}
        ${group('활동', cell('plane', '#007aff', '알아서 올리기', t('auto'))
            + `<div class="sw-cell">${sq('cal', '#ff3b30')}<span class="sw-cl"><span class="sw-lt">하루 글 수</span></span><span class="sw-step"><span data-step="-0.5">−</span><b>${a.perDay ? `${a.perDay}개` : '안 올림'}</b><span data-step="0.5">+</span></span></div>`
            + (a.perDayRec != null && a.perDayRec !== a.perDay ? `<div class="sw-cell link sub" data-act="use-rec">성격대로 추천: 하루 ${a.perDayRec}개</div>` : '')
            + cell('people', '#30b0c7', '팔로워', f('followers', 'number', 'min="0"'))
            + `<label class="sw-cell top">${sq('house', '#34c759')}<span class="sw-cl">사는 곳<input class="sw-inline" placeholder="예: Seattle, USA" data-acc="${esc(k)}" data-field="home" value="${esc(a.home || '')}"></span></label>`
            + `<div class="sw-cell link" data-redo="${esc(k)}">${sq('spark', '#af52de')}<span class="sw-cl accent">시트·로어북 보고 다시 정하기</span>${busyR ? '<span class="sw-spin"></span>' : ''}</div>`,
            '다시 정하기는 글 수·팔로워·사는 곳·답글 성향을 한 번에 다시 추천해요.')}
        ${group('', `<div class="sw-cell link" data-act="reply-open">${sq('bubbles', '#5856d6')}<span class="sw-cl"><span class="sw-lt">답글 성향</span></span><span class="sw-val">아는 ${a.replyKnown ?? 30}% · 모르는 ${a.replyStranger ?? 5}%</span>${ic('chev', 'chev' + (view.replyOpen ? ' open' : ''))}</div>`
            + (view.replyOpen ? `<div class="sw-cell col"><span>아는 사람 글에 답글 <b>${a.replyKnown ?? 30}%</b></span><input type="range" min="0" max="100" step="5" data-acc="${esc(k)}" data-field="replyKnown" value="${a.replyKnown ?? 30}"></div>
                <div class="sw-cell col"><span>모르는 사람 글에 답글 <b>${a.replyStranger ?? 5}%</b></span><input type="range" min="0" max="30" step="1" data-acc="${esc(k)}" data-field="replyStranger" value="${a.replyStranger ?? 5}"></div>
                ${a.why ? `<div class="sw-cell col why">${esc(a.why)}</div>` : ''}` : ''))}
        ${personaGroup(k, a)}
        ${group('언어', cell('globe', '#30b0c7', '글 언어', `<select data-acc="${esc(k)}" data-field="lang">${Object.entries(LANGS).map(([v, tx]) => opt(v, tx, a.lang || '')).join('')}</select>`), '한국어로 쓰면 번역이 안 떠요.')}
        </div>`;
}

let lastSheet = '';
function sheetHtml() {
    const sh = view.sheet;
    if (!sh) { lastSheet = ''; return ''; }
    let body = '';
    if (sh.t === 'pick') {
        const followed = Object.keys(db.accounts).filter((k) => charByKey(k));
        body = `<div class="sw-grab"></div><div class="sw-sheet-title">누가 글을 쓸까요?</div>
            <div class="sw-pick" data-act="compose">${av('me', 36, false)}<b>${esc(meName())}</b><span class="sw-h">@${esc(meHandle())}</span></div>
            ${followed.map((k) => `<div class="sw-pick" data-now="${esc(k)}">${av(k, 36, false)}<b>${esc(who(k).name)}</b>${view.busy === 'now:' + k ? '<span class="sw-spin"></span>' : `<span class="sw-h">@${esc(who(k).handle)}</span>`}</div>`).join('')}
            ${followed.length ? '' : '<div class="sw-note">아직 팔로우한 캐릭터가 없어요.</div>'}`;
    } else if (sh.t === 'compose') {
        body = `<div class="sw-sheet-bar"><span class="sw-textbtn" data-act="sheet-close">취소</span><span></span><button class="sw-pill solid" data-act="post">게시하기</button></div>
            <div class="sw-cbox">${av('me', 40, false)}<textarea id="sw-new" rows="5" placeholder="무슨 일이 일어나고 있나요?"></textarea></div>`;
    } else if (sh.t === 'edit') {
        body = editSheet(sh.key);
        if (!view.sheet) return '';
    }
    const id = sh.t + (sh.key || '');
    const enter = id !== lastSheet;
    lastSheet = id;
    return `<div class="sw-dim" data-act="sheet-close"></div><div class="sw-sheet${sh.t === 'edit' ? ' tall' : ''}${enter ? ' enter' : ''}">${body}</div>`;
}

function bottomBar() {
    const t = top_().t;
    return `<div class="sw-tabbar">
        <span class="sw-tab${t === 'home' ? ' on' : ''}" data-act="home">${ic('home', t === 'home' ? 'filled' : '')}</span>
        <span class="sw-tab${t === 'find' ? ' on' : ''}" data-go="find">${ic('search')}</span>
        <span class="sw-tab${t === 'profile' && top_().key === 'me' ? ' on' : ''}" data-profile="me">${ic('me')}</span>
        <span class="sw-tab${['settings', 'prompt', 'inject'].includes(t) ? ' on' : ''}" data-go="settings">${ic('gear')}</span>
    </div>`;
}

function render(resetScroll = false) {
    if (!panel || panel.hidden) return;
    const keepScroll = resetScroll ? 0 : panel.querySelector('.sw-page .sw-scroll')?.scrollTop || 0;
    const keepSheet = panel.querySelector('.sw-sheet')?.scrollTop || 0;
    const keep = {};
    for (const id of ['sw-new', 'sw-reply', 'sw-q', 'sw-prompt']) { const el = panel.querySelector('#' + id); if (el) keep[id] = [el.value, document.activeElement === el]; }
    const pg = top_();
    const body = pg.t === 'thread' ? threadPage(pg.id) : pg.t === 'profile' ? profilePage(pg.key) : pg.t === 'find' ? findPage() : pg.t === 'settings' ? settingsPage() : pg.t === 'prompt' ? promptPage() : pg.t === 'rels' ? relsPage(pg.key) : pg.t === 'inject' ? injectPage() : homePage();
    panel.innerHTML = `<div class="sw-page">${body}</div>${bottomBar()}${sheetHtml()}`;
    for (const [id, [v, f]] of Object.entries(keep)) { const el = panel.querySelector('#' + id); if (el) { el.value = v; if (f) { el.focus(); el.setSelectionRange(v.length, v.length); } } }
    const sc = panel.querySelector('.sw-page .sw-scroll');
    if (sc) sc.scrollTop = keepScroll;
    const sh = panel.querySelector('.sw-sheet');
    if (sh) sh.scrollTop = keepSheet;
}

async function onClick(e) {
    const t = e.target.closest('[data-act],[data-go],[data-open],[data-profile],[data-like],[data-rt],[data-reply],[data-del],[data-follow],[data-now],[data-redo],[data-handles],[data-handle],[data-step],[data-back],[data-replyto],[data-edit]');
    if (!t || t.disabled) return;
    const d = t.dataset;
    if (d.back) return back();
    if (d.go) { if (top_().t !== d.go) go({ t: d.go, key: d.key }); return; }
    if (d.replyto !== undefined) { view.replyTo = d.replyto || null; render(); panel.querySelector('#sw-reply')?.focus(); return; }
    if (d.like) { const p = db.posts.find((x) => x.id === d.like); if (p) { p.liked = !p.liked; saveDb(); render(); } return; }
    if (d.rt) {
        const mine = db.posts.find((x) => x.repostOf === d.rt && x.by === 'me' && !x.text);
        if (mine) removePost(mine.id);
        else db.posts.push({ id: uid(), by: 'me', text: '', ko: '', repostOf: d.rt, at: Date.now(), likes: 0 });
        saveDb(); return render();
    }
    if (d.del) {
        if (!confirm('이 글을 지울까요? (답글도 같이 지워져요)')) return;
        const th = top_().t === 'thread' ? threadPosts(top_().id) : [];
        if (th.some((p) => p.id === d.del) && top_().id === d.del) { const rest = th.find((p) => p.id !== d.del); if (rest) top_().id = rest.id; }
        removePost(d.del);
        return top_().t === 'thread' && !threadPosts(top_().id).length ? back() : render();
    }
    if (d.reply) {
        const p = db.posts.find((x) => x.id === d.reply);
        if (top_().t !== 'thread') go({ t: 'thread', id: p?.rootId || d.reply });
        view.replyTo = threadPosts(top_().id).at(-1)?.id === d.reply ? null : d.reply;
        render(); panel.querySelector('#sw-reply')?.focus(); return;
    }
    if (d.edit) { view.sheet = { t: 'edit', key: d.edit }; view.ideas = []; view.replyOpen = false; return render(); }
    if (d.handle) {
        const k = view.sheet?.key, a = db.accounts[k];
        if (a && handleTaken(d.handle, k)) { toast(`@${d.handle}는 이미 다른 계정이 쓰고 있어요`); return; }
        if (a) { a.handle = d.handle; saveDb(); }
        return render();
    }
    if (d.handles) {
        view.busy = 'handles:' + d.handles; render();
        try { view.ideas = await suggestHandles(d.handles); } catch (err) { toast(`추천을 못 받았어요: ${err.message}`); }
        view.busy = ''; return render();
    }
    if (d.step) {
        const a = db.accounts[view.sheet?.key];
        if (a) { a.perDay = Math.min(6, Math.max(0, (a.perDay || 0) + Number(d.step))); a.perDaySet = true; saveDb(); }
        return render();
    }
    if (d.redo) {
        view.busy = 're:' + d.redo; render();
        try { const a = db.accounts[d.redo]; delete a.perDaySet; await decideHabits(d.redo); view.replyOpen = true; } catch (err) { toast(`못 정했어요: ${err.message}`); }
        view.busy = ''; return render();
    }
    if (d.follow) {
        const key = d.follow;
        if (db.accounts[key]) { if (confirm('팔로우를 끊을까요? (쓴 글은 남아요)')) unfollow(key); return render(); }
        view.busy = key; render();
        try { await follow(key); } catch (err) { toast(`계정을 못 만들었어요: ${err.message}`); }
        view.busy = ''; return render();
    }
    if (d.now) {
        if (view.busy) return;
        view.busy = 'now:' + d.now; render();
        try {
            const p = await draft(d.now, true);
            if (!p) toast('지금은 올릴 게 없대요');
            else { view.sheet = null; view.stack = [{ t: 'home' }]; }
        } catch (err) { toast(`못 올렸어요: ${err.message}`); }
        view.busy = ''; return render(true);
    }
    if (d.profile) {
        if (top_().t === 'profile' && top_().key === d.profile) return;
        return go({ t: 'profile', key: d.profile });
    }
    switch (d.act) {
        case 'close': return closePanel();
        case 'home': return home();
        case 'pick': view.sheet = { t: 'pick' }; return render();
        case 'compose': view.sheet = { t: 'compose' }; render(); panel.querySelector('#sw-new')?.focus(); return;
        case 'sheet-close': view.sheet = null; return render();
        case 'reply-open': view.replyOpen = !view.replyOpen; return render();
        case 'use-rec': { const a = db.accounts[view.sheet?.key]; if (a) { a.perDay = a.perDayRec; delete a.perDaySet; saveDb(); } return render(); }
        case 'post': {
            const v = panel.querySelector('#sw-new')?.value.trim();
            if (!v) return;
            view.sheet = null; view.stack = [{ t: 'home' }];
            panel.querySelector('#sw-new').value = '';
            return userPost(v);
        }
        case 'reply': {
            const box = panel.querySelector('#sw-reply');
            const v = box.value.trim();
            if (!v) return;
            box.value = '';
            const target = view.replyTo || threadPosts(top_().id).at(-1)?.id || top_().id;
            view.replyTo = null;
            return userReply(target, v).catch((err) => toast(`답을 못 받았어요: ${err.message}`));
        }
        case 'save-me': {
            const h = cleanHandle(panel.querySelector('#sw-me-handle').value);
            if (h && handleTaken(h, 'me')) { toast(`@${h}는 이미 캐릭터 계정이 쓰고 있어요`); return; }
            db.me = { ...db.me, name: panel.querySelector('#sw-me-name').value.trim(), handle: h, bio: panel.querySelector('#sw-me-bio').value.trim() };
            saveDb(); view.sheet = null; return render();
        }
        case 'prompt-save': {
            const v = panel.querySelector('#sw-prompt').value.trim(), P = promptOf();
            setSetting(P.key, v === P.def().trim() ? '' : v);
            toast('저장했어요'); return back();
        }
        case 'prompt-reset':
        { const P = promptOf();
            if (!confirm(`${P.title}를 기본값으로 되돌릴까요?`)) return;
            setSetting(P.key, ''); const el = panel.querySelector('#sw-prompt'); if (el) el.value = P.def(); return; }
        case 'inj-add': setSetting('inject', [...(settings().inject || []), { id: uid(), text: '', pos: 'after', depth: 0, order: 0, on: true }]); return render();
        case 'inj-del': {
            if (!confirm('이 프롬프트를 지울까요?')) return;
            const list = [...(settings().inject || [])]; list.splice(Number(d.i), 1); setSetting('inject', list); return render();
        }
        case 'me-avatar': panel.querySelector('#sw-me-av')?.click(); return;
        case 'me-avatar-reset': db.me.avatar = ''; saveDb(); return render();
        case 'wipe':
            if (!confirm('Switter 글과 답글을 모두 지울까요? 되돌릴 수 없어요. (계정은 남아요)')) return;
            gen++; db.posts = []; saveDb(); return render();
    }
    if (d.open && !e.target.closest('a,button,input,textarea')) {
        if (top_().t === 'thread' && threadPosts(top_().id).some((p) => p.id === d.open)) return;
        return go({ t: 'thread', id: d.open });
    }
}

function onChange(e) {
    const el = e.target;
    if (!panel || !panel.contains(el)) return;
    if (el.id === 'sw-me-av') {
        const f = el.files?.[0];
        if (f) shrinkImage(f).then((url) => { db.me.avatar = url; saveDb(); render(); }).catch((err) => toast(err.message));
        return;
    }
    if (el.dataset.inj !== undefined) {
        const list = [...(settings().inject || [])], i = Number(el.dataset.inj), f = el.dataset.f;
        if (!list[i]) return;
        list[i] = { ...list[i], [f]: f === 'on' ? el.checked : f === 'depth' || f === 'order' ? Number(el.value) || 0 : el.value };
        setSetting('inject', list);
        if (f === 'pos' || f === 'on') render();
        return;
    }
    const val = el.type === 'checkbox' ? el.checked : (el.type === 'number' || el.type === 'range') ? Number(el.value) : el.value;
    if (el.dataset.rel) { const [a, b] = el.dataset.rel.split('|'); setRelType(a, b, el.value); return render(); }
    if (el.dataset.set) { setSetting(el.dataset.set, val); if (el.dataset.set === 'theme') applyTheme(); return render(); }
    if (el.dataset.acc) {
        const a = db.accounts[el.dataset.acc];
        if (!a) return;
        let v = val;
        if (el.dataset.field === 'handle') {
            v = cleanHandle(v) || a.handle;
            if (handleTaken(v, el.dataset.acc)) { toast(`@${v}는 이미 다른 계정이 쓰고 있어요`); el.value = a.handle; return; }
        }
        const langChanged = el.dataset.field === 'lang' && v !== (a.lang || '');
        a[el.dataset.field] = v;
        if (langChanged && a.bio) rewriteBio(el.dataset.acc).then(render).catch((err) => toast(`소개를 못 바꿨어요: ${err.message}`));
        saveDb();
        if (el.type === 'range' || el.tagName === 'SELECT') render();
    }
}
function onInput(e) {
    if (!panel || !panel.contains(e.target)) return;
    if (e.target.id === 'sw-q') { view.q = e.target.value; render(); }
    if (e.target.type === 'range') { const b = e.target.previousElementSibling?.querySelector('b'); if (b) b.textContent = `${e.target.value}%`; }
    if (e.target.id === 'sw-reply' || e.target.id === 'sw-new') { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px'; }
}

// ───────────────────────── 시작 ─────────────────────────
function addMenu() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu || document.getElementById('switter-menu')) return;
    const item = document.createElement('div');
    item.id = 'switter-menu';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.tabIndex = 0;
    item.innerHTML = `<div class="extensionsMenuExtensionButton sw-menu-ico">${MARK}</div><span>Switter</span>`;
    item.addEventListener('click', () => openPanel());
    menu.appendChild(item);
}

(async function init() {
    await loadDb();
    settings();
    addMenu();
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.GENERATION_STARTED, (_t, _o, dry) => { if (!dry) mainBusy = true; });
    for (const ev of [eventTypes.GENERATION_ENDED, eventTypes.GENERATION_STOPPED]) eventSource.on(ev, () => { mainBusy = false; });
    eventSource.on(eventTypes.APP_READY, addMenu);
    // 본편 대화·카드·로어북이 바뀌면 캐시를 비움 (읽기만 함)
    for (const ev of [eventTypes.CHAT_CHANGED, eventTypes.MESSAGE_RECEIVED, eventTypes.MESSAGE_SENT, eventTypes.MESSAGE_EDITED, eventTypes.MESSAGE_DELETED]) if (ev) eventSource.on(ev, () => storyCache.clear());
    for (const ev of [eventTypes.WORLDINFO_UPDATED, eventTypes.CHARACTER_EDITED]) if (ev) eventSource.on(ev, () => { bookCache.clear(); fullNameCache.clear(); });
    eventSource.on(eventTypes.CHARACTER_EDITED, () => storyCache.clear());
    const flush = () => { if (saveTimer) writeDb(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
    setInterval(() => { tick(); if (panel && !panel.hidden && !view.sheet && !panel.querySelector('textarea:focus,input:focus')) render(); }, 60_000);
    setTimeout(tick, 15_000);
    if (!db.ntAt) { db.ntAt = Date.now(); saveDb(); }
    setInterval(checkNotes, 20_000);
    try {
        ctx().registerSlashCommand?.('switter', () => { openPanel(); return ''; }, [], '– Switter 열기', true, true);
    } catch { /* 없어도 됨 */ }
})();
