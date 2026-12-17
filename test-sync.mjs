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
    const api = { getRequestHeaders: headers, extensionSettings: {}, characters: [], eventSource: { on() {} }, eventTypes: {} };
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
} finally {
    http.close();
    rmSync(root, { recursive: true, force: true });
}
