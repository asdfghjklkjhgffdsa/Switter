import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { empty, copy, importLegacy, merge, createStore } from './sync.js';

const post = id => ({ id, by: 'me', text: '동기화 🌙', at: Date.now() });
const original = { ...empty(), posts: [post('old')], accounts: { A: { handle: 'alpha', followedAt: 3, auto: true, perDay: 3 } } };
const mobile = copy(original);
mobile.posts.push({ ...post('delayed'), rootId: 'old', parentId: 'old', at: Date.now() + 120000, by: 'A' });
mobile.accounts.B = { handle: 'alpha' };
mobile.accounts.A.handle = 'changed';
const imported = importLegacy(original, mobile);
assert.equal(imported.posts.length, 2);
assert.equal(imported.accounts.B.handle, 'alpha2');
assert.equal(imported.accounts.A.handle, 'alpha');
assert.deepEqual(importLegacy(imported, mobile), imported);
const one = copy(original), two = copy(original);
one.posts[0].liked = true;
two.posts[0].saved = true;
const both = merge(original, one, two);
assert(both.posts[0].liked && both.posts[0].saved);
two.posts = [];
assert.equal(merge(original, mobile, two).posts.length, 0);
console.log('PASS: import, deduplication, per-field edits, deleted threads');

const st = process.env.ST_ROOT;
assert(st, 'Set ST_ROOT to the local SillyTavern source tree');
const dep = path => import(pathToFileURL(join(st, path)).href);
const { setConfigFilePath } = await dep('src/util.js');
setConfigFilePath(join(st, 'default/config.yaml'));
const { router } = await dep('src/endpoints/files.js');
const { default: express } = await dep('node_modules/express/index.js');
const root = mkdtempSync(join(tmpdir(), 'sw-test-'));
const app = express();
app.use(express.json({ limit: '20mb' }));
app.use((req, res, next) => {
    const handle = req.headers['x-test-user'] === 'other' ? 'other' : 'test';
    const base = join(root, handle), files = join(base, 'user/files');
    mkdirSync(files, { recursive: true });
    req.user = { profile: { handle }, directories: { root: base, files } };
    next();
});
app.get('/api/users/me', (req, res) => res.json(req.user.profile));
app.use('/api/files', router);
app.use('/', (await dep('src/users.js')).router);
const http = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const url = 'http://127.0.0.1:' + http.address().port;
const headers = () => ({ 'Content-Type': 'application/json' });
const transport = (who = 'test') => (path, options) => fetch(url + path, { ...options, headers: { ...options.headers, 'X-Test-User': who } });
const source = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
function client(data = new Map(), accept = true, backend = transport()) {
    const lf = { getItem: async k => copy(data.get(k) ?? null), setItem: async (k,v) => data.set(k, copy(v)), removeItem: async k => data.delete(k), keys: async () => [...data.keys()] };
    const api = { getRequestHeaders: headers, extensionSettings: {}, characters: [], getThumbnailUrl: (t, f) => `/thumb/${t}/${f}`, eventSource: { on() {} }, eventTypes: {} };
    const code = source.replace(/^import .*$/gm, '').replaceAll('import.meta.url', JSON.stringify(import.meta.url));
    const stub = { getElementById() {}, addEventListener() {} };
    const stubs = {
        empty, copy, merge, importLegacy, validate, createStore: h => createStore(h, backend),
        SillyTavern: { getContext: () => api, libs: { localforage: lf } },
        user_avatar: '', document: stub, window: stub, confirm: () => accept,
        Image: class {}, matchMedia: () => ({}), setInterval() {}, setTimeout(callback, delay) {
            if (delay !== 15000) return setTimeout(callback, delay);
        },
    };
    return Function(...Object.keys(stubs), code + `
        return { api: ctx(), settings, makeReplies, draft, llm, translate, retryTranslation, translationRow, loadDb, refresh, reserve, release, saveDb, writeDb, settingsPage, blockedDuringSave, attach: el => { panel = el; }, get: () => db, wait: () => localQueue, dirty: () => dirty,
            follow, unfollow, who, knows, relType, relLine, setRelDir, setRelType, fromCard, sameNameOnly, isLinkedPair, REL_TYPES,
            activeKey, toggleLike, toggleSave, isLikedBy, isSavedBy, actsHtml, avatarUrl,
            rollAutoLikes, visibleLikedBy, likedByRow, postRow, pickPostMaxChars, postWithQuoteText, inActiveHours, scheduleAtActive,
            recentStoryForPersona, distributeStoryMsgs, checkNotes, accountHours,
            findPage, relsPage, profilePage, threadPage, sheetHtml, editSheet, sheetPage, resetRels, autoKnows, splitCard, directPost, directReply,
            setView: patch => Object.assign(view, patch), getView: () => view,
            close: () => clearTimeout(saveTimer) };
    `)(...Object.values(stubs));
}
import { validate } from './sync.js';
try {
    const a = createStore(headers, transport()), b = createStore(headers, transport());
    assert.equal(await a.load(), null);
    const legacy = new Map([['switter:v1', copy(original)]]);
    assert.equal(await client(legacy, false).loadDb(true), false);
    assert.equal(await a.load(), null);
    assert.deepEqual(legacy.get('switter:v1'), original);
    const interrupted = client(legacy, true, (path, opts) => path.endsWith('/upload') ? Promise.reject(Error('offline')) : transport()(path, opts));
    assert.equal(await interrupted.loadDb(true), false);
    assert.deepEqual(legacy.get('switter:v1'), original);
    assert.deepEqual(legacy.get('switter:v2:backup:test'), original);
    const pc = client(legacy);
    assert.equal(await pc.loadDb(false), false);
    assert(await pc.loadDb(true));
    assert.doesNotMatch(pc.settingsPage(), /지금 동기화|data-act="sync"/);
    assert.match(pc.settingsPage(), /글 생성 모델과 동일/);
    assert(!source.includes('}, 30000)'));
    assert(!legacy.has('switter:v1') && !legacy.has('switter:v2:backup:test'));
    const previous = new Map([...legacy, ['switter:v1',copy(original)], ['switter:v2:backup:test',copy(original)], ['unrelated', 42]]);
    const changed = new Map(previous);
    changed.set('switter:v1', mobile);
    assert(await client(changed).loadDb(false));
    assert.deepEqual(changed.get('switter:v1'), mobile);
    assert(await client(previous).loadDb(false));
    assert(!previous.has('switter:v1') && !previous.has('switter:v2:backup:test'));
    assert.equal(previous.get('unrelated'), 42);
    console.log('PASS: verified cleanup, prior migration, cancel, failed import and changed source');
    const phone = client(new Map([['switter:v1', mobile]]));
    assert(await phone.loadDb(true));
    await pc.refresh();
    assert.deepEqual((await b.load()).posts, mobile.posts);
    assert.equal(pc.get().posts.length, 2);
    const reinstall = client(legacy);
    assert(await reinstall.loadDb(false));
    assert.equal(reinstall.get().posts.length, 2);
    assert.equal(await createStore(headers, transport('other')).load(), null);
    console.log('PASS: consent, backup, migration, reinstall, new device, account isolation');
    pc.get().posts.push(post('pc')); pc.saveDb();
    phone.get().posts.push(post('phone')); phone.saveDb();
    await Promise.all([pc.writeDb(), phone.writeDb()]);
    assert(!pc.dirty() && !phone.dirty());
    assert.equal((await a.load()).posts.length, 4);
    const job = id => ({ id, ctrl: new AbortController(), auto: true });
    const jobs = [job('one'), job('two')];
    const winners = await Promise.all([pc.reserve('A', jobs[0]),phone.reserve('A', jobs[1])]);
    assert.equal(winners.filter(Boolean).length, 1);
    const winner = winners[0] ? pc : phone;
    winner.release('A', jobs[winners.indexOf(true)]);
    await winner.writeDb();
    assert(!(await a.load()).accounts.A.busyUntil);
    console.log('PASS: concurrent desktop/mobile saves and single generation claim');
    let partial = 0;
    const flaky = createStore(headers, (path, opts) => {
        if (path.endsWith('/switter-v2.json') && ++partial === 1) return new Response('{"schema":2');
        return transport()(path, opts);
    });
    assert.equal((await flaky.load()).posts.length, 4);
    assert.equal(partial, 2);
    let reads = 0;
    const damaged = createStore(headers, (path, opts) => {
        if (path.endsWith('/switter-v2.json')) { reads++; return new Response('{'); }
        return transport()(path, opts);
    });
    await assert.rejects(damaged.load(), SyntaxError);
    assert.equal(reads, 3);
    console.log('PASS: truncated response retry and persistent corruption stop');
    let offline = false;
    const local = new Map(), fail = client(local, true, (...args) => offline ? Promise.reject(Error('offline')) : transport()(...args));
    assert(await fail.loadDb(true));
    fail.get().posts.push(post('interrupted')); fail.saveDb();
    offline = true;
    await fail.writeDb(); await fail.wait(); fail.close();
    assert(fail.dirty());
    assert(!fail.blockedDuringSave({ like: 'old' }));
    assert.equal((await b.load()).posts.length, 4);
    const restored = client(local);
    assert(await restored.loadDb(true));
    assert.equal((await b.load()).posts.length, 5);
    await assert.rejects(createStore(headers, async (path,opts) => path.includes('/user/files/') ? Response.json({}) : transport()(path,opts)).load());
    console.log('PASS: failed upload journal recovery and invalid server data rejection');
    let writing, proceed;
    const writingNow = new Promise(resolve => { writing = resolve; });
    const resume = new Promise(resolve => { proceed = resolve; });
    const editing = client(new Map(), true, async (path, opts) => {
        if (path.endsWith('/upload') && JSON.parse(opts.body).name === 'switter-v2.json') { writing(); await resume; }
        return transport()(path, opts);
    });
    assert(await editing.loadDb(true));
    const field = { dataset: {}, matches: () => false }, select = { dataset: {}, matches: () => true };
    editing.attach({ hidden: true, setAttribute() {}, querySelector() {}, querySelectorAll: () => [field,select] });
    editing.get().posts[0].liked = true;
    editing.saveDb();
    const upload = editing.writeDb();
    await writingNow;
    assert(!field.readOnly && !select.disabled);   // 백그라운드 저장: 저장 중에도 입력·조작을 막지 않음
    for (const d of [{ like: 'old' }, { del: 'old' }, { act: 'post' }, { act: 'reply' }, { act: 'save-me' }]) assert(!editing.blockedDuringSave(d));
    for (const d of [{ act: 'close' }, { open: 'old' }, { back: 1 }]) assert(!editing.blockedDuringSave(d));
    // A background task can still finish while the UI is locked.
    editing.get().posts[0].liked = false;
    editing.saveDb();
    proceed();
    await upload;
    await editing.writeDb();
    assert.equal((await b.load()).posts[0].liked, false);
    assert.equal(editing.dirty(), false);
    assert(!field.readOnly && !select.disabled && !editing.blockedDuringSave({ act: 'post' }));
    console.log('PASS: background save (no UI lock), navigation and changes made during a save');
    const model = client(new Map(), true, transport('other'));
    assert(await model.loadDb(true));
    const calls = [];
    model.api.ConnectionManagerRequestService = {
        getSupportedProfiles: () => [{ id: 'author', name: 'Author' }, { id: 'translator', name: 'Translator' }],
        sendRequest: async (id, messages) => {
            calls.push({ id, messages });
            return { content: '1. 안녕' };
        },
    };
    model.api.generateRaw = async () => { throw Error('Unexpected fallback'); };
    Object.assign(model.settings(), { profile: 'author', inject: [{ text: 'WRITING_ONLY', on: true }] });
    const example = { ...post('foreign'), by: 'A', text: 'Hi', ko: '' };
    await model.translate([{ ...example }]);
    assert.equal(calls[0].id, 'author');
    model.settings().translationProfile = 'translator';
    await model.llm('WRITE','test');
    assert.equal(calls[1].id, 'author');
    assert(calls[1].messages[0].content.includes('WRITING_ONLY'));
    const reply = { ...example, id: 'reply', parentId: example.id, rootId: example.id };
    model.get().posts.push(example, reply);
    assert.match(model.translationRow(reply,model.settings()), /번역 다시 시도/);
    await Promise.all([model.retryTranslation(reply.id), model.retryTranslation(reply.id)]);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].id, 'translator');
    assert(!JSON.stringify(calls[2].messages).includes('WRITING_ONLY'));
    assert.equal(calls[2].messages[1].content, '1. Hi');
    assert.equal(reply.ko, '안녕');
    assert.equal(example.ko, '');
    assert.doesNotMatch(model.translationRow(reply,model.settings()), /다시 시도/);
    await model.writeDb();
    model.settings().translationProfile = 'missing';
    await model.translate([example]);
    assert.equal(calls.length, 3);
    assert.equal(example.text, 'Hi');
    assert.match(model.settingsPage(), /프로필 다시 선택/);
    const reopened = client(new Map(), true, transport('other'));
    assert(await reopened.loadDb(true));
    assert.equal(reopened.get().posts.length, 2);
    assert.equal(reopened.get().posts[1].ko, '안녕');
    console.log('PASS: generation vs translation routing, no fallback, retry once, persistence');
    const actors = [{ avatar: 'A', name: 'Alex', description: 'Friend of {{user}}' }, { avatar: 'B', name: 'Blair', description: 'Knows {{user}}' }];
    model.api.characters = actors;
    model.api.powerUserSettings = { personas: { p: 'Alice', q: 'Sam' } };
    Object.assign(model.settings(), { profile: 'author', inject: [], memoryMsgs: 0, lore: false });
    const mine = { ...post('mine'), text: '@alex @blair hello' };
    Object.assign(model.get(), { me: { name: 'Alice', handle: 'social' }, posts: [mine],
        accounts: { A: { name: 'Alex', handle: 'alex', persona: 'p' }, B: { name: 'Blair', handle: 'blair', persona: 'q' } },
        rels: { 'A>me': 'friend' } });
    const prompts = [];
    model.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
        prompts.push(messages);
        return { content: '{"replies":[]}' };
    };
    await model.makeReplies(mine);
    assert.equal(prompts.length, 1);
    const [system, user] = prompts[0];
    assert.match(system.content, /separate person from any main-story persona/);
    assert.match(user.content, /@social .*user's SNS account/);
    assert.match(user.content, /Friend of Alice/);
    assert.match(user.content, /Knows Sam/);
    assert.match(user.content, /Blair.*stranger/);
    model.get().accounts.B.persona = 'p';
    await model.makeReplies(mine);
    assert.match(prompts[1][1].content, /Knows Alice/);
    model.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
        prompts.push(messages);
        throw Error('stop before posting');
    };
    await assert.rejects(model.draft('A'), /stop before posting/);
    assert.match(prompts[2][1].content, /\[Before you write\][\s\S]*separate person from any main-story persona/);   // 규칙은 맨 아래 최종 확인으로 옮김
    assert.match(prompts[2][1].content, /@social .*user's SNS account/);
    console.log('PASS: independent SNS identity, distinct and shared personas, one reply request');

    // ── Switter v1.2.0 검증 ──
    const v12 = client(new Map(), true, transport('other'));
    assert(await v12.loadDb(true));
    // 1) 기존 v1.1.6 형식 호환 (likedAt 없는 likedBy 포함)
    const legacyPost = { id: 'leg1', by: 'A', text: 'old post', ko: '', at: Date.now() - 3600_000, likes: 3, likedBy: ['B'] };
    v12.get().posts = [legacyPost];
    assert.deepEqual(v12.visibleLikedBy(legacyPost), ['B']);
    assert.match(v12.likedByRow(legacyPost), /님이 마음에 들어 했습니다/);

    // 2) 페르소나 계정 팔로우 기본값(수동) + 연결/비연결 격리 + 풀네임 전용 fromCard + 연인/모르는 사이 우선 + 방향별 관계
    v12.api.characters = [
        { avatar: 'A', name: 'Alex Miller', description: 'Close to {{user}}. Knows Miller from town. Saw Chris once.' },
        { avatar: 'B', name: 'Blair Carter', description: 'Knows Chris Miller personally.' },
        { avatar: 'C', name: 'Chris Miller', description: 'Team captain.' },
        { avatar: 'D', name: 'Devon Brooks', description: 'Hostile rival.' },
    ];
    v12.api.powerUserSettings = {
        personas: { p1: 'Elizabeth Park', p2: 'Olivia Han' },
        persona_descriptions: {
            p1: { description: 'Quiet reader.', connections: [{ type: 'character', id: 'A' }], lorebook: '' },
            p2: { description: 'Bright baker.', connections: [], lorebook: '' },
        },
    };
    Object.assign(v12.get(), {
        accounts: {
            A: { name: 'Alex Miller', handle: 'alexm', auto: true, replyKnown: 70, replyStranger: 5, followers: 100 },
            B: { name: 'Blair Carter', handle: 'blairc', auto: true, replyKnown: 60, replyStranger: 5, followers: 100 },
            C: { name: 'Chris Miller', handle: 'chrism', auto: true, replyKnown: 50, replyStranger: 5, followers: 100 },
            D: { name: 'Devon Brooks', handle: 'devonb', auto: true, replyKnown: 80, replyStranger: 5, followers: 100 },
        },
        rels: {},
    });
    Object.assign(v12.settings(), { profile: 'author', inject: [], memoryMsgs: 0, lore: false });
    v12.api.ConnectionManagerRequestService = {
        getSupportedProfiles: () => [{ id: 'author', name: 'Author' }],
        sendRequest: async (_, messages) => {
            const sys = messages[0].content;
            if (sys.includes('"handle"')) return { content: '{"handle":"liz_park","bio":"reading"}' };
            if (sys.includes('"known"')) return { content: '{"known":40,"stranger":5,"perDay":2,"followers":90,"home":"Seoul, Korea","tz":"Asia/Seoul","why":"테스트"}' };
            return { content: '{"replies":[]}' };
        },
    };
    const pAcc = await v12.follow('persona:p1');
    assert.equal(pAcc.kind, 'persona');
    assert.equal(pAcc.personaId, 'p1');
    assert.equal(pAcc.auto, false);
    assert.equal(pAcc.autoReply, false);
    assert.equal(pAcc.autoLike, false);
    assert.equal(pAcc.autoRepost, false);
    assert.equal(v12.who('persona:p1').name, 'Elizabeth Park');
    assert.equal(v12.isLinkedPair('A', 'persona:p1'), true);
    assert.equal(v12.knows('A', 'persona:p1'), true);
    assert.equal(v12.isLinkedPair('A', 'persona:p2'), false);
    assert.equal(v12.knows('A', 'persona:p2'), false);
    // 성씨만(Miller) / 이름만(Chris) 일치로는 지인 판정 금지, 풀네임(Chris Miller) 일치만 인정
    assert.equal(v12.fromCard('A', 'C'), '');
    assert.equal(v12.sameNameOnly('A', 'C'), true);
    assert.ok(v12.fromCard('B', 'C'));
    // 연결 페르소나↔캐릭터 프롬프트 문구 ({{user}} 치환 누락 없이 동일 인물임을 명시)
    const charToP = v12.relLine('A', 'persona:p1');
    assert.doesNotMatch(charToP, /\{\{user\}\}/);
    assert.match(charToP, /exact same Elizabeth Park from Alex Miller's character notes and main story/);
    const pToChar = v12.relLine('persona:p1', 'A');
    assert.doesNotMatch(pToChar, /\{\{user\}\}/);
    assert.match(pToChar, /the Alex Miller from Elizabeth Park's main story/);
    // 명시적 모르는 사이가 연결·카드보다 우선
    v12.setRelDir('A', 'persona:p1', 'stranger');
    assert.equal(v12.knows('A', 'persona:p1'), false);
    // 연인 관계 추가 및 방향별 설정
    assert.equal(v12.REL_TYPES.lover[0], '연인');
    v12.setRelDir('A', 'B', 'lover');
    assert.equal(v12.relType('A', 'B'), 'lover');
    assert.equal(v12.relType('B', 'A'), '');
    v12.setRelType('A', 'D', 'hostile');

    // 3) 자동 좋아요 (적대 제외, 최대 5명, 시간차 likedAt) 및 표시문구
    const now = Date.now();
    v12.get().accounts.E = { name: 'Eli West', handle: 'eliw', auto: true, replyKnown: 100, replyStranger: 100 };
    v12.get().accounts.F = { name: 'Finn Lane', handle: 'finnl', auto: true, replyKnown: 100, replyStranger: 100 };
    v12.get().accounts.G = { name: 'Gabe Ross', handle: 'gaber', auto: true, replyKnown: 100, replyStranger: 100 };
    v12.get().accounts.H = { name: 'Hugo Diaz', handle: 'hugod', auto: true, replyKnown: 100, replyStranger: 100 };
    v12.api.characters.push(
        { avatar: 'E', name: 'Eli West' },
        { avatar: 'F', name: 'Finn Lane' },
        { avatar: 'G', name: 'Gabe Ross' },
        { avatar: 'H', name: 'Hugo Diaz' },
    );
    v12.setRelType('A', 'E', 'friend');
    v12.setRelType('A', 'F', 'friend');
    v12.setRelType('A', 'G', 'friend');
    v12.setRelType('A', 'H', 'friend');
    const origRand = Math.random;
    Math.random = () => 0.01;
    try {
        const autoPost = { id: 'ap1', by: 'A', text: 'hello world', ko: '', at: now, likes: 0 };
        assert.equal(v12.rollAutoLikes(autoPost, now), true);
        assert(autoPost.likedBy.length >= 1 && autoPost.likedBy.length <= 5);
        assert(!autoPost.likedBy.includes('D')); // 적대 제외
        assert(!autoPost.likedBy.includes('persona:p1')); // 페르소나 autoLike=false 제외
        assert.equal(v12.visibleLikedBy(autoPost, now).length, 0); // 아직 2~47분 전
        assert.equal(v12.visibleLikedBy(autoPost, now + 60 * 60_000).length, autoPost.likedBy.length);
        assert.equal(v12.likedByRow(autoPost), '');
        const threeLikes = { id: 'tl1', by: 'A', text: 'hi', ko: '', at: now, likes: 10, likedBy: ['B', 'C', 'E'] };
        assert.match(v12.likedByRow(threeLikes), /외 1명이 마음에 들어 했습니다/);
        const feedHtml = v12.postRow(threeLikes);
        assert.match(feedHtml, /sw-ctx-like/);
        assert.doesNotMatch(feedHtml, /sw-likedby/);
        assert(feedHtml.indexOf('sw-ctx-like') < feedHtml.indexOf('sw-row'));
        const profPostHtml = v12.postRow(threeLikes, { inProfile: true });
        assert.doesNotMatch(profPostHtml, /sw-ctx-like/);
        assert.match(profPostHtml, /sw-likedby/);
        assert.doesNotMatch(profPostHtml, /sw-lb-avs/);
        const detailHtml = v12.postRow(threeLikes, { inThread: true, detail: true });
        assert.doesNotMatch(detailHtml, /sw-ctx-like/);
        assert.match(detailHtml, /sw-likedby/);
        assert.match(detailHtml, /sw-dline/);
        assert(detailHtml.indexOf('sw-full') < detailHtml.indexOf('sw-dline'));
        assert(detailHtml.indexOf('sw-dline') < detailHtml.indexOf('sw-likedby'));
        assert(detailHtml.indexOf('sw-likedby') < detailHtml.indexOf('sw-acts'));
        const noLikeDetail = v12.postRow({ id: 'nl1', by: 'A', text: 'hi', ko: '', at: now, likes: 0 }, { inThread: true, detail: true });
        assert.equal((noLikeDetail.match(/sw-dline/g) || []).length, 1);
        assert(noLikeDetail.indexOf('sw-full') < noLikeDetail.indexOf('sw-dline'));
        assert(noLikeDetail.indexOf('sw-dline') < noLikeDetail.indexOf('sw-acts'));
    } finally { Math.random = origRand; }

    // 4) 글자수 상한 4단계 범위, 인용 원문/삭제 처리, 활동 시간
    for (let i = 0; i < 40; i++) {
        const cap = v12.pickPostMaxChars('A', v12.get().accounts.A);
        assert(cap >= 75 && cap <= 470, `unexpected cap ${cap}`);
    }
    const qOrig = { id: 'qo1', by: 'B', text: 'original line', ko: '', at: now - 1000 };
    v12.get().posts.push(qOrig);
    assert.match(v12.postWithQuoteText({ id: 'q1', by: 'A', text: 'my take', repostOf: 'qo1' }), /@blairc.*original line/);
    assert.match(v12.postWithQuoteText({ id: 'q2', by: 'A', text: 'my take', repostOf: 'missing' }), /original post was deleted/);
    assert.equal(v12.inActiveHours(23, 22, 2), true);
    assert.equal(v12.inActiveHours(1, 22, 2), true);
    assert.equal(v12.inActiveHours(12, 22, 2), false);
    assert.equal(v12.inActiveHours(10, 8, 24), true);

    // 5) UI 렌더 확인: 페르소나 탭, 불투명 팝업 메뉴, 관계 캡슐, X 파란 체크 배지, 통합 계정 전환
    const cssSource = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
    assert.doesNotMatch(cssSource, /backdrop-filter/);
    assert.match(cssSource, /\.sw-post\.ctx\s*\{\s*padding-top:\s*11px;/);
    assert.doesNotMatch(cssSource, /\.sw-ctx-like\s+\.sw-ctx-ic[^}]*--like|\.sw-likedby\s+\.sw-ic[^}]*--like/);
    assert.match(cssSource, /\.sw-sheet\.compose/);
    assert.match(cssSource, /\.sw-dline/);
    assert.match(cssSource, /\.sw-post\.sw-rp\.down::after\s*\{[^}]*top:\s*59px;/);
    assert.match(cssSource, /\.sw-post\.sw-rp\.up::before\s*\{[^}]*height:\s*5px;/);
    assert.match(cssSource, /\.sw-ctx-like\s*\{[^}]*opacity:\s*\.85;/);
    assert.match(cssSource, /\.sw-likedby\s*\{[^}]*opacity:\s*\.85;/);
    assert.match(cssSource, /\.sw-prow\s*\{[^}]*align-items:\s*center;/);
    assert.match(cssSource, /\.sw-vbadge/);
    assert.doesNotMatch(cssSource, /\.sw-pbadge|\.sw-reply-av/);
    assert.doesNotMatch(source, /sw-reply-av|\}, 30000\)/);

    // sync.js 3-way 집합 병합 (likedBy / savedBy 해제 + 원격 추가)
    const mb = { ...empty(), posts: [{ id: 'm1', by: 'A', text: 'x', at: now, likedBy: ['persona:p1', 'B'], savedBy: ['persona:p1'] }] };
    const mh = copy(mb); mh.posts[0].likedBy = ['B']; mh.posts[0].savedBy = [];
    const mt = copy(mb); mt.posts[0].likedBy = ['persona:p1', 'B', 'C']; mt.posts[0].savedBy = ['persona:p1', 'persona:p2'];
    const mr = merge(mb, mh, mt);
    assert.deepEqual(mr.posts[0].likedBy.sort(), ['B', 'C']);
    assert.deepEqual(mr.posts[0].savedBy, ['persona:p2']);

    v12.setView({ stack: [{ t: 'find', tab: 'persona' }], sheet: null });
    assert.match(v12.findPage(), /캐릭터/);
    assert.match(v12.findPage(), /페르소나/);
    assert.match(v12.findPage(), /Elizabeth Park/);
    assert.match(v12.findPage(), /Olivia Han/);
    assert.match(v12.findPage(), /sw-vbadge/);
    v12.setView({ stack: [{ t: 'rels', key: 'A' }], sheet: null });
    assert.match(v12.relsPage('A'), /sw-relbtn asym/);

    // 통합 계정 전환 & 좋아요/북마크 독립성
    assert.equal(v12.activeKey(), 'me');
    const likeTarget = { id: 'lt1', by: 'B', text: 'like test', ko: '', at: now, likes: 0 };
    v12.get().posts.push(likeTarget);
    v12.toggleLike(likeTarget, 'me');
    v12.toggleSave(likeTarget, 'me');
    assert.equal(v12.isLikedBy(likeTarget, 'me'), true);
    assert.equal(v12.isSavedBy(likeTarget, 'me'), true);
    assert.equal(v12.isLikedBy(likeTarget, 'persona:p1'), false);
    assert.equal(v12.isSavedBy(likeTarget, 'persona:p1'), false);
    v12.toggleLike(likeTarget, 'persona:p1');
    v12.toggleSave(likeTarget, 'persona:p1');
    assert.equal(v12.isLikedBy(likeTarget, 'persona:p1'), true);
    assert.equal(v12.isSavedBy(likeTarget, 'persona:p1'), true);
    v12.toggleLike(likeTarget, 'me');
    assert.equal(v12.isLikedBy(likeTarget, 'me'), false);
    assert.equal(v12.isLikedBy(likeTarget, 'persona:p1'), true);
    assert.match(v12.actsHtml(likeTarget), /<i>1<\/i>/); // 중복 집계 방지 (persona:p1 1건만)

    v12.get().activeAccount = 'persona:p1';
    assert.equal(v12.activeKey(), 'persona:p1');
    v12.setView({ stack: [{ t: 'profile', key: 'persona:p1' }], sheet: null });
    const activeProf = v12.profilePage('persona:p1');
    assert.match(activeProf, /sw-nav-title pick/);
    assert.match(activeProf, /data-act="switch-account"/);
    assert.match(activeProf, /Elizabeth Park/);
    assert.match(activeProf, /0 게시물/);
    assert.match(activeProf, /sw-prow/);
    assert.match(activeProf, /sw-pbtns/);
    assert.match(activeProf, /sw-cbtn/);
    assert.match(activeProf, /계정 설정/);
    assert.match(activeProf, /data-go="rels"/);
    assert.match(activeProf, /data-now="persona:p1"/);
    assert(activeProf.indexOf('data-now="persona:p1"') < activeProf.indexOf('data-go="rels"'));
    assert(activeProf.indexOf('data-go="rels"') < activeProf.indexOf('data-edit="persona:p1"'));
    assert.match(activeProf, /북마크/);
    assert.match(activeProf, /sw-vbadge/);
    assert.match(activeProf, /data-act="av-menu" data-key="persona:p1"/);
    assert.doesNotMatch(activeProf, /내 프로필|직접 쓰기|sw-pills/);
    const meProf = v12.profilePage('me');
    assert.match(meProf, /sw-nav-title pick/);
    assert.match(meProf, /data-act="switch-account"/);
    assert.match(meProf, /0 게시물/);
    assert.match(meProf, /sw-prow/);
    assert.match(meProf, /sw-pbtns/);
    assert.match(meProf, /sw-cbtn/);
    assert.match(meProf, /프로필 수정/);
    assert.match(meProf, /data-go="rels"/);
    assert.doesNotMatch(meProf, /sw-pills/);
    const charProf = v12.profilePage('A');
    assert.match(charProf, /sw-nav-title/);
    assert.match(charProf, /Alex Miller/);
    assert.match(charProf, /게시물/);
    assert.match(charProf, /sw-prow/);
    assert.match(charProf, /sw-pbtns/);
    assert.match(charProf, /sw-cbtn/);
    assert.match(charProf, /data-edit="A"/);
    assert.match(charProf, /data-go="rels"/);
    assert.match(charProf, /data-now="A"/);
    assert.match(charProf, /팔로잉/);
    assert(charProf.indexOf('data-now="A"') < charProf.indexOf('data-go="rels"'));
    assert(charProf.indexOf('data-go="rels"') < charProf.indexOf('data-edit="A"'));
    assert(charProf.indexOf('data-edit="A"') < charProf.indexOf('data-follow="A"'));
    assert.doesNotMatch(charProf, /data-act="switch-account"|sw-pills/);
    v12.setView({ sheet: { t: 'compose', by: 'persona:p1' } });
    const composeHtml = v12.sheetHtml();
    assert.match(composeHtml, /sw-sheet compose/);
    assert.match(composeHtml, /sw-cbody/);
    v12.setView({ sheet: { t: 'avatar', key: 'persona:p1' } });
    const pAvMenu = v12.sheetHtml();
    assert.match(pAvMenu, /사진 크게 보기/);
    assert.match(pAvMenu, /사진 변경/);
    assert.doesNotMatch(pAvMenu, /기본 사진으로 변경/);
    v12.get().accounts['persona:p1'].avatar = 'data:image/jpeg;base64,test';
    assert.equal(v12.avatarUrl('persona:p1'), 'data:image/jpeg;base64,test');
    assert.match(v12.sheetHtml(), /기본 사진으로 변경/);
    delete v12.get().accounts['persona:p1'].avatar;
    v12.setView({ stack: [{ t: 'thread', id: 'qo1' }], sheet: null });
    const thrHtml = v12.threadPage('qo1');
    assert.match(thrHtml, /Elizabeth Park로 작성/);
    assert.doesNotMatch(thrHtml, /sw-reply-av/);
    v12.setView({ sheet: { t: 'switch-account', pick: 'persona:p1' } });
    const swHtml = v12.sheetHtml();
    assert.match(swHtml, /사용 계정 선택/);
    assert.match(swHtml, /취소/);
    assert.match(swHtml, /저장/);
    assert.match(swHtml, /sw-radio on/);
    v12.setView({ sheet: { t: 'pick' } });
    assert.match(v12.sheetHtml(), /sw-glass br/);
    assert.match(v12.sheetHtml(), /글 작성자 선택/);
    v12.setView({ sheet: { t: 'pick-personas' } });
    assert.match(v12.sheetHtml(), /직접/);
    assert.match(v12.sheetHtml(), /자동/);
    v12.setView({ sheet: { t: 'rel', a: 'A', b: 'B', mode: 'ab' } });
    assert.match(v12.sheetHtml(), /sw-gseg/);
    assert.match(v12.sheetHtml(), /연인/);
    v12.get().posts.push({ id: 'lk1', by: 'A', text: 'likes check', ko: '', at: now, likes: 0, likedBy: ['B', 'C'] });
    v12.setView({ sheet: { t: 'likers', id: 'lk1' } });
    assert.match(v12.sheetHtml(), /좋아요 2명/);
    assert.match(v12.sheetHtml(), /Blair Carter/);

    // 6) 페르소나 본편 대화 참고 분배·분리 블록·프롬프트 규칙·설정 UI
    assert.deepEqual(v12.distributeStoryMsgs(20, 1), [20]);
    assert.deepEqual(v12.distributeStoryMsgs(20, 2), [10, 10]);
    assert.deepEqual(v12.distributeStoryMsgs(20, 3), [7, 7, 6]);
    assert.deepEqual(v12.distributeStoryMsgs(20, 4), [5, 5, 5, 5]);
    assert.deepEqual(v12.distributeStoryMsgs(20, 5), [4, 4, 4, 4, 4]);
    assert.equal(v12.get().accounts['persona:p1'].storyRef, false);
    assert.equal((await v12.recentStoryForPersona('persona:p1')).text, '');
    v12.api.characters[0].chat = 'chat_a.jsonl';
    v12.api.characters[1].chat = 'chat_b.jsonl';
    v12.api.characters[2].chat = ''; // 대화 기록 없는 캐릭터
    Object.assign(v12.get().accounts['persona:p1'], { storyRef: true, storyChars: ['A', 'B', 'C'], storyMsgs: 20 });
    v12.setView({ storyOpen: true });
    const edHtml = v12.editSheet('persona:p1');
    assert.match(edHtml, /내 사용 계정으로 사용/);
    assert.match(edHtml, /data-handles="persona:p1"/);
    assert.match(edHtml, /기본 설정 \(영어\)/);
    assert.match(edHtml, /본편 대화 참고/);
    assert.match(edHtml, /참고할 캐릭터/);
    assert.match(edHtml, /최근 대화 개수/);
    assert.match(edHtml, /Alex Miller/);
    assert.match(edHtml, /페르소나 카드 확인 및 수정/);
    assert.doesNotMatch(edHtml, /관계 설정/);
    // OFF 상태 하위 옵션 숨김 및 기존 입력값 보존 검증
    assert.doesNotMatch(edHtml, /하루 글 수/);
    assert.doesNotMatch(edHtml, /아는 사람/);
    Object.assign(v12.get().accounts['persona:p1'], { auto: true, autoReply: true, activeStart: 10, activeEnd: 20, customHours: false });
    assert.equal(v12.accountHours(v12.get().accounts['persona:p1']).custom, false);
    assert.equal(v12.accountHours(v12.get().accounts['persona:p1']).start, 8);
    assert.equal(v12.accountHours(v12.get().accounts['persona:p1']).end, 24);
    const edOn = v12.editSheet('persona:p1');
    assert.match(edOn, /하루 글 수/);
    assert.match(edOn, /전체 설정 \(08~24시\)/);
    assert.doesNotMatch(edOn, /개별 시간/);
    assert.match(edOn, /아는 사람/);
    assert.match(edOn, /모르는 사람/);
    v12.get().accounts['persona:p1'].customHours = true;
    assert.equal(v12.accountHours(v12.get().accounts['persona:p1']).start, 10);
    assert.equal(v12.accountHours(v12.get().accounts['persona:p1']).end, 20);
    assert.match(v12.editSheet('persona:p1'), /개별 시간/);
    v12.get().accounts['persona:p1'].storyRef = false;
    const edStoryOff = v12.editSheet('persona:p1');
    assert.doesNotMatch(edStoryOff, /참고할 캐릭터/);
    assert.doesNotMatch(edStoryOff, /최근 대화 개수/);
    assert.deepEqual(v12.get().accounts['persona:p1'].storyChars, ['A', 'B', 'C']); // 기존 선택값 보존
    v12.get().accounts['persona:p1'].storyRef = true;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u, opts) => {
        if (String(u) === '/api/chats/get') {
            const body = JSON.parse(opts.body);
            if (body.avatar_url === 'A') return new Response(JSON.stringify([{ is_user: false, name: 'Alex Miller', mes: 'Coffee tonight?' }]), { status: 200 });
            if (body.avatar_url === 'B') return new Response(JSON.stringify([{ is_user: true, name: 'Elizabeth Park', mes: 'Movie later!' }]), { status: 200 });
            return new Response('', { status: 500 });
        }
        return origFetch(u, opts);
    };
    try {
        const sr = await v12.recentStoryForPersona('persona:p1');
        assert.equal(sr.count, 2);
        assert.match(sr.text, /\[Recent chat with Alex Miller\]/);
        assert.match(sr.text, /Coffee tonight\?/);
        assert.match(sr.text, /\[Recent chat with Blair Carter\]/);
        assert.match(sr.text, /Movie later!/);
        const draftPrompts = [];
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            draftPrompts.push(messages);
            throw Error('stop after inspect');
        };
        await assert.rejects(v12.draft('persona:p1', true), /stop after inspect/);
        const du = draftPrompts[0][1].content;
        assert.match(du, /\[Selected main-story chats Elizabeth Park remembers/);
        assert.match(du, /\[Recent chat with Alex Miller\]/);
        assert.match(du, /\[Recent chat with Blair Carter\]/);
        assert.match(du, /Multiple romantic relationships or close bonds can coexist simultaneously/);
        assert.match(du, /Keep events, conversations, promises and feelings with each character strictly separate/);
    } finally { globalThis.fetch = origFetch; }

    // 7) 카드 나누기(제목 기준 분류) · 페르소나 카드 보기 · 관계 자동 표시/초기화 · CSS/문구 회귀
    const splitRes = v12.splitCard({
        description: '## Basic Info\nName: Test\n## Sexual Behavior with {{user}}\nIntimate detail\n## Coping Mechanism\nHides feelings\n## Worldview\nCynical outlook',
    }, true);
    assert.match(splitRes.background, /Intimate detail/);
    assert.doesNotMatch(splitRes.persona, /Intimate detail/);
    assert.match(splitRes.persona, /Hides feelings/);
    assert.match(splitRes.persona, /Cynical outlook/);

    v12.setView({ stack: [{ t: 'sheet', key: 'persona:p1' }], sheet: null, cutEdit: null });
    const pSheet = v12.sheetPage('persona:p1');
    assert.match(pSheet, /페르소나 카드/);
    assert.match(pSheet, /Quiet reader\./);
    assert.match(edHtml, /페르소나 카드 확인 및 수정/);
    assert.doesNotMatch(edHtml, /페르소나 설명/);

    const relsA = v12.relsPage('A');
    assert.match(relsA, /전체 초기화/);
    assert.match(relsA, /모르는 사이 \/ 자동\(아는\)/);
    assert.match(relsA, /자동 · 모르는 사이/);
    const relsB = v12.relsPage('B');
    assert.match(relsB, /자동 · 아는 사이/);
    v12.setView({ sheet: { t: 'rel', a: 'A', b: 'C', mode: 'ab' } });
    assert.match(v12.sheetHtml(), /자동 · 모르는 사이/);
    v12.setView({ sheet: { t: 'rel', a: 'B', b: 'C', mode: 'ab' } });
    assert.match(v12.sheetHtml(), /자동 · 아는 사이/);
    assert(v12.resetRels('A') > 0);
    assert.equal(v12.relType('A', 'B'), '');
    assert.equal(v12.relType('A', 'D'), '');
    assert.equal(v12.relType('A', 'persona:p1'), '');
    assert.equal(v12.autoKnows('A', 'persona:p1'), true);

    assert.match(cssSource, /\.sw-cell\s*\{[^}]*calc\(14px \* var\(--fs, 1\)\)/);
    assert.match(cssSource, /\.sw-acc-name/);
    assert.doesNotMatch(cssSource, /\.sw-post\.detail \.sw-ko\s*\{\s*font-size:\s*14px;/);
    // settingsPage 구조 및 접기/펼치기 검증
    const sClosed = v12.settingsPage();
    assert.match(sClosed, /AI 및 번역/);
    assert.match(sClosed, /자동 활동/);
    assert.match(sClosed, /본편 참고/);
    assert.match(sClosed, /알림/);
    assert.match(sClosed, /화면/);
    assert.match(sClosed, /프롬프트/);
    assert.match(sClosed, /고급 설정/);
    assert.match(sClosed, /글 생성 모델과 동일/);
    assert.doesNotMatch(sClosed, /글 프롬프트|디버그 모드|글 모두 지우기/);
    assert.doesNotMatch(sClosed, /요\.|예요|이에요|돼요/);
    v12.settings().translate = false;
    assert.doesNotMatch(v12.settingsPage(), /번역 모델|번역 표시/);
    v12.settings().translate = true;
    v12.setView({ openSec: { notify: true, prompt: true, adv: true } });
    const sOpen = v12.settingsPage();
    assert.match(sOpen, /글 프롬프트/);
    assert.match(sOpen, /번역 프롬프트/);
    assert.match(sOpen, /시스템 프롬프트 추가/);
    assert.match(sOpen, /디버그 모드/);
    assert.match(sOpen, /오류 기록/);
    assert.match(sOpen, /글 모두 지우기/);
    assert.doesNotMatch(sOpen, /요\.|예요|이에요|돼요/);

    // 캐릭터 계정 설정의 페르소나 SNS 연동 상태 안내 검증
    assert.match(v12.editSheet('A'), /SNS 계정 @liz_park \(Elizabeth Park\)에 연동 중입니다\./);
    v12.get().accounts.A.persona = 'p2';
    assert.match(v12.editSheet('A'), /이 페르소나를 팔로우하면 SNS에서도 본편 상대로 연동됩니다\./);
    delete v12.get().accounts.A.persona;

    // 팔로우 해제 시 활성 계정 'me'로 복귀
    v12.unfollow('persona:p1');
    assert.equal(v12.activeKey(), 'me');
    v12.close();
    console.log('PASS: v1.2.0 persona accounts, blue badge, story refs, unified account switch, 3-way set merge, solid popover UI, Twitter profile, full-height compose');
} finally {
    http.close();
    rmSync(root, { recursive: true, force: true });
}
