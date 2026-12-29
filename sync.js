// User-scoped SillyTavern files. The old browser database is never overwritten.
export const empty = () => ({ accounts: {}, posts: [], rels: {}, me: { name: '', handle: '', bio: '' } });
export const copy = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const record = v => v && typeof v === 'object' && !Array.isArray(v);
export function timeoutSignal(ms) {
    if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), ms);
    return ctrl.signal;
}
export function validate(data) {
    if (!record(data) || !record(data.accounts) || !record(data.me) || !Array.isArray(data.posts)
        || (data.pendingPhotoDeletes != null && !Array.isArray(data.pendingPhotoDeletes))
        || (data.rels != null && !record(data.rels))
        || data.posts.some(p => !p?.id || typeof p.by !== 'string' || !Number.isFinite(p.at))
        || new Set(data.posts.map(p => p.id)).size !== data.posts.length
        || Object.values(data.accounts).some(a => typeof a?.handle !== 'string')) {
        throw Error('저장 형식을 확인할 수 없어 덮어쓰지 않았어요.');
    }
    return { ...empty(), ...data };
}

// Three-way merge: replay only edits made since the last acknowledged snapshot.
// A deletion wins over edits to the same post. Unrelated fields survive.
function fields(base, here, there) {
    const result = { ...there };
    for (const k of new Set([...Object.keys(base), ...Object.keys(here)])) {
        if (same(here[k], base[k]) || ['__proto__', 'prototype', 'constructor'].includes(k)) continue;
        if ((k === 'likedBy' || k === 'savedBy' || k === 'pendingPhotoDeletes') && (Array.isArray(here[k]) || !(k in here))) {
            const bSet = new Set(Array.isArray(base[k]) ? base[k] : []);
            const hArr = Array.isArray(here[k]) ? here[k] : [];
            const hSet = new Set(hArr);
            const tArr = Array.isArray(there[k]) ? there[k] : [];
            const added = hArr.filter(x => !bSet.has(x));
            const removed = new Set([...bSet].filter(x => !hSet.has(x)));
            result[k] = [...new Set([...tArr.filter(x => !removed.has(x)), ...added])];
        }
        else if (k === 'likedAt' && record(here[k]) && record(there[k]) && !record(base[k])) {
            result[k] = fields({}, here[k], there[k]);
        }
        else if (!(k in here)) delete result[k];
        else if (record(here[k]) && record(there[k]) && record(base[k])) result[k] = fields(base[k], here[k], there[k]);
        else if (k in base && !(k in there) && record(here[k])) continue;
        else result[k] = here[k];
    }
    return result;
}
// 소개 원문과 번역은 같은 수정본에서 가져온다. 단순 번역 추가는 원문을 바꾸지 않는다.
function mergeBio(base, local, remote, result) {
    const changed = a => a.bio !== base.bio || a.bioUpdatedAt !== base.bioUpdatedAt;
    const left = changed(local), right = changed(remote);
    if (!left && !right) return;
    if (local.bio === remote.bio && local.bioUpdatedAt === remote.bioUpdatedAt) return;
    // 직접 입력·확인 > 언어 변경에 따른 재작성 > 자동 활동. 이전 버전에는 출처가 없다.
    const priority = a => {
        if (a.bioSource === 'auto' || (!a.bioSource && a.autoBio === true)) return 0;
        return a.bioSource === 'rewrite' ? 1 : 2;
    };
    const blocked = (a, other) => priority(a) === 0 &&
        (other.lang !== base.lang && other.lang !== a.lang || (other.autoBio === false && base.autoBio !== false));
    let winner;
    if (!left) winner = blocked(remote, local) ? local : remote;
    else if (!right) winner = blocked(local, remote) ? remote : local;
    else if (priority(local) !== priority(remote)) winner = priority(local) > priority(remote) ? local : remote;
    else winner = (local.bioUpdatedAt || 0) > (remote.bioUpdatedAt || 0) ? local : remote;
    for (const field of ['bio', 'bioKo', 'bioUpdatedAt', 'bioSource']) {
        if (Object.hasOwn(winner, field)) result[field] = winner[field];
        else delete result[field];
    }
}
// 본편 식별자(storyGenSig)와 생성 횟수(storyGenCount)를 한 쌍으로 병합한다.
function mergeStoryGen(base, local, remote, result) {
    const changed = (a) => a.storyGenSig !== base.storyGenSig || a.storyGenCount !== base.storyGenCount;
    const left = changed(local), right = changed(remote);
    if (!left && !right) return;
    const assign = (sig, count) => {
        if (sig === undefined) delete result.storyGenSig; else result.storyGenSig = sig;
        if (count === undefined) delete result.storyGenCount; else result.storyGenCount = count;
    };
    if (left && !right) return assign(local.storyGenSig, local.storyGenCount);
    if (!left && right) return assign(remote.storyGenSig, remote.storyGenCount);
    if (local.storyGenSig === remote.storyGenSig) {
        return assign(local.storyGenSig, Math.max(Number(local.storyGenCount) || 0, Number(remote.storyGenCount) || 0));
    }
    const localNewSig = local.storyGenSig !== base.storyGenSig;
    const remoteNewSig = remote.storyGenSig !== base.storyGenSig;
    if (localNewSig && !remoteNewSig) return assign(local.storyGenSig, local.storyGenCount);
    if (!localNewSig && remoteNewSig) return assign(remote.storyGenSig, remote.storyGenCount);
    return assign(remote.storyGenSig, remote.storyGenCount);
}
// 게시글 원문·번역 충돌 방지: 원문이 다른 기기에서 바뀌었거나 양쪽이 번역을 동시에 고친 경우 서버에 먼저 확정된 번역을 우선한다.
function mergePostKo(prev, local, remote, merged) {
    const localTextChanged = local.text !== prev.text;
    const remoteTextChanged = remote.text !== prev.text;
    if (remoteTextChanged && !localTextChanged) {
        if (Object.hasOwn(remote, 'ko')) merged.ko = remote.ko; else delete merged.ko;
        if (Object.hasOwn(remote, 'koUpdatedAt')) merged.koUpdatedAt = remote.koUpdatedAt; else delete merged.koUpdatedAt;
        return;
    }
    const localKoChanged = local.ko !== prev.ko;
    const remoteKoChanged = remote.ko !== prev.ko;
    if (localKoChanged && remoteKoChanged && local.ko !== remote.ko) {
        if (Object.hasOwn(remote, 'ko')) merged.ko = remote.ko; else delete merged.ko;
        if (Object.hasOwn(remote, 'koUpdatedAt')) merged.koUpdatedAt = remote.koUpdatedAt; else delete merged.koUpdatedAt;
    }
}
export function merge(base, here, there) {
    const { posts: old, ...b } = base, { posts: local, ...l } = here, { posts: remote, ...r } = there;
    const merged = fields(b, l, r);
    // Releasing an expired claim must never clear the next device's reservation.
    for (const [k, a] of Object.entries(r.accounts)) {
        if (b.accounts[k] && l.accounts[k] && merged.accounts[k]) {
            mergeBio(b.accounts[k], l.accounts[k], a, merged.accounts[k]);
            mergeStoryGen(b.accounts[k], l.accounts[k], a, merged.accounts[k]);
        }
        if (a.job && a.job !== b.accounts[k]?.job && merged.accounts[k]) {
            Object.assign(merged.accounts[k], { job: a.job, busyUntil: a.busyUntil, nextAt: a.nextAt });
        }
    }
    const rows = new Map(remote.map(p => [p.id, p]));
    const before = new Map(old.map(p => [p.id, p]));
    for (const p of local) {
        const prev = before.get(p.id), other = rows.get(p.id);
        if (!prev && !other) rows.set(p.id, p);
        if (prev && other && !same(prev, p)) {
            const nextPost = fields(prev, p, other);
            mergePostKo(prev, p, other, nextPost);
            rows.set(p.id, nextPost);
        }
        before.delete(p.id);
    }
    for (const id of before.keys()) rows.delete(id);
    // A delayed reply cannot bring back a removed thread or a removed parent reply (repeat for chains).
    for (let gone = true; gone;) {
        gone = false;
        for (const [id, p] of rows) if ((p.rootId && !rows.has(p.rootId)) || (p.parentId && !rows.has(p.parentId))
            || (!p.text && p.repostOf && !rows.has(p.repostOf))) { rows.delete(id); gone = true; }
    }
    return { ...merged, posts: [...rows.values()] };
}

