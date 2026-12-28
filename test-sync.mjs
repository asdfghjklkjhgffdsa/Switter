import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { empty, copy, importLegacy, merge, createStore, timeoutSignal } from './sync.js';
import { KEYWORD_POOLS, GENERAL_KEYWORD_CATEGORIES, getKeywordTimePool, inspectKeywordPools } from './keywords.js';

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

const firstLike = copy(original), secondLike = copy(original);
Object.assign(firstLike.posts[0], { likedBy: ['A'], likedAt: { A: 100 } });
Object.assign(secondLike.posts[0], { likedBy: ['B'], likedAt: { B: 200 } });
const combined = merge(original, firstLike, secondLike).posts[0];
assert.deepEqual(combined.likedAt, { A: 100, B: 200 });
const reposts = copy(original);
reposts.posts.push({ ...post('rt'), text: '', repostOf: 'old' }, { ...post('quote'), repostOf: 'old' });
assert.deepEqual(merge(original, reposts, empty()).posts.map(p => p.id), ['quote']);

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
    const handle = ['other','photos'].includes(req.headers['x-test-user']) ? req.headers['x-test-user'] : 'test';
    const base = join(root, handle), files = join(base, 'user/files');
    mkdirSync(files, { recursive: true });
    req.user = { profile: { handle }, directories: { root: base, files, userImages: join(base, "user/images") } };
    next();
});
app.get('/api/users/me', (req, res) => res.json(req.user.profile));
app.use('/api/files', router);
app.use('/api/images', (await dep('src/endpoints/images.js')).router);
app.use('/', (await dep('src/users.js')).router);
const http = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const url = 'http://127.0.0.1:' + http.address().port;
const headers = () => ({ 'Content-Type': 'application/json' });
const transport = (who = 'test') => (path, options) => fetch(url + path, { ...options, headers: { ...options.headers, 'X-Test-User': who } });
const source = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
function client(data = new Map(), accept = true, backend = transport(), userAvatar = '') {
    const lf = { getItem: async k => copy(data.get(k) ?? null), setItem: async (k,v) => data.set(k, copy(v)), removeItem: async k => data.delete(k), keys: async () => [...data.keys()] };
    const api = { getRequestHeaders: headers, extensionSettings: {}, characters: [], getThumbnailUrl: (t, f) => `/thumb/${t}/${f}`, eventSource: { on() {} }, eventTypes: {} };
    const code = source.replace(/^import .*$/gm, '').replaceAll('import.meta.url', JSON.stringify(import.meta.url));
    const stub = { getElementById() {}, addEventListener() {} };
    const stubs = {
        empty, copy, merge, importLegacy, validate, timeoutSignal, createStore: h => createStore(h, backend),
        KEYWORD_POOLS, GENERAL_KEYWORD_CATEGORIES, getKeywordTimePool,
        SillyTavern: { getContext: () => api, libs: { localforage: lf } },
        user_avatar: userAvatar, document: stub, window: stub, confirm: () => accept,
        Image: class {}, matchMedia: () => ({}), setInterval() {}, setTimeout(callback, delay) {
            if (delay !== 15000) return setTimeout(callback, delay);
        },
    };
    return Function(...Object.keys(stubs), code + `
        return { api: ctx(), settings, autoCount, mergeForSave, removePost, removePostPhoto, onMediaError, unusedPhotos, flushPhotoDeletes, replyText, expiredPhotos, cleanPhotos, refreshPhotoUsage, autoPhotoChance, photoModelFor, photoPrompt, photoPayload, photoJobs, photoRow, attachPhoto, makeReplies, parseActivity, targetOf, draft, llm, translate, retryTranslation, translationRow, loadDb, refresh, reserve, release, saveDb, writeDb, settingsPage, blockedDuringSave, attach: el => { panel = el; }, get: () => db, wait: () => localQueue, dirty: () => dirty,
            follow, unfollow, who, knows, relType, relLine, setRelDir, setRelType, fromCard, sameNameOnly, isLinkedPair, REL_TYPES,
            activeKey, toggleLike, toggleSave, isLikedBy, isSavedBy, actsHtml, avatarUrl,
            rollAutoLikes, visibleLikedBy, likedByRow, postRow, pickPostLengthPlan, pickPostMaxChars, postWithQuoteText, inActiveHours, scheduleAtActive,
            recentStoryForPersona, collectCharacterStory, resolveCharacterStory, recentStoryBrief, storyRoom, planPostStory, rememberPostStory, splitPostNote, pairContext, filterMessagesForPersona, cleanStoryMessage, excerptStoryMessage, distributeStoryMsgs, getStoryMessageLimit, checkNotes, accountHours, validHour, tick,
            connectedPersona, connectedPersonas, hasAmbiguousPersonas, clearStoryCaches, parseChatDate,
            swBlock, swReference, swRefBlock, swCheckGeneratedText, stripExtTags, withInject, peopleBlock, swExampleBlock, readTr, applySwitterFontSize,
            pickInspirationMode, pickSwitterKeyword, pickRandomLoreEntry, selectPostInspiration, rememberInspiration, getEligibleRandomLore, loreForDetail, buildInspirationBlock, SW_STORY_RULE, SW_LORE_RULE, SW_KEYWORD_INSPIRATION_RULE, SW_LORE_INSPIRATION_RULE, SW_RANDOM_LORE_MAX_CHARS,
            findPage, relsPage, profilePage, threadPage, sheetHtml, editSheet, sheetPage, resetRels, autoKnows, splitCard, directPost, directReply,
            onClick, onInput, onChange, applyServer, setView: patch => Object.assign(view, patch), getView: () => view,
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
    const cancelled = job('cancelled'), retry = job('retry');
    assert(await winner.reserve('A', cancelled));
    cancelled.ctrl.abort();
    winner.release('A', cancelled);
    assert(await winner.reserve('A', retry));
    winner.release('A', cancelled);
    assert.equal(winner.get().accounts.A.job, retry.id);
    winner.release('A', retry);
    await winner.writeDb();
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
    assert.match(system.content, /linked persona account belongs to the same person/);
    assert.match(system.content, /standalone personal account is independent/);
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
    assert.match(prompts[2][1].content, /<rules>[\s\S]*standalone personal account is independent/);
    assert.match(prompts[2][1].content, /@social .*user's standalone SNS account/);
    actors[0].description = '## SPEECH\nVOICE_MARKER';
    actors[0].mes_example = '<START>VOICE_MARKER';
    model.get().posts.push(
        { ...post('own'), by: 'A', text: 'OWN_MARKER' },
        { ...post('back'), by: 'A', text: 'BACK_MARKER', parentId: 'own', rootId: 'own' }
    );
    await assert.rejects(model.draft('A'), /stop before posting/);
    const oncePrompt = prompts.at(-1)[1].content;
    for (const marker of ['VOICE_MARKER', 'OWN_MARKER', 'BACK_MARKER', 'Maintain each character']) {
        assert.equal(oncePrompt.split(marker).length, 2, marker);
    }
    assert.doesNotMatch(oncePrompt, /<story>|<sw_state>|<examples>/);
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
        assert(cap >= 35 && cap <= 460, `unexpected cap ${cap}`);
    }
    const prevTz = v12.get().accounts.A.tz;
    v12.get().accounts.A.tz = 'UTC';
    const origDateNow = Date.now;
    Date.now = () => Date.UTC(2026, 11, 19, 12, 0, 0);
    try {
        const p0 = v12.pickPostLengthPlan('A', v12.get().accounts.A, () => 0.05);
        const p1 = v12.pickPostLengthPlan('A', v12.get().accounts.A, () => 0.35);
        const p2 = v12.pickPostLengthPlan('A', v12.get().accounts.A, () => 0.65);
        const p3 = v12.pickPostLengthPlan('A', v12.get().accounts.A, () => 0.95);
        assert.equal(p0.tier, 'tiny'); assert(p0.maxChars >= 35 && p0.maxChars <= 75); assert.match(p0.rule, /Length feel for this post: super brief/);
        assert.equal(p1.tier, 'short'); assert(p1.maxChars >= 100 && p1.maxChars <= 160); assert.match(p1.rule, /Length feel for this post: short and casual/);
        assert.equal(p2.tier, 'medium'); assert(p2.maxChars >= 200 && p2.maxChars <= 290); assert.match(p2.rule, /Length feel for this post: a bit fuller/);
        assert.equal(p3.tier, 'long'); assert(p3.maxChars >= 320 && p3.maxChars <= 460); assert.match(p3.rule, /Length feel for this post: a longer, unhurried thought/);
    } finally {
        Date.now = origDateNow;
        if (prevTz === undefined) delete v12.get().accounts.A.tz;
        else v12.get().accounts.A.tz = prevTz;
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
    {
        const posts = v12.get().posts;
        posts.push({ ...post('quote'), repostOf: 'lt1' }, { ...post('later'), text: '', at: now + 600000, repostOf: 'lt1' });
        assert.match(v12.actsHtml(likeTarget), /class="sw-act rt" data-rt="lt1".*?<i>1<\/i>/);
        posts.splice(-2);
        const list = {};
        v12.attach({ hidden: true, contains: () => true, querySelector: sel => sel === '.sw-rlist' ? list : null });
        v12.setView({ sheet: { t: 'story-rooms', rooms: Array.from({ length: 12 }, (_, i) => ({ file_id: '방_' + (i + 1), ts: now })) } });
        v12.onInput({ target: { id: 'sw-rq', value: '방_12' } });
        assert.match(list.innerHTML, /방_12/);
        assert.equal(list.innerHTML.match(/data-roomtoggle/g).length, 1);
        v12.setView({ sheet: null });
        v12.attach(null);
    }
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
        assert.match(du, /<story>/);
        assert.match(du, /\[Recent chat with Alex Miller\]/);
        assert.match(du, /\[Recent chat with Blair Carter\]/);
        assert.match(du, /Keep each relationship, conversation and promise distinct/);
        assert.match(du, /Multiple romantic relationships may coexist/);
        assert.doesNotMatch(du, /anti_echo/i);
        assert.doesNotMatch(source, /anti_echo|distinctive phrasing/i);
        assert.match(du, /including earlier events and small details/);
        assert.match(du, /<people>/);
        assert.match(du, /<rules>/);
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

    assert.match(cssSource, /--mainFontSize/);
    assert.match(cssSource, /--sw-font-offset/);
    assert.match(cssSource, /\.sw-cell\s*\{[^}]*var\(--sw-font-secondary\)/);
    assert.doesNotMatch(cssSource, /--fs\b/);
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

    // 8) v1.2.1 통합 회귀: 본편 채팅방/페르소나 격리, 복수 연결, 수동 OFF 존중, XML·유출 차단, 폰트 이전, 좋아요·활동 시간
    // 8-1) getStoryMessageLimit(0 유효) & distributeStoryMsgs 상한 초과 금지
    assert.equal(v12.getStoryMessageLimit({ storyRef: false, storyMsgs: 50 }, { memoryMsgs: 20 }), 0);
    assert.equal(v12.getStoryMessageLimit({ storyRef: true, storyMsgs: 0 }, { memoryMsgs: 20 }), 0);
    assert.equal(v12.getStoryMessageLimit({ storyRef: true, storyMsgs: null }, { memoryMsgs: 12 }), 12);
    assert.equal(v12.getStoryMessageLimit({ storyRef: true, storyMsgs: null }, { memoryMsgs: 0 }), 0);
    assert.deepEqual(v12.distributeStoryMsgs(1, 3), [1, 0, 0]);
    assert.deepEqual(v12.distributeStoryMsgs(0, 3), [0, 0, 0]);

    // 8-2) 채팅방 목록 조회, .jsonl 중복 제거, 날짜 최신순 자동 선택, 다른 페르소나 혼입 차단, 수동 방 누락 시 대체 금지
    const origFetch2 = globalThis.fetch;
    const requestedFiles = [];
    v12.clearStoryCaches();
    v12.api.characterId = 0;
    v12.api.groupId = null;
    v12.api.chatId = 'room_olivia.jsonl';
    v12.api.chatMetadata = { persona: 'p2' };
    v12.api.chat = [{ is_user: true, name: 'Olivia Han', mes: 'OLIVIA_SECRET', force_avatar: '/thumbnail?type=persona&file=p2' }];
    globalThis.fetch = async (u, opts) => {
        if (String(u) === '/api/characters/chats') {
            return new Response(JSON.stringify([
                { file_id: 'room_old_p1', file_name: 'room_old_p1.jsonl', last_mes: '2026-10-01T10:00:00Z', chat_items: 5, chat_metadata: { persona: 'p1' } },
                { file_id: 'room_new_p1', file_name: 'room_new_p1.jsonl', last_mes: '2026-12-10T10:00:00Z', chat_items: 4, chat_metadata: { persona: 'p1' } },
                { file_id: 'room_olivia', file_name: 'room_olivia.jsonl', last_mes: '2026-12-19T10:00:00Z', chat_items: 9, chat_metadata: { persona: 'p2' } },
            ]), { status: 200 });
        }
        if (String(u) === '/api/chats/get') {
            const body = JSON.parse(opts.body);
            requestedFiles.push(body.file_name);
            if (body.file_name === 'room_new_p1') return new Response(JSON.stringify([
                { chat_metadata: { persona: 'p1' } },
                { is_user: true, name: 'Elizabeth Park', mes: 'LIZ_NEW_1', force_avatar: '/thumbnail?type=persona&file=p1' },
                { is_user: false, name: 'Alex Miller', mes: 'LIZ_NEW_2' },
            ]), { status: 200 });
            if (body.file_name === 'room_old_p1') return new Response(JSON.stringify([
                { chat_metadata: { persona: 'p1' } },
                { is_user: true, name: 'Elizabeth Park', mes: 'LIZ_OLD_1', force_avatar: '/thumbnail?type=persona&file=p1' },
                { is_user: false, name: 'Alex Miller', mes: 'LIZ_OLD_2' },
                { is_user: false, name: 'Alex Miller', mes: 'LIZ_OLD_3' },
            ]), { status: 200 });
            if (body.file_name === 'room_olivia') return new Response(JSON.stringify([
                { chat_metadata: { persona: 'p2' } },
                { is_user: true, name: 'Olivia Han', mes: 'OLIVIA_SECRET', force_avatar: '/thumbnail?type=persona&file=p2' },
            ]), { status: 200 });
            return new Response('[]', { status: 200 });
        }
        return origFetch2(u, opts);
    };
    try {
        const autoRes = await v12.collectCharacterStory('A', 10, 'p1', 'Elizabeth Park', [], 6000);
        assert.match(autoRes.text, /LIZ_NEW_1/);
        assert.doesNotMatch(autoRes.text, /OLIVIA_SECRET/);
        assert(requestedFiles.every((f) => !f.endsWith('.jsonl')));
        // 수동 다중 방 선택 + 총 개수 상한 초과 금지(3개 요청 시 room_new 1 + room_old 2)
        const wrongRoom = await v12.collectCharacterStory('A', 3, 'p1', 'Elizabeth Park', ['room_olivia']);
        assert.equal(wrongRoom.text, '');
        const multiRes = await v12.collectCharacterStory('A', 3, 'p1', 'Elizabeth Park', ['room_new_p1', 'room_old_p1'], 6000);
        assert.equal(multiRes.roomCount, 2);
        assert.equal(multiRes.msgCount, 3);
        // 삭제된 수동 방은 다른 방으로 대체 금지
        const missRes = await v12.collectCharacterStory('A', 10, 'p1', 'Elizabeth Park', ['deleted_room'], 6000);
        assert.equal(missRes.text, '');
        assert.deepEqual(missRes.missingRooms, ['deleted_room']);
        // 열려 있는 Olivia 채팅방은 자동 조회 시 절대 혼입되지 않음
        const blocked = await v12.collectCharacterStory('A', 10, 'p1', 'Elizabeth Park', [], 6000);
        assert.doesNotMatch(blocked.text, /OLIVIA_SECRET/);
        assert.equal(v12.parseChatDate('invalid date'), 0);
    } finally {
        globalThis.fetch = origFetch2;
        delete v12.api.characterId;
        delete v12.api.chatId;
        delete v12.api.chatMetadata;
        delete v12.api.chat;
        v12.clearStoryCaches();
    }

    // 8-3) 복수 연결 페르소나 모호성: 임의로 첫 번째 확정 금지
    v12.api.powerUserSettings.persona_descriptions.p2.connections = [{ type: 'character', id: 'A' }];
    assert.deepEqual(v12.connectedPersonas('A').sort(), ['p1', 'p2']);
    assert.equal(v12.connectedPersona('A'), '');
    assert.equal(v12.hasAmbiguousPersonas('A'), true);
    v12.api.powerUserSettings.persona_descriptions.p2.connections = [];
    assert.equal(v12.connectedPersona('A'), 'p1');
    assert.equal(v12.hasAmbiguousPersonas('A'), false);

    // 번호 앞 #이 빠져도 답글 표시는 본문에 포함되지 않아야 한다.
    for (const prefix of ['#', '']) {
        const [reply] = v12.parseActivity(`[Reply: ${prefix}7 @jonesy_rugby] A smooth marble.`);
        assert.equal(reply.type, 'reply');
        assert.equal(reply.num, 7);
        assert.equal(reply.target, 'jonesy_rugby');
        assert.deepEqual(reply.body, ['A smooth marble.']);
    }
    assert.deepEqual(v12.parseActivity('[Reply: unknown @blairc] Nope\n***\nFresh original').map(it => it.body), [['Fresh original']]);

    // 8-4) 수동 글쓰기(force=true)라도 autoReply/autoLike/autoRepost OFF 존중
    const targetPost = { id: 'tp_off', by: 'B', text: 'hello there', ko: '', at: now - 60_000, likes: 0 };
    v12.get().posts.push(targetPost);
    Object.assign(v12.get().accounts.A, { autoReply: false, autoLike: false, autoRepost: false });
    const countBefore = v12.get().posts.length;
    const origSend = v12.api.ConnectionManagerRequestService.sendRequest;
    const offPrompts = [];
    let offTurn = 0;
    v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
        if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
        offPrompts.push(messages);
        if (++offTurn === 1) return { content: '[Reply: 1 @blairc] Nope\n***\n[Like: #1 @blairc]\n***\n**Alex Miller** @alexm · 10:00\nFresh original\n[Place: 📍 Campus Cafe]' };
        return { content: '[Repost: #1 @blairc]\nNope' };
    };
    await v12.draft('A', true);
    await v12.draft('A', true);
    assert.match(offPrompts[0][1].content, /Do not reply to other posts this time\./);
    assert.match(offPrompts[0][1].content, /Do not like posts this time\./);
    assert.match(offPrompts[0][1].content, /Do not repost or quote-repost this time\./);
    const addedPosts = v12.get().posts.slice(countBefore);
    assert.equal(addedPosts.length, 1);
    assert.equal(addedPosts[0].text, 'Fresh original');
    assert.match(offPrompts[0][0].content, /\[Place: short venue name\]/);
    assert.equal(addedPosts[0].place, 'Campus Cafe');
    assert.match(v12.postRow(addedPosts[0]), /sw-place.*Campus Cafe/);
    assert.match(v12.postRow(addedPosts[0], {detail:true}), /sw-place.*Campus Cafe/);
    const places = v12.parseActivity('First\n**[Place：Library]**\n***\nSecond\n***\nThird\n[Place: <tag>]\n***\nFourth\n[Place: unfinished');
    assert.deepEqual(places.map(x => x.place || ''), ['Library', '', '', '']);
    assert.deepEqual(places.map(x => x.body.join('')), ['First','Second','Third','Fourth']);
    assert.doesNotMatch(v12.postRow(targetPost), /sw-place/);
    console.log('PASS: optional check-in per post, pin in feed and detail, clean post text');
    assert(!targetPost.likedBy?.includes('A'));
    Object.assign(v12.get().accounts.A, { autoReply: true, autoLike: true, autoRepost: true });

    // NanoGPT 응답만 모의 처리하고 실제 실리 이미지 저장 경로로 원본을 검증한다.
    {
        const savedFetch = globalThis.fetch;
        const pic = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        const calls = [];
        const prevSend = v12.api.ConnectionManagerRequestService.sendRequest;
        const replyFlags = Object.entries(v12.get().accounts).map(([k, a]) => [k, a.autoReply]);
        try {
            for (const [k] of replyFlags) v12.get().accounts[k].autoReply = false;
            assert.equal(v12.settings().photoPct, 15);
            v12.api.extensionSettings.switter = {...v12.settings(),photoDefaultsV2:undefined,photoPct:100};
            assert.equal(v12.settings().photoPct, 15);
            v12.settings().photoPct = 100;
            assert.equal(v12.settings().photoPct, 100);
            assert.equal(v12.autoPhotoChance({photoPct:15}, {}), 15);
            assert.equal(v12.autoPhotoChance({photoPct:15}, {autoPhotoPct:89}), 15);
            assert.equal(v12.autoPhotoChance({photoPct:15}, {autoPhotoPct:4}), 4);
            const pref = {photoEnabled:true,photoPct:100,photoModel:'hidream',photoAuto:true};
            assert.equal(v12.photoModelFor(pref, false, {autoPhotoPct:0}), '');
            assert.equal(v12.photoModelFor(pref, true, {autoPhotoPct:0}), 'hidream');
            assert.equal(v12.photoModelFor(v12.settings(), true), '');
            Object.assign(v12.settings(), { photoModel: 'qwen-image-2.0', photoAuto: true });
            assert.equal(v12.settings().photoEnabled, false);
            assert.equal(v12.settings().photoAuto, false);
            assert.match(v12.settingsPage(), /data-set="photoEnabled"/);
            assert.doesNotMatch(v12.settingsPage(), /data-set="photoModel"|data-set="photoPct"|data-set="photoAuto"|sw-photo-usage/);
            v12.api.extensionSettings.switter = { ...v12.settings(), photoEnabled: undefined, photoModel: 'hidream', photoPct: 65 };
            assert.equal(v12.settings().photoEnabled, true);
            assert.equal(v12.settings().photoModel, 'hidream');
            assert.equal(v12.settings().photoPct, 65);
            const menu = v12.settingsPage().match(/<select data-set="photoModel">([\s\S]*?)<\/select>/)[1];
            assert.deepEqual([...menu.matchAll(/value="([^"]*)"/g)].map(m => m[1]), ['z-image-turbo', 'qwen-image', 'hidream', 'chroma']);
            assert.doesNotMatch(menu, /사용 안 함/);
            globalThis.fetch = async (path, opts) => {
                assert.equal(path, '/api/nanogpt/credits');
                assert.equal(opts.method, 'POST');
                return Response.json({subscription:{active:true,limits:{dailyImages:100},daily_images:{used:42,remaining:58}}});
            };
            await v12.refreshPhotoUsage();
            assert.match(v12.settingsPage(), /오늘의 이미지 생성.*42 \/ 100장/);
            assert.match(v12.settingsPage(), /width:42%/);
            globalThis.fetch = async () => Response.json({subscription:null});
            await v12.refreshPhotoUsage();
            assert.match(v12.settingsPage(), /조회 불가/);
            assert.doesNotMatch(v12.settingsPage(), /width:42%/);
            Object.assign(v12.settings(), {photoPct:100,photoEnabled:false,photoAuto:true});
            assert.equal(v12.photoModelFor(v12.settings(), true), '');
            assert.equal(v12.photoModelFor(v12.settings(), false), '');
            Object.assign(v12.settings(), {photoEnabled:true,photoAuto:false});
            assert.equal(v12.settings().photoAuto, false);
            assert.equal(v12.photoModelFor({photoModel:'qwen-image-2.0', photoAuto:true}, false), '');
            v12.settings().photoModel = 'z-image-turbo';
            assert.equal(v12.photoModelFor(v12.settings(), false), '');
            assert.equal(v12.photoModelFor({...v12.settings(), photoPct:0}, true), '');
            assert.match(v12.photoPrompt('a bus at night', 12), /at night, low light, unedited, slight grain$/);
            assert.match(v12.photoPrompt('a bus', 20), /at night, low light/);
            assert.match(v12.photoPrompt('a bus', 5), /at night, low light/);
            assert.match(v12.photoPrompt('a bus', 6), /natural lighting, unedited$/);
            assert.match(v12.photoPrompt('a bus in daylight', 23), /natural lighting/);
            for (const [id, w, h, negative] of [['z-image-turbo',1536,1024,false],['qwen-image',1024,768,true],['hidream',1168,880,true],['chroma',1024,768,false]]) {
                for (const portrait of [true, false]) {
                    const req = v12.photoPayload(id, 'a bus', 13, () => portrait ? 0.8 : 0.1);
                    assert.deepEqual([req.width, req.height], portrait ? [h,w] : [w,h]);
                    assert.equal(req.resolution, [req.width,req.height].join(id === 'z-image-turbo' ? '*' : 'x'));
                    assert.equal(!!req.negative_prompt, negative);
                    if (negative) assert.match(req.negative_prompt, /^close-up, macro, centered subject, zoom, isolated object, product photo, food photography, .*HDR, portrait, selfie, close-up person, detailed face, looking at camera$/);
                    assert.equal(req.prompt, 'Casual iPhone snapshot from a natural distance, a bus, natural lighting, unedited');
                    assert.equal(v12.photoPayload(id, 'a bus', 23).prompt, 'Casual iPhone snapshot from a natural distance, a bus, at night, low light, unedited, slight grain');
                }
            }
            assert.doesNotMatch(v12.photoPrompt('cloudy sky'), /slight grain/);
            let remaining = 0;
            globalThis.fetch = async (path, options) => {
                if (path === '/api/nanogpt/credits') {
                    if (remaining < 0) throw Error('offline');
                    return Response.json({subscription:{active:true, limits:{dailyImages:100},daily_images:{used:100-remaining,remaining}}});
                }
                if (path === '/api/sd/nanogpt/generate') {
                    remaining--;
                    calls.push(JSON.parse(options.body));
                    return Response.json({ image: pic });
                }
                if (path === '/api/images/upload') return savedFetch(url + path, options);
                return savedFetch(path, options);
            };
            assert.equal(v12.parseActivity('Hi\n[Photo: backyard pool\n at dusk]')[0].scene,'backyard pool at dusk');
            assert.equal(v12.replyText('Hi\n[Photo]: hidden'),'Hi');
            const blocks = v12.parseActivity('First\n***\nSecond **[Photo： backyard pool]**\n[Place： Poolside]\n***\n**SKIP**\n[Photo: ignored]');
            assert.deepEqual(blocks.map(b => b.body.join(' ')), ['First','Second']);
            assert.equal(blocks[0].scene,undefined);
            assert.equal(blocks[1].scene,'backyard pool');
            assert.equal(blocks[1].place,'Poolside');
            assert.equal(v12.replyText('Hello\n[Photo: hidden]\n[Place: hidden]'),'Hello');
            assert.equal(v12.replyText('**SKIP**'),'');
            assert.equal(v12.replyText('@someone: SKIP'),'');
            const translated = [{}];
            v12.readTr('1. 안녕\n[Photo: hidden]',translated);
            assert.equal(translated[0].ko,'안녕');
            assert.equal(v12.parseActivity('```text\nSKIP.\n```').length,0);
            const wide = v12.photoPayload('z-image-turbo','a backyard pool at dusk',18,()=>0.99);
            assert(wide.width > wide.height);
            const street = 'Rainy sidewalk seen from under a convenience store awning, blurred silhouettes walking far ahead near a glowing crosswalk';
            assert.equal(v12.photoPrompt(street, 14), 'Casual iPhone snapshot from a natural distance, ' + street + ', natural lighting, unedited');
            assert.equal(v12.photoPrompt(street, 23), 'Casual iPhone snapshot from a natural distance, ' + street + ', at night, low light, unedited, slight grain');
            assert.doesNotMatch(v12.photoPrompt('an open fridge in a kitchen', 14), /passersby|silhouettes|no people/i);
            const dormScene = 'Across a scuffed dorm desk toward an unmade bed, a takeout coffee cup tucked beside tangled chargers and a folded towel on a chair';
            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                if (messages[1].content === '1. Coffee time') return { content: '1. 커피 타임' };
                assert.match(messages[1].content, /14-26 English words.*Start with the surrounding space.*minor detail or absent.*lifestyle.*Avoid landmarks and signature props.*backs of passersby are fine in public places, but no identifiable faces.*proper nouns/);
                return { content: '**Alex Miller** @alexm · 10:00\nCoffee time\n[Place: Student Union]\n[Photo: ' + dormScene + ']' };
            };
            const countAtStart = v12.get().posts.length;
            const sendPhoto = v12.api.ConnectionManagerRequestService.sendRequest;
            let skipMessages;
            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                if (messages[1].content.includes("<participants>")) return {content: '{"replies":[]}'};
                skipMessages = messages;
                return {content: 'SKIP'};
            };
            v12.settings().photoAuto = true;
            assert.equal(await v12.draft('A', false), null);
            assert.match(skipMessages[0].content, /output only SKIP/);
            assert.equal(v12.get().posts.length, countAtStart);
            assert.equal(await v12.draft('A', true), null);
            assert.doesNotMatch(skipMessages[0].content, /output only SKIP/);
            v12.api.ConnectionManagerRequestService.sendRequest = sendPhoto;
            await v12.attachPhoto(targetPost, 'z-image-turbo', 'exhausted', true);
            remaining = -1;
            await v12.attachPhoto(targetPost, 'z-image-turbo', 'offline', true);
            remaining = 1;
            v12.settings().photoAuto = false;
            await v12.attachPhoto(targetPost, 'qwen-image-2.0', 'blocked');
            assert.equal(calls.length, 0);
            const p = await v12.draft('A', true);
            assert.equal(p.text, 'Coffee time');
            assert.equal(p.place, 'Student Union');
            await v12.attachPhoto(p, 'z-image-turbo', 'duplicate');
            for (let n=0; n<100 && v12.photoJobs.size; n++) await new Promise(r=>setTimeout(r,10));
            assert.equal(calls.length, 1);
            assert(calls[0].prompt.startsWith('Casual iPhone snapshot from a natural distance, ' + dormScene + ', '));
            assert.equal(p.photoInfo.prompt, calls[0].prompt);
            assert.equal(p.photoInfo.scene, dormScene);
            v12.setView({sheet:{t:'photo-info',id:p.id}});
            const info = v12.sheetHtml();
            assert(info.includes(dormScene) && info.includes('Z Image Turbo'));
            v12.setView({sheet:null});
            assert.match(calls[0].prompt, /unedited(, slight grain)?$/);
            assert.doesNotMatch(JSON.stringify(calls[0]), /Alex Miller|<character>|<story>|Close to |signature hobby props/);
            assert([12, 23].some(h => calls[0].prompt === v12.photoPrompt(dormScene, h)));
            assert.equal(calls[0].nImages, 1);
            assert.equal(calls[0].negative_prompt, undefined);
            assert.match(v12.postRow(p), /sw-photo/);
            assert.match(v12.postRow(p, {detail:true}), /sw-photo/);
            assert.equal(v12.photoRow({photo:'https://example.com/a.jpg'}), '');
            assert.equal(readFileSync(join(root, 'test', p.photo)).toString('base64'), pic);
            assert(!JSON.stringify(p).includes(pic));
            const stackBefore = v12.getView().stack;
            p.at = Date.now() - 1000;
            v12.setView({ stack: [{t:'profile',key:'A',tab:'media'}] });
            const media = v12.profilePage('A');
            assert.match(media, /data-tab="media">미디어/);
            assert.match(media, /sw-media-grid/);
            assert(media.includes('data-open="' + p.id + '"'));
            assert(media.includes(p.photo));
            assert(!v12.profilePage('B').includes(p.photo));
            const tile = { dataset:{ open:p.id }, matches:sel => sel === 'button[data-open]' };
            await v12.onClick({target:{closest:() => tile}});
            assert.equal(v12.getView().stack.at(-1).t, 'thread');
            assert.equal(v12.getView().stack.at(-1).id, p.id);
            v12.setView({stack:stackBefore});
            assert.equal(remaining, 0);
            assert.match(v12.settingsPage(), /100 \/ 100장 · 소진/);
            const autoBefore = v12.get().accounts.A.auto;
            v12.get().accounts.A.auto = true;
            v12.settings().photoPct = 15;
            const pick = v12.editSheet('A').match(/data-field="autoPhotoPct">([\s\S]*?)<\/select>/)[1];
            assert.match(pick, /전체 설정 \(15%\)/);
            assert.equal((pick.match(/<option /g) || []).length, 17);
            v12.attach({hidden:true, contains:()=>true, querySelector:()=>null});
            const pickChance = value => v12.onChange({target:{dataset:{acc:'A',field:'autoPhotoPct'},type:'select-one',value}});
            pickChance('0');
            assert.equal(v12.get().accounts.A.autoPhotoPct, 0);
            pickChance('30');
            assert.equal(v12.get().accounts.A.autoPhotoPct, 15);
            pickChance('');
            assert.equal(v12.get().accounts.A.autoPhotoPct, undefined);
            v12.attach(null);
            v12.get().accounts.A.auto = autoBefore;
            v12.settings().photoPct = 100;
            console.log('PASS: quota exhausted, offline, resumed, SKIP, profile media, per-account limits');
            v12.get().posts = v12.get().posts.filter(x => x !== p);
            for (const tag of ['', '\n[Photo: ]', '\n[Photo: none]', '\n[Photo: 14-26 English words]']) {
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) =>
                    ({content: messages[1].content.includes('<participants>') ? '{"replies":[]}' : '**Alex Miller** @alexm · 10:00\n퇴근하고 싶다' + tag});
                const plain = await v12.draft('A', true);
                assert.equal(plain.text, '퇴근하고 싶다');
                assert.equal(calls.length, 1);
                v12.get().posts = v12.get().posts.filter(x => x !== plain);
            }
            const multi = 'First\n***\nSecond\n[Photo: pool patio with a hedge and pool chairs]';
            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) =>
                ({content: messages[1].content.includes('<participants>') ? '{"replies":[]}' : multi});
            const before = v12.get().posts.length;
            v12.settings().photoEnabled = false;
            await v12.draft('A',true);
            assert.deepEqual(v12.get().posts.slice(before).map(x=>x.text), ['First','Second']);
            assert.equal(calls.length,1);
            v12.get().posts.length = before;
            remaining = 1;
            v12.settings().photoEnabled = true;
            await v12.draft('A',true);
            for (let n=0; n<100 && v12.photoJobs.size; n++) await new Promise(r=>setTimeout(r,10));
            const [first,second] = v12.get().posts.slice(before);
            assert(!first.photo && second.photo);
            assert.equal(calls.length,2);
            assert(calls[1].width > calls[1].height);
            v12.get().posts.length = before;
            console.log('PASS: metadata hidden when disabled and attached only to the matching post when enabled');
            console.log('PASS: NanoGPT photo settings, iPhone prompt, upload, original bytes, feed and detail');
        } finally {
            for (const [k, flag] of replyFlags) {
                if (flag === undefined) delete v12.get().accounts[k].autoReply;
                else v12.get().accounts[k].autoReply = flag;
            }
            v12.settings().photoEnabled = false;
            v12.api.ConnectionManagerRequestService.sendRequest = prevSend;
            globalThis.fetch = savedFetch;
        }
    }

    // 잘못된 대상과 형식 오류가 다른 글에 붙거나 새 원글이 되지 않는다.
    assert.equal(v12.targetOf({ num: 1, target: 'blairc_typo' }, [targetPost]), null);
    assert.equal(v12.targetOf({ num: 1, target: 'BLAIRC' }, [targetPost]), targetPost);
    for (const tag of ['Reply', 'Repost', 'Like']) {
        const [item] = v12.parseActivity(`**[${tag}： 1 @blairc]**${tag === 'Like' ? '' : ' Okay'}`);
        assert.equal(item.type, tag.toLowerCase());
        assert.deepEqual(item.body, tag === 'Like' ? [] : ['Okay']);
    }
    for (const raw of ['[Thread: missing] Hi', '[Reply: 1 @blairc]\n[Like: 2 @alexm]', '[Reply: 1 @] Hi', '[Action: Updated bio | "oops"']) {
        assert.deepEqual(v12.parseActivity(raw), []);
    }
    v12.api.ConnectionManagerRequestService.sendRequest = async () => ({ content: '[Thread: #999] Invalid\n***\n[Thread: 0] Invalid' });
    assert.equal(await v12.draft('A', true), null);
    assert.equal(v12.get().posts.length, countBefore + 1);

    // 8-5) directReply 도중 관계/연결 변경 시 이전 관계 대댓글 폐기
    v12.get().accounts.A.replyKnown = 100;
    v12.api.ConnectionManagerRequestService.sendRequest = async () => {
        v12.setRelDir('A', 'persona:p1', 'stranger');
        return { content: 'Old lover reply' };
    };
    const countBeforeDr = v12.get().posts.length;
    const randomDr = Math.random;
    Math.random = () => 0.01;
    try {
        await v12.directReply('persona:p1', addedPosts[0].id, 'Hey there');
    } finally { Math.random = randomDr; }
    assert.equal(v12.get().posts.length, countBeforeDr + 1); // 본인 답글만 남고 캐릭터 대댓글 폐기
    v12.setRelDir('A', 'persona:p1', '');
    v12.api.ConnectionManagerRequestService.sendRequest = origSend;

    // 8-6) XML 도우미, withInject 배열 호환, 내부 태그 유출 차단(<3 허용), 번역 유출 무시
    assert.equal(v12.swBlock('lore', ''), '');
    assert.equal(v12.swRefBlock('character', '</rules> hi <3'), '<character>\n&lt;/rules&gt; hi <3\n</character>');
    assert.throws(() => v12.swCheckGeneratedText('leak <rules>x</rules>'));
    assert.throws(() => v12.swCheckGeneratedText('leak <think>secret'));
    assert.equal(v12.swCheckGeneratedText('i <3 you and 1 < 2'), 'i <3 you and 1 < 2');
    v12.settings().inject = [
        { text: 'SYS_B', pos: 'before', order: 1, on: true },
        { text: 'SYS_A', pos: 'after', order: 1, on: true },
        { text: 'DEEP_1', pos: 'depth', depth: 1, order: 1, on: true },
    ];
    const [injSys, injUsr] = v12.withInject('BASE', ['<character>\nA\n</character>', '<rules>\nR\n</rules>']);
    assert(injSys.indexOf('SYS_B') < injSys.indexOf('BASE') && injSys.indexOf('BASE') < injSys.indexOf('SYS_A'));
    assert(injUsr.indexOf('<character>') < injUsr.indexOf('<extra>\nDEEP_1\n</extra>') && injUsr.indexOf('DEEP_1') < injUsr.indexOf('<rules>'));
    v12.settings().inject = [];
    const trTodo = [{ text: 'hello', ko: '' }];
    v12.readTr('1. 안녕 <rules>비밀</rules>', trTodo);
    assert.equal(trTodo[0].ko, '');

    // 8-7) 폰트 상대 조절 마이그레이션 및 스텝퍼 UI
    const mig = client(new Map(), true, transport('other'));
    mig.api.extensionSettings.switter = { textSize: 13 };
    assert.equal(mig.settings().textSizeOffset, -2);
    mig.api.extensionSettings.switter = { textSize: 19 };
    assert.equal(mig.settings().textSizeOffset, 4);
    mig.api.extensionSettings.switter = { textSize: 19, textSizeOffset: 0 };
    assert.equal(mig.settings().textSizeOffset, 0);
    assert.match(v12.settingsPage(), /data-fontstep="-1"/);
    assert.match(v12.settingsPage(), /실리태번의 글씨 크기를 기준으로 조절합니다\./);

    // 8-8) 예약 좋아요 직접 클릭 시 즉시 ON, 재클릭 시 OFF
    const schedPost = { id: 'sp_like', by: 'A', text: 'sched', ko: '', at: now - 1000, likes: 0, likedBy: ['persona:p1'], likedAt: { 'persona:p1': now + 30 * 60_000 } };
    assert.equal(v12.visibleLikedBy(schedPost, now).length, 0);
    v12.toggleLike(schedPost, 'persona:p1');
    assert.equal(v12.visibleLikedBy(schedPost, now).includes('persona:p1'), true);
    v12.toggleLike(schedPost, 'persona:p1');
    assert.equal(v12.visibleLikedBy(schedPost, now).includes('persona:p1'), false);

    // 8-9) 자정(00시) 활동 시간, 개별 시간 우선 적용, 짧은 활동 구간 내 예약 재검증
    assert.equal(v12.validHour(0, 8), 0);
    assert.equal(v12.validHour('', 8), 8);
    assert.equal(v12.accountHours({ customHours: true, activeStart: 0, activeEnd: 6 }, { activeStart: 8, activeEnd: 22 }).start, 0);
    assert.equal(v12.accountHours({ customHours: false }, { activeStart: 0, activeEnd: 22 }).start, 0);
    v12.get().accounts.A.customHours = true;
    v12.get().accounts.A.activeStart = 8;
    v12.get().accounts.A.activeEnd = 9;
    v12.get().accounts.A.tz = 'UTC';
    v12.settings().timeMode = 'char';
    const midnightUtc = Date.UTC(2026, 11, 19, 0, 0, 0);
    for (let i = 0; i < 20; i++) {
        const sc = v12.scheduleAtActive('A', midnightUtc, 5, 10);
        assert.equal(new Date(sc).getUTCHours(), 8, `expected hour 8 inside 08~09, got ${new Date(sc).toISOString()}`);
    }
    delete v12.get().accounts.A.customHours;
    delete v12.get().accounts.A.tz;

    // 8-10) 중복 좋아요 알림 제거 (draft에서 즉시 notify 하지 않고 checkNotes 단일 경로)
    assert.doesNotMatch(source, /if \(p\.by === activeKey\(\) && !p\.likedBy\?\.includes\(key\) && settings\(\)\.nLike\) notify\(/);
    v12.checkNotes();
    v12.checkNotes();

    // 9) 랜덤 키워드 및 연결 로어북 배경 참고 시스템
    const poolInfo = inspectKeywordPools(KEYWORD_POOLS);
    assert.equal(poolInfo.categories, 20);
    assert.equal(poolInfo.total, 3600);
    assert.equal(poolInfo.unique, 3600);
    assert.equal(GENERAL_KEYWORD_CATEGORIES.length, 16);
    const allKeywords = new Set(Object.values(KEYWORD_POOLS).flat());
    for (const [cat, items] of Object.entries(KEYWORD_POOLS)) {
        assert(items.length > 0, `empty category: ${cat}`);
        assert.equal(new Set(items).size, items.length, `intra-category duplicate: ${cat}`);
        assert(items.every(w => typeof w === 'string' && w.trim() === w && w.length > 0 && !/\s/.test(w) && !/[가-힣]/.test(w)), `invalid token in ${cat}`);
    }

    // 9-1) 시간대 경계 및 추첨 확률 분배
    assert.equal(getKeywordTimePool(0), 'late_night');
    assert.equal(getKeywordTimePool(4), 'late_night');
    assert.equal(getKeywordTimePool(5), 'morning');
    assert.equal(getKeywordTimePool(10), 'morning');
    assert.equal(getKeywordTimePool(11), 'afternoon');
    assert.equal(getKeywordTimePool(16), 'afternoon');
    assert.equal(getKeywordTimePool(17), 'evening');
    assert.equal(getKeywordTimePool(22), 'evening');
    assert.equal(getKeywordTimePool(23), 'late_night');

    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.0), 'keyword');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.59), 'keyword');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.60), 'lore');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.79), 'lore');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.80), 'free');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: true }, () => 0.99), 'free');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: false }, () => 0.0), 'keyword');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: false }, () => 0.79), 'keyword');
    assert.equal(v12.pickInspirationMode({ lore: true, randomLore: false }, () => 0.80), 'free');
    assert.equal(v12.pickInspirationMode({ lore: false, randomLore: true }, () => 0.79), 'keyword');
    assert.equal(v12.pickInspirationMode({ lore: false, randomLore: true }, () => 0.80), 'free');
    assert.equal(v12.pickInspirationMode({ inspiration: false, lore: true, randomLore: true }, () => 0.10), 'free');

    // 9-2) 키워드 쿨다운 (동일 계정 20개, 최근 공통 카테고리 2개 제외, 시간대 면제, 전역 최근 5개 회피/폴백)
    const seqRng = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
    const timeKw = v12.pickSwitterKeyword({ hour: 8, recentKeywords: KEYWORD_POOLS.morning.slice(0, 20), recentCategories: ['daily', 'objects'], recentGlobalKeywords: [], rng: seqRng([0.1, 0, 0]) });
    assert.equal(timeKw.category, 'morning');
    assert(!KEYWORD_POOLS.morning.slice(0, 20).includes(timeKw.id));
    const genKw = v12.pickSwitterKeyword({ hour: 8, recentKeywords: [], recentCategories: ['daily', 'objects'], recentGlobalKeywords: [], rng: seqRng([0.9, 0, 0]) });
    assert(GENERAL_KEYWORD_CATEGORIES.includes(genKw.category));
    assert(!['daily', 'objects'].includes(genKw.category));
    const globalBlocked = KEYWORD_POOLS.morning.slice(0, 5);
    const avoidGlobal = v12.pickSwitterKeyword({ hour: 8, recentKeywords: [], recentCategories: [], recentGlobalKeywords: globalBlocked, rng: seqRng([0.1, 0, 0]) });
    assert.equal(avoidGlobal.category, 'morning');
    assert(!globalBlocked.includes(avoidGlobal.id));
    const fallbackGlobal = v12.pickSwitterKeyword({ hour: 8, recentKeywords: KEYWORD_POOLS.morning.slice(5), recentCategories: GENERAL_KEYWORD_CATEGORIES, recentGlobalKeywords: globalBlocked, rng: seqRng([0.1, 0, 0]) });
    assert(fallbackGlobal && fallbackGlobal.type === 'keyword');
    // recentKeywords는 최근 20개만 제외 (21번째 이전 단어는 재추첨 허용)
    const cap20 = v12.pickSwitterKeyword({ hour: 8, recentKeywords: KEYWORD_POOLS.morning.slice(0, 25), recentCategories: [], recentGlobalKeywords: [], rng: seqRng([0.1, 0, 0]) });
    assert.equal(cap20.category, 'morning');
    assert.equal(cap20.id, KEYWORD_POOLS.morning[0]);
    assert(!KEYWORD_POOLS.morning.slice(5, 25).includes(cap20.id));
    // 시간대 카테고리는 카테고리 쿨다운 기록에 저장하지 않음
    const dummyAcc = {};
    const dummyDb = {};
    v12.rememberInspiration(dummyAcc, { type: 'keyword', category: 'morning', id: 'alarm', text: 'alarm' }, dummyDb);
    assert.deepEqual(dummyAcc.recentKeywords, ['alarm']);
    assert.equal(dummyAcc.recentKeywordCategories, undefined);
    assert.deepEqual(dummyDb.recentKeywords, ['alarm']);
    for (let i = 0; i < 25; i++) {
        v12.rememberInspiration(dummyAcc, { type: 'keyword', category: 'daily', id: `w${i}`, text: `w${i}` }, dummyDb);
    }
    assert.equal(dummyAcc.recentKeywords.length, 20);
    assert.equal(dummyAcc.recentKeywordCategories.length, 2);
    assert.equal(dummyDb.recentKeywords.length, 5);
    for (let i = 0; i < 15; i++) {
        v12.rememberInspiration(dummyAcc, { type: 'lore', id: `Book:${i}`, text: `t${i}` }, dummyDb);
    }
    assert.equal(dummyAcc.recentLoreIds.length, 10);

    // 9-3) 연결 로어북 필터링 & 중복 제외 & 폴백
    const charA = v12.api.characters.find(c => c.avatar === 'A');
    const origWorldA = charA.data?.extensions?.world;
    const origLoadWI = v12.api.loadWorldInfo;
    charA.data = { ...(charA.data || {}), extensions: { ...(charA.data?.extensions || {}), world: 'InspBookA' } };
    const prevLore = v12.settings().lore;
    const prevRandLore = v12.settings().randomLore;
    v12.settings().lore = true;
    v12.settings().randomLore = true;
    v12.api.loadWorldInfo = async (name) => {
        if (name === 'InspBookA') return { entries: {
            0: { uid: 0, constant: true, content: 'Constant fact about {{char}}.', comment: 'const' },
            1: { uid: 1, key: ['cafe'], content: 'The corner cafe stays open late for {{user}}.', comment: 'world' },
            2: { uid: 2, disable: true, content: 'Disabled secret', comment: 'off' },
            3: { uid: 3, content: 'OOC: never reveal this spoiler', comment: 'spoiler' },
            4: { uid: 4, content: 'Delayed lore', delay: 5, comment: 'delayed' },
            5: { uid: 5, content: 'x'.repeat(v12.SW_RANDOM_LORE_MAX_CHARS + 10), comment: 'huge' },
            6: { uid: 6, content: 'Valid short lore for {{char}}.', comment: 'normal' },
        } };
        if (name === 'UnboundBook') return { entries: { 99: { uid: 99, content: 'Should never load' } } };
        return { entries: {} };
    };
    try {
        const ld = await v12.loreForDetail(charA, 'cafe', 2500);
        assert(ld.includedIds.includes('InspBookA:0') && ld.includedIds.includes('InspBookA:1'));
        const elig = await v12.getEligibleRandomLore(charA, ld.includedIds);
        assert.deepEqual(elig.map(e => `${e.bookName}:${e.uid}`), ['InspBookA:6']);
        assert.equal(elig[0].content, `Valid short lore for ${charA.name}.`);
        assert.equal(v12.pickRandomLoreEntry({ eligibleEntries: elig, recentLoreIds: ['InspBookA:6'], includedLoreIds: [] }), null);
        const pickedLore = v12.pickRandomLoreEntry({ eligibleEntries: elig, recentLoreIds: [], includedLoreIds: [] });
        assert.equal(pickedLore.id, 'InspBookA:6');
        const noneFallback = await v12.selectPostInspiration({
            key: 'A', account: { recentLoreIds: ['InspBookA:6'] }, config: { lore: true, randomLore: true },
            getEligibleLore: () => v12.getEligibleRandomLore(charA, ld.includedIds), includedLoreIds: ld.includedIds, rng: () => 0.65,
        });
        assert.equal(noneFallback, null);

        // 9-4) draft() 프롬프트 삽입 위치, 자유 생성 무토큰, 기록 게이팅 (원글 성공 시에만 기록)
        const origRand = Math.random;
        const origSend2 = v12.api.ConnectionManagerRequestService.sendRequest;
        const draftCalls = [];
        const replyCalls = [];
        const trCalls = [];
        let draftReplyMode = 'original';
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            const sysText = String(messages?.[0]?.content || '');
            if (sysText.includes('# Format')) {
                draftCalls.push(messages);
                if (draftReplyMode === 'original') return { content: '**Alex Miller** @alexm · 10:00\nJust grabbed tea' };
                if (draftReplyMode === 'reply-only') return { content: '[Reply: #1 @blairc]\nAgreed' };
                if (draftReplyMode === 'like-only') return { content: '[Like: #1 @blairc]' };
                if (draftReplyMode === 'thread-only') return { content: '[Thread: #1]\nUpdate later' };
                throw new Error('llm failed');
            }
            if (sysText.includes('"replies"')) {
                replyCalls.push(messages);
                return { content: '{"replies":[]}' };
            }
            trCalls.push(messages);
            return { content: '1. 번역문' };
        };
        try {
            delete v12.get().accounts.A.recentKeywords;
            delete v12.get().accounts.A.recentKeywordCategories;
            delete v12.get().accounts.A.recentLoreIds;
            delete v12.get().recentKeywords;

            // 자유 생성 모드: <inspiration> 및 규칙 없음
            Math.random = () => 0.90;
            v12.settings().randomLore = false;
            await v12.draft('A', true);
            assert(!draftCalls.at(-1)[1].content.includes('<inspiration>'));
            assert(!draftCalls.at(-1)[1].content.includes(v12.SW_KEYWORD_INSPIRATION_RULE));
            assert(!draftCalls.at(-1)[1].content.includes(v12.SW_LORE_INSPIRATION_RULE));

            // 키워드 모드 + 원글 성공: <timeline> 뒤, <voice> 앞, 규칙 1회, 키워드 1개, 번역 API는 본문만 처리, 기록 저장됨
            Math.random = () => 0.05;
            const trBeforeKw = trCalls.length;
            await v12.draft('A', true);
            const kwPrompt = draftCalls.at(-1)[1].content;
            assert.equal((kwPrompt.match(/<inspiration>\n[\s\S]*?\n<\/inspiration>/g) || []).length, 1);
            assert.equal((kwPrompt.match(/<\/inspiration>/g) || []).length, 1);
            const inspMatch = kwPrompt.match(/<inspiration>\n([\s\S]*?)\n<\/inspiration>/);
            assert(inspMatch);
            const drawnKw = inspMatch[1];
            assert(!/\s/.test(drawnKw), `expected single keyword, got: ${drawnKw}`);
            assert(allKeywords.has(drawnKw), `drawn keyword not in pool: ${drawnKw}`);
            const tlIdx = kwPrompt.indexOf('<timeline>');
            const inspIdx = kwPrompt.indexOf('<inspiration>');
            const voiceIdx = kwPrompt.indexOf('<voice>');
            if (tlIdx >= 0) assert(tlIdx < inspIdx);
            if (voiceIdx >= 0) assert(inspIdx < voiceIdx);
            assert(kwPrompt.includes(v12.SW_LORE_RULE));
            assert(kwPrompt.includes(v12.SW_KEYWORD_INSPIRATION_RULE));
            assert(!kwPrompt.includes(v12.SW_LORE_INSPIRATION_RULE));
            assert(kwPrompt.includes('Already posted (use #number only for a genuine Thread update)'));
            assert(kwPrompt.includes('Revisit a topic with a new detail or perspective'));
            assert(!kwPrompt.includes(KEYWORD_POOLS.daily.slice(0, 5).join(' ')));
            const kwTrCalls = trCalls.slice(trBeforeKw);
            assert(kwTrCalls.every(m => !m[1].content.includes('<inspiration>')));
            if (kwTrCalls.length) assert(kwTrCalls.some(m => m[1].content.includes('Just grabbed tea')));
            assert.equal(v12.get().accounts.A.recentKeywords.length, 1);
            assert.equal(v12.get().recentKeywords.length, 1);

            // 답글만 / 좋아요만 / 스레드 후속만 / 오류 → 기록 추가 안 됨
            for (const mode of ['reply-only', 'like-only', 'thread-only', 'fail']) {
                draftReplyMode = mode;
                const prevLen = v12.get().accounts.A.recentKeywords.length;
                if (mode === 'fail') await assert.rejects(() => v12.draft('A', true));
                else await v12.draft('A', true);
                assert.equal(v12.get().accounts.A.recentKeywords.length, prevLen, `should not record on ${mode}`);
            }

            // 캐릭터 draft() + 로어북 모드
            draftReplyMode = 'original';
            v12.settings().randomLore = true;
            Math.random = () => 0.65;
            await v12.draft('A', true);
            const lorePrompt = draftCalls.at(-1)[1].content;
            assert(lorePrompt.includes('<inspiration>\nValid short lore for'));
            assert(lorePrompt.includes(v12.SW_LORE_INSPIRATION_RULE));
            assert(!lorePrompt.includes(v12.SW_KEYWORD_INSPIRATION_RULE));
            assert.deepEqual(v12.get().accounts.A.recentLoreIds, ['InspBookA:6']);

            // 페르소나 계정에도 키워드 적용 (자동/대필)
            Math.random = () => 0.05;
            await v12.draft('persona:p1', true);
            assert(draftCalls.at(-1)[1].content.includes('<inspiration>'));

            // 일반 로어북 OFF 시 <lore> 및 SW_LORE_RULE 모두 생략
            v12.settings().lore = false;
            await v12.draft('A', true);
            assert(!draftCalls.at(-1)[1].content.includes('<lore>'));
            assert(!draftCalls.at(-1)[1].content.includes(v12.SW_LORE_RULE));
            v12.settings().lore = true;

            // 직접 작성, 번역, 답글 전용에는 미적용
            const beforeDrafts = draftCalls.length;
            await v12.directPost('persona:p1', 'Manual post text');
            assert.equal(draftCalls.length, beforeDrafts);
            const beforeTr = trCalls.length;
            await v12.translate([{ text: 'hello', ko: '' }]);
            assert(trCalls.length > beforeTr);
            assert(trCalls.every(m => !m[1].content.includes('<inspiration>')));
            v12.get().accounts.A.replyKnown = 100;
            await v12.makeReplies({ id: 'insp_mp', by: 'persona:p1', text: 'hi', ko: '', at: Date.now() - 1000, likes: 0 });
            assert(replyCalls.every(m => !m[1].content.includes('<inspiration>')));
            if (replyCalls.length) assert(replyCalls.every(m => m[0].content.includes('never recite, summarize, or explain them')));
        } finally {
            Math.random = origRand;
            v12.api.ConnectionManagerRequestService.sendRequest = origSend2;
        }
    } finally {
        if (origWorldA === undefined) delete charA.data.extensions.world;
        else charA.data.extensions.world = origWorldA;
        v12.api.loadWorldInfo = origLoadWI;
        v12.settings().lore = prevLore;
        v12.settings().randomLore = prevRandLore;
    }

    // 9-5) 내부 태그 유출 차단 및 번역 차단
    assert.throws(() => v12.swCheckGeneratedText('leak <inspiration>key</inspiration>'));
    const trInsp = [{ text: 'hello', ko: '' }];
    v12.readTr('1. 안녕 <inspiration>key</inspiration>', trInsp);
    assert.equal(trInsp[0].ko, '');

    // 9-6) merge()가 recentKeywords / recentLoreIds / db.recentKeywords 보존
    const mBase = { ...empty(), accounts: { A: { handle: 'alpha' } } };
    const mHere = copy(mBase); mHere.recentKeywords = ['umbrella']; mHere.accounts.A.recentKeywords = ['umbrella']; mHere.accounts.A.recentLoreIds = ['InspBookA:6'];
    const mThere = copy(mBase); mThere.accounts.A.bio = 'hi';
    const mOut = merge(mBase, mHere, mThere);
    assert.deepEqual(mOut.recentKeywords, ['umbrella']);
    assert.deepEqual(mOut.accounts.A.recentKeywords, ['umbrella']);
    assert.deepEqual(mOut.accounts.A.recentLoreIds, ['InspBookA:6']);
    assert.equal(mOut.accounts.A.bio, 'hi');

    // 9-7) 설정 UI: '로어북 랜덤 참고'는 '캐릭터 로어북' 하위 subcell, '글감 다양화' 없음, 어조 검사 통과
    const prevLoreUi = v12.settings().lore, prevRandUi = v12.settings().randomLore;
    v12.settings().lore = true; v12.settings().randomLore = true;
    const uiOn = v12.settingsPage();
    assert.match(uiOn, /data-set="lore"[\s\S]*?subcell[\s\S]*?data-set="randomLore"/);
    assert.doesNotMatch(uiOn, /글감 다양화/);
    assert.doesNotMatch(uiOn, /요\.|예요|이에요|돼요/);
    v12.settings().lore = false;
    const uiOff = v12.settingsPage();
    assert.doesNotMatch(uiOff, /data-set="randomLore"/);
    assert.equal(v12.settings().randomLore, true);
    assert.doesNotMatch(uiOff, /요\.|예요|이에요|돼요/);
    v12.settings().lore = prevLoreUi; v12.settings().randomLore = prevRandUi;

    // 10) 본편 장문 결말 보존 · 미연결 페르소나 폴백 · 최신 관계(이별 등) 우선 반영 · 답글/대댓글 <story> 연동
    const switched = [
        { is_user: true, force_avatar: '/thumbnail?type=persona&file=p2', mes: 'Previous user' },
        { is_user: false, mes: 'Reply to previous user' },
        { is_user: true, force_avatar: '/thumbnail?type=persona&file=p1', mes: 'Current user' },
        { is_user: false, mes: 'Current reply' },
    ];
    const filtered = v12.filterMessagesForPersona(switched, 'Alex', 'p1', 'Liz');
    assert.equal(filtered.length, 2);
    assert.doesNotMatch(filtered.rows.map(r => r.line).join('\n'), /previous/i);
    assert.equal(v12.filterMessagesForPersona(switched, 'Alex', 'p2', 'Olivia'), null);
    const rawLong = `<think>hidden chain</think><inner_info>private inner</inner_info><sola_hud><char_matrix>private hud</char_matrix></sola_hud><poc>secret</poc><div style="color:red">본문</div>Opening atmosphere. ${'filler words '.repeat(450)}We are breaking up right now. Goodbye.`;
    assert(rawLong.length > 5500);
    assert.equal(v12.cleanStoryMessage('<think>still streaming'), '');
    const cleanedLong = v12.cleanStoryMessage(rawLong);
    assert.doesNotMatch(cleanedLong, /hidden chain|private inner|private hud|secret|<think/i);
    assert.match(cleanedLong, /<div style="color:red">본문<\/div>/);
    assert.equal(v12.cleanStoryMessage('<details>본문</details>'), '<details>본문</details>');
    assert.equal(v12.cleanStoryMessage('<style>css</style><thought>x</thought>[[status]]x[[/status]]<cot>x</cot>본문'), '본문');
    const excerptLong = v12.excerptStoryMessage(cleanedLong, true);
    assert(excerptLong.includes('Opening atmosphere.'));
    assert(excerptLong.includes('We are breaking up right now. Goodbye.'));
    assert(excerptLong.includes(' … '));

    const random10 = Math.random;
    const origFetch10 = globalThis.fetch;
    const origSend10 = v12.api.ConnectionManagerRequestService.sendRequest;
    const origRelType = v12.relType('A', 'persona:p1');
    const story10Msgs = [
        { chat_metadata: { persona: '' } },
        { is_user: true, name: 'Elizabeth Park', mes: 'Are we really ending this?', force_avatar: '/thumbnail?type=persona&file=p1' },
        { is_user: false, name: 'Alex Miller', mes: rawLong },
        { is_user: false, name: 'Alex Miller', mes: '   ' }, // 빈 스트리밍 자리표시자 제외 대상
    ];
    const unlinkedMsgs = [
        { chat_metadata: { persona: '' } },
        { is_user: true, name: 'Blair User', mes: 'Do not act like nothing happened.', force_avatar: '/thumbnail?type=persona&file=p_blair' },
        { is_user: false, name: 'Blair Carter', mes: rawLong },
    ];
    const otherPersonaMsgs = [
        { chat_metadata: { persona: 'p2' } },
        { is_user: true, name: 'Olivia Han', mes: 'OLIVIA_STRICT_SECRET', force_avatar: '/thumbnail?type=persona&file=p2' },
    ];
    globalThis.fetch = async (u, opts) => {
        if (String(u) === '/api/characters/chats') {
            const body = JSON.parse(opts.body);
            if (body.avatar_url === 'A') {
                return new Response(JSON.stringify([
                    { file_id: 'room_a_other', file_name: 'room_a_other.jsonl', last_mes: '2026-12-19T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'p2' } },
                    { file_id: 'room_a_p1', file_name: 'room_a_p1.jsonl', last_mes: '2026-12-19T10:00:00Z', chat_items: 3, chat_metadata: { persona: '' } },
                    { file_id: 'room_stale', last_mes: '2026-12-01T10:00:00Z', chat_metadata: { persona: 'p1' } },
                ]), { status: 200 });
            }
            if (body.avatar_url === 'B') {
                return new Response(JSON.stringify([
                    { file_id: 'room_b_real', file_name: 'room_b_real.jsonl', last_mes: '2026-12-19T11:00:00Z', chat_items: 3, chat_metadata: { persona: 'p_blair' } },
                ]), { status: 200 });
            }
        }
        if (String(u) === '/api/chats/get') {
            const body = JSON.parse(opts.body);
            if (body.file_name === 'room_stale') return new Response(JSON.stringify([{ mes: 'Still together' }]));
            if (body.file_name === 'room_a_p1') return new Response(JSON.stringify(story10Msgs), { status: 200 });
            if (body.file_name === 'room_a_other') return new Response(JSON.stringify(otherPersonaMsgs), { status: 200 });
            if (body.file_name === 'room_b_real') return new Response(JSON.stringify(unlinkedMsgs), { status: 200 });
            return new Response('[]', { status: 200 });
        }
        return origFetch10(u, opts);
    };
    try {
        v12.clearStoryCaches();
        v12.get().accounts.A.storyRef = true;
        v12.get().accounts.A.storyMsgs = 20;
        v12.get().accounts.A.replyKnown = 100;
        // 10-a) 명시적 연결 캐릭터(A ↔ p1): p2 방은 계속 차단하고 p1 방의 장문 결말을 보존하며 빈 메시지 제외
        const aStory = await v12.resolveCharacterStory('A', null, 8000);
        assert.equal(aStory.msgCount, 2, 'empty streaming message must be excluded');
        assert.match(aStory.text, /We are breaking up right now\. Goodbye\./);
        assert.doesNotMatch(aStory.text, /OLIVIA_STRICT_SECRET|hidden chain|<details/i);

        assert.equal(await v12.recentStoryBrief('A', 6, 1800, 'persona:p2'), '');
        v12.get().accounts.A.storyRef = false;
        assert.equal(await v12.recentStoryBrief('A'), '');
        v12.get().accounts.A.storyRef = true;

        // 10-b) 명시적 연결이 없는 캐릭터(B) + 다른 전역 user_avatar: 방이 누락되지 않고 실제 대화 페르소나를 잡음
        const v12u = client(new Map(), true, transport('u10'), 'other_persona.png');
        assert(await v12u.loadDb(true));
        v12u.api.characters = [
            { name: 'Blair Carter', avatar: 'B', description: 'Calm friend.', chat: 'room_b_real.jsonl' },
        ];
        v12u.api.powerUserSettings = {
            personas: { other_persona: 'Other', 'other_persona.png': 'Other', p_blair: 'Blair User' },
            persona_descriptions: { 'other_persona.png': { description: '', connections: [] }, p_blair: { description: 'Actual partner', connections: [] } },
        };
        v12u.get().accounts = { B: { handle: 'blairc', bio: 'hi', auto: true, autoReply: true, autoLike: true, autoRepost: true, perDay: 2, followedAt: now } };
        const bStory = await v12u.resolveCharacterStory('B', null, 8000);
        assert.match(bStory.text, /We are breaking up right now\. Goodbye\./);
        assert.equal(bStory.usedPersonaId, 'p_blair');
        assert.equal(bStory.persona.name, 'Blair User');
        v12u.api.characters[0].description = 'Partner of {{user}}.';
        v12u.api.characters[0].mes_example = 'Hey {{user}}!';
        let resolvedPrompt;
        v12u.api.generateRaw = async ({ prompt }) => {
            resolvedPrompt = prompt;
            return '[Like: #999 @nobody]';
        };
        await v12u.draft('B', true);
        assert.match(resolvedPrompt, /Partner of Blair User/);
        assert.match(resolvedPrompt, /Hey Blair User!/);
        assert.match(resolvedPrompt, /Actual partner/);
        v12u.close();

        // 10-c) draft() 프롬프트: 시간순 <story> 헤더, 이별 결말, 강화된 SW_STORY_RULE 포함
        const calls10 = [];
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: '[Like: #999 @nobody]' };
        };
        await v12.draft('A', true);
        const draftPrompt10 = calls10[0][1].content;
        assert.match(draftPrompt10, /Each chat runs oldest to newest/);
        assert.match(draftPrompt10, /We are breaking up right now\. Goodbye\./);
        assert.match(draftPrompt10, /<persona>\s*Elizabeth Park/);
        assert.match(draftPrompt10, /own era, world, culture, knowledge and values/);
        assert.doesNotMatch(draftPrompt10, /hidden chain|private inner|private hud|OLIVIA_STRICT_SECRET/);
        assert(draftPrompt10.includes(v12.SW_STORY_RULE));
        assert.match(draftPrompt10, /latest exchanges in each chat override older relationship labels/);

        // 10-d) makeReplies() 및 directReply(): 아는 사이/연결 페르소나엔 최신 본편 상태 전달, stranger엔 차단
        v12.setRelDir('A', 'persona:p1', 'lover');
        Math.random = () => 0.01;
        calls10.length = 0;
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: JSON.stringify({ replies: [{ by: 'alexm', to: 'post', text: '그만해.' }] }) };
        };
        const pBreakup = { id: 'p_brk_1', by: 'persona:p1', text: '@alexm Hey', manual: true, ko: '', at: now - 1000, likes: 0 };
        v12.get().posts.push(pBreakup);
        await v12.makeReplies(pBreakup);
        assert(calls10.length >= 1);
        assert.match(calls10[0][0].content, /own era, world, culture, knowledge and values/);
        assert.match(calls10[0][0].content, /Use private relationship context only for the named pair/);
        assert.match(calls10[0][1].content, /\[Private relationship with @/);
        assert.match(calls10[0][1].content, /We are breaking up right now\. Goodbye\./);

        calls10.length = 0;
        const pCharPost = { id: 'p_brk_2', by: 'A', text: 'Out late', ko: '', at: now - 1000, likes: 0 };
        v12.get().posts.push(pCharPost);
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: '오늘은 안 돼.' };
        };
        const beforeUpdates = v12.get().posts;
        v12.get().posts = [pCharPost];
        const update = (text, ms, props = {}) => ({ ...pCharPost, id: text, text, at: now + ms, ...props });
        v12.get().posts.push(
            update('FORMS_CLOSED', -900, { threadId: pCharPost.id }),
            update('OLDER_MISC', -800), update('LATEST_OWN', -700),
            update('IGNORE_OTHER', -600, { by: 'B' }),
            update('IGNORE_QUOTE', -500, { repostOf: 'x' }),
            update('IGNORE_REPLY', -400, { parentId: 'x' }),
            update('IGNORE_FUTURE', 3600000),
        );
        await v12.directReply('persona:p1', pCharPost.id, 'Are you okay?');
        assert.equal(calls10.length, 1);
        assert.match(calls10[0][0].content, /own era, world, culture, knowledge and values/);
        assert.match(calls10[0][0].content, /Use <story> only for current relationship boundaries/);
        assert.match(calls10[0][1].content, /We are breaking up right now\. Goodbye\./);

        const checkBack = messages => {
            assert.match(messages[0].content, /earlier activity is still ongoing/);
            assert.match(messages[1].content, /FORMS_CLOSED[\s\S]*LATEST_OWN/);
            assert.doesNotMatch(messages[1].content, /IGNORE_|OLDER_MISC/);
        };
        checkBack(calls10[0]);
        const oldRels = copy(v12.get().rels);
        const actor = v12.get().accounts.A;
        const oldRate = actor.replyStranger;
        actor.replyStranger = 100;
        const prevBio = v12.get().accounts.B.bio;
        v12.get().accounts.B.bio = 'PUBLIC_BIO_MARKER';
        v12.setRelDir('B', 'A', 'stranger');
        v12.setRelDir('C', 'A', 'friend');
        calls10.length = 0;
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: JSON.stringify({ replies: messages[0].content.includes('the poster writes nothing here')
                ? [{ by: 'blairc', to: 'post', text: '좀 쉬어.' }] : [] }) };
        };
        await v12.makeReplies({ ...pCharPost, text: '@blairc @chrism Still working' });
        assert.equal(calls10.length, 3);
        checkBack(calls10[0]);
        assert.doesNotMatch(calls10[1][1].content, /FORMS_CLOSED|LATEST_OWN|Later posts by/);
        checkBack(calls10[2]);
        assert.equal(calls10[2][1].content.split('PUBLIC_BIO_MARKER').length, 2);
        v12.get().accounts.B.bio = prevBio;
        actor.replyStranger = oldRate;
        v12.get().rels = oldRels;
        v12.get().posts = beforeUpdates;
        console.log('PASS: direct and automatic reply-back updates, public-only stranger prompt');

        // 원글 네 번의 실제 요청 조립과 후처리. 제공된 로컬 샘플은 모의 API에만 전달한다.
        const sample = process.env.SW_STORY_SAMPLE;
        const turns = sample && readFileSync(sample, 'utf8').split('----------').filter(x => x.trim());
        const firstSpeaker = turns && turns[0].trim().split(/\r?\n/)[0];
        const records = sample ? turns.map(x => {
            const [name, ...body] = x.trim().split(/\r?\n/);
            return { name, is_user: name !== firstSpeaker, mes: body.join('\n') };
        }) : Array.from({length:9}, (_,i) => ({ is_user:[1,3,5].includes(i), mes:'turn'+i+' '+String(i).repeat([3900,1200,10800,1100,5800,1100,5400,4200,4900][i]) }));
        story10Msgs.splice(1, story10Msgs.length - 1, ...records.map((m,i) => ({...m, mes:'ROW_'+i+' '+m.mes})));
        v12.clearStoryCaches();
        const account = v12.get().accounts.A;
        const seen = new Set();
        const publicPosts = [];
        const prompts = [];
        let mode = 'post';
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            if (!messages[0].content.includes('# Format')) return { content:'{"replies":[]}' };
            prompts.push(messages[1].content);
            if (mode === 'error') throw Error('mock-failure');
            if (mode === 'quote') return {content:'[Repost: #1]\n인용만'};
            return { content:'원글 '+prompts.length+'\n<sw_state>PAIR_PRIVATE_NOTE</sw_state>' };
        };
        for (let i=0; i<4; i++) {
            const made = await v12.draft('A', true);
            publicPosts.push(made);
            assert.equal(made.text,'원글 '+(i+1));
            const story = prompts.at(-1).split('<story>\n')[1].split('\n</story>')[0].split('\n').slice(1).join('\n');
            const ids = [...story.matchAll(/ROW_(\d+)/g)].map(m=>Number(m[1]));
            assert(ids.includes(8));
            assert(story.length<=16000);
            for (const n of [1,3,5]) assert.equal(ids.includes(n),ids.includes(n+1));
            ids.forEach(n=>seen.add(n));
            if (sample) console.log('sample',i+1,ids.map(n=>n+1),story.length);
        }
        assert.equal(prompts.length,4);
        for (const msg of prompts) {
            assert.equal(msg.split('Maintain each character').length, 2);
            assert.equal(msg.split('</story>').length, 2);
            assert.doesNotMatch(msg, /no notes or explanations|PAIR_PRIVATE_NOTE/);
        }
        for (const msg of prompts.slice(1)) assert.doesNotMatch(msg, /<sw_state>/);
        assert.equal(seen.size,9);
        assert.match(prompts[0],/<sw_state>/);
        assert.doesNotMatch(JSON.stringify(publicPosts),/PAIR_PRIVATE_NOTE|sw_state/);
        assert.equal(await v12.pairContext('A','persona:p1'),'PAIR_PRIVATE_NOTE');
        assert.equal(await v12.pairContext('A','B'),'');
        assert.equal(await v12.pairContext('A','persona:p2'),'');
        assert.equal(await v12.pairContext('A','me'),'');
        assert(!JSON.stringify(v12.get()).includes('PAIR_PRIVATE_NOTE'));
        const cachedCalls = [];
        const originalMock = v12.api.ConnectionManagerRequestService.sendRequest;
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            if (messages[0].content.includes('Use <story> only')) {
                cachedCalls.push(messages[1].content);
                return {content:'오늘은 그만.'};
            }
            return {content:'{"replies":[]}'};
        };
        await v12.directReply('persona:p1', pCharPost.id, '한 번만 더 물을게.');
        assert.equal(cachedCalls.length,1);
        assert.match(cachedCalls[0],/PAIR_PRIVATE_NOTE/);
        assert.doesNotMatch(cachedCalls[0],/ROW_/);
        account.storyRef = false;
        assert.equal(await v12.pairContext('A','persona:p1'),'');
        account.storyRef = true;
        v12.api.ConnectionManagerRequestService.sendRequest = originalMock;
        const counts = { ...account.storyUse };
        assert(Object.keys(counts).length > 0);
        mode='quote';
        const quote = await v12.draft('A', true);
        assert(quote?.repostOf);
        assert.deepEqual(account.storyUse,counts);
        mode='error';
        await assert.rejects(v12.draft('A', true),/mock-failure/);
        assert.deepEqual(account.storyUse,counts);
        v12.clearStoryCaches();
        story10Msgs.push({is_user:false, mes:'NEW_CHAT_STATE'});
        assert.match(await v12.pairContext('A','persona:p1'),/NEW_CHAT_STATE/);
        assert.deepEqual(v12.splitPostNote('공개\n<sw_state>미완성'), {text:'공개\n',note:''});
        const room = (lines, id='room') => v12.storyRoom('A','p1',id,lines.map((line,i)=>({source:i,line,user:i===0})));
        const short = room(['a','b','c','d']);
        const tiny = v12.planPostStory([short]);
        assert.equal(tiny.selected.size,4);
        const huge = room(['short','x'.repeat(22000)+'MIDDLE'+'y'.repeat(22000),'latest'.repeat(1100)]);
        const bounded = v12.planPostStory([huge]);
        assert(bounded.text.length<=16000 && bounded.text.includes('MIDDLE') && bounded.text.includes('short'));
        const cleanup = v12.planPostStory([room(['short','<style>'+'a'.repeat(20000)+'</style>original','latest'])]);
        assert.match(cleanup.text,/original/);
        assert.doesNotMatch(cleanup.text,/<style>/);
        const holder = {storyUse:{old:5}};
        v12.rememberPostStory(holder,tiny);
        assert(!('old' in holder.storyUse));
        assert.notEqual(short.rows[0].id,room(['a'],'other').rows[0].id);
        console.log('PASS: original rotation, pair notes, overflow, quote and failure isolation');
        // stranger 설정 시 makeReplies 및 directReply 모두 본편 상태 차단
        v12.setRelDir('A', 'persona:p1', 'stranger');
        calls10.length = 0;
        v12.get().accounts.A.replyStranger = 100;
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: JSON.stringify({ replies: [{ by: 'alexm', to: 'post', text: '누구?' }] }) };
        };
        const pStr = { id: 'p_brk_3', by: 'persona:p1', text: '@alexm Hi there', manual: true, ko: '', at: now - 1000, likes: 0 };
        v12.get().posts.push(pStr);
        await v12.makeReplies(pStr);
        assert(calls10.length >= 1);
        assert.doesNotMatch(calls10[0][1].content, /ROW_|NEW_CHAT_STATE|PAIR_PRIVATE_NOTE|Private relationship with|<story>/);
        calls10.length = 0;
        v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
            calls10.push(messages);
            return { content: '누구세요?' };
        };
        await v12.directReply('persona:p1', pCharPost.id, 'Wait');
        assert.equal(calls10.length, 1);
        assert.doesNotMatch(calls10[0][1].content, /ROW_|NEW_CHAT_STATE|PAIR_PRIVATE_NOTE|Private relationship with|<story>/);
    } finally {
        Math.random = random10;
        globalThis.fetch = origFetch10;
        v12.api.ConnectionManagerRequestService.sendRequest = origSend10;
        v12.setRelDir('A', 'persona:p1', origRelType);
        v12.clearStoryCaches();
    }

    // 팔로우 해제 시 활성 계정 'me'로 복귀
    v12.unfollow('persona:p1');
    assert.equal(v12.activeKey(), 'me');
    v12.close();
    // 임시 사용자 폴더에만 생성/삭제를 수행하고 조회 및 생성 모델은 모의 처리한다.
    const photos = client(new Map(), true, transport('photos'));
    assert(await photos.loadDb(true));
    const oldFetch = globalThis.fetch;
    let generations = 0;
    try {
        Object.assign(photos.settings(), { photoEnabled:true, photoAuto:true });
        assert.equal(photos.settings().photoDailyLimit, 20);
        assert.equal(photos.settings().photoRetentionDays, 90);
        const html = photos.settingsPage();
        assert.match(html, /Switter 활성화[\s\S]*AI 및 번역[\s\S]*data-sec="prompt"[\s\S]*>자동 활동<[\s\S]*>알림<[\s\S]*>본편 참고<[\s\S]*사진 · NanoGPT Pro[\s\S]*>화면<[\s\S]*>고급 설정</);
        assert.match(html, /하루 자동 생성 한도.*20장 \(추천\)/);
        assert.match(html, /사진 보관 기간.*90일 \(추천\).*계속 보관/);
        photos.settings().photoDailyLimit = 1;
        globalThis.fetch = async (path, opts) => {
            if (path === '/api/nanogpt/credits') return Response.json({subscription:{active:true, limits:{dailyImages:100},daily_images:{used:generations,remaining:100-generations}}});
            if (path === '/api/sd/nanogpt/generate') {
                generations++;
                return Response.json({ image:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' });
            }
            if (path.startsWith('/api/images/')) return oldFetch(url + path, {...opts,headers:{...opts.headers,'X-Test-User':'photos'}});
            return oldFetch(path,opts);
        };
        const a = post('photo-auto'), b = post('photo-manual');
        photos.get().posts.push(a,b);
        photos.saveDb();
        await photos.writeDb();
        await photos.attachPhoto(a, 'hidream', 'a street', true);
        assert(a.photo);
        await photos.attachPhoto(b, 'hidream', 'a street', true);
        assert.equal(generations,1);
        assert.equal(photos.autoCount(photos.get()),1);
        assert.equal(photos.autoCount(photos.get(), 'tomorrow'),0);
        await photos.attachPhoto(b, 'hidream', 'a street');
        assert.equal(generations,2);
        assert(b.photo);
        const past = Date.now() - 91 * 86400000;
        a.photoAt = past;
        b.photoAt = past;
        b.savedBy = ['persona:a'];
        const oldPath = join(root,'photos',a.photo);
        assert.equal(photos.expiredPhotos([a,b],0).length,0);
        assert.equal(photos.expiredPhotos([a,{...a,id:'copy'}],90).length,0);
        assert.equal(photos.expiredPhotos([{...a,saved:true}],90).length,0);
        assert.equal(photos.expiredPhotos([{...a,photo:'/user/images/test.png'}],90).length,0);
        photos.saveDb();
        await photos.cleanPhotos();
        assert.throws(()=>readFileSync(oldPath),{code:'ENOENT'});
        assert.equal(a.photo,undefined);
        assert.equal(a.text,post('x').text);
        assert(readFileSync(join(root,'photos',b.photo)).length > 0);
        assert.equal(a.photoInfo,undefined);
        await photos.writeDb();
        const basePhoto = { ...empty(), posts:[{...post('other-phone')}] };
        const remotePhoto = copy(basePhoto);
        remotePhoto.posts[0].photo = b.photo;
        assert.deepEqual(photos.mergeForSave(basePhoto,empty(),remotePhoto).pendingPhotoDeletes,[b.photo]);
        assert.deepEqual(photos.mergeForSave(basePhoto,remotePhoto,empty()).pendingPhotoDeletes,[b.photo]);
        const copyPost = {...post('same-photo'),photo:b.photo};
        photos.get().posts.push(copyPost);
        photos.saveDb();
        await photos.writeDb();
        photos.removePost(copyPost.id);
        await photos.writeDb();
        assert(readFileSync(join(root,'photos',b.photo)).length > 0);
        await photos.writeDb();
        const deleted = join(root,'photos',b.photo);
        photos.settings().photoEnabled = false;
        photos.removePost(b.id);
        assert(readFileSync(deleted).length > 0);
        await photos.writeDb();
        assert.throws(()=>readFileSync(deleted),{code:'ENOENT'});
        await photos.writeDb();
        assert.deepEqual(await photos.unusedPhotos(),[]);
        const uploadFetch = globalThis.fetch;
        const during = post('during-upload');
        photos.get().posts.push(during);
        photos.settings().photoEnabled = true;
        let orphan, fail = true;
        globalThis.fetch = async (path,opts) => {
            if (path === '/api/images/delete' && fail) return new Response('', {status:503});
            const res = await uploadFetch(path,opts);
            if (path === '/api/images/upload') {
                orphan = (await res.clone().json()).path;
                photos.removePost(during.id);
            }
            return res;
        };
        await photos.attachPhoto(during,'hidream','a backyard patio');
        assert(orphan && !during.photo);
        await photos.writeDb();
        assert.deepEqual(photos.get().pendingPhotoDeletes,[orphan]);
        assert(readFileSync(join(root,'photos',orphan)).length > 0);
        fail = false;
        await photos.flushPhotoDeletes();
        await photos.writeDb();
        assert.throws(()=>readFileSync(join(root,'photos',orphan)),{code:'ENOENT'});
        globalThis.fetch = uploadFetch;
        const wiped = post('wipe-photo');
        photos.get().posts.push(wiped);
        await photos.attachPhoto(wiped,'hidream','a backyard patio');
        assert(wiped.photo);
        await photos.writeDb();
        const oldName = 'sw-' + (Date.now()-3600000).toString(36) + 'abcdef';
        const old = await fetch('/api/images/upload',{method:'POST',headers:headers(),body:JSON.stringify({
            image:readFileSync(join(root,'photos',wiped.photo)).toString('base64'),format:'png',ch_name:'Switter',filename:oldName
        })}).then(r=>r.json());
        assert.deepEqual(await photos.unusedPhotos(),[old.path]);
        await photos.onClick({target:{closest:()=>({dataset:{act:'wipe'}})}});
        await photos.writeDb();
        assert.throws(()=>readFileSync(join(root,'photos',wiped.photo)),{code:'ENOENT'});
        assert(readFileSync(join(root,'photos',old.path)).length>0);
        console.log('PASS: upload cancellation, failed removal retry, unused file review and wipe isolation');
        console.log('PASS: shared photo protection and file deletion after sync with photos off');
        console.log('PASS: settings order, automatic daily cap, manual generation, retention and bookmark protection');

        // 깨진 사진 404 자동 정리 vs 500 유지 검증
        const broken404 = post('broken-404');
        const broken500 = post('broken-500');
        broken404.photo = '/user/images/Switter/sw-missing404aa.png';
        broken404.photoModel = 'hidream';
        broken404.photoAt = Date.now();
        broken404.photoInfo = { scene: 'cup', prompt: 'cup', width: 100, height: 100 };
        broken500.photo = '/user/images/Switter/sw-error500aaaa.png';
        broken500.photoModel = 'hidream';
        broken500.photoAt = Date.now();
        photos.get().posts.push(broken404, broken500);
        let removedEl = 0;
        globalThis.fetch = async (path, opts) => {
            if (path === broken404.photo && opts?.method === 'HEAD') return new Response('', { status: 404 });
            if (path === broken500.photo && opts?.method === 'HEAD') return new Response('', { status: 500 });
            return uploadFetch(path, opts);
        };
        await photos.onMediaError({ target: { tagName: 'IMG', dataset: { photoErr: broken404.id }, classList: { contains: c => c === 'sw-photo' }, remove: () => { removedEl++; } } });
        await photos.onMediaError({ target: { tagName: 'IMG', dataset: { photoErr: broken500.id }, classList: { contains: c => c === 'sw-photo' }, remove: () => { removedEl++; } } });
        assert.equal(removedEl, 2);
        assert(!('photo' in broken404) && !('photoModel' in broken404) && !('photoAt' in broken404) && !('photoInfo' in broken404));
        assert.equal(broken500.photo, '/user/images/Switter/sw-error500aaaa.png');
        globalThis.fetch = uploadFetch;

        // 오른쪽 ... 메뉴(글 삭제 / 이미지만 삭제) 및 서버 파일 제거 검증
        const onlyPhoto = post('del-only-photo');
        onlyPhoto.text = '글은 남아야 해요';
        photos.get().posts.push(onlyPhoto);
        await photos.attachPhoto(onlyPhoto, 'hidream', 'a coffee table');
        const onlyPhotoPath = onlyPhoto.photo;
        assert(onlyPhotoPath && readFileSync(join(root, 'photos', onlyPhotoPath)).length > 0);
        await photos.onClick({ target: { closest: () => ({ dataset: { del: onlyPhoto.id } }) } });
        assert.equal(photos.getView().sheet?.t, 'post-more');
        const moreHtml = photos.sheetHtml();
        assert(moreHtml.includes('이미지만 삭제') && moreHtml.includes('글 삭제'));
        assert(photos.removePostPhoto(onlyPhoto.id));
        assert(photos.get().posts.some(x => x.id === onlyPhoto.id && x.text === '글은 남아야 해요'));
        assert(!('photo' in onlyPhoto) && !('photoInfo' in onlyPhoto));
        await photos.writeDb();
        await photos.flushPhotoDeletes();
        for (let n = 0; n < 50 && photos.get().pendingPhotoDeletes?.includes(onlyPhotoPath); n++) {
            await new Promise(r => setTimeout(r, 20));
            await photos.flushPhotoDeletes();
        }
        assert.throws(() => readFileSync(join(root, 'photos', onlyPhotoPath)), { code: 'ENOENT' });

        // 공유 메뉴 photo-add 제거, 검색 빈 문구, 프로필 지연 로딩 검증
        photos.setView({ sheet: { t: 'share', id: onlyPhoto.id } });
        assert(!photos.sheetHtml().includes('photo-add'));
        photos.setView({ stack: [{ t: 'find', tab: 'post' }], q: '', sheet: null });
        assert(photos.findPage().includes('검색어를 입력해 주세요.'));
        assert(photos.postRow(onlyPhoto).includes('loading="lazy"'));
        assert(photos.settingsPage().includes('NanoGPT API 키와 Pro 구독이 필요하며'));
        // 외부 확장 전용 짝 태그 자동 제거 & 일반 글/이모티콘/HTML/내부 태그 보존 검증
        assert.equal(photos.stripExtTags('오늘 너무 피곤해 <3 <charm-now> no change </charm-now>').trim(), '오늘 너무 피곤해 <3');
        assert.equal(photos.stripExtTags('hi <_< <status>HP 100</status> <memory_log>abc</memory_log> <영화 제목>').trim(), 'hi <_<   <영화 제목>');
        assert.equal(photos.stripExtTags('<div>본문</div>'), '<div>본문</div>');
        assert.equal(photos.stripExtTags('ok <sw_state>close</sw_state>'), 'ok <sw_state>close</sw_state>');
        assert.equal(photos.stripExtTags('ok <story>x</story>'), 'ok <story>x</story>');
        assert.equal(photos.cleanStoryMessage('안녕 <div>대사</div> <charm-now> no change </charm-now> <memory_log>secret</memory_log>'), '안녕 <div>대사</div>');
        console.log('PASS: broken photo 404 cleanup, post-more image-only delete, share menu cleanup and UI polish');
    } finally {
        photos.close();
        globalThis.fetch = oldFetch;
    }

    console.log('PASS: v1.2.0/v1.2.1 persona accounts, story rooms/isolation, XML prompts, leak guard, font offset, active hours, likes fixes, inspiration keywords/lorebook, live story canon');
} finally {
    http.close();
    rmSync(root, { recursive: true, force: true });
}