export function importLegacy(server, old) {
    if (!server) return copy(validate(old));
    const result = copy(server);
    const ids = new Set(result.posts.map(p => p.id));
    for (const p of old.posts) if (!ids.has(p.id)) result.posts.push(copy(p));
    result.rels = { ...old.rels, ...server.rels };
    const handles = new Set([server.me.handle || 'me', ...Object.values(server.accounts).map(a => a.handle)].map(h => h.toLowerCase()));
    for (const [k, a] of Object.entries(old.accounts)) {
        if (k in result.accounts) continue;
        let handle = a.handle, suffix = 1;
        while (handles.has(handle.toLowerCase())) handle = a.handle.slice(0, 16) + (++suffix);
        handles.add(handle.toLowerCase());
        result.accounts[k] = { ...a, handle };
    }
    return result;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const FILE = 'switter-v2.json', LOCK = 'switter-write-v2.json', INTENT = 'switter-intent-v2.json';
const id = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
function encode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    // Standard padded Base64, including older WebViews without Uint8Array.toBase64.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const out = new Uint8Array(4 * Math.ceil(bytes.length / 3));
    for (let i = 0, j = 0; i < bytes.length; i += 3) {
        const block = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
        out[j++] = alphabet.charCodeAt(block >>> 18);
        out[j++] = alphabet.charCodeAt((block >>> 12) & 63);
        out[j++] = alphabet.charCodeAt((block >>> 6) & 63);
        out[j++] = alphabet.charCodeAt(block & 63);
    }
    if (bytes.length % 3) out[out.length - 1] = 61; // '='
    if (bytes.length % 3 === 1) out[out.length - 2] = 61;
    return new TextDecoder().decode(out);
}
export function createStore(headers, request = fetch) {
    let owner, known = false, lastTag = '', offset = 0;
    const now = () => Date.now() + offset;
    async function call(url, opts = {}) {
        const res = await request(url, { cache: 'no-store', redirect: 'error', signal: timeoutSignal(15000), ...opts });
        const serverTime = Date.parse(res.headers.get('date'));
        if (Number.isFinite(serverTime)) offset = serverTime - Date.now();
        return res;
    }
    async function account() {
        const response = await call('/api/users/me', { headers: headers() });
        const user = response.ok && await response.json();
        if (!user?.handle || (owner && owner !== user.handle)) throw Error('실리 계정이 바뀌었어요. 새로고침해 주세요.');
        return owner = user.handle;
    }
    async function post(url, body) {
        const res = await call('/api/files/' + url, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
        if (!res.ok) throw Error('실리 파일 API 오류 ' + res.status);
        return res.json();
    }
    async function put(name, value) {
        const result = await post('upload', { name, data: encode(value) });
        if (result.path !== '/user/files/' + name) throw Error('저장 경로를 확인할 수 없어요.');
    }
    async function read(name, poll = false, attempt = 0) {
        const url = '/user/files/' + name;
        const res = await call(url, poll && lastTag ? { cache: 'default', headers: { 'If-None-Match': lastTag } } : {});
        if (res.status === 304 && poll) return undefined;
        if (res.status === 404) {
            if (name === FILE && (known || (await post('verify', { urls: [url] }))[url] !== false)) {
                throw Error('서버 파일이 보이지 않아 저장을 중단했어요.');
            }
            return null;
        }
        if (!res.ok) throw Error('서버 읽기 실패 ' + res.status);
        // A simultaneous atomic file replacement can change the length between
        // Express stat and streaming. Never interpret a partial body as an empty DB.
        let data;
        try {
            data = await res.json();
        } catch (err) {
            if (attempt >= 2 || !['SyntaxError', 'TypeError'].includes(err.name)) throw err;
            await wait(60 * (attempt + 1) + Math.random() * 60);
            return read(name, false, attempt + 1);
        }
        if (!record(data) || data.owner !== owner || data.schema !== 2) throw Error('서버 파일 또는 계정이 달라요.');
        if (name === FILE) {
            data.db = validate(data.db);
            if (!data.rev) throw Error('서버 버전이 없어요.');
            known = true;
            lastTag = poll ? res.headers.get('etag') || '' : '';
        }
        return data;
    }
    // Two short-lived registers serialize cooperating tabs. Never hold a lock during an AI call.
    // The file API has no compare-and-swap, so also verify each write and retain unacknowledged edits.
    async function transaction(change) {
        await account();
        const token = id(), meta = { schema: 2, owner, token };
        const free = lock => !lock || lock.until <= now();
        for (let i = 0; i < 7; i++) {
            if (i) await wait(220 + Math.random() * 450);
            if (!free(await read(LOCK))) continue;
            await put(INTENT, meta);
            if ((await read(INTENT))?.token !== token) continue;
            if (!free(await read(LOCK))) continue;
            const until = now() + 40000;
            await put(LOCK, { ...meta, until });
            try {
                if ((await read(INTENT))?.token !== token || (await read(LOCK))?.token !== token) continue;
                const current = await read(FILE);
                const next = change(current?.db || null);
                if (!next) return { db: current?.db, written: false };
                const body = { schema: 2, owner, rev: id(), db: validate(next) };
                await account();
                if ((await read(LOCK))?.token !== token) continue;
                if (now() + 18000 >= until) throw Error('저장 대기 시간이 지났어요.');
                await put(FILE, body);
                const saved = await read(FILE);
                if (saved.rev !== body.rev) throw Error('다른 기기에서 동시에 저장했어요.');
                lastTag = '';
                return { db: saved.db, written: true };
            } finally {
                try {
                    if ((await read(LOCK))?.token === token && now() < until - 16000) await put(LOCK, { ...meta, until: 0 });
                } catch { /* lease expires */ }
            }
        }
        throw Error('다른 기기가 저장 중이에요.');
    }
    return { account, transaction, async load(poll = false) {
        if (!owner) await account();
        const file = await read(FILE, poll);
        return file === undefined ? undefined : file?.db || null;
    } };
}
