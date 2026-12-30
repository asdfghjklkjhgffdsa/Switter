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

{
    const base = copy(original);
    Object.assign(base.accounts.A, { bio: 'old', bioUpdatedAt: 1, autoBio: true });
    const edit = patch => {
        const state = copy(base);
        Object.assign(state.accounts.A, patch);
        return state;
    };
    const manual = edit({ bio: 'manual', bioUpdatedAt: 2, bioSource: 'manual', autoBio: false });
    const auto = edit({ bio: 'auto', bioKo: '자동', bioUpdatedAt: 3, bioSource: 'auto', followers: 432 });
    const translated = edit({ bioKo: '이전 번역' });
    const confirmed = edit({ bio: 'approved', bioUpdatedAt: 2, bioSource: 'confirmed', bioKo: '승인' });
    for (const [first, second, expected] of [
        [manual, auto, { ...manual.accounts.A, followers: 432 }],
        [manual, edit({ bio: 'rewrite', bioSource: 'rewrite', bioUpdatedAt: 4 }), manual.accounts.A],
        [manual, translated, manual.accounts.A],
        [confirmed, auto, { ...confirmed.accounts.A, followers: 432 }],
        [confirmed, translated, confirmed.accounts.A],
        [edit({lang:'Korean'}), auto, { ...base.accounts.A, lang:'Korean', followers: 432 }],
        [edit({autoBio:false}), auto, { ...base.accounts.A, autoBio:false, followers: 432 }],
        [translated, edit({home:'Paris'}), { ...translated.accounts.A, home:'Paris' }],
    ]) {
        assert.deepEqual(merge(base, first, second).accounts.A, expected);
        assert.deepEqual(merge(base, second, first).accounts.A, expected);
    }
    console.log('PASS: two-device bio conflicts, translation ownership, language and autoBio changes');
}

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
    api.testDocument = stub;
    const stubs = {
        empty, copy, merge, importLegacy, validate, timeoutSignal, createStore: h => createStore(h, backend),
        KEYWORD_POOLS, GENERAL_KEYWORD_CATEGORIES, getKeywordTimePool,
        SillyTavern: { getContext: () => api, libs: { localforage: lf } },
        stRuntime: { isGenerating: () => api.generating },
        user_avatar: userAvatar, document: stub, window: stub, confirm: message => api.confirmBio?.(message) ?? accept,
        Image: class {}, matchMedia: () => ({}), setInterval() {}, setTimeout(callback, delay) {
            if (delay === 120_000 && api.onMainTimeout) return api.onMainTimeout(callback);
            if (delay === 600_000 && api.onWaitLimit) return api.onWaitLimit(callback);
            if (delay !== 15000) return setTimeout(callback, delay);
        },
    };
    return Function(...Object.keys(stubs), code + `
            return { api: ctx(), settings, autoCount, mergeForSave, removePost, removePostPhoto, onMediaError, unusedPhotos, flushPhotoDeletes, replyText, expiredPhotos, cleanPhotos, refreshPhotoUsage, autoPhotoChance, photoModelFor, photoPrompt, photoPayload, photoJobs, photoRow, attachPhoto, makeReplies, parseActivity, stripBracketTags, stripMarkdown, isExactDuplicatePost, targetOf, draft, drafting, isAccountDrafting, toggleDraft, llm, translate, retryTranslation, translationRow, loadDb, refresh, reserve, release, saveDb, writeDb, settingsPage, renderAccountSection, toggleAccountSection, patchAccountSetting, patchAccountCounts, patchPersonaSelect, patchGenerationLock, syncGenerationLockUI, syncSettingsPeriodicLocks, onPeriodicTick, settingsAvatar, observeSettingsAvatars, clearSettingsAvatarObserver, closePanel, setEnabled, render, getSettingsAccountLists, perDayControl, getPersonaOptions, personaLinkSelect, personaGroup, editSheet, onClick, onChange, decideHabits, linkedPersonaKey, blockedDuringSave, attach: el => { panel = el; }, get: () => db, wait: () => localQueue, dirty: () => dirty,
            follow, unfollow, full, who, knows, relType, relLine, setRelDir, setRelType, fromCard, sameNameOnly, isLinkedPair, REL_TYPES, fullNameOf, autoRelationInfo, nameEvidence, hasMutualNameReference, hasNameCollision, sharedLorebooks, sharedCharacterReferences, clearRelationCaches, clearStoryCaches, getRelationIndex, replyChance, pickRepliers,
            buildPostIndex, withRenderLookups, postIndex, threadTree, activeKey, toggleLike, toggleSave, isLikedBy, isSavedBy, actsHtml, avatarUrl,
            rollAutoLikes, visibleLikedBy, likedByRow, postRow, pickPostLengthPlan, pickPostMaxChars, postWithQuoteText, inActiveHours, scheduleAtActive,
            recentStoryForPersona, collectCharacterStory, resolveCharacterStory, recentStoryBrief, storyRoom, storyMetaOf, calcStoryChance, buildStoryRefs, buildStoryRanges, buildStoryPromptBlock, planStoryByTokens, excerptStoryLineToTokens, estimateStoryTokens, getStoryTokenLimit, rememberPostStory, splitPostNote, pairContext, pairNotes, noteKey, filterMessagesForPersona, cleanStoryMessage, excerptStoryMessage, distributeStoryMsgs, checkNotes, accountHours, validHour, tick,
            connectedPersona, connectedPersonas, hasAmbiguousPersonas, getPersonaResolution, resolvePersonaForGeneration, formatPersonaResolution, checkPersonaForAccount, invalidateCharacterPersona, onMainChatChanged, clearPairNotesFor, inspectRoomMessages, clearStoryCaches, parseChatDate,
            swBlock, swReference, swRefBlock, swCheckGeneratedText, stripExtTags, generateRawIsolated, setMainBusy, waitMainIdle, withInject, peopleBlock, swExampleBlock, readTr, confirmedGenderOf, DEFAULT_TR_PROMPT, renderTextWithMentions, formatMentionsPlain, resolveOutgoingMentions, searchMentionAccounts, extractMentionHandles, mentionsHandle, adjustPicksForEdit, syncMentionPicks, applySwitterFontSize, llm,
            pickInspirationMode, pickSwitterKeyword, pickRandomLoreEntry, selectPostInspiration, rememberInspiration, getEligibleRandomLore, loreForDetail, buildInspirationBlock, SW_TIME_RULE, FULL_TIME, SW_STORY_COMMON_RULE, SW_STORY_LATEST_RULE, SW_STORY_SECOND_RULE, SW_STORY_FREE_RULE, SW_STORY_REPLY_RULE, STORY_BLOCK_PREFIX, STORY_FRESH_POSTS, STORY_TOKEN_PRESETS, STORY_TOKENS_DEFAULT, STORY_FETCH_LIMIT, MASTER_PASSWORD, SW_LORE_RULE, SW_KEYWORD_INSPIRATION_RULE, SW_LORE_INSPIRATION_RULE, SW_RANDOM_LORE_MAX_CHARS,
            findPage, relsPage, profilePage, threadPage, sheetHtml, editSheet, sheetPage, resetRels, autoKnows, splitCard, voiceOf, lineType, directPost, directReply,
            canAutoBio, translateBio, bioTranslationRow, retryBioTranslation,
            onClick, onInput, onChange, applyServer, setView: patch => Object.assign(view, patch), getView: () => view,
            close: () => clearTimeout(saveTimer) };
    `)(...Object.values(stubs));
}
import { validate } from './sync.js';
try {
    // Phase 1: compare with the old scan semantics, including hidden and nested rows.
    {
        const c = client(), d = c.get(), now = Date.now();
        d.offAt = now - 500;
        d.me = { name: '나', handle: 'mine' };
        d.accounts.A = { name: '민수', handle: 'ABC' };
        d.posts = [
            { id: 'root', by: 'me', at: now - 900, text: '@abc' },
            { id: 'r', by: 'A', rootId: 'root', parentId: 'root', at: now - 800, text: 'r' },
            { id: 'rr', by: 'A', rootId: 'root', parentId: 'r', at: now - 700, text: 'rr' },
            { id: 'auto', by: 'A', rootId: 'root', parentId: 'root', at: now - 200 },
            { id: 'manual', by: 'A', manual: true, rootId: 'root', parentId: 'root', at: now - 100 },
            { id: 'future', by: 'me', rootId: 'root', at: now + 90000 },
            { id: 'rt', by: 'me', repostOf: 'root', at: now - 100 },
            { id: 'quote', by: 'A', repostOf: 'root', at: now - 800, text: 'quote' },
            { id: 'delayed', by: 'A', repostOf: 'root', at: now + 90000 },
        ];
        for (const at of [now - 1000, now, now + 100000]) for (const me of ['me', 'A']) {
            const idx = c.buildPostIndex(d.posts, me, at);
            const visible = p => p.at <= at && !(d.offAt && p.by !== 'me' && !p.manual && p.at > d.offAt);
            for (const row of d.posts) {
                assert.equal(idx.byId.get(row.id), row);
                assert.deepEqual(idx.replies.get(row.id) || [], d.posts.filter(x => x.rootId === row.id && visible(x)));
                const rts = d.posts.filter(x => x.repostOf === row.id && visible(x));
                assert.equal(idx.reposts.get(row.id) || 0, rts.length);
                assert.equal(idx.mine.has(row.id), rts.some(x => x.by === me && !x.text));
            }
        }
        const html = c.actsHtml(d.posts[0]);
        c.withRenderLookups(() => {
            const first = c.postIndex();
            assert.equal(c.actsHtml(d.posts[0]), html);
            assert.equal(c.postIndex(), first);
            assert.deepEqual(c.threadTree('root').map(([p]) => p.id), ['r', 'rr', 'manual']);
            assert.equal(c.formatMentionsPlain('@abc @ABC.'), '@민수 @민수.');
            assert.throws(() => c.withRenderLookups(() => { throw Error('nested'); }), /nested/);
            assert.equal(c.postIndex(), first);
        });
        d.accounts.A.handle = 'newid';
        d.offAt = 0;
        d.posts = d.posts.filter(x => x.id !== 'rt');
        c.withRenderLookups(() => {
            assert.equal(c.formatMentionsPlain('@abc @newid'), '@abc @민수');
            assert.equal(c.postIndex().mine.has('root'), false);
            assert.equal(c.postIndex().replies.get('root').length, 4);
        });
        c.close();
        console.log('PASS: render index, visibility, identity, nested replies, mention scope');
    }
    {
        const syncSource = readFileSync(new URL('./sync.js', import.meta.url), 'utf8');
        const body = syncSource.slice(syncSource.indexOf('function encode('), syncSource.indexOf('export function createStore'));
        const check = Function('TextEncoder', body + '\nreturn encode;');
        const encoders = [TextEncoder, class extends TextEncoder {
            encode(v) { const bytes = super.encode(v); Object.defineProperty(bytes, 'toBase64', {value: undefined}); return bytes; }
        }, class extends TextEncoder {
            encode(v) { const bytes = super.encode(v); Object.defineProperty(bytes, 'toBase64', {value: () => Buffer.from(bytes).toString('base64')}); return bytes; }
        }];
        for (const encoder of encoders) {
            const encode = check(encoder);
            for (const value of ['', 'a', 'ab', 'abc', '김민수😊', 'e\u0301', {text:'줄\n따옴표"\\'}, ...[16381,16382,16383,16384,16385,100000].map(n => '가'.repeat(n))]) {
                assert.equal(encode(value), Buffer.from(JSON.stringify(value), 'utf8').toString('base64'));
            }
        }
        console.log('PASS: Base64 native dispatch and fallback byte parity');
    }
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
    assert.match(system.content, /Linked persona = same person from the main story/);
    assert.match(system.content, /standalone account = independent/);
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
    assert.match(prompts[2][1].content, /<rules>[\s\S]*standalone account = independent/);
    assert.match(prompts[2][1].content, /@social .*user's standalone SNS account/);
    actors[0].description = '## SPEECH\nVOICE_MARKER';
    actors[0].mes_example = '<START>VOICE_MARKER';
    model.get().posts.push(
        { ...post('own'), by: 'A', text: 'OWN_MARKER' },
        { ...post('back'), by: 'A', text: 'BACK_MARKER', parentId: 'own', rootId: 'own' }
    );
    await assert.rejects(model.draft('A'), /stop before posting/);
    const oncePrompt = prompts.at(-1)[1].content;
    for (const marker of ['VOICE_MARKER', 'OWN_MARKER', 'BACK_MARKER', "Keep each character's era"]) {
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
    assert.equal(pAcc.autoBio, false);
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
        assert.equal(p0.tier, 'tiny'); assert(p0.maxChars >= 35 && p0.maxChars <= 75); assert.match(p0.rule, /^Under ~\d+ chars\.$/);
        assert.equal(p1.tier, 'short'); assert(p1.maxChars >= 100 && p1.maxChars <= 160); assert.match(p1.rule, /^Under ~\d+ chars\.$/);
        assert.equal(p2.tier, 'medium'); assert(p2.maxChars >= 200 && p2.maxChars <= 290); assert.match(p2.rule, /^Around 170–\d+ chars\.$/);
        assert.equal(p3.tier, 'long'); assert(p3.maxChars >= 320 && p3.maxChars <= 460); assert.match(p3.rule, /^Around 280–\d+ chars\.$/);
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
    assert.match(edHtml, /본편 참고 분량/);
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
    assert.doesNotMatch(edStoryOff, /본편 참고 분량/);
    assert.deepEqual(v12.get().accounts['persona:p1'].storyChars, ['A', 'B', 'C']); // 기존 선택값 보존
    v12.get().accounts['persona:p1'].storyRef = true;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u, opts) => {
        if (String(u) === '/api/chats/get') {
            const body = JSON.parse(opts.body);
            if (body.avatar_url === 'A') return new Response(JSON.stringify([{ chat_metadata: { persona: 'p1' } }, { is_user: false, name: 'Alex Miller', mes: 'Coffee tonight?' }]), { status: 200 });
            if (body.avatar_url === 'B') return new Response(JSON.stringify([{ chat_metadata: { persona: 'p1' } }, { is_user: true, name: 'Elizabeth Park', mes: 'Movie later!' }]), { status: 200 });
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
        assert.match(du, /Separate relationships may coexist independently/);
        assert.doesNotMatch(du, /anti_echo/i);
        assert.doesNotMatch(source, /anti_echo|distinctive phrasing/i);
        assert.match(du, /React to the real tension, feeling, or moment in \[Latest\]/);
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
    // 8-1) 구버전 memoryMsgs: 0 설정 마이그레이션 보존 & distributeStoryMsgs 상한 초과 금지
    {
        const prevExt = v12.api.extensionSettings.switter;
        v12.api.extensionSettings.switter = { memoryMsgs: 0 };
        const migratedOff = v12.settings();
        assert.equal(migratedOff.storyTokens, 0, 'legacy memoryMsgs: 0 must migrate to storyTokens: 0');
        assert.equal(v12.getStoryTokenLimit({}, migratedOff), 0);
        v12.api.extensionSettings.switter = { memoryMsgs: 20 };
        const migratedOn = v12.settings();
        assert.equal(migratedOn.storyTokens, v12.STORY_TOKENS_DEFAULT);
        v12.api.extensionSettings.switter = prevExt;
    }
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
    assert.match(offPrompts[0][0].content, /Write exactly ONE original post/);
    assert.doesNotMatch(offPrompts[0][1].content, /Write exactly ONE original post/);
    assert.doesNotMatch(offPrompts[0][1].content, /Do not reply to other posts this time\./);
    const addedPosts = v12.get().posts.slice(countBefore);
    assert.equal(addedPosts.length, 1);
    assert.equal(addedPosts[0].text, 'Fresh original');
    assert.match(offPrompts[0][0].content, /\[Place: short place or spot\]/);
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
                assert.match(messages[1].content, /14–26 English words.*candid, natural phone photo.*lifestyle.*everyday moments, places, food, objects.*Avoid identifiable faces.*text\/names.*style tags/);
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
            // 자동 사진 OFF일 때는 복수 원글 가능, 자동 사진 ON(당첨)일 때는 프롬프트·응답 처리 모두 원글 1개 + 사진 첨부로 통일.
            const multiNoPhoto = 'First\n***\nSecond';
            const multiWithPhoto = 'First\n[Photo: pool patio with a hedge and pool chairs]\n***\nSecond';
            const autoPhotoPrompts = [];
            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                if (messages[0].content.includes('Translate posts and replies')) return { content: '1. 첫 번째' };
                autoPhotoPrompts.push(messages);
                return { content: v12.settings().photoEnabled ? multiWithPhoto : multiNoPhoto };
            };
            const before = v12.get().posts.length;
            v12.settings().photoEnabled = false;
            await v12.draft('A',false);
            assert.deepEqual(v12.get().posts.slice(before).map(x=>x.text), ['First','Second']);
            assert.equal(calls.length,1);
            v12.get().posts.length = before;
            remaining = 1;
            v12.settings().photoEnabled = true;
            const prevPhotoAuto = v12.settings().photoAuto;
            const prevDailyCap = v12.settings().photoDailyLimit;
            v12.settings().photoAuto = true;
            v12.settings().photoDailyLimit = 100;
            await v12.draft('A',false);
            for (let n=0; n<100 && v12.photoJobs.size; n++) await new Promise(r=>setTimeout(r,10));
            v12.settings().photoAuto = prevPhotoAuto;
            v12.settings().photoDailyLimit = prevDailyCap;
            const autoPhotoPosts = v12.get().posts.slice(before);
            assert.equal(autoPhotoPosts.length, 1);
            assert(autoPhotoPosts[0].text === 'First' && autoPhotoPosts[0].photo);
            assert.match(autoPhotoPrompts.at(-1)[0].content, /Write exactly ONE original post/);
            assert.match(autoPhotoPrompts.at(-1)[0].content, /SKIP/);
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
            assert(kwPrompt.includes('Already posted:\n') && !kwPrompt.includes('genuine Thread update'));
            assert(kwPrompt.includes('Vary your angle and rhythm'));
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
            if (replyCalls.length) assert(replyCalls.every(m => m[0].content.includes('Bios/lore are silent context; never recite them.')));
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
        assert.match(draftPrompt10, /Keep each character's era, world, and values intact/);
        assert.doesNotMatch(draftPrompt10, /hidden chain|private inner|private hud|OLIVIA_STRICT_SECRET/);
        assert(draftPrompt10.includes(v12.SW_STORY_COMMON_RULE));
        assert(draftPrompt10.includes(v12.SW_STORY_LATEST_RULE));
        assert(!draftPrompt10.includes(v12.SW_STORY_REPLY_RULE));
        assert(draftPrompt10.includes(v12.SW_TIME_RULE));
        assert.equal(v12.FULL_TIME.year, undefined);
        assert.match(draftPrompt10, /Treat gaps as unknown\. Never invent past conversations, events, promises or relationship changes/);
        assert.match(draftPrompt10, /Latest exchanges override older relationship labels, boundaries and terms of address/);
        assert.match(draftPrompt10, /Avoid padding/);
        assert.doesNotMatch(draftPrompt10, /side remark|unpacking a moment or tangent/);
        const storyIdx10 = draftPrompt10.indexOf('<story>');
        assert(storyIdx10 >= 0);
        for (const prevTag of ['<history>', '<timeline>', '<inspiration>']) {
            const idx = draftPrompt10.indexOf(prevTag);
            if (idx >= 0) assert(storyIdx10 > idx, `<story> should appear after ${prevTag}`);
        }
        const voiceIdx10 = draftPrompt10.indexOf('<voice>');
        if (voiceIdx10 >= 0) assert(storyIdx10 < voiceIdx10, '<story> should appear before <voice>');
        const rulesText10 = draftPrompt10.slice(draftPrompt10.indexOf('<rules>'));
        const kwRuleIdx10 = rulesText10.indexOf(v12.SW_KEYWORD_INSPIRATION_RULE);
        const storyRuleIdx10 = rulesText10.indexOf(v12.SW_STORY_COMMON_RULE);
        if (kwRuleIdx10 >= 0) assert(storyRuleIdx10 > kwRuleIdx10, 'SW_STORY_COMMON_RULE should appear after SW_KEYWORD_INSPIRATION_RULE in <rules>');

        // 10-c2) 동적 본편 확률 표(3단계) · 배경 기억(5,000자) · 과거/최신 분기 · 버그 5건 회귀 · genInfo · 마스터 모드 UI
        {
            const baseNow = Date.UTC(2026, 11, 29, 12, 0, 0);
            const H = 3600_000, D = 86400_000;
            for (const age of [2 * H, 2 * D, 5 * D, 10 * D, 45 * D]) {
                for (const count of [0, 1]) {
                    const autoC = v12.calcStoryChance({ hasStory: true, lastStoryAt: baseNow - age, storyCount: count, force: false, now: baseNow });
                    assert.equal(autoC.policy, 'fresh');
                    assert.equal(autoC.baseProb, 100);
                    assert.equal(autoC.manualBonus, 0);
                    assert.equal(autoC.storyProb, 100);
                    const manualC = v12.calcStoryChance({ hasStory: true, lastStoryAt: baseNow - age, storyCount: count, force: true, now: baseNow });
                    assert.equal(manualC.policy, 'fresh');
                    assert.equal(manualC.storyProb, 100);
                }
                for (const count of [2, 3, 10]) {
                    const autoF = v12.calcStoryChance({ hasStory: true, lastStoryAt: baseNow - age, storyCount: count, force: false, now: baseNow });
                    assert.equal(autoF.policy, 'free');
                    assert.equal(autoF.baseProb, 0);
                    assert.equal(autoF.storyProb, 0);
                    const manualF = v12.calcStoryChance({ hasStory: true, lastStoryAt: baseNow - age, storyCount: count, force: true, now: baseNow });
                    assert.equal(manualF.policy, 'free');
                    assert.equal(manualF.storyProb, 0);
                }
            }
            const noneC = v12.calcStoryChance({ hasStory: false, now: baseNow });
            assert.equal(noneC.policy, 'none');
            assert.equal(noneC.storyProb, 0);

            // 다기기 동기화: storyGenSig + storyGenCount 한 쌍 병합
            {
                const b = copy(original);
                Object.assign(b.accounts.A, { storyGenSig: 'sig1', storyGenCount: 1 });
                const lSame = copy(b), rSame = copy(b);
                lSame.accounts.A.storyGenCount = 2;
                rSame.accounts.A.storyGenCount = 3;
                assert.equal(merge(b, lSame, rSame).accounts.A.storyGenSig, 'sig1');
                assert.equal(merge(b, lSame, rSame).accounts.A.storyGenCount, 3);
                const lNew = copy(b), rOld = copy(b);
                lNew.accounts.A.storyGenSig = 'sig2';
                lNew.accounts.A.storyGenCount = 1;
                rOld.accounts.A.storyGenCount = 2;
                const mergedDiff = merge(b, lNew, rOld).accounts.A;
                assert.equal(mergedDiff.storyGenSig, 'sig2');
                assert.equal(mergedDiff.storyGenCount, 1);
            }

            // storyMetaOf / planBackgroundStory / buildStoryRefs
            const iso1 = new Date(baseNow - 2 * H).toISOString();
            const iso0 = new Date(baseNow - 5 * H).toISOString();
            const roomLong = v12.storyRoom('A', 'p1', 'room_dyn', [
                { line: 'User: Earlier morning coffee talk ' + 'a'.repeat(120), user: true, source: [0, iso0] },
                { line: 'Alex: Earlier reply about weekend plans ' + 'b'.repeat(120), user: false, source: [1, iso0] },
                { line: 'User: Latest message ' + 'x'.repeat(1800), user: true, source: [2, iso1] },
                { line: 'Alex: Latest reply ' + 'y'.repeat(1800), user: false, source: [3, iso1] },
            ]);
            // room 순서가 바뀌어도 signature 동일, 최신 2개 중 하나라도 바뀌면 signature 변경
            const roomAlt = v12.storyRoom('A', 'p1', 'room_alt', [
                { line: 'User: Alt msg', user: true, source: [0, iso0] },
                { line: 'Alex: Alt reply', user: false, source: [1, iso0] },
            ]);
            assert.equal(v12.storyMetaOf([roomLong, roomAlt]).signature, v12.storyMetaOf([roomAlt, roomLong]).signature);
            const roomLongPrevChanged = v12.storyRoom('A', 'p1', 'room_dyn', [
                { line: 'User: Earlier morning coffee talk ' + 'a'.repeat(120), user: true, source: [0, iso0] },
                { line: 'Alex: Earlier reply about weekend plans ' + 'b'.repeat(120), user: false, source: [1, iso0] },
                { line: 'User: CHANGED Latest message ' + 'x'.repeat(1800), user: true, source: [2, iso1] },
                { line: 'Alex: Latest reply ' + 'y'.repeat(1800), user: false, source: [3, iso1] },
            ]);
            assert.notEqual(v12.storyMetaOf([roomLong]).signature, v12.storyMetaOf([roomLongPrevChanged]).signature);
            const metaDyn = v12.storyMetaOf([roomLong]);
            assert(metaDyn.hasPast);
            assert(metaDyn.lastStoryAt > 0);
            const tokPlan = await v12.planStoryByTokens([roomLong], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
            assert(tokPlan.totalTokens <= 4000);
            assert.match(tokPlan.text, /\[Latest\]/);
            assert.match(tokPlan.text, /\[Recent context\]/);
            assert.match(tokPlan.text, /Earlier morning coffee talk/);
            const bgRefs = v12.buildStoryRefs(tokPlan);
            assert.equal(bgRefs.length, 4);
            assert.equal(bgRefs[0].kind, 'latest');
            assert.equal(bgRefs[0].index, 0);
            assert(bgRefs.every(r => !('preview' in r) || typeof r.preview === 'string'));
            const bgRefsNoPrev = v12.buildStoryRefs(tokPlan, { includePreview: false });
            assert.equal(bgRefsNoPrev.length, 4);
            assert(!('preview' in bgRefsNoPrev[0]));
            assert.equal(bgRefsNoPrev[0].index, 0);
            assert.match(bgRefsNoPrev[0].date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

            // 버그 ② & ④: 다중 채팅방 최신순 정렬 시 최신 방 유지(refs) 및 마지막 메시지 날짜 누락 시 이전 메시지 날짜 사용
            const roomUndatedLatest = v12.storyRoom('A', 'p1', 'room_a_undated', [
                { line: 'User: Undated room today msg', user: true, source: [0, new Date(baseNow - 1 * H).toISOString()] },
                { line: 'Alex: Undated final reply', user: false, source: [1, ''] },
            ]);
            const roomOld45d = v12.storyRoom('A', 'p1', 'room_b_old', [
                { line: 'User: Old 45d msg', user: true, source: [0, new Date(baseNow - 45 * D).toISOString()] },
                { line: 'Alex: Old 45d reply', user: false, source: [1, new Date(baseNow - 45 * D).toISOString()] },
            ]);
            const roomOld60d = v12.storyRoom('A', 'p1', 'room_c_older', [
                { line: 'User: Old 60d msg', user: true, source: [0, new Date(baseNow - 60 * D).toISOString()] },
                { line: 'Alex: Old 60d reply', user: false, source: [1, new Date(baseNow - 60 * D).toISOString()] },
            ]);
            const metaMulti = v12.storyMetaOf([roomOld45d, roomOld60d, roomUndatedLatest]);
            assert.equal(metaMulti.lastStoryAt, Date.parse(new Date(baseNow - 1 * H).toISOString()));
            const multiTok = await v12.planStoryByTokens([roomOld45d, roomOld60d, roomUndatedLatest], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
            const multiRefs = v12.buildStoryRefs(multiTok);
            assert(multiRefs.some(r => r.speaker === 'Alex' && r.preview?.includes('Undated final reply')), 'newest room must remain in buildStoryRefs');

            // 다중 채팅방 25개에서도 총 토큰 예산 준수 + 최신 방 본문 보존
            const manyRooms = Array.from({ length: 25 }, (_, i) => ({
                ...v12.storyRoom('A', 'p1', 'very_long_room_identifier_number_' + i, [
                    { line: `User: Body content for room ${i} hello world`, user: true, source: [0, new Date(baseNow - (i + 1) * H).toISOString()] },
                    { line: `Alex: Reply content for room ${i} preserved`, user: false, source: [1, new Date(baseNow - (i + 1) * H).toISOString()] },
                ]),
                name: 'VeryLongCharacterName_' + 'X'.repeat(30) + '_' + i,
            }));
            const manyTok = await v12.planStoryByTokens(manyRooms, {}, () => 0.5, { mode: 'latest', maxTokens: 1500 });
            assert(manyTok.totalTokens <= 1500);
            assert.match(manyTok.text, /Reply content for room 0 preserved/);

            // draft() 통합: 0회차 최신 본편(<inspiration> 제외) → 실패/좋아요만은 카운트 미증가 → 자유글(배경 기억, 카운트 미증가) → 2회차 과거 본편 → 마스터 모드 UI
            const savedChat = v12.api.chat;
            const savedMeta = v12.api.chatMetadata;
            const savedSendDyn = v12.api.ConnectionManagerRequestService.sendRequest;
            const savedRandDyn = Math.random;
            const savedMaster = v12.settings().masterMode;
            const savedLangDyn = v12.settings().lang;
            const savedTranslateDyn = v12.settings().translate;
            const accA = v12.get().accounts.A;
            const savedSig = accA.storyGenSig;
            const savedCnt = accA.storyGenCount;
            const savedStoryUse = accA.storyUse;
            const postsBefore = v12.get().posts.length;
            try {
                delete accA.storyGenSig;
                delete accA.storyGenCount;
                delete accA.storyUse;
                v12.settings().translate = false;
                v12.settings().lang = 'English';
                v12.api.characterId = 0;
                v12.api.chatId = 'room_a_p1';
                v12.api.chatMetadata = { persona: 'p1' };
                v12.api.chat = [
                    { is_user: true, name: 'Elizabeth Park', force_avatar: '/thumbnail?type=persona&file=p1', send_date: new Date(Date.now() - 10 * H).toISOString(), mes: 'Past scene alpha about tennis racket.' },
                    { is_user: false, name: 'Alex Miller', send_date: new Date(Date.now() - 9 * H).toISOString(), mes: 'Past reply alpha kept my old racket.' },
                    { is_user: true, name: 'Elizabeth Park', force_avatar: '/thumbnail?type=persona&file=p1', send_date: new Date(Date.now() - 2 * H).toISOString(), mes: 'Are you nervous about two o clock? ' + 'z'.repeat(1600) },
                    { is_user: false, name: 'Alex Miller', send_date: new Date(Date.now() - 1 * H).toISOString(), mes: 'I am not nervous. ' + 'w'.repeat(1600) },
                ];
                v12.clearStoryCaches();

                const dynCalls = [];
                let dynReply = '**Alex Miller** @alexm · 10:00\nCoffee is too hot again.';
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                    dynCalls.push(messages);
                    return { content: dynReply };
                };

                // 0회차 수동: 확정 최신 본편, masterMode OFF → preview 미저장, 메타데이터만 유지
                v12.settings().masterMode = false;
                Math.random = () => 0.99;
                const post0 = await v12.draft('A', true);
                assert.equal(post0.genInfo.mode, 'story_latest');
                assert.equal(post0.genInfo.storyPolicy, 'fresh');
                assert.equal(post0.genInfo.trigger, 'manual');
                assert.equal(post0.genInfo.storyCount, 0);
                assert.equal(post0.genInfo.baseProb, 100);
                assert.equal(post0.genInfo.manualBonus, 0);
                assert.equal(post0.genInfo.storyProb, 100);
                assert(dynCalls.at(-1)[1].content.includes(v12.SW_STORY_LATEST_RULE));
                assert(!dynCalls.at(-1)[1].content.includes(v12.SW_STORY_SECOND_RULE));
                assert(!dynCalls.at(-1)[1].content.includes('<inspiration>'));
                assert.equal(accA.storyGenCount, 1);
                assert(post0.genInfo.refs.some(r => r.kind === 'latest' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(r.date)));
                assert(post0.genInfo.refs.every(r => !('preview' in r)));

                // 좋아요만 한 경우: 카운트 증가 안 됨
                dynReply = '[Like: #999 @nobody]';
                await v12.draft('A', true);
                assert.equal(accA.storyGenCount, 1);

                // 1회차 자동: 2번째 글도 확정 최신 본편 (난수 무관)
                dynReply = '**Alex Miller** @alexm · 11:00\nSecond fresh post.';
                Math.random = () => 0.98;
                const post1 = await v12.draft('A', false);
                assert.equal(post1.genInfo.mode, 'story_latest');
                assert.equal(post1.genInfo.storyPolicy, 'fresh');
                assert.equal(post1.genInfo.trigger, 'auto');
                assert.equal(post1.genInfo.storyCount, 1);
                assert.equal(post1.genInfo.storyProb, 100);
                assert(dynCalls.at(-1)[1].content.includes(v12.SW_STORY_SECOND_RULE));
                assert(!dynCalls.at(-1)[1].content.includes(v12.SW_STORY_LATEST_RULE));
                assert(!dynCalls.at(-1)[1].content.includes('unrelated in your everyday life'));
                assert(!dynCalls.at(-1)[1].content.includes('<inspiration>'));
                assert.equal(accA.storyGenCount, 2);

                // 2회차(3번째 글) 자동 + masterMode ON → AI 자유 판단 (본편 참고), SW_STORY_FREE_RULE, preview 저장
                v12.settings().masterMode = true;
                Math.random = () => 0.97;
                const postFree = await v12.draft('A', false);
                assert.equal(postFree.genInfo.mode, 'story_free');
                assert.equal(postFree.genInfo.storyPolicy, 'free');
                assert(dynCalls.at(-1)[1].content.includes(v12.SW_STORY_FREE_RULE));
                assert.equal(accA.storyGenCount, 3);
                assert(postFree.genInfo.refs.some(r => typeof r.preview === 'string' && r.preview.length > 0));

                // 3회차 이상도 AI 자유 판단 유지
                Math.random = () => 0.1;
                const postFreeAgain = await v12.draft('A', false);
                assert.equal(postFreeAgain.genInfo.storyPolicy, 'free');
                assert(dynCalls.at(-1)[1].content.includes(v12.SW_STORY_FREE_RULE));

                // 마스터 모드 UI: 꺼짐 시 숨김, 켜짐 시 post-more에 노출, gen-info 시트에 정보 표시
                v12.settings().masterMode = false;
                v12.setView({ sheet: { t: 'post-more', id: post0.id } });
                assert.doesNotMatch(v12.sheetHtml(), /글 생성 정보/);
                v12.settings().masterMode = true;
                v12.setView({ sheet: { t: 'post-more', id: post0.id } });
                assert.match(v12.sheetHtml(), /글 생성 정보/);
                assert.equal(post0.genInfo.refsTotal, 4);
                assert.equal(post0.genInfo.refsRange, '#1~4');
                assert(post0.genInfo.timing && Number.isFinite(post0.genInfo.timing.totalMs));
                v12.setView({ sheet: { t: 'gen-info', id: post0.id } });
                const infoHtml = v12.sheetHtml();
                assert.match(infoHtml, /최신 본편 기반/);
                assert.match(infoHtml, /수동 게시/);
                assert.match(infoHtml, /본편 선택 방식/);
                assert.match(infoHtml, /본편 갱신 직후 확정 \(1~2회차\)/);
                v12.setView({ sheet: { t: 'gen-info', id: postFree.id } });
                const freeInfoHtml = v12.sheetHtml();
                assert.match(freeInfoHtml, /자유 판단 \(본편 참고\)/);
                assert.match(freeInfoHtml, /AI 자유 판단 \(3회차 이후\)/);
                v12.setView({ sheet: { t: 'gen-info', id: post0.id } });
                assert.match(infoHtml, /본편 참고 분량/);
                assert.match(infoHtml, /참고 메시지/);
                assert.match(infoHtml, /4개/);
                assert.match(infoHtml, /최신 연속 구간/);
                assert.doesNotMatch(infoHtml, /과거 대화/);
                assert.match(infoHtml, /#1~4/);
                assert.match(infoHtml, /참고한 본편 \(총 4개\)/);
                assert.match(infoHtml, /생성 소요 시간/);
                assert.match(infoHtml, /원글 생성/);
                assert.match(infoHtml, /전체 소요/);
                post0.genInfo.refsTotal = 20;
                const infoHtmlPartial = v12.sheetHtml();
                assert.match(infoHtmlPartial, /참고한 본편 \(총 20개 중 4개 표시\)/);
                // 구버전 게시글 호환: storyTokens / refsTotal / timing 없이 기존 필드만 있어도 정상 표시
                const savedTotal = post0.genInfo.refsTotal;
                const savedTiming = post0.genInfo.timing;
                const savedTok = post0.genInfo.storyTokens;
                const savedTokBudget = post0.genInfo.storyTokenBudget;
                delete post0.genInfo.storyTokens;
                delete post0.genInfo.storyTokenBudget;
                delete post0.genInfo.refsTotal;
                delete post0.genInfo.timing;
                const infoHtmlLegacy = v12.sheetHtml();
                assert.match(infoHtmlLegacy, /본편 전달량/);
                assert.match(infoHtmlLegacy, /본편 참고 범위/);
                assert.match(infoHtmlLegacy, /참고 기록 4개/);
                assert.doesNotMatch(infoHtmlLegacy, /생성 소요 시간/);
                post0.genInfo.storyTokens = savedTok;
                post0.genInfo.storyTokenBudget = savedTokBudget;
                post0.genInfo.refsTotal = savedTotal;
                post0.genInfo.timing = savedTiming;
                post0.genInfo.refsTotal = 4;

                // 글 삭제 시 같은 본편(storySig)의 storyGenCount 복원, 다른 본편 글 무시, 0 하한선 유지
                {
                    assert(postFreeAgain.genInfo.storySig && postFreeAgain.genInfo.storySig === accA.storyGenSig);
                    const beforeDelCnt = accA.storyGenCount;
                    const oldSigPost = { id: 'old_sig_post', by: 'A', at: baseNow, text: 'old', genInfo: { storySig: 'different_sig', storyPolicy: 'fresh', storyTokens: 100 } };
                    v12.get().posts.push(oldSigPost);
                    v12.removePost(oldSigPost.id);
                    assert.equal(accA.storyGenCount, beforeDelCnt, 'deleting post from older storySig must not decrement count');
                    v12.removePost(postFreeAgain.id);
                    assert.equal(accA.storyGenCount, Math.max(0, beforeDelCnt - 1), 'deleting same-storySig post must decrement count');
                    const savedCntForZero = accA.storyGenCount;
                    accA.storyGenCount = 0;
                    const zeroGuardPost = { id: 'zero_guard_post', by: 'A', at: baseNow, text: 'z', genInfo: { storySig: accA.storyGenSig, storyPolicy: 'fresh', storyTokens: 100 } };
                    v12.get().posts.push(zeroGuardPost);
                    v12.removePost(zeroGuardPost.id);
                    assert.equal(accA.storyGenCount, 0, 'storyGenCount must never drop below 0');
                    accA.storyGenCount = savedCntForZero;
                }

                // ── 토큰 기반 본편 참고 시스템 검증 ──
                {
                    // (T1) 전역/개별/페르소나 설정 및 구버전 OFF(memoryMsgs:0 / storyMsgs:0) 호환
                    assert.equal(v12.getStoryTokenLimit({}, {}), v12.STORY_TOKENS_DEFAULT);
                    assert.equal(v12.getStoryTokenLimit({ storyRef: false, storyTokens: 8000 }, { storyTokens: 4000 }), 0);
                    assert.equal(v12.getStoryTokenLimit({ storyTokens: 0 }, { storyTokens: 4000 }), 0);
                    assert.equal(v12.getStoryTokenLimit({ storyTokens: 6000 }, { storyTokens: 4000 }), 6000);
                    assert.equal(v12.getStoryTokenLimit({ storyMsgs: 0 }, { storyTokens: 4000 }), 0);
                    assert.equal(v12.getStoryTokenLimit({}, { memoryMsgs: 0 }), 0);
                    assert.equal(v12.getStoryTokenLimit({}, { storyTokens: 8000, memoryMsgs: 0 }), 8000);
                    assert.equal(v12.getStoryTokenLimit({ storyTokens: null }, { storyTokens: 2000 }), 2000);

                    // (T2) 모의 토크나이저: 4자=1토큰 + 호출 횟수 카운트
                    const origTokFn = v12.api.getTokenCountAsync;
                    const origPU = v12.api.powerUserSettings;
                    let tokCalls = 0;
                    v12.api.powerUserSettings = { ...(origPU || {}), tokenizer: 1 };
                    v12.api.getTokenCountAsync = async (str) => {
                        tokCalls++;
                        return Math.max(1, Math.ceil(String(str).length / 4));
                    };
                    v12.clearStoryCaches();

                    try {
                        // (T2-a) 전체 본편이 예산 이내면 전부 전달
                        const smallRoom = v12.storyRoom('A', 'p1', 'small', Array.from({ length: 6 }, (_, i) => ({
                            line: `${i % 2 ? 'Alex' : 'Liz'}: M${i} hello world`,
                            user: i % 2 === 0,
                            source: [i + 1, new Date(baseNow - (6 - i) * 60_000).toISOString()],
                        })));
                        const pAll = await v12.planStoryByTokens([smallRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        assert.equal(pAll.selected.size, 6);
                        assert.equal(pAll.estimated, false);
                        assert.equal(pAll.excerptedCount, 0);
                        assert(pAll.totalTokens <= 4000);
                        const callsAfterFirst = tokCalls;
                        // 동일 메시지 재계산 시 캐시 재사용 (API 중복 호출 0)
                        await v12.planStoryByTokens([smallRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        assert.equal(tokCalls, callsAfterFirst);
                        // 토크나이저 변경 시 캐시 무효화 후 재계산
                        v12.api.powerUserSettings = { ...(origPU || {}), tokenizer: 2 };
                        await v12.planStoryByTokens([smallRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        assert(tokCalls > callsAfterFirst);

                        // (T2-b) mode: 'latest'는 최신부터 연속 확보, 중간 건너뛰기 없음
                        const longSeqRoom = v12.storyRoom('A', 'p1', 'longseq', Array.from({ length: 12 }, (_, i) => ({
                            line: `${i % 2 ? 'Alex' : 'Liz'}: MSG_${i} ` + 'a'.repeat(380),
                            user: i % 2 === 0,
                            source: [i + 1, new Date(baseNow - (12 - i) * 60_000).toISOString()],
                        })));
                        const pLat = await v12.planStoryByTokens([longSeqRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 500 });
                        const latIdx = longSeqRoom.rows.filter(r => pLat.selected.has(r)).map(r => r.source[0]);
                        assert(pLat.totalTokens <= 500);
                        assert.equal(latIdx.at(-1), 12);
                        for (let k = 1; k < latIdx.length; k++) assert.equal(latIdx[k], latIdx[k - 1] + 1);

                        // (T2-b2) 경계 발췌 채우기: 남은 예산이 250토큰 이상이면 직전 메시지를 통째로 버리지 않고 원문 발췌로 포함
                        const boundaryRoom = v12.storyRoom('A', 'p1', 'boundary', Array.from({ length: 4 }, (_, i) => ({
                            line: `Alex: B_${i} ` + 'word '.repeat(275) + `END_${i}`,
                            user: false,
                            source: [i + 1, new Date(baseNow - (4 - i) * 60_000).toISOString()],
                        })));
                        const pBound = await v12.planStoryByTokens([boundaryRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 1000 });
                        const boundIdx = boundaryRoom.rows.filter(r => pBound.selected.has(r)).map(r => r.source[0]);
                        assert(pBound.totalTokens <= 1000);
                        assert(pBound.excerptedCount >= 1, 'boundary message should be excerpted to use remaining budget');
                        assert(boundIdx.length >= 3, `expected >= 3 messages including excerpted boundary, got ${boundIdx}`);
                        assert.equal(boundIdx.at(-1), 4);
                        for (let k = 1; k < boundIdx.length; k++) assert.equal(boundIdx[k], boundIdx[k - 1] + 1);
                        // [Latest] 아래에는 마지막 2개 메시지만 들어가고, 그 앞의 연속 메시지는 [Recent context] 아래에 표시된다.
                        const [beforeLatest, afterLatest] = pBound.text.split('[Latest]\n');
                        assert(beforeLatest && afterLatest, 'expected both [Recent context] and [Latest] sections');
                        assert(beforeLatest.includes('[Recent context]'));
                        const latestLines = afterLatest.trim().split('\n').filter(Boolean);
                        assert.equal(latestLines.length, 2, `expected exactly 2 pinned messages under [Latest], got ${latestLines.length}`);
                        assert(afterLatest.includes('B_2') && afterLatest.includes('B_3'));

                        // (T2-c) mode: 'free'는 최신 75% + 과거 단일 연속 구간 최대 25%, storyUse 최소값 우선
                        const countsFree = {};
                        // 앞부분 쌍(0,1)을 이미 많이 쓴 것으로 표시 -> 덜 참고한 뒤쪽 과거 쌍 선택 기대
                        countsFree[longSeqRoom.rows[0].id] = 9;
                        countsFree[longSeqRoom.rows[1].id] = 9;
                        const pFreeTok = await v12.planStoryByTokens([longSeqRoom], countsFree, () => 0.5, { mode: 'free', maxTokens: 1000 });
                        assert(pFreeTok.totalTokens <= 1000);
                        const earlierIds = longSeqRoom.rows.filter(r => pFreeTok.selected.has(r) && !pFreeTok.current.has(r)).map(r => r.source[0]);
                        const latestIds = longSeqRoom.rows.filter(r => pFreeTok.selected.has(r) && pFreeTok.current.has(r)).map(r => r.source[0]);
                        assert(latestIds.length >= 2 && latestIds.at(-1) === 12);
                        for (let k = 1; k < latestIds.length; k++) assert.equal(latestIds[k], latestIds[k - 1] + 1);
                        if (earlierIds.length) {
                            assert(!earlierIds.includes(1));
                            for (let k = 1; k < earlierIds.length; k++) assert.equal(earlierIds[k], earlierIds[k - 1] + 1);
                        }

                        // (T2-d) 단일 최신 메시지 초과 시 앞 20% / 뒤 80% 원문 발췌 + 화자 보존 + excerptedCount === 1
                        const hugeMsg = 'Alex: HEAD_MARK ' + 'First paragraph sentence. '.repeat(40) + 'MIDDLE_SKIP_ZONE '.repeat(120) + 'Final action happens now. '.repeat(40) + ' TAIL_MARK';
                        const hugeRoom = v12.storyRoom('A', 'p1', 'huge', [{
                            line: hugeMsg,
                            user: false,
                            source: [1, new Date(baseNow).toISOString()],
                        }]);
                        const pEx = await v12.planStoryByTokens([hugeRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 300 });
                        assert.equal(pEx.excerptedCount, 1);
                        assert(pEx.totalTokens <= 300);
                        assert(pEx.text.includes('Alex: HEAD_MARK'));
                        assert(pEx.text.includes('TAIL_MARK'));
                        assert(/…|\.\.\./.test(pEx.text));

                        // (T2-e) 다중 채팅방: 총 예산 준수 + 각 방 최신 확보 + 방 구분 유지
                        const multiR1 = v12.storyRoom('A', 'p1', 'roomA', Array.from({ length: 4 }, (_, i) => ({
                            line: `Alex: ROOM_A_${i} ` + 'x'.repeat(280), user: i % 2 === 0,
                            source: [i + 1, new Date(baseNow - (4 - i) * 60_000).toISOString()],
                        })));
                        const multiR2 = v12.storyRoom('A', 'p1', 'roomB', Array.from({ length: 4 }, (_, i) => ({
                            line: `Alex: ROOM_B_${i} ` + 'y'.repeat(280), user: i % 2 === 0,
                            source: [i + 1, new Date(baseNow - (10 - i) * 60_000).toISOString()],
                        })));
                        const pMulti = await v12.planStoryByTokens([multiR1, multiR2], {}, () => 0.5, { mode: 'latest', maxTokens: 500 });
                        assert(pMulti.totalTokens <= 500);
                        assert(pMulti.text.includes('[Chat: roomA]') && pMulti.text.includes('[Chat: roomB]'));
                        assert(pMulti.text.includes('ROOM_A_3') && pMulti.text.includes('ROOM_B_3'));

                        // (T2-f) getTokenCountAsync 오류 시 보수적 추정으로 대체 + estimated: true + 마스터 모드 (추정) 표시
                        v12.clearStoryCaches();
                        v12.api.getTokenCountAsync = async () => { throw Error('tokenizer offline'); };
                        const pFallback = await v12.planStoryByTokens([smallRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        assert.equal(pFallback.estimated, true);
                        assert(pFallback.totalTokens > 0);
                        const savedEst = post0.genInfo.storyTokensEstimated;
                        post0.genInfo.storyTokensEstimated = true;
                        v12.setView({ sheet: { t: 'gen-info', id: post0.id } });
                        assert.match(v12.sheetHtml(), /\(추정\)/);
                        post0.genInfo.storyTokensEstimated = savedEst;

                        // (T2-g) 필수 ①: mode:'free'에서 최신 장문(1,700토큰) + 과거 구간이 있어도 최종 <story> 블록이 2,000토큰 이하
                        v12.clearStoryCaches();
                        v12.api.getTokenCountAsync = async (str) => Math.max(1, Math.ceil(String(str).length / 4));
                        const overflowRoom = v12.storyRoom('A', 'p1', 'overflow2000', [
                            { line: 'June: Past scene ' + 'p'.repeat(1600), user: true, source: [1, new Date(baseNow - 90_000).toISOString()] },
                            { line: 'Rhodes: Past reply ' + 'q'.repeat(1600), user: false, source: [2, new Date(baseNow - 80_000).toISOString()] },
                            { line: 'June: Latest long ' + 'x'.repeat(6800), user: true, source: [3, new Date(baseNow - 10_000).toISOString()] },
                        ]);
                        const pOverflow = await v12.planStoryByTokens([overflowRoom], {}, () => 0.5, { mode: 'free', maxTokens: 2000 });
                        const realFinalTok = Math.ceil((`${v12.STORY_BLOCK_PREFIX}\n${pOverflow.text}`).length / 4);
                        assert(pOverflow.totalTokens <= 2000, `plan totalTokens exceeded 2000: ${pOverflow.totalTokens}`);
                        assert(realFinalTok <= 2000, `final rendered block exceeded 2000: ${realFinalTok}`);

                        // (T2-h) 필수 ③: 비어 있지 않은 문자열에 0 토큰 반환 시 추정 전환 + 미캐시 + 한도 준수
                        v12.clearStoryCaches();
                        let zeroCalls = 0;
                        v12.api.getTokenCountAsync = async () => { zeroCalls++; return 0; };
                        const pZero = await v12.planStoryByTokens([overflowRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 1000 });
                        assert.equal(pZero.estimated, true);
                        assert(pZero.totalTokens > 0 && pZero.totalTokens <= 1000);
                        // 0은 캐시되지 않아야 함
                        const prevZeroCalls = zeroCalls;
                        v12.api.getTokenCountAsync = async (str) => Math.max(1, Math.ceil(String(str).length / 4));
                        const pAfterZero = await v12.planStoryByTokens([overflowRoom], {}, () => 0.5, { mode: 'latest', maxTokens: 1000 });
                        assert.equal(pAfterZero.estimated, false);
                        assert.equal(zeroCalls, prevZeroCalls);

                        // (T2-i) 중요 ④: 100개 메시지, 4,000토큰 한도에서 getTokenCountAsync 호출 횟수 <= 10회 + AbortSignal 취소
                        v12.clearStoryCaches();
                        let calls100 = 0;
                        v12.api.getTokenCountAsync = async (str) => {
                            calls100++;
                            return Math.max(1, Math.ceil(String(str).length / 4));
                        };
                        const room100 = v12.storyRoom('A', 'p1', 'r100', Array.from({ length: 100 }, (_, i) => ({
                            line: `${i % 2 ? 'Alex' : 'Liz'}: M_${i} ` + 'word '.repeat(60),
                            user: i % 2 === 0,
                            source: [i + 1, new Date(baseNow - (100 - i) * 60_000).toISOString()],
                        })));
                        const p100 = await v12.planStoryByTokens([room100], {}, () => 0.5, { mode: 'free', maxTokens: 4000 });
                        assert(p100.totalTokens <= 4000);
                        assert(calls100 <= 10, `expected <= 10 tokenizer calls for 100 msgs, got ${calls100}`);
                        const ab = new AbortController();
                        ab.abort();
                        await assert.rejects(() => v12.planStoryByTokens([room100], {}, () => 0.5, { mode: 'latest', maxTokens: 4000, signal: ab.signal }), /AbortError|취소/);

                        // (T2-j) 최종 상한 엄격 보장: 2자당 1토큰·2.5자당 1토큰 모의 토크나이저에서도 <= maxTokens 및 호출 <= 10회
                        for (const [cpl, limit] of [[2, 1000], [2, 2000], [2.5, 1000]]) {
                            v12.clearStoryCaches();
                            let strictCalls = 0;
                            const mockStrictCount = (str) => Math.max(1, Math.ceil(String(str).length / cpl));
                            v12.api.getTokenCountAsync = async (str) => { strictCalls++; return mockStrictCount(str); };
                            const chObj = { name: 'Alex' };
                            const formatBlock = (txt) => v12.buildStoryPromptBlock(txt, { isPersona: false, ch: chObj, userName: 'Liz' });
                            const pStrict = await v12.planStoryByTokens([room100], {}, () => 0.5, { mode: 'free', maxTokens: limit, formatBlock });
                            const actualBlock = formatBlock(pStrict.text);
                            const actualTokens = actualBlock ? mockStrictCount(actualBlock) : 0;
                            assert(pStrict.totalTokens <= limit, `strict totalTokens ${pStrict.totalTokens} > ${limit} (cpl=${cpl})`);
                            assert(actualTokens <= limit, `strict actualTokens ${actualTokens} > ${limit} (cpl=${cpl})`);
                            assert.equal(pStrict.totalTokens, actualTokens, `totalTokens must match actual formatted block (cpl=${cpl})`);
                            assert(strictCalls <= 10, `expected <= 10 tokenizer calls for cpl=${cpl} limit=${limit}, got ${strictCalls}`);
                        }

                        // (T2-k) 아주 작은 토큰 한도(10): 빈 본편 반환 및 draft()에서 storyInfo.text로 폴백하지 않음 + 횟수 미증가 확인
                        v12.clearStoryCaches();
                        v12.api.getTokenCountAsync = async (str) => Math.max(1, Math.ceil(String(str).length / 4));
                        const pTiny = await v12.planStoryByTokens([room100], {}, () => 0.5, { mode: 'latest', maxTokens: 10 });
                        assert.equal(pTiny.text, '');
                        assert.equal(pTiny.totalTokens, 0);
                        assert.equal(pTiny.selected.size, 0);
                        const idxSrc = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
                        assert.match(idxSrc, /const story = plan != null \? plan\.text : storyInfo\.text;/);
                        assert.match(idxSrc, /if \(hasPostRooms && story && db\.accounts\[key\]\)/);

                        // (T2-l) buildStoryRefs(): 단일 방 최신 연속 10개(#1~10)에서 시간순 정렬(limit 8→#3~10, limit 4→#7~10) + 다중 방은 최신 방 우선
                        const room10 = v12.storyRoom('A', 'p1', 'r10', Array.from({ length: 10 }, (_, i) => ({
                            line: `Alex: Seq ${i + 1}`,
                            user: false,
                            source: [i + 1, new Date(baseNow - (10 - i) * 60_000).toISOString()],
                        })));
                        const p10 = await v12.planStoryByTokens([room10], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        const refs10 = v12.buildStoryRefs(p10, { includePreview: true, limit: 8 });
                        assert.deepEqual(refs10.map((r) => r.index), [3, 4, 5, 6, 7, 8, 9, 10]);
                        const refs10Short = v12.buildStoryRefs(p10, { includePreview: true, limit: 4 });
                        assert.deepEqual(refs10Short.map((r) => r.index), [7, 8, 9, 10]);
                        const oldR = v12.storyRoom('A', 'p1', 'r_old', Array.from({ length: 5 }, (_, i) => ({
                            line: `Alex: Old ${i + 1}`,
                            user: false,
                            source: [i + 1, new Date(baseNow - 86400_000 - (5 - i) * 60_000).toISOString()],
                        })));
                        const newR = v12.storyRoom('A', 'p1', 'r_new', Array.from({ length: 5 }, (_, i) => ({
                            line: `Alex: New ${i + 1}`,
                            user: false,
                            source: [i + 1, new Date(baseNow - (5 - i) * 60_000).toISOString()],
                        })));
                        const pMultiRefs = await v12.planStoryByTokens([oldR, newR], {}, () => 0.5, { mode: 'latest', maxTokens: 4000 });
                        const multiRefsTail = v12.buildStoryRefs(pMultiRefs, { includePreview: true, limit: 4 });
                        assert.deepEqual(multiRefsTail.map((r) => r.preview), ['New 2', 'New 3', 'New 4', 'New 5']);

                        // (T2-m) pairContext(): 작은 한국어 토큰 예산(80)에서도 상한 준수
                        const accA = v12.get().accounts.A;
                        const savedPairStoryTokens = accA.storyTokens;
                        const nk = v12.noteKey('A', 'persona:p1');
                        const savedPairNote = v12.pairNotes.get(nk);
                        try {
                            accA.storyTokens = 80;
                            const longKoNote = '아약스와 준은 어제 캠퍼스 축제에서 만나기로 약속했지만 아직도 둘 다 긴장한 상태라 서로 눈치를 보면서 조심스럽게 대화를 나누고 있으며, 아직 연인 사이라고 단정하기는 이르지만 분명히 서로에게 호감이 커지고 있는 미묘한 관계 변화가 진행 중이다. '.repeat(3);
                            v12.pairNotes.set(nk, { text: longKoNote, at: Date.now() });
                            const ctxSmall = await v12.pairContext('A', 'persona:p1');
                            assert(ctxSmall.length > 0 && v12.estimateStoryTokens(ctxSmall) <= 80, `pairContext exceeded 80 tokens: ${v12.estimateStoryTokens(ctxSmall)}`);
                        } finally {
                            if (savedPairStoryTokens === undefined) delete accA.storyTokens;
                            else accA.storyTokens = savedPairStoryTokens;
                            if (savedPairNote) v12.pairNotes.set(nk, savedPairNote);
                            else v12.pairNotes.delete(nk);
                        }

                        // (T2-n) getTokenCountAsync 응답 대기 중 AbortController.abort() 호출 시 즉시 AbortError로 중단
                        v12.clearStoryCaches();
                        v12.api.getTokenCountAsync = () => new Promise(() => {});
                        const midAb = new AbortController();
                        const midStart = Date.now();
                        setTimeout(() => midAb.abort(), 15);
                        await assert.rejects(
                            () => v12.planStoryByTokens([room100], {}, () => 0.5, { mode: 'latest', maxTokens: 1000, signal: midAb.signal }),
                            /AbortError|취소/,
                        );
                        assert(Date.now() - midStart < 1000, 'mid-wait abort should reject immediately');
                    } finally {
                        v12.api.getTokenCountAsync = origTokFn;
                        v12.api.powerUserSettings = origPU;
                        v12.clearStoryCaches();
                    }

                    // (T2-o) 본편 미사용(10토큰) 게시물: 삭제 시 storyGenCount 미차감 + <sw_state> 요청·저장 금지
                    {
                        const accAEmpty = v12.get().accounts.A;
                        const savedST = accAEmpty.storyTokens;
                        const savedGC = accAEmpty.storyGenCount;
                        const savedGS = accAEmpty.storyGenSig;
                        const savedSendEmpty = v12.api.ConnectionManagerRequestService.sendRequest;
                        const nkEmpty = v12.noteKey('A', 'persona:p1');
                        const savedNoteEmpty = v12.pairNotes.get(nkEmpty);
                        const savedPostsLen = v12.get().posts.length;
                        let emptySysPrompt = '', emptyUsrPrompt = '';
                        try {
                            v12.pairNotes.delete(nkEmpty);
                            accAEmpty.storyTokens = 10;
                            accAEmpty.storyGenCount = 5;
                            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                                if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                                if (messages[0].content.includes('Translate posts and replies')) return { content: '1. 빈 본편 글' };
                                emptySysPrompt = messages[0].content;
                                emptyUsrPrompt = messages[1].content;
                                return { content: '**Alex Miller** @alexm · 10:00\nStandalone empty story post.\n<sw_state>hallucinated relationship</sw_state>' };
                            };
                            const emptyPost = await v12.draft('A', true);
                            assert(emptyPost?.id, 'empty-story post should still be created');
                            assert.doesNotMatch(emptyUsrPrompt, /<story>/, 'must not send <story> block when budget yields empty');
                            assert.doesNotMatch(emptySysPrompt + '\n' + emptyUsrPrompt, /<sw_state>|Use the latest chat\./, 'must not request <sw_state> when no story was sent');
                            assert.equal(v12.pairNotes.has(nkEmpty), false, 'must not save hallucinated <sw_state> when no story was sent');
                            assert.equal(emptyPost.genInfo?.storyApplied, false);
                            assert.equal(emptyPost.genInfo?.storyPolicy, 'none');
                            assert.equal(emptyPost.genInfo?.storySig, '');
                            assert.equal(accAEmpty.storyGenCount, 5);
                            v12.removePost(emptyPost.id);
                            assert.equal(accAEmpty.storyGenCount, 5, 'deleting post without storyApplied must not decrement storyGenCount');
                        } finally {
                            if (savedST === undefined) delete accAEmpty.storyTokens;
                            else accAEmpty.storyTokens = savedST;
                            accAEmpty.storyGenCount = savedGC;
                            if (savedGS === undefined) delete accAEmpty.storyGenSig;
                            else accAEmpty.storyGenSig = savedGS;
                            if (savedNoteEmpty) v12.pairNotes.set(nkEmpty, savedNoteEmpty);
                            else v12.pairNotes.delete(nkEmpty);
                            v12.api.ConnectionManagerRequestService.sendRequest = savedSendEmpty;
                            v12.get().posts.length = Math.min(v12.get().posts.length, savedPostsLen);
                        }
                    }

                    // (T2-p) 발췌 후 최종 축소에서 탈락한 메시지는 excerptedCount에 포함되지 않음
                    {
                        const origTokP = v12.api.getTokenCountAsync;
                        try {
                            v12.clearStoryCaches();
                            v12.api.getTokenCountAsync = async (str) => Math.max(1, Math.ceil(String(str).length / 1));
                            const exRows = Array.from({ length: 12 }, (_, i) => ({
                                line: `Alex: Msg ${i + 1}. ` + 'Very long sentence here. '.repeat(25),
                                user: i % 2 === 0,
                                source: [i + 1, new Date(baseNow - (12 - i) * 60_000).toISOString()],
                            }));
                            const exRoom = v12.storyRoom('A', 'p1', 'r_ex_cnt', exRows);
                            const pExCnt = await v12.planStoryByTokens([exRoom], {}, () => 0.5, { mode: 'free', maxTokens: 500 });
                            assert(pExCnt.excerptedCount <= pExCnt.selected.size, `excerptedCount ${pExCnt.excerptedCount} > selected.size ${pExCnt.selected.size}`);
                        } finally {
                            v12.api.getTokenCountAsync = origTokP;
                            v12.clearStoryCaches();
                        }
                    }

                    // (T2-q) makeReplies() 비동기 대기 중 참여 계정이 사라져도 TypeError나 @undefined 없이 안전하게 생략
                    {
                        const savedAccB = v12.get().accounts.B;
                        const savedSendR = v12.api.ConnectionManagerRequestService.sendRequest;
                        const savedLoadWI = v12.api.loadWorldInfo;
                        const savedLoreFlag = v12.settings().lore;
                        const replyPrompts = [];
                        let droppedOnce = false;
                        try {
                            v12.settings().lore = true;
                            v12.api.loadWorldInfo = async () => {
                                if (!droppedOnce && v12.get().accounts.B) {
                                    droppedOnce = true;
                                    delete v12.get().accounts.B;
                                }
                                return { entries: {} };
                            };
                            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                                replyPrompts.push(messages[0].content + '\n' + messages[1].content);
                                return { content: '{"replies":[]}' };
                            };
                            const testPost = { id: 'p_vanish_test', by: 'A', text: 'Hello everyone', ko: '', at: Date.now() - 1000, likes: 0 };
                            v12.get().posts.push(testPost);
                            if (v12.get().accounts.B) {
                                v12.get().accounts.B.replyKnown = 100;
                                v12.get().accounts.B.replyStranger = 100;
                            }
                            await v12.makeReplies(testPost);
                            for (const pr of replyPrompts) {
                                assert.doesNotMatch(pr, /@undefined/, 'prompt must never contain @undefined');
                            }
                            const idxP = v12.get().posts.findIndex((p) => p.id === 'p_vanish_test');
                            if (idxP >= 0) v12.get().posts.splice(idxP, 1);
                        } finally {
                            if (savedAccB) v12.get().accounts.B = savedAccB;
                            else delete v12.get().accounts.B;
                            v12.api.ConnectionManagerRequestService.sendRequest = savedSendR;
                            v12.api.loadWorldInfo = savedLoadWI;
                            v12.settings().lore = savedLoreFlag;
                        }
                    }
                }

                // ── Switter 토큰 기반 범위·순환 검증 ──
                const seqRows = Array.from({ length: 9 }, (_, i) => ({
                    line: `${i % 2 === 0 ? 'June' : 'Rhodes'}: Msg #${544 + i} ` + 'S'.repeat(2500),
                    user: i % 2 === 0,
                    source: [544 + i, new Date(baseNow - (9 - i) * 60_000).toISOString()],
                }));
                const seqRoom = v12.storyRoom('A', 'p1', 'room_seq', seqRows);
                const nonContigSel = new Set([seqRoom.rows[0], seqRoom.rows[1], seqRoom.rows[7], seqRoom.rows[8]]);
                assert.equal(v12.buildStoryRanges({ selected: nonContigSel, rooms: [seqRoom] }), '#544~545, #551~552');

                // (4) 수동 생성은 원글 2~3개/좋아요/답글이 와도 원글 1개만 게시, 원글이 없으면 아무것도 게시 안 함, story_latest(0~1회차)에서 storyUse 미증가
                const beforeManualCnt = v12.get().posts.length;
                accA.storyGenCount = 0;
                const prevGenCount = accA.storyGenCount;
                const prevStoryUse = structuredClone(accA.storyUse || {});
                let replyCallsManual = 0;
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    if (messages[1].content.includes('<participants>')) { replyCallsManual++; return { content: '{"replies":[]}' }; }
                    dynCalls.push(messages);
                    return { content: '**Alex Miller** @alexm · 10:00\nFirst manual post.\n***\n**Alex Miller** @alexm · 10:01\nSecond duplicate post.\n***\n[Like: #1 @blairc]' };
                };
                Math.random = () => 0.1;
                const manualOne = await v12.draft('A', true);
                assert.equal(manualOne.text, 'First manual post.');
                assert.equal(v12.get().posts.length, beforeManualCnt + 1);
                assert.match(dynCalls.at(-1)[0].content, /Write exactly ONE original post/);
                assert.doesNotMatch(dynCalls.at(-1)[1].content, /Write exactly ONE original post/);
                assert.equal(accA.storyGenCount, prevGenCount + 1);
                assert.deepEqual(accA.storyUse || {}, prevStoryUse, 'story_latest must not inflate storyUse');

                // 원글 없는 응답(좋아요/답글만)은 수동 생성 시 게시하지 않음
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                    return { content: '[Like: #1 @blairc]\n***\n[Reply: #1 @blairc]\nNo post here' };
                };
                assert.equal(await v12.draft('A', true), null);
                assert.equal(v12.get().posts.length, beforeManualCnt + 1);

                // (5) 자동 생성은 복수 활동(원글 + 좋아요)이 그대로 유지됨
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                    return { content: '**Alex Miller** @alexm · 10:05\nAuto post.\n***\n[Like: #1 @blairc]' };
                };
                const autoMulti = await v12.draft('A', false);
                assert.equal(autoMulti.text, 'Auto post.');

                // (6) 우선순위 대기열: 실행 중인 p3 뒤에 대기하는 p3보다 p0(수동)가 먼저 실행되고, 취소된 대기 요청은 실행 안 됨
                const execOrder = [];
                let releaseFirst;
                const firstGate = new Promise((res) => { releaseFirst = res; });
                const origSendPrio = v12.api.ConnectionManagerRequestService.sendRequest;
                const origProfile = v12.settings().profile;
                const origTrProfile = v12.settings().translationProfile;
                v12.settings().profile = 'p_shared';
                v12.settings().translationProfile = 'p_tr_indep';
                const origGetSupported = v12.api.ConnectionManagerRequestService.getSupportedProfiles;
                v12.api.ConnectionManagerRequestService.getSupportedProfiles = () => [
                    { id: 'p_shared', name: 'Main' },
                    { id: 'p_tr_indep', name: 'Trans' },
                ];
                v12.api.ConnectionManagerRequestService.sendRequest = async (id, messages) => {
                    const tag = messages[1].content;
                    execOrder.push(id + ':' + tag);
                    if (tag.includes('FIRST_BG')) await firstGate;
                    return { content: 'OK:' + tag };
                };
                const ctrlAbort = new AbortController();
                const pFirst = v12.llm('sys', 'FIRST_BG', 100, 0.5, { priority: 3 });
                const pBgQueued = v12.llm('sys', 'BG_QUEUED', 100, 0.5, { priority: 3 });
                const pAborted = v12.llm('sys', 'ABORTED_QUEUED', 100, 0.5, { priority: 0, signal: ctrlAbort.signal });
                const pManual = v12.llm('sys', 'MANUAL_PRIO0', 100, 0.5, { priority: 0 });
                const pTrIndep = v12.llm('sys', 'TR_INDEP', 100, 0.5, { translation: true, priority: 1 });
                ctrlAbort.abort();
                // 실행 중인 앞 요청이 끝나기 전에 대기 중인 취소 요청이 즉시 reject 되어야 함
                await assert.rejects(() => pAborted, /AbortError|취소/);
                releaseFirst();
                await Promise.all([pFirst, pBgQueued, pManual, pTrIndep]);
                const idxManual = execOrder.indexOf('p_shared:MANUAL_PRIO0');
                const idxBgQueued = execOrder.indexOf('p_shared:BG_QUEUED');
                assert(idxManual > 0 && idxBgQueued > idxManual, `manual should run before queued bg: ${execOrder}`);
                assert(!execOrder.some(x => x.includes('ABORTED_QUEUED')), 'aborted queued request must not run');
                assert(execOrder.includes('p_tr_indep:TR_INDEP'), 'independent translation lane should execute');

                // (6-b) 기아 방지: 백그라운드(p3)가 대기 중일 때 연속 수동 요청 6개가 들어와도 끝까지 밀리지 않고 승격 실행됨
                const starveOrder = [];
                let releaseStarve;
                const starveGate = new Promise((res) => { releaseStarve = res; });
                v12.api.ConnectionManagerRequestService.sendRequest = async (_id, messages) => {
                    const tag = messages[1].content;
                    starveOrder.push(tag);
                    if (tag.includes('HOLD')) await starveGate;
                    return { content: 'OK:' + tag };
                };
                const psHold = v12.llm('sys', 'HOLD', 100, 0.5, { priority: 3 });
                const psBg = v12.llm('sys', 'STARVE_BG', 100, 0.5, { priority: 3 });
                const psManuals = Array.from({ length: 6 }, (_, i) => v12.llm('sys', 'M_' + i, 100, 0.5, { priority: 0 }));
                releaseStarve();
                await Promise.all([psHold, psBg, ...psManuals]);
                const bgPos = starveOrder.indexOf('STARVE_BG');
                assert(bgPos > 0 && bgPos < starveOrder.length - 1, `background request starved to last: ${starveOrder}`);

                // (6-c) 번역 실패 시에도 timing.trMs / trWaitMs 기록 유지
                const prevTrOn = v12.settings().translate;
                v12.settings().translate = true;
                v12.settings().translationProfile = 'p_tr_indep';
                v12.api.ConnectionManagerRequestService.sendRequest = async (id, messages) => {
                    if (id === 'p_tr_indep') throw Error('tr-boom');
                    if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                    return { content: '**Alex Miller** @alexm · 12:00\nEnglish line to fail translation.' };
                };
                const trFailPost = await v12.draft('A', true);
                assert(trFailPost?.genInfo?.timing?.translated === true);
                assert(Number.isFinite(trFailPost.genInfo.timing.trMs) && trFailPost.genInfo.timing.trMs >= 0);
                assert(Number.isFinite(trFailPost.genInfo.timing.trWaitMs) && trFailPost.genInfo.timing.trWaitMs >= 0);
                v12.settings().translate = prevTrOn;

                // (6-d) 원격 OFF 수신 시 db 반영 전이라도 대기 중인 백그라운드 요청 즉시 정리
                {
                    let releaseRemoteOff, markHoldStarted;
                    const holdStarted = new Promise((res) => { markHoldStarted = res; });
                    const remoteOffGate = new Promise((res) => { releaseRemoteOff = res; });
                    const remoteOffSeen = [];
                    v12.api.ConnectionManagerRequestService.sendRequest = async (_id, messages) => {
                        const tag = messages[1].content;
                        remoteOffSeen.push(tag);
                        if (tag.includes('ROFF_HOLD')) { markHoldStarted(); await remoteOffGate; }
                        return { content: 'OK:' + tag };
                    };
                    const rHold = v12.llm('sys', 'ROFF_HOLD', 100, 0.5, { priority: 3 });
                    await holdStarted;
                    const rQueued = v12.llm('sys', 'ROFF_QUEUED', 100, 0.5, { priority: 3 });
                    const beforeOff = structuredClone(v12.get());
                    v12.applyServer({ ...structuredClone(beforeOff), offAt: Date.now(), enabled: false });
                    await assert.rejects(() => rQueued, /꺼져/);
                    releaseRemoteOff();
                    await assert.rejects(() => rHold, /꺼져/);
                    assert(remoteOffSeen.includes('ROFF_HOLD') && !remoteOffSeen.includes('ROFF_QUEUED'), 'queued request must not run after remote OFF');
                    v12.applyServer({ ...beforeOff, offAt: 0, enabled: true });
                }

                v12.api.ConnectionManagerRequestService.sendRequest = origSendPrio;
                v12.api.ConnectionManagerRequestService.getSupportedProfiles = origGetSupported;
                v12.settings().profile = origProfile;
                v12.settings().translationProfile = origTrProfile;
                void replyCallsManual;
                v12.setView({ sheet: null });
                assert.equal(v12.MASTER_PASSWORD, '1234567890');
                assert.doesNotMatch(v12.settingsPage(), /요\.|예요|이에요|돼요/);
                console.log('PASS: dynamic story probability matrix, background memory, latest/past branching, genInfo and master mode');

                // (7) 번역 프롬프트·따옴표 보존 및 멘션(@캐릭터명) 표시·자동완성 변환 테스트
                {
                    assert.match(v12.DEFAULT_TR_PROMPT, /casual 반말 internet Korean/);
                    assert.match(v12.DEFAULT_TR_PROMPT, /Preserve quoted speech and its quotation marks/);
                    assert.match(v12.DEFAULT_TR_PROMPT, /Do not wrap the translation in extra quotes/);
                    assert.match(v12.DEFAULT_TR_PROMPT, /Avoid overly meme-like phrasing/);
                    assert.doesNotMatch(v12.DEFAULT_TR_PROMPT, /~함\/~임/);

                    const trTodo = [
                        { text: '"so annoying" yeah but you are still here', ko: '' },
                        { text: '"maybe" she said', ko: '' },
                        { text: '“really annoying” yet still here', ko: '' },
                    ];
                    v12.readTr([
                        '1. "아 짜증나" 응 근데 넌 아직 여기 있네',
                        '2. "아마도"라고 했음',
                        '3. “진짜 짜증나” 그래놓고 아직 여기 있네',
                    ].join('\n'), trTodo);
                    assert.equal(trTodo[0].ko, '"아 짜증나" 응 근데 넌 아직 여기 있네');
                    assert.equal(trTodo[1].ko, '"아마도"라고 했음');
                    assert.equal(trTodo[2].ko, '“진짜 짜증나” 그래놓고 아직 여기 있네');

                    const accs = v12.get().accounts;
                    const savedSirius = accs['Sirius Black.png'];
                    const savedJune1 = accs['J1.png'];
                    const savedJune2 = accs['J2.png'];
                    const savedBass = accs['Bass.png'];
                    accs['Sirius Black.png'] = { name: 'Sirius Black', handle: 'black_sheep', followedAt: 1, auto: false };
                    accs['J1.png'] = { name: 'June', handle: 'june_one', followedAt: 1, auto: false };
                    accs['J2.png'] = { name: 'June', handle: 'june_two', followedAt: 1, auto: false };
                    accs['Bass.png'] = { name: 'Claude', handle: 'bass_heavy', followedAt: 1, auto: false };
                    try {
                        const rendered = v12.renderTextWithMentions('Hey @bass_heavy and @black_sheep. Mail me@example.com or @unknown_user', { glue: true });
                        assert(rendered.includes('<span class="sw-mention" data-profile="Bass.png" title="@bass_heavy">@Claude</span>'), rendered);
                        assert(rendered.includes('<span class="sw-mention" data-profile="Sirius Black.png" title="@black_sheep">@Sirius Black</span>'), rendered);
                        assert(rendered.includes('me@example.com'), rendered);
                        assert(rendered.includes('@unknown_user'), rendered);
                        assert(!rendered.includes('data-profile="unknown_user"'), rendered);

                        const postSample = { id: 'm_test', by: 'Bass.png', text: '@black_sheep look at this', ko: '@black_sheep 이거 봐', at: Date.now(), likes: 0 };
                        const html = v12.postRow(postSample);
                        assert(html.includes('@bass_heavy'), 'header should keep @handle');
                        assert(html.includes('data-profile="Sirius Black.png" title="@black_sheep">@Sirius Black</span>'), 'body should display @Name mention');
                        assert(v12.translationRow(postSample, { showKo: true }).includes('>@Sirius Black</span>'), 'translation should display @Name mention');

                        const foundByName = v12.searchMentionAccounts('cla', '');
                        const foundByHandle = v12.searchMentionAccounts('bass', '');
                        assert(foundByName.some(x => x.handle === 'bass_heavy'));
                        assert(foundByHandle.some(x => x.handle === 'bass_heavy'));

                        const resolved = v12.resolveOutgoingMentions(
                            '@June and @June and @Sirius Black and @Claude',
                            [
                                { token: '@June', handle: 'june_two', key: 'J2.png' },
                                { token: '@June', handle: 'june_one', key: 'J1.png' },
                            ],
                        );
                        assert.equal(resolved, '@june_two and @june_one and @black_sheep and @bass_heavy');
                    } finally {
                        if (savedSirius === undefined) delete accs['Sirius Black.png']; else accs['Sirius Black.png'] = savedSirius;
                        if (savedJune1 === undefined) delete accs['J1.png']; else accs['J1.png'] = savedJune1;
                        if (savedJune2 === undefined) delete accs['J2.png']; else accs['J2.png'] = savedJune2;
                        if (savedBass === undefined) delete accs['Bass.png']; else accs['Bass.png'] = savedBass;
                    }
                    console.log('PASS: translation quote preservation, prompt update, mention display and autocomplete resolution');
                }

                // (8) 자동 인간관계 판정 개선 회귀 테스트 (풀네임 오류·상호 이름 언급·동명이인·세계관·캐시·UI·성능)
                {
                    const savedChars8 = v12.api.characters;
                    const savedAccs8 = structuredClone(v12.get().accounts);
                    const savedRels8 = structuredClone(v12.get().rels || {});
                    const savedPower8 = v12.api.powerUserSettings;
                    const savedSend8 = v12.api.ConnectionManagerRequestService.sendRequest;
                    try {
                        v12.api.ConnectionManagerRequestService.sendRequest = async (_id, messages) => {
                            const sys = messages[0].content;
                            if (sys.includes('"handle"')) return { content: '{"handle":"dup_david","bio":"dup"}' };
                            if (sys.includes('"known"')) return { content: '{"known":30,"stranger":5,"perDay":1,"followers":100,"home":"London, UK","tz":"Europe/London","why":"test"}' };
                            return { content: '{"replies":[]}' };
                        };
                        v12.api.powerUserSettings = {
                            personas: { pShared: 'Shared User' },
                            persona_descriptions: { pShared: { description: 'User', connections: [{ type: 'character', id: 'AX' }, { type: 'character', id: 'DV' }], lorebook: '' } },
                        };
                        v12.api.characters = [
                            { avatar: 'AX', name: 'Ajax', description: 'David is his best friend and roommate.\nCaleb is on his rugby team.\nAndrew helps sometimes.\nVincent owns the garden.\nAnn came over.', data: { extensions: { world: 'UniWorld' } } },
                            { avatar: 'DV', name: 'David', description: 'Ajax has been his best friend since childhood.\nCaleb and Vincent are teammates.', data: { extensions: { world: 'UniWorld' } } },
                            { avatar: 'CB', name: 'Caleb', description: 'Friends with Andrew and Vincent.', data: { extensions: { world: 'UniWorld' } } },
                            { avatar: 'AL', name: 'Alex', description: 'Alex\nHeight: 180cm\nAge: 21\nWill probably arrive late. It may rain.' },
                            { avatar: 'AL2', name: 'Alex', description: 'Full Name: Alex Mercer\nHeight: 182cm' },
                            { avatar: 'AN', name: 'Anna', description: 'Anna likes tea.' },
                            { avatar: 'DVS', name: 'Davidson', description: 'Totally different surname.' },
                            { avatar: 'WL', name: 'Will', description: 'Quiet guy.' },
                            { avatar: 'MY', name: 'May', description: 'Painter.' },
                            { avatar: 'OS', name: 'Oscar', description: 'Saw Ajax once in town.' },
                            { avatar: 'SR', name: 'Soren', description: 'Soren only knows Miller from rumors.', data: { extensions: { world: 'UniWorld' } } },
                            { avatar: 'ML', name: 'Liam Miller', description: 'Baker.' },
                            { avatar: 'KR1', name: '김도윤', description: '박서연은 오랜 친구이자 동료다.' },
                            { avatar: 'KR2', name: '박서연', description: '김도윤과 같은 팀에서 일한다.' },
                            { avatar: 'ST1', name: 'StrangerA', description: 'Lives alone.', data: { extensions: { world: 'SharedOnly' } } },
                            { avatar: 'ST2', name: 'StrangerB', description: 'Also lives alone.', data: { extensions: { world: 'SharedOnly' } } },
                            { avatar: 'DV2', name: 'David Black', description: 'Ajax is someone he heard of.' },
                            { avatar: 'SH', name: 'ShallowChar', shallow: true, description: '' },
                            { avatar: 'RF', name: 'RefChar', description: 'ShallowChar is my roommate.' },
                        ];
                        v12.api.unshallowCharacter = async (idx) => {
                            v12.api.characters[idx].shallow = false;
                            v12.api.characters[idx].description = 'RefChar is my best friend.';
                        };
                        v12.get().accounts = {
                            AX: { name: 'Ajax', handle: 'king.ajax', replyKnown: 75, replyStranger: 5, auto: true },
                            DV: { name: 'David', handle: 'david99', replyKnown: 65, replyStranger: 5, auto: true },
                            CB: { name: 'Caleb', handle: 'caleb_r', replyKnown: 50, replyStranger: 5, auto: true },
                            AL: { name: 'Alex', handle: 'alex_1', auto: true },
                            AN: { name: 'Anna', handle: 'anna_t', auto: true },
                            DVS: { name: 'Davidson', handle: 'davidson_x', auto: true },
                            WL: { name: 'Will', handle: 'will_q', auto: true },
                            MY: { name: 'May', handle: 'may_p', auto: true },
                            OS: { name: 'Oscar', handle: 'oscar_o', auto: true },
                            SR: { name: 'Soren', handle: 'soren_s', auto: true },
                            ML: { name: 'Liam Miller', handle: 'liam_m', auto: true },
                            KR1: { name: '김도윤', handle: 'doyoon', auto: true },
                            KR2: { name: '박서연', handle: 'seoyeon', auto: true },
                            ST1: { name: 'StrangerA', handle: 'str_a', auto: true },
                            ST2: { name: 'StrangerB', handle: 'str_b', auto: true },
                            SH: { name: 'ShallowChar', handle: 'sh_c', auto: true },
                            RF: { name: 'RefChar', handle: 'rf_c', auto: true },
                        };
                        v12.get().rels = {};
                        v12.clearRelationCaches();

                        // 1) Alex\nHeight: 180cm 오추출 방지 및 명시적 Full Name 추출
                        assert.equal(v12.fullNameOf(v12.api.characters.find(c => c.avatar === 'AL')), '');
                        assert.equal(v12.fullNameOf(v12.api.characters.find(c => c.avatar === 'AL2')), 'Alex Mercer');

                        // 2) 상호 이름 언급 (Ajax ↔ David) 자동 지인 + relLine 근거 포함
                        assert.equal(v12.hasMutualNameReference('AX', 'DV'), true);
                        const axDv = v12.autoRelationInfo('AX', 'DV');
                        assert.equal(axDv.known, true);
                        assert.equal(axDv.reason, 'mutual_name');
                        assert.match(v12.relLine('AX', 'DV'), /David is his best friend and roommate/);
                        assert.match(v12.relsPage('AX'), /서로의 카드에서 확인/);

                        // 3) 한쪽 이름만 언급(Oscar → Ajax) / 성씨만 일치(Soren → Liam Miller) 오인 방지
                        assert.equal(v12.autoRelationInfo('OS', 'AX').known, false);
                        assert.equal(v12.autoRelationInfo('OS', 'AX').reason, 'name_only');
                        assert.equal(v12.autoRelationInfo('SR', 'ML').known, false);

                        // 4) David vs Davidson, Ann vs Anna, 일반 영단어(Will, May) 오인 방지
                        assert.equal(v12.nameEvidence('AX', 'DVS').matched, false);
                        assert.equal(v12.nameEvidence('AX', 'AN').matched, false);
                        assert.equal(v12.nameEvidence('AL', 'WL').matched, false);
                        assert.equal(v12.nameEvidence('AL', 'MY').matched, false);

                        // 5) 한국어 3글자 풀네임 일치 인식 (기존 CJK 풀네임 우선 규칙 보존)
                        assert.equal(v12.autoRelationInfo('KR1', 'KR2').known, true);
                        assert.equal(v12.autoRelationInfo('KR1', 'KR2').reason, 'full_name');

                        // 6) 공통 로어북만으로는 지인 판정 금지
                        assert.equal(v12.autoRelationInfo('ST1', 'ST2').known, false);

                        // 7) 같은 페르소나에 연결된 두 캐릭터를 무조건 연결하지 않음
                        assert.equal(v12.isLinkedPair('AX', 'DV'), false);
                        // AX→CB는 명시적 관계(rugby team) + 공통 로어북(UniWorld) 근거로 자동 인식
                        assert.equal(v12.autoRelationInfo('AX', 'CB').known, true);
                        assert.equal(v12.autoRelationInfo('AX', 'CB').reason, 'relationship');

                        // 8) replyChance에 자동 지인 vs 비지인 확률 적용
                        assert.equal(v12.replyChance('AX', 'DV'), 75);
                        assert.equal(v12.replyChance('AX', 'ST1'), 5);

                        // 9) 수동 관계(stranger/방향별/초기화) 우선순위
                        v12.setRelDir('AX', 'DV', 'stranger');
                        assert.equal(v12.knows('AX', 'DV'), false);
                        assert.equal(v12.relLine('AX', 'DV'), 'stranger');
                        assert.equal(v12.autoRelationInfo('DV', 'AX').reason, 'relationship'); // DV 자기 카드 근거만 사용 (역방향 stranger와 독립)
                        v12.resetRels('AX');
                        assert.equal(v12.knows('AX', 'DV'), true);
                        assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'mutual_name');

                        // 10) peopleBlock 우선순위: 본편에 등장하는 인물 우선
                        const pBlock = v12.peopleBlock('AX', 'David walked into the kitchen.');
                        assert(pBlock.includes('@david99 (David)'));
                        assert(pBlock.includes('David is his best friend and roommate.'));

                        // 11) 팔로우로 동명이인(David Black) 추가 시 자동 판정 보류 → 언팔로우 시 복원
                        await v12.follow('DV2');
                        assert.equal(v12.hasNameCollision('DV').first, true);
                        assert.equal(v12.autoRelationInfo('AX', 'DV').known, false);
                        assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'ambiguous');
                        assert.match(v12.relsPage('AX'), /동명이인 구분 필요/);
                        v12.unfollow('DV2');
                        assert.equal(v12.autoRelationInfo('AX', 'DV').known, true);

                        // 12) shallow 상태에서는 결과를 확정 캐시하지 않고, full() 로딩 후 상호 언급으로 재판정
                        assert.equal(v12.autoRelationInfo('SH', 'RF').reason, 'relationship');
                        await v12.full('SH');
                        assert.equal(v12.autoRelationInfo('SH', 'RF').known, true);
                        assert.equal(v12.autoRelationInfo('SH', 'RF').reason, 'mutual_name');

                        // 13) 다수 계정 반복 판정 성능 확인 (캐시 활용)
                        const tPerf = Date.now();
                        for (let i = 0; i < 50; i++) {
                            v12.autoRelationInfo('AX', 'DV');
                            v12.autoRelationInfo('AX', 'CB');
                            v12.autoRelationInfo('KR1', 'KR2');
                        }
                        assert(Date.now() - tPerf < 200, 'cached relation lookups should stay fast');

                        // 14) [재현 수정 1] 명시적 관계 설명(David is my roommate.) 단독 인정
                        const savedAxDesc = v12.api.characters.find(c => c.avatar === 'AX').description;
                        const savedAxWorld = v12.api.characters.find(c => c.avatar === 'AX').data;
                        const savedDvDesc = v12.api.characters.find(c => c.avatar === 'DV').description;
                        const savedDvWorld = v12.api.characters.find(c => c.avatar === 'DV').data;
                        try {
                            v12.api.characters.find(c => c.avatar === 'AX').description = 'David is my roommate.';
                            v12.api.characters.find(c => c.avatar === 'AX').data = {};
                            v12.api.characters.find(c => c.avatar === 'DV').description = 'Loves espresso.';
                            v12.api.characters.find(c => c.avatar === 'DV').data = {};
                            v12.clearRelationCaches();
                            const soloRel = v12.autoRelationInfo('AX', 'DV');
                            assert.equal(soloRel.known, true);
                            assert.equal(soloRel.reason, 'relationship');

                            // 15) [재현 수정 2] 같은 줄 다른 문장의 관계 키워드 오탐 방지 (David won the race. My friend is Luke.)
                            v12.api.characters.find(c => c.avatar === 'AX').description = 'David won the race. My friend is Luke.';
                            v12.api.characters.find(c => c.avatar === 'AX').data = { extensions: { world: 'UniWorld' } };
                            v12.api.characters.find(c => c.avatar === 'DV').data = { extensions: { world: 'UniWorld' } };
                            v12.clearRelationCaches();
                            assert.equal(v12.nameEvidence('AX', 'DV').relationMatched, false);
                            assert.equal(v12.autoRelationInfo('AX', 'DV').known, false);
                            assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'name_only');

                            // 16) 명시적 모르는 사이 문장은 자동 지인 판정 제외
                            v12.api.characters.find(c => c.avatar === 'AX').description = 'Never met David. No idea who he is.';
                            v12.clearRelationCaches();
                            assert.equal(v12.nameEvidence('AX', 'DV').matched, false);
                            assert.equal(v12.autoRelationInfo('AX', 'DV').known, false);
                        } finally {
                            v12.api.characters.find(c => c.avatar === 'AX').description = savedAxDesc;
                            v12.api.characters.find(c => c.avatar === 'AX').data = savedAxWorld;
                            v12.api.characters.find(c => c.avatar === 'DV').description = savedDvDesc;
                            v12.api.characters.find(c => c.avatar === 'DV').data = savedDvWorld;
                            v12.clearRelationCaches();
                        }

                        // 17) [재현 수정 3] 풀네임 동명이인 양방향 판정 대칭성 (David Wilson 2장 + Ajax)
                        v12.api.characters.push(
                            { avatar: 'DW1', name: 'David Wilson', description: 'Knows Ajax personally.' },
                            { avatar: 'DW2', name: 'David Wilson', description: 'Also knows Ajax personally.' },
                        );
                        v12.get().accounts.DW1 = { name: 'David Wilson', handle: 'dw1', auto: true };
                        v12.get().accounts.DW2 = { name: 'David Wilson', handle: 'dw2', auto: true };
                        const savedAx2 = v12.api.characters.find(c => c.avatar === 'AX').description;
                        v12.api.characters.find(c => c.avatar === 'AX').description = 'Met David Wilson at the cafe.';
                        v12.clearRelationCaches();
                        assert.equal(v12.autoRelationInfo('AX', 'DW1').reason, 'ambiguous');
                        assert.equal(v12.autoRelationInfo('DW1', 'AX').reason, 'ambiguous');
                        assert.equal(v12.autoRelationInfo('AX', 'DW1').known, false);
                        assert.equal(v12.autoRelationInfo('DW1', 'AX').known, false);
                        v12.api.characters.find(c => c.avatar === 'AX').description = savedAx2;
                        v12.api.characters = v12.api.characters.filter(c => c.avatar !== 'DW1' && c.avatar !== 'DW2');
                        delete v12.get().accounts.DW1;
                        delete v12.get().accounts.DW2;
                        v12.clearRelationCaches();

                        // 18) [재현 수정 4] 한국어 이름 경계 처리 (김민수진과 함께 ≠ 김민수)
                        v12.api.characters.push(
                            { avatar: 'KM1', name: '김민수', description: '학생이다.' },
                            { avatar: 'KM2', name: '김민수진', description: '김민수진과 함께 도서관에 갔다.' },
                            { avatar: 'KM3', name: '이서준', description: '김민수와 함께 점심을 먹었다.' },
                        );
                        v12.get().accounts.KM1 = { name: '김민수', handle: 'minsu', auto: true };
                        v12.get().accounts.KM2 = { name: '김민수진', handle: 'minsujin', auto: true };
                        v12.get().accounts.KM3 = { name: '이서준', handle: 'seojun', auto: true };
                        v12.clearRelationCaches();
                        assert.equal(v12.nameEvidence('KM2', 'KM1').fullMatched, false);
                        assert.equal(v12.nameEvidence('KM2', 'KM1').matched, false);
                        assert.equal(v12.nameEvidence('KM3', 'KM1').fullMatched, true);
                        v12.api.characters = v12.api.characters.filter(c => !['KM1', 'KM2', 'KM3'].includes(c.avatar));
                        delete v12.get().accounts.KM1;
                        delete v12.get().accounts.KM2;
                        delete v12.get().accounts.KM3;
                        v12.clearRelationCaches();

                        // 19) [재현 수정 5] 본편 캐시와 관계 캐시 분리 확인
                        const idxBefore = v12.getRelationIndex();
                        v12.clearStoryCaches();
                        assert.equal(v12.getRelationIndex(), idxBefore);

                        // 20) [재현 수정 6·7·8] 멘션 이중 변환 방지 + 삭제·재선택 위치 관리 + 마침표 멘션 통일
                        const savedM1 = v12.get().accounts.MC1, savedM2 = v12.get().accounts.MC2;
                        const savedM3 = v12.get().accounts.MD1, savedM4 = v12.get().accounts.MD2;
                        v12.api.characters.push(
                            { avatar: 'MC1', name: 'Claude', description: 'Music student.' },
                            { avatar: 'MC2', name: 'David', description: 'Runner.' },
                        );
                        v12.get().accounts.MC1 = { name: 'Claude', handle: 'david', auto: true, autoReply: true, replyKnown: 0, replyStranger: 0 };
                        v12.get().accounts.MC2 = { name: 'David', handle: 'd99', auto: true, autoReply: true, replyKnown: 0, replyStranger: 0 };
                        v12.get().accounts.MD1 = { name: 'Jun', handle: 'jun_one', auto: true };
                        v12.get().accounts.MD2 = { name: 'Jun', handle: 'jun_two', auto: true };
                        try {
                            // Claude(@david) 선택 후 변환해도 David(@d99)로 재변환되지 않음
                            assert.equal(
                                v12.resolveOutgoingMentions('@Claude hi', [{ start: 0, end: 7, token: '@Claude', handle: 'david', key: 'MC1' }]),
                                '@david hi',
                            );
                            // 직접 @david 입력해도 @d99로 바뀌지 않음
                            assert.equal(v12.resolveOutgoingMentions('@david hi', []), '@david hi');
                            // 동명이인 첫 번째 선택 → 삭제 → 두 번째 선택 시 이전 선택 기록 제거
                            const initialPicks = [{ start: 0, end: 4, token: '@Jun', handle: 'jun_one', key: 'MD1' }];
                            const afterDelete = v12.adjustPicksForEdit(initialPicks, '@Jun hi', 'hi');
                            assert.equal(afterDelete.length, 0);
                            const secondPick = [...afterDelete, { start: 3, end: 7, token: '@Jun', handle: 'jun_two', key: 'MD2' }];
                            assert.equal(v12.resolveOutgoingMentions('hi @Jun ok', secondPick), 'hi @jun_two ok');
                            // @david. (마침표 포함) 멘션 표시·추출·자동답글 대상 선정 일치
                            assert.deepEqual(v12.extractMentionHandles('hey @david.'), ['david']);
                            assert.equal(v12.mentionsHandle('hey @david.', 'david'), true);
                            assert(v12.renderTextWithMentions('hey @david.').includes('data-profile="MC1"'));
                            const picked = v12.pickRepliers({ id: 'p_dot', by: 'AX', text: 'hey @david.', at: Date.now() });
                            assert(picked.keys.includes('MC1'));
                        } finally {
                            v12.api.characters = v12.api.characters.filter(c => c.avatar !== 'MC1' && c.avatar !== 'MC2');
                            if (savedM1 === undefined) delete v12.get().accounts.MC1; else v12.get().accounts.MC1 = savedM1;
                            if (savedM2 === undefined) delete v12.get().accounts.MC2; else v12.get().accounts.MC2 = savedM2;
                            if (savedM3 === undefined) delete v12.get().accounts.MD1; else v12.get().accounts.MD1 = savedM3;
                            if (savedM4 === undefined) delete v12.get().accounts.MD2; else v12.get().accounts.MD2 = savedM4;
                        }

                        // 21) 대량 계정(60명) 인덱싱 성능 확인
                        const bulkChars = Array.from({ length: 60 }, (_, i) => ({ avatar: `BK_${i}`, name: `Char${i} Stone${i}`, description: i === 0 ? 'Char1 Stone1 is a friend.' : 'Normal day.' }));
                        const bulkAccs = Object.fromEntries(bulkChars.map((c, i) => [c.avatar, { name: c.name, handle: `bk${i}`, auto: true }]));
                        const preBulkChars = v12.api.characters, preBulkAccs = v12.get().accounts;
                        try {
                            v12.api.characters = bulkChars;
                            v12.get().accounts = bulkAccs;
                            v12.clearRelationCaches();
                            const tBulk = Date.now();
                            for (let i = 1; i < 60; i++) v12.autoRelationInfo('BK_0', `BK_${i}`);
                            assert(Date.now() - tBulk < 250, `60-account scan too slow: ${Date.now() - tBulk}ms`);
                        } finally {
                            v12.api.characters = preBulkChars;
                            v12.get().accounts = preBulkAccs;
                            v12.clearRelationCaches();
                        }
                        console.log('PASS: auto relation detection, fullName fix, mutual/ambiguous/CJK/lore/cache/UI/perf + mention double-convert/span/dot fixes');

                        // 22) 추가 예외 상황 7건 + 알림/이미지용 formatMentionsPlain 검증
                        {
                            const savedAxC = v12.api.characters.find(c => c.avatar === 'AX').description;
                            const savedAxW = v12.api.characters.find(c => c.avatar === 'AX').data;
                            const savedDvW = v12.api.characters.find(c => c.avatar === 'DV').data;
                            const savedDvC = v12.api.characters.find(c => c.avatar === 'DV').description;
                            const savedAlD = v12.api.characters.find(c => c.avatar === 'AL').description;
                            const savedM1 = v12.get().accounts.MC1, savedM2 = v12.get().accounts.MC2;
                            const savedD1 = v12.get().accounts.DD1, savedD2 = v12.get().accounts.DD2;
                            try {
                                // (a) 같은 문장 다른 절의 관계 키워드 오인식 방지
                                v12.api.characters.find(c => c.avatar === 'AX').description = 'David won the race, but my friend Luke came second.';
                                v12.api.characters.find(c => c.avatar === 'AX').data = { extensions: { world: 'UniWorld' } };
                                v12.api.characters.find(c => c.avatar === 'DV').data = { extensions: { world: 'UniWorld' } };
                                v12.api.characters.find(c => c.avatar === 'DV').description = 'Loves espresso.';
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'DV').known, false);
                                assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'name_only');

                                // (b) 관계 섹션 외부의 "David: 183 cm" 오인식 방지
                                v12.api.characters.find(c => c.avatar === 'AX').description = 'David: 183 cm';
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'DV').known, false);
                                assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'name_only');

                                // (c) 일반 영어 단어 "May I visit my friends?" 오인식 방지
                                v12.api.characters.find(c => c.avatar === 'AX').description = 'May I visit my friends?';
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'MY').known, false);

                                // (d) 부정 표현 과도 제외 수정 ("I don't know why my roommate David left.")
                                v12.api.characters.find(c => c.avatar === 'AX').description = "I don't know why my roommate David left.";
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'DV').known, true);
                                assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'relationship');

                                // (e) "Name: Alex Height: 180" → Alex Heigh 잘림 오류 방지
                                v12.api.characters.find(c => c.avatar === 'AL').description = 'Name: Alex Height: 180';
                                v12.clearRelationCaches();
                                assert.equal(v12.fullNameOf(v12.api.characters.find(c => c.avatar === 'AL')), '');

                                // (f) 동명이인 @David @David 중 앞사람 삭제 시 뒷사람(@dav2) 유지
                                v12.api.characters.push(
                                    { avatar: 'DD1', name: 'David', description: 'One' },
                                    { avatar: 'DD2', name: 'David', description: 'Two' },
                                );
                                v12.get().accounts.DD1 = { name: 'David', handle: 'dav1', auto: true };
                                v12.get().accounts.DD2 = { name: 'David', handle: 'dav2', auto: true };
                                const twoPicks = [
                                    { start: 0, end: 6, token: '@David', handle: 'dav1', key: 'DD1' },
                                    { start: 7, end: 13, token: '@David', handle: 'dav2', key: 'DD2' },
                                ];
                                const afterFirstDel = v12.adjustPicksForEdit(twoPicks, '@David @David', '@David', { start: 0, end: 7 });
                                assert.equal(afterFirstDel.length, 1);
                                assert.equal(afterFirstDel[0].handle, 'dav2');
                                assert.equal(v12.resolveOutgoingMentions('@David', afterFirstDel), '@dav2');

                                // (g) 선택한 멘션 뒤 글자 추가 시(@David → @Davidson) 선택 기록 제거 & 오변환 방지
                                const afterSuffix = v12.adjustPicksForEdit(
                                    [{ start: 0, end: 6, token: '@David', handle: 'dav1', key: 'DD1' }],
                                    '@David',
                                    '@Davidson',
                                    { start: 6, end: 6 },
                                );
                                assert.equal(afterSuffix.length, 0);
                                assert.equal(
                                    v12.resolveOutgoingMentions('@Davidson', [{ start: 0, end: 6, token: '@David', handle: 'dav1', key: 'DD1' }]),
                                    '@davidson_x',
                                );
                                assert.equal(
                                    v12.resolveOutgoingMentions('@Davidxyz', [{ start: 0, end: 6, token: '@David', handle: 'dav1', key: 'DD1' }]),
                                    '@Davidxyz',
                                );

                                // (h) getRelationIndex() O(1) 캐시 적중 확인
                                const idx1 = v12.getRelationIndex();
                                const idx2 = v12.getRelationIndex();
                                assert.equal(idx1, idx2);

                                // (i) formatMentionsPlain (이미지 저장·알림 배너용)
                                v12.api.characters.push({ avatar: 'MC1', name: 'Claude', description: 'Music.' });
                                v12.get().accounts.MC1 = { name: 'Claude', handle: 'david', auto: true };
                                assert.equal(v12.formatMentionsPlain('hey @david.'), 'hey @Claude.');

                                // (j) 한국어 조사·이모지 멘션 경계 유지 + 마침표 확장(@David.jr) 해제
                                v12.api.characters.push(
                                    { avatar: 'MC2', name: 'David', description: 'Runner.' },
                                    { avatar: 'MK1', name: '김민수', description: 'Student.' },
                                );
                                v12.get().accounts.MC2 = { name: 'David', handle: 'd99', auto: true };
                                v12.get().accounts.MK1 = { name: '김민수', handle: 'minsu', auto: true };
                                assert.equal(
                                    v12.resolveOutgoingMentions('@David이랑', [{ start: 0, end: 6, token: '@David', handle: 'd99', key: 'MC2' }]),
                                    '@d99이랑',
                                );
                                assert.equal(
                                    v12.resolveOutgoingMentions('@David😊', [{ start: 0, end: 6, token: '@David', handle: 'd99', key: 'MC2' }]),
                                    '@d99😊',
                                );
                                assert.equal(
                                    v12.resolveOutgoingMentions('@David!', [{ start: 0, end: 6, token: '@David', handle: 'd99', key: 'MC2' }]),
                                    '@d99!',
                                );
                                assert.equal(
                                    v12.resolveOutgoingMentions('@김민수랑', [{ start: 0, end: 4, token: '@김민수', handle: 'minsu', key: 'MK1' }]),
                                    '@minsu랑',
                                );
                                assert.equal(v12.resolveOutgoingMentions('@김민수랑', []), '@minsu랑');
                                assert.equal(
                                    v12.adjustPicksForEdit([{ start: 0, end: 6, token: '@David', handle: 'd99', key: 'MC2' }], '@David', '@David.jr', { start: 6, end: 6 }).length,
                                    0,
                                );
                                // 한글 이름 뒤 아이디 연장(@김민수123, @김민수.jr) 차단 + 복합 조사(@김민수한테도) 허용
                                const minsuPick = [{ start: 0, end: 4, token: '@김민수', handle: 'minsu', key: 'MK1' }];
                                assert.equal(v12.adjustPicksForEdit(minsuPick, '@김민수', '@김민수123', { start: 4, end: 4 }).length, 0);
                                assert.equal(v12.resolveOutgoingMentions('@김민수123', minsuPick), '@김민수123');
                                assert.equal(v12.adjustPicksForEdit(minsuPick, '@김민수', '@김민수.jr', { start: 4, end: 4 }).length, 0);
                                assert.equal(v12.resolveOutgoingMentions('@김민수.jr', minsuPick), '@김민수.jr');
                                assert.equal(v12.resolveOutgoingMentions('@김민수한테도', minsuPick), '@minsu한테도');
                                // 한글 IME 조합 중 동명이인 선택 기록 보존 (@김민수 → ㄹ → 라 → 랑)
                                v12.api.characters.push({ avatar: 'MK2', name: '김민수', description: 'Two.' });
                                v12.get().accounts.MK2 = { name: '김민수', handle: 'minsu2', auto: true };
                                const vView = v12.getView();
                                vView.mentionPicks['sw-new'] = [{ start: 0, end: 4, token: '@김민수', handle: 'minsu2', key: 'MK2' }];
                                vView.mentionPrev['new'] = '@김민수';
                                const fakeTa = { id: 'sw-new', value: '@김민수' };
                                for (const step of ['@김민수ㄹ', '@김민수라']) {
                                    fakeTa.value = step;
                                    v12.syncMentionPicks(fakeTa, 'new', true);
                                    assert.equal(vView.mentionPicks['sw-new'].length, 1, `should keep pick during IME: ${step}`);
                                }
                                fakeTa.value = '@김민수랑';
                                v12.syncMentionPicks(fakeTa, 'new', false);
                                assert.equal(vView.mentionPicks['sw-new'].length, 1);
                                assert.equal(v12.resolveOutgoingMentions('@김민수랑', vView.mentionPicks['sw-new']), '@minsu2랑');
                                v12.api.characters = v12.api.characters.filter(c => c.avatar !== 'MK2');
                                delete v12.get().accounts.MK2;
                                vView.mentionPicks['sw-new'] = [];
                                delete vView.mentionPrev['new'];

                                // (k) 대상 지정 명시적 부정문 차단 (don't know David Wilson / 김민수를 알지 못한다)
                                v12.api.characters.push({ avatar: 'DW3', name: 'David Wilson', description: 'Stranger.' });
                                v12.get().accounts.DW3 = { name: 'David Wilson', handle: 'dw3', auto: true };
                                for (const neg of ["I don't know David Wilson.", "Ajax doesn't know David Wilson."]) {
                                    v12.api.characters.find(c => c.avatar === 'AX').description = neg;
                                    v12.clearRelationCaches();
                                    assert.equal(v12.autoRelationInfo('AX', 'DW3').known, false, neg);
                                }
                                v12.api.characters.find(c => c.avatar === 'AX').description = '김민수를 알지 못한다.';
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'MK1').known, false);
                                // DW3/MC2/DD1/DD2 제거 후 정상 관계 문장은 여전히 인정 (동명이인 없는 상태)
                                v12.api.characters = v12.api.characters.filter(c => !['DW3', 'MC2', 'DD1', 'DD2'].includes(c.avatar));
                                delete v12.get().accounts.DW3;
                                if (savedM2 === undefined) delete v12.get().accounts.MC2; else v12.get().accounts.MC2 = savedM2;
                                if (savedD1 === undefined) delete v12.get().accounts.DD1; else v12.get().accounts.DD1 = savedD1;
                                if (savedD2 === undefined) delete v12.get().accounts.DD2; else v12.get().accounts.DD2 = savedD2;
                                v12.api.characters.find(c => c.avatar === 'AX').description = "I don't know why my roommate David left.";
                                v12.clearRelationCaches();
                                assert.equal(v12.autoRelationInfo('AX', 'DV').known, true);
                                assert.equal(v12.autoRelationInfo('AX', 'DV').reason, 'relationship');
                            } finally {
                                v12.api.characters = v12.api.characters.filter(c => !['DD1', 'DD2', 'MC1', 'MC2', 'MK1', 'DW3'].includes(c.avatar));
                                v12.api.characters.find(c => c.avatar === 'AX').description = savedAxC;
                                v12.api.characters.find(c => c.avatar === 'AX').data = savedAxW;
                                v12.api.characters.find(c => c.avatar === 'DV').data = savedDvW;
                                v12.api.characters.find(c => c.avatar === 'DV').description = savedDvC;
                                v12.api.characters.find(c => c.avatar === 'AL').description = savedAlD;
                                if (savedM1 === undefined) delete v12.get().accounts.MC1; else v12.get().accounts.MC1 = savedM1;
                                if (savedM2 === undefined) delete v12.get().accounts.MC2; else v12.get().accounts.MC2 = savedM2;
                                delete v12.get().accounts.MK1;
                                delete v12.get().accounts.DW3;
                                if (savedD1 === undefined) delete v12.get().accounts.DD1; else v12.get().accounts.DD1 = savedD1;
                                if (savedD2 === undefined) delete v12.get().accounts.DD2; else v12.get().accounts.DD2 = savedD2;
                                v12.clearRelationCaches();
                            }
                            console.log('PASS: edge cases (clause split, colon rule, May I, negation, Alex Height, dup delete, @Davidson, O(1) index, plain mentions)');
                        }
                    } finally {
                        v12.api.characters = savedChars8;
                        v12.get().accounts = savedAccs8;
                        v12.get().rels = savedRels8;
                        v12.api.powerUserSettings = savedPower8;
                        v12.api.ConnectionManagerRequestService.sendRequest = savedSend8;
                        delete v12.api.unshallowCharacter;
                        v12.clearRelationCaches();
                    }
                }
            } finally {
                await new Promise(r => setTimeout(r, 20));
                v12.get().posts.length = postsBefore;
                v12.api.chat = savedChat;
                v12.api.chatMetadata = savedMeta;
                v12.api.ConnectionManagerRequestService.sendRequest = savedSendDyn;
                Math.random = savedRandDyn;
                v12.settings().masterMode = savedMaster;
                v12.settings().lang = savedLangDyn;
                v12.settings().translate = savedTranslateDyn;
                if (savedSig === undefined) delete accA.storyGenSig; else accA.storyGenSig = savedSig;
                if (savedCnt === undefined) delete accA.storyGenCount; else accA.storyGenCount = savedCnt;
                if (savedStoryUse === undefined) delete accA.storyUse; else accA.storyUse = savedStoryUse;
                v12.clearStoryCaches();
            }
        }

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
        assert.match(calls10[0][0].content, /Keep each character's era, world, and values intact/);
        assert.match(calls10[0][0].content, /Use the relationship context for the named pair naturally/);
        assert(calls10[0][0].content.includes(v12.SW_TIME_RULE));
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
        assert.match(calls10[0][0].content, /Keep each character's era, world, and values intact/);
        assert.match(calls10[0][0].content, /Use <story> for the current relationship and shared context/);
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
        story10Msgs.splice(1, story10Msgs.length - 1, ...records.map((m,i) => ({...m, ...(m.is_user ? { force_avatar: '/thumbnail?type=persona&file=p1' } : {}), mes:'ROW_'+i+' '+m.mes})));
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
        const savedRandRot = Math.random;
        const savedGenCountRot = account.storyGenCount;
        const savedGenSigRot = account.storyGenSig;
        const savedStoryUseRot = account.storyUse;
        const savedStoryTokRot = account.storyTokens;
        account.storyTokens = 8500;
        delete account.storyGenCount;
        delete account.storyGenSig;
        delete account.storyUse;
        try {
            for (let i=0; i<5; i++) {
                // 0~1회차는 story_latest(확정), 2~4회차는 story_free(자유 판단 + 과거 단일 연속 구간 순환)
                Math.random = () => 0.9;
                const made = await v12.draft('A', true);
                publicPosts.push(made);
                assert.equal(made.text,'원글 '+(i+1));
                const story = prompts.at(-1).split('<story>\n')[1].split('\n</story>')[0].split('\n').slice(1).join('\n');
                const ids = [...story.matchAll(/ROW_(\d+)/g)].map(m=>Number(m[1]));
                assert(ids.includes(8));
                if (i >= 2) {
                    assert(prompts.at(-1).includes(v12.SW_STORY_FREE_RULE));
                    for (const n of [1,3,5]) assert.equal(ids.includes(n),ids.includes(n+1));
                } else {
                    assert(prompts.at(-1).includes(i === 0 ? v12.SW_STORY_LATEST_RULE : v12.SW_STORY_SECOND_RULE));
                    assert(ids.includes(7) && ids.includes(8));
                    for (let k = 1; k < ids.length; k++) assert(ids[k] > ids[k - 1]);
                }
                ids.forEach(n=>seen.add(n));
                if (sample) console.log('sample',i+1,ids.map(n=>n+1),story.length);
            }
        } finally {
            Math.random = savedRandRot;
            if (savedStoryTokRot === undefined) delete account.storyTokens; else account.storyTokens = savedStoryTokRot;
        }
        assert.equal(prompts.length,5);
        for (const msg of prompts) {
            assert.equal(msg.split("Keep each character's era").length, 2);
            assert.equal(msg.split('</story>').length, 2);
            assert.doesNotMatch(msg, /no notes or explanations|PAIR_PRIVATE_NOTE/);
        }
        for (const msg of prompts.slice(1)) assert.doesNotMatch(msg, /<sw_state>/);
        assert(seen.size >= 5, `expected rotation to cover >= 5 rows, got ${seen.size}`);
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
            if (messages[0].content.includes('Use <story> for')) {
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
        const quote = await v12.draft('A', false);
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
        const tiny = await v12.planStoryByTokens([short], {}, () => 0.5, { mode: 'latest', maxTokens: 1000 });
        assert.equal(tiny.selected.size,4);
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
        assert.equal(photos.stripExtTags('오늘 너무 피곤해 <3 <ext-state> no change </ext-state>').trim(), '오늘 너무 피곤해 <3');
        assert.equal(photos.stripExtTags('hi <_< <status>HP 100</status> <memory_log>abc</memory_log> <영화 제목>').trim(), 'hi <_<   <영화 제목>');
        assert.equal(photos.stripExtTags('<div>본문</div>'), '<div>본문</div>');
        assert.equal(photos.stripExtTags('ok <sw_state>close</sw_state>'), 'ok <sw_state>close</sw_state>');
        assert.equal(photos.stripExtTags('ok <story>x</story>'), 'ok <story>x</story>');
        assert.equal(photos.cleanStoryMessage('안녕 <div>대사</div> <ext-state> kept </ext-state>'), '안녕 <div>대사</div> <ext-state> kept </ext-state>');
        // 현재 연결(generateRaw) 프롬프트 보호막: 외부 확장 주입 차단, dryRun/본편(첫 턴 포함) 보존, mainBusy 자동 대기 및 취소
        {
            const listeners = {};
            const es = {
                makeFirst(ev, fn) { (listeners[ev] ||= []).unshift(fn); },
                makeLast(ev, fn) { (listeners[ev] ||= []).push(fn); },
                removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter(x => x !== fn); },
                async emit(ev, data) { for (const fn of [...(listeners[ev] || [])]) await fn(data); },
            };
            const evName = 'CHAT_COMPLETION_PROMPT_READY';
            const extInject = (data) => { data.chat.push({ role: 'system', content: 'EXT_INJECTED_MEMORY' }); };
            listeners[evName] = [extInject];
            let captured = null;
            let untouchedDry = null;
            let untouchedMain = null;
            let untouchedFirstTurn = null;
            let calls = 0;
            const swPrompt = 'UNIQUE_SWITTER_USER_PAYLOAD_12345';
            const fakeCtx = {
                eventSource: es,
                eventTypes: { CHAT_COMPLETION_PROMPT_READY: evName, GENERATE_AFTER_COMBINE_PROMPTS: 'GENERATE_AFTER_COMBINE_PROMPTS' },
                async generateRaw(params) {
                    calls++;
                    const dry = { chat: [{ role: 'user', content: 'dry' }], dryRun: true };
                    await es.emit(evName, dry);
                    untouchedDry = dry.chat;
                    const firstTurn = { chat: [{ role: 'system', content: 'MAIN_SYS' }, { role: 'user', content: 'brand new chat message' }], dryRun: false };
                    await es.emit(evName, firstTurn);
                    untouchedFirstTurn = firstTurn.chat;
                    const main = { chat: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }], dryRun: false };
                    await es.emit(evName, main);
                    untouchedMain = main.chat;
                    const sw = { chat: [{ role: 'system', content: params.systemPrompt }, { role: 'user', content: params.prompt }], dryRun: false };
                    await es.emit(evName, sw);
                    captured = sw.chat;
                    return 'ok';
                },
            };
            assert.equal(await photos.generateRawIsolated(fakeCtx, { systemPrompt: 'SYS', prompt: swPrompt, responseLength: 500 }), 'ok');
            assert.deepEqual(captured, [{ role: 'system', content: 'SYS' }, { role: 'user', content: swPrompt }]);
            assert.equal(untouchedDry.length, 2); // dryRun은 건드리지 않음
            assert.equal(untouchedFirstTurn.length, 3); // 본문이 다른 새 채팅 첫 턴도 건드리지 않음
            assert.equal(untouchedMain.length, 3); // 본편 채팅(assistant 포함)은 건드리지 않음
            assert.deepEqual(listeners[evName], [extInject]); // 종료 후 Switter 리스너만 깨끗이 해제

            const short = { systemPrompt: 'Translate to Korean', prompt: '1. hi' };
            await photos.generateRawIsolated(fakeCtx, short);
            assert.equal(untouchedFirstTurn.length, 3);
            assert.equal(captured.length, 2);
            const textName = fakeCtx.eventTypes.GENERATE_AFTER_COMBINE_PROMPTS;
            const injectText = data => { data.prompt += ' EXT'; };
            listeners[textName] = [injectText];
            await photos.generateRawIsolated({ ...fakeCtx, async generateRaw(params) {
                const other = { prompt: 'Main chat\nUser: 1. hi' };
                await es.emit(textName, other);
                assert.equal(other.prompt, 'Main chat\nUser: 1. hi EXT');
                const original = params.systemPrompt + '\nUser: ' + params.prompt;
                const own = { prompt: original };
                await es.emit(textName, own);
                assert.equal(own.prompt, original);
            } }, short);
            assert.deepEqual(listeners[textName], [injectText]);

            // mainBusy === true 일 때 자동 대기 후 종료 시 실행
            const callsBefore = calls;
            let triggerTimeout;
            photos.api.onMainTimeout = callback => { triggerTimeout = callback; };
            photos.api.generating = true;
            photos.setMainBusy(true);
            let done = false;
            const waiting = photos.generateRawIsolated(fakeCtx, { systemPrompt: 'SYS', prompt: swPrompt, responseLength: 500 }).then(r => { done = true; return r; });
            triggerTimeout(); // 120초 경과 후에도 본편 생성 중
            await Promise.resolve();
            assert.equal(calls, callsBefore);
            photos.setMainBusy(false);
            photos.setMainBusy(true); // 대기 해제 직후 새 본편 시작
            await Promise.resolve();
            delete photos.api.onMainTimeout;
            assert.equal(done, false);
            assert.equal(calls, callsBefore);
            photos.setMainBusy(false);
            assert.equal(await waiting, 'ok');
            assert.equal(calls, callsBefore + 1);

            // 대기 중 abort 시 즉시 AbortError로 취소되고 generateRaw 호출 안 함
            photos.setMainBusy(true);
            const ctrl = new AbortController();
            const aborted = photos.generateRawIsolated(fakeCtx, { systemPrompt: 'SYS', prompt: swPrompt, responseLength: 500 }, ctrl.signal);
            ctrl.abort();
            await assert.rejects(aborted, { name: 'AbortError' });
            assert.equal(calls, callsBefore + 1);
            photos.setMainBusy(false);

            // 종료 이벤트 누락 시 실제 생성 중이면 대기하고 유휴 상태에서만 복구한다.
            photos.api.onMainTimeout = callback => { triggerTimeout = callback; };
            photos.setMainBusy(true);
            const missed = photos.generateRawIsolated(fakeCtx, short);
            triggerTimeout();
            await Promise.resolve();
            assert.equal(calls, callsBefore + 1);
            photos.api.generating = false;
            photos.api.testDocument.body = { dataset: { generating: 'true' } };
            triggerTimeout();
            await Promise.resolve();
            assert.equal(calls, callsBefore + 1);
            delete photos.api.testDocument.body;
            triggerTimeout();
            assert.equal(await missed, 'ok');
            assert.equal(calls, callsBefore + 2);
            let expire;
            photos.api.onWaitLimit = callback => { expire = callback; };
            photos.api.generating = true;
            photos.setMainBusy(true);
            const stalled = photos.generateRawIsolated(fakeCtx, short);
            expire();
            await assert.rejects(stalled, /대기 시간이 초과/);
            photos.setMainBusy(false);
            assert.equal(calls, callsBefore + 2);
            delete photos.api.onMainTimeout;
            delete photos.api.onWaitLimit;
            delete photos.api.generating;
            console.log('PASS: missed generation end, busy recovery and bounded wait');
        }
        // 자동 소개 수정(auto-only + 12시간 쿨타임 + autoBio 토글) & 소개글 한글 번역(bioKo) 검증
        {
            const a = v12.get().accounts.A;
            const savedBioState = { bio: a.bio, bioKo: a.bioKo, bioUpdatedAt: a.bioUpdatedAt, autoBio: a.autoBio, autoReply: a.autoReply, autoLike: a.autoLike, autoRepost: a.autoRepost };
            const savedTranslate = v12.settings().translate;
            const savedShowKo = v12.settings().showKo;
            const savedLang = v12.settings().lang;
            const savedSend = v12.api.ConnectionManagerRequestService.sendRequest;
            const savedRand = Math.random;
            try {
                v12.settings().translate = true;
                v12.settings().showKo = true;
                v12.settings().lang = 'English';
                Object.assign(a, {
                    bio: 'old eng bio',
                    bioKo: '',
                    bioUpdatedAt: Date.now() - 13 * 3600_000,
                    autoBio: true,
                    autoReply: false,
                    autoLike: false,
                    autoRepost: false,
                });
                Math.random = () => 0.1; // rolled(30) 통과
                const seen = [];
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    const sys = messages[0].content;
                    const usr = messages[1].content;
                    if (usr.includes('<participants>')) return { content: '{"replies":[]}' };
                    seen.push({ sys, usr });
                    if (sys.includes('Translate posts and replies')) {
                        return { content: '1. 안녕하세요 오늘 글\n2. 새로운 영어 소개' };
                    }
                    return { content: '**Alex Miller** @alexm · 10:00\nHello post today\n[Action: Updated bio | "new eng bio"]' };
                };
                // 1) 자동 생성(force=false) + 쿨타임 경과 + autoBio=true → 같은 번역 호출에서 bioKo까지 갱신
                const beforeTs = Date.now();
                await v12.draft('A', false);
                assert.match(seen[0].sys, /Updated bio/);
                assert.doesNotMatch(seen[0].usr, /Updated bio/);
                assert.equal(seen.length, 2); // 글 생성 1회 + 번역(글+소개글 통합) 1회
                assert.match(seen[1].usr, /2\. new eng bio/);
                assert.equal(a.bio, 'new eng bio');
                assert.equal(a.bioKo, '새로운 영어 소개');
                assert(a.bioUpdatedAt >= beforeTs);

                // 생성·번역 도중 수정한 소개와 번역문은 보존하고 게시글만 반영한다.
                for (const stage of ['generation', 'translation', 'disabled']) {
                    Object.assign(a, { bio: 'before', bioKo: '이전', autoBio: true, bioUpdatedAt: 1 });
                    let edited = false;
                    v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                        if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                        const translating = messages[0].content.includes('Translate posts and replies');
                        if (translating === (stage === 'translation')) {
                            edited = true;
                            if (stage === 'disabled') a.autoBio = false;
                            else Object.assign(a, { bio: 'manual', bioKo: '직접 수정', bioUpdatedAt: 2 });
                        }
                        if (translating) return { content: '1. 게시글\n2. 자동 소개' };
                        assert.match(messages[0].content, /Updated bio/);
                        return { content: '**Alex Miller** @alexm · 10:00\nPost ' + stage + '\n[Action: Updated bio | "auto bio"]' };
                    };
                    const post = await v12.draft('A', false);
                    assert(edited);
                    assert.equal(post.text, 'Post ' + stage);
                    assert.equal(a.bio, stage === 'disabled' ? 'before' : 'manual');
                    assert.equal(a.bioKo, stage === 'disabled' ? '이전' : '직접 수정');
                    assert.equal(a.bioUpdatedAt, stage === 'disabled' ? 1 : 2);
                }

                const oldLang = a.lang;
                for (const stage of ['lang-generation', 'lang-translation', 'empty', 'spaces']) {
                    Object.assign(a, { lang: 'English', bio: 'before', bioKo: '이전', autoBio: true, bioUpdatedAt: 1 });
                    v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                        if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                        if (messages[0].content.includes('Translate posts and replies')) {
                            if (stage === 'lang-translation') a.lang = 'Korean';
                            return { content: '1. 게시글\n2. 자동 소개' };
                        }
                        if (stage === 'lang-generation') a.lang = 'Korean';
                        const value = stage === 'empty' ? '""' : stage === 'spaces' ? '“   ”' : '"stale"';
                        return { content: '**Alex Miller** @alexm · 10:00\nPost ' + stage + '\n[Action: Updated bio | ' + value + ']' };
                    };
                    assert.equal((await v12.draft('A', false)).text, 'Post ' + stage);
                    if (stage.startsWith('lang-')) assert.equal(a.lang, 'Korean');
                    assert.deepEqual([a.bio, a.bioKo, a.bioUpdatedAt], ['before', '이전', 1]);
                }
                a.lang = oldLang;
                console.log('PASS: language changes during generation and translation, blank bio actions');

                // 2) 수동 생성(force=true) / 12시간 쿨타임 이내 / autoBio=false → 프롬프트 제외 및 반환 액션 무시
                const checkBlocked = async (label, force, patch) => {
                    Object.assign(a, { bio: 'keep bio', bioKo: '유지 소개', bioUpdatedAt: Date.now() - 13 * 3600_000, autoBio: true, ...patch });
                    const reqs = [];
                    v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                        const sys = messages[0].content;
                        const usr = messages[1].content;
                        if (usr.includes('<participants>')) return { content: '{"replies":[]}' };
                        reqs.push({ sys, usr });
                        if (sys.includes('Translate posts and replies')) return { content: '1. 번역됨' };
                        return { content: '**Alex Miller** @alexm · 10:00\nBlocked check post\n[Action: Updated bio | "should ignore"]' };
                    };
                    await v12.draft('A', force);
                    assert.doesNotMatch(reqs[0].sys, /Updated bio/, `${label}: system prompt should omit Updated bio`);
                    assert.doesNotMatch(reqs[0].usr, /Updated bio/, `${label}: user prompt should omit Updated bio`);
                    assert.equal(a.bio, 'keep bio', `${label}: bio must not change`);
                    assert.equal(a.bioKo, '유지 소개', `${label}: bioKo must not change`);
                };
                await checkBlocked('manual force', true, {});
                await checkBlocked('cooldown active', false, { bioUpdatedAt: Date.now() - 3600_000 });
                await checkBlocked('autoBio off', false, { autoBio: false });

                // 소개글 재생성은 기존 소개를 전송하지 않고 확인한 결과만 적용한다.
                const regenerate = () => v12.onClick({ target: { closest: () => ({ dataset: { act: 'regenerate-bio', key: 'A' } }) } });
                assert.match(v12.editSheet('A'), /data-act="regenerate-bio" data-key="A"/);
                const before = structuredClone(a);
                const prompts = [], previews = [];
                let acceptBio = false, duringRequest = () => {};
                v12.api.confirmBio = msg => { previews.push(msg); return acceptBio; };
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                    if (messages[1].content.includes('<participants>')) return { content: '{"replies":[]}' };
                    prompts.push(messages);
                    if (messages[0].content.includes('Translate posts and replies')) return { content: '1. 새 소개글' };
                    duringRequest();
                    return { content: '{"bio":"Fresh profile"}' };
                };
                const pending = regenerate();
                assert.match(v12.editSheet('A'), /data-act="regenerate-bio"[^>]*disabled/);
                await regenerate();
                await pending;
                assert.equal(prompts.length, 1);
                assert.match(prompts[0][0].content, /English/);
                assert.match(prompts[0][1].content, /Alex Miller/);
                assert.doesNotMatch(JSON.stringify(prompts), /keep bio|유지 소개/);
                assert.match(previews[0], /Fresh profile/);
                assert.deepEqual(a, before);
                acceptBio = true;
                await regenerate();
                assert.equal(prompts.length, 3);
                assert(a.bioUpdatedAt > before.bioUpdatedAt);
                assert.deepEqual(a, { ...before, bio: 'Fresh profile', bioSource: 'confirmed', bioKo: '새 소개글', bioUpdatedAt: a.bioUpdatedAt });
                duringRequest = () => { a.bio = 'Edited while waiting'; };
                await regenerate();
                assert.equal(a.bio, 'Edited while waiting');
                assert.equal(previews.length, 2);
                assert(!v12.getView().busy.has('regenerate-bio:A'));
                delete v12.api.confirmBio;
                console.log('PASS: bio regeneration, preview, cancellation, duplicate clicks, translation and concurrent edits');

                // 3) 프로필 화면에서 showKo에 따라 bioKo 표시/숨김 및 설정 화면 말투 유지
                a.bio = 'new eng bio';
                a.bioKo = '새로운 영어 소개';
                v12.settings().showKo = true;
                assert(v12.profilePage('A').includes('sw-bio-ko'));
                assert(v12.profilePage('A').includes('새로운 영어 소개'));
                v12.settings().showKo = false;
                assert(!v12.profilePage('A').includes('sw-bio-ko'));
                assert(!v12.profilePage('A').includes('새로운 영어 소개'));
                assert.doesNotMatch(v12.settingsPage(), /요\.|예요|이에요|돼요/);
            } finally {
                Object.assign(a, savedBioState);
                if (savedBioState.bioKo === undefined) delete a.bioKo;
                if (savedBioState.bioUpdatedAt === undefined) delete a.bioUpdatedAt;
                v12.settings().translate = savedTranslate;
                v12.settings().showKo = savedShowKo;
                v12.settings().lang = savedLang;
                v12.api.ConnectionManagerRequestService.sendRequest = savedSend;
                Math.random = savedRand;
            }
        }
        console.log('PASS: broken photo 404 cleanup, post-more image-only delete, share menu cleanup and UI polish');

        // 다중 행 대괄호 제목([SECTION:\n...\n]) 분류 및 voiceOf 경계 회귀 테스트
        {
            const sampleCard = [
                '[WORLD:',
                '* Floating archipelago',
                '* Mentions {{user}} once in passing]',
                '',
                '[PERSONALITY:',
                '* Sharp-tongued and fiercely loyal',
                '* Hides worry behind sarcasm]',
                '',
                '[SPEECH:',
                '* Dry, clipped sentences]',
                '[WORLD:',
                '* City tower skyline]',
                '',
                '[BEHAVIOR AROUND {{user}}:',
                '* Softens tone privately]',
                '',
                '[성격]',
                '솔직하지 못한 편',
                '',
                'Dialogue: "Wait: are you sure?"',
            ].join('\r\n');
            const twoCol = v12.splitCard({ description: sampleCard }, true);
            assert.match(twoCol.persona, /Sharp-tongued and fiercely loyal/);
            assert.match(twoCol.persona, /Hides worry behind sarcasm/);
            assert.match(twoCol.persona, /솔직하지 못한 편/);
            assert.doesNotMatch(twoCol.persona, /Floating archipelago/);
            assert.doesNotMatch(twoCol.persona, /City tower skyline/);
            assert.match(twoCol.background, /Floating archipelago/);
            assert.match(twoCol.background, /Softens tone privately/);
            assert.match(twoCol.background, /City tower skyline/);
            assert.equal(v12.lineType('Dialogue: "Wait: are you sure?"'), null);
            assert.equal(v12.lineType('[메모: 같은 줄에 붙은 메모는 제목 아님]'), null);
            const vTxt = v12.voiceOf({ name: 'Test', description: sampleCard }, 'User');
            assert.match(vTxt, /Dry, clipped sentences/);
            assert.doesNotMatch(vTxt, /City tower skyline/);
            console.log('PASS: multi-line bracket headers, CRLF, Korean header, colon dialogue, and voiceOf boundary');
        }

        // #17~#20 기본 번역 지침 및 화자·확인된 성별 최소 전달·[공지] 보존·재번역 회귀 테스트
        {
            assert.match(v12.DEFAULT_TR_PROMPT, /Do not translate bro, man, dude, buddy, pal/);
            assert.match(v12.DEFAULT_TR_PROMPT, /Use neutral kinship terms when gender or relative age is unclear\./);
            assert.match(v12.DEFAULT_TR_PROMPT, /Do not invent an addressee\./);
            assert.match(v12.DEFAULT_TR_PROMPT, /Preserve the original cultural and historical context\./);
            assert.equal(v12.confirmedGenderOf({ description: 'Gender: Male\nAge: 21' }), 'male');
            assert.equal(v12.confirmedGenderOf({ personality: '- **성별**: 여성' }), 'female');
            assert.equal(v12.confirmedGenderOf({ description: 'Gender: Male', personality: '성별: 남' }), 'male');
            assert.equal(v12.confirmedGenderOf({ description: 'Gender: Male\nGender: Female' }), '');
            assert.equal(v12.confirmedGenderOf({ description: 'Gender: Non-binary', personality: 'Gender: Female' }), '');
            assert.equal(v12.confirmedGenderOf({ description: 'Gender: Male / Female' }), '');
            const oldSendTr = v12.api.ConnectionManagerRequestService.sendRequest;
            const oldTrSet = v12.settings().translate;
            const oldTrPrompt = v12.settings().trPrompt;
            const oldAccA = v12.get().accounts.A;
            const oldAccB = v12.get().accounts.B;
            const oldPostsLen = v12.get().posts.length;
            const trReqs = [];
            try {
                v12.settings().translate = true;
                v12.settings().trPrompt = '';
                v12.api.ConnectionManagerRequestService.sendRequest = async (_, msgs) => {
                    trReqs.push(msgs);
                    if (msgs[1].content.includes('[Alex Miller')) {
                        return { content: '1. [Alex Miller] @test 잘 지내?\n2. [Blair Carter] 잠깐만\n3. [공지] 내일 9시' };
                    }
                    if (msgs[1].content.includes('[Notice]')) return { content: '1. [공지] 내일 9시' };
                    return { content: '1. 잘 지내?' };
                };
                const itemSingle = { by: 'A', text: 'Hey @test doing okay?', ko: '' };
                await v12.translate([itemSingle]);
                assert.equal(itemSingle.ko, '잘 지내?');
                assert.match(trReqs[0][0].content, /Speaker: Alex Miller/);
                assert.doesNotMatch(trReqs[0][0].content, /marks a line break/);
                const itemMultiLine = { by: 'A', text: 'Line one\nLine two', ko: '' };
                await v12.translate([itemMultiLine]);
                assert.match(trReqs[1][0].content, /marks a line break/);
                const slashTodo = [
                    { text: 'a\nb', ko: '' },
                    { text: 'leading', ko: '' },
                    { text: 'trailing', ko: '' },
                    { text: '24/7 https://example.com/a', ko: '' },
                ];
                v12.readTr([
                    '1. 첫 줄  /  둘째 줄',
                    '2. / 앞쪽만 있음',
                    '3. 뒤쪽만 있음 /',
                    '4. 24/7 https://example.com/a 열려 있음',
                ].join('\n'), slashTodo, false);
                assert.equal(slashTodo[0].ko, '첫 줄\n둘째 줄');
                assert.equal(slashTodo[1].ko, '앞쪽만 있음');
                assert.equal(slashTodo[2].ko, '뒤쪽만 있음');
                assert.equal(slashTodo[3].ko, '24/7 https://example.com/a 열려 있음');
                const itemMultiA = { by: 'A', text: 'Hey @test doing okay?', ko: '' };
                const itemMultiB = { by: 'B', text: 'Hold on', ko: '' };
                const itemMultiC = { by: 'A', text: '[Notice] Tomorrow at 9', ko: '' };
                await v12.translate([itemMultiA, itemMultiB, itemMultiC]);
                assert.match(trReqs[2][0].content, /do NOT include the \[Speaker\] label/);
                assert.match(trReqs[2][1].content, /1\. \[Alex Miller/);
                assert.match(trReqs[2][1].content, /2\. \[Blair Carter/);
                assert.equal(itemMultiA.ko, '@test 잘 지내?');
                assert.equal(itemMultiB.ko, '잠깐만');
                assert.equal(itemMultiC.ko, '[공지] 내일 9시');
                const retryPost = { id: 'p_retry_notice', by: 'A', text: '[Notice] Tomorrow at 9', ko: '', at: Date.now() - 1000, likes: 0 };
                v12.get().posts.push(retryPost);
                await v12.retryTranslation('p_retry_notice');
                assert.equal(retryPost.ko, '[공지] 내일 9시');
                assert.match(trReqs[3][0].content, /Speaker: Alex Miller/);
            } finally {
                v12.api.ConnectionManagerRequestService.sendRequest = oldSendTr;
                v12.settings().translate = oldTrSet;
                v12.settings().trPrompt = oldTrPrompt;
                if (oldAccA) v12.get().accounts.A = oldAccA;
                if (oldAccB) v12.get().accounts.B = oldAccB;
                v12.get().posts.length = oldPostsLen;
            }
            console.log('PASS: Switter default translation prompt, confirmedGenderOf ambiguity guard, [공지] preservation, and retryTranslation');
        }

        // #23/#24 스위터 재번역(기존 번역 교체·동일 결과·실패/삭제/OFF 보호·중복 클릭·post-more 메뉴·sync 충돌·중복 생성 방지)
        {
            // (a) sync.js: 두 기기 ko 동시 변경 시 서버 확정(remote) 우선 + 좋아요/북마크 보존 + 원문 변경 보호
            const koBase = { ...empty(), posts: [{ id: 'p_ko1', by: 'A', text: 'Original post', ko: '이전 번역', at: 1000, likedBy: [], savedBy: [] }] };
            const koLocal = copy(koBase);
            const koRemote = copy(koBase);
            koLocal.posts[0].ko = '기기1 번역';
            koLocal.posts[0].likedBy = ['me'];
            koRemote.posts[0].ko = '기기2 번역';
            koRemote.posts[0].savedBy = ['me'];
            const koMerged = merge(koBase, koLocal, koRemote);
            assert.equal(koMerged.posts[0].ko, '기기2 번역');
            assert.deepEqual(koMerged.posts[0].likedBy, ['me']);
            assert.deepEqual(koMerged.posts[0].savedBy, ['me']);

            const txtLocal = copy(koBase);
            const txtRemote = copy(koBase);
            txtLocal.posts[0].ko = '구버전 번역';
            txtRemote.posts[0].text = 'Edited remote post';
            txtRemote.posts[0].ko = '새 원문 번역';
            const txtMerged = merge(koBase, txtLocal, txtRemote);
            assert.equal(txtMerged.posts[0].ko, '새 원문 번역');

            // (b) 재번역(force: true) 성공/동일/실패/삭제 보호 + post-more 메뉴 노출(masterMode OFF)
            const oldSendRt = v12.api.ConnectionManagerRequestService.sendRequest;
            const oldTrSet = v12.settings().translate;
            const oldShowKo = v12.settings().showKo;
            const oldMaster = v12.settings().masterMode;
            const oldPostsLen = v12.get().posts.length;
            const oldSheet = v12.getView().sheet;
            let rtReplyText = '1. 새로운 번역이야';
            let rtShouldFail = false;
            let rtCalls = 0;
            try {
                v12.settings().translate = true;
                v12.settings().showKo = true;
                v12.settings().masterMode = false;
                v12.api.ConnectionManagerRequestService.sendRequest = async (_id, msgs) => {
                    rtCalls++;
                    if (rtShouldFail) throw Error('offline');
                    return { content: rtReplyText };
                };
                const existing = { id: 'p_force_rt', by: 'A', text: 'Re-translate me please', ko: '기존 번역이야', at: Date.now() - 2000, likes: 3 };
                v12.get().posts.push(existing);

                // masterMode OFF에서도 post-more에 '번역 다시 하기' 표시
                v12.setView({ sheet: { t: 'post-more', id: 'p_force_rt' } });
                const pmHtml = v12.sheetHtml();
                assert.match(pmHtml, /data-act="retranslate-post"/);
                assert.match(pmHtml, /번역 다시 하기/);

                // 중복 클릭 병합: 동시 2회 호출 시 번역 API 1회만 실행
                await Promise.all([
                    v12.retryTranslation('p_force_rt', { force: true }),
                    v12.retryTranslation('p_force_rt', { force: true }),
                ]);
                assert.equal(rtCalls, 1);
                assert.equal(existing.ko, '새로운 번역이야');
                assert(existing.koUpdatedAt > 0);
                assert.equal(existing.likes, 3);

                // 실패 시 기존 번역 유지
                rtShouldFail = true;
                await v12.retryTranslation('p_force_rt', { force: true });
                assert.equal(existing.ko, '새로운 번역이야');

                // 동일 결과 시 기존 번역 유지
                rtShouldFail = false;
                rtReplyText = '1. 새로운 번역이야';
                await v12.retryTranslation('p_force_rt', { force: true });
                assert.equal(existing.ko, '새로운 번역이야');

                // (c) directPost 3초 내 동일 본문 중복 등록 차단
                const dupBefore = v12.get().posts.length;
                v12.directPost('me', 'Duplicate check hello!');
                v12.directPost('me', 'Duplicate check hello!');
                assert.equal(v12.get().posts.length, dupBefore + 1);

                // (d) toggleDraft 동시 2캐릭터 생성 차단 + pick 시트 흐림 표시 + 취소 후 해제
                let holdResolve;
                const holdGate = new Promise((res) => { holdResolve = res; });
                let draftCalls = 0;
                v12.api.ConnectionManagerRequestService.sendRequest = async () => {
                    draftCalls++;
                    await holdGate;
                    return { content: '**Alex Miller** @alexm · 10:00\nSingle concurrent post.' };
                };
                v12.toggleDraft('A');
                v12.setView({ sheet: { t: 'pick' } });
                const pickHtml = v12.sheetHtml();
                assert.match(pickHtml, /data-now="A"[^>]*>.*취소/s);
                assert.match(pickHtml, /data-now="B"[^>]*style="opacity:\.45"/);
                v12.toggleDraft('B');
                assert.match(v12.sheetHtml(), /data-now="A"[^>]*>.*취소/s);
                assert.match(v12.sheetHtml(), /data-now="B"[^>]*style="opacity:\.45"/);
                assert(draftCalls <= 1, `expected at most 1 concurrent draft call, got ${draftCalls}`);
                v12.toggleDraft('A');
                holdResolve();
                await new Promise((r) => setTimeout(r, 40));
                assert.doesNotMatch(v12.sheetHtml(), /취소/);

                // (e) 설정 → 자동 활동 → 계정별 자동 게시 접기/펼치기 및 계정 설정 연동
                const prevOpenSec = v12.getView().openSec;
                const curA = v12.get().accounts.A;
                const curB = v12.get().accounts.B;
                const savedAutoA = curA?.auto;
                const savedAutoB = curB?.auto;
                try {
                    if (curA) curA.auto = true;
                    if (curB) curB.auto = false;
                    v12.setView({ openSec: { notify: false, prompt: false, adv: false, autoChars: false } });
                    const closedHtml = v12.settingsPage();
                    assert.match(closedHtml, /data-sec="autoChars"/);
                    if (curA && curB) assert.match(closedHtml, /\d+\/\d+명/);
                    v12.setView({ openSec: { notify: false, prompt: false, adv: false, autoChars: true } });
                    const openHtml = v12.settingsPage();
                    if (curA) {
                        assert.match(openHtml, /data-acc="A" data-field="auto" checked/);
                        assert.match(openHtml, /data-acc="A" data-field="autoReply"/);
                    }
                    if (curB) {
                        assert.match(openHtml, /data-acc="B" data-field="auto"\s*>/);
                        assert.match(openHtml, /data-acc="B" data-field="autoReply"/);
                    }
                    assert.match(openHtml, /<span>글<\/span>/);
                    assert.match(openHtml, /<span>댓글<\/span>/);
                    assert.match(openHtml, /data-set="autoReply"/);
                    assert.match(openHtml, /data-sec="accLangs"/);
                    assert.match(openHtml, /data-sec="storyChars"/);
                    v12.setView({ openSec: { notify: false, prompt: false, adv: false, autoChars: false, storyChars: true, accLangs: true } });
                    const extraHtml = v12.settingsPage();
                    if (curA) {
                        assert.match(extraHtml, /data-acc="A" data-field="storyRef"/);
                        assert.match(extraHtml, /data-acc="A" data-field="lang"/);
                    }
                    const prevGlobalReply = v12.settings().autoReply;
                    try {
                        v12.settings().autoReply = false;
                        const blocked = v12.pickRepliers({ id: 'p_global_off', by: 'me', text: 'hi @alexm' });
                        assert.deepEqual(blocked.keys, []);
                        assert.deepEqual(blocked.backTo, []);
                    } finally {
                        v12.settings().autoReply = prevGlobalReply;
                    }
                } finally {
                    v12.setView({ openSec: prevOpenSec });
                    if (curA) curA.auto = savedAutoA;
                    if (curB) curB.auto = savedAutoB;
                }
            } finally {
                v12.api.ConnectionManagerRequestService.sendRequest = oldSendRt;
                v12.settings().translate = oldTrSet;
                v12.settings().showKo = oldShowKo;
                v12.settings().masterMode = oldMaster;
                v12.get().posts.length = oldPostsLen;
                v12.setView({ sheet: oldSheet });
            }
            console.log('PASS: Switter retranslation (force/coalesce/fail/same/post-more), sync ko conflict merge, duplicate post guard');
        }

        // #25 스위터 리뷰 수정 회귀 테스트(대괄호 일괄 제거·마크다운 제거·임의 위치 추측 제거·중복 판정 완화·2회차 본편 지침·재생성 시간/원인 분리)
        {
            // (a) AI 출력 대괄호 태그 일괄 제거 + 마크다운 선행 제거 + 표시 단계 보존
            assert.equal(v12.stripBracketTags('[Dorm]'), '');
            assert.equal(v12.stripBracketTags('[Cafe]'), '');
            assert.equal(v12.stripBracketTags('[공지] 내일 아침 9시'), '내일 아침 9시');
            assert.equal(v12.stripBracketTags('[긴급]'), '');
            assert.equal(v12.stripBracketTags('[Notice] class cancelled'), 'class cancelled');
            assert.equal(v12.stripBracketTags('hello\n[spoilers ahead]'), 'hello');
            assert.equal(v12.stripBracketTags('Good night\n[Mood: sleepy]\n[Photo]\n[Place: Dorm]'), 'Good night');
            assert.equal(v12.stripMarkdown('See [docs](https://example.com) now'), 'See docs now');
            assert.equal(v12.stripMarkdown('![pic](https://example.com/a.png)'), 'pic');
            assert.equal(
                v12.stripMarkdown('***bold italic*** **bold** __under__ ~~strike~~ *italic* _em_ `code`'),
                'bold italic bold under strike italic em code',
            );
            assert.equal(v12.stripMarkdown('## Heading line'), 'Heading line');
            assert.equal(
                v12.stripMarkdown('#hashtag @rhodes_rush 2 * 3 안녕~~ ^_^ [공지] https://example.com'),
                '#hashtag @rhodes_rush 2 * 3 안녕~~ ^_^ [공지] https://example.com',
            );
            assert.equal(v12.replyText('**check** [docs](https://example.com) [Location: Cafe]\n[Dorm]'), 'check docs');
            assert.match(v12.renderTextWithMentions('[공지] 내일 9시'), /\[공지\] 내일 9시/);

            const bracketSrcItem = [{ text: 'Plain text without brackets', ko: '' }];
            v12.readTr('1. **내일** *9시* [링크](https://example.com) `확인` [Dorm]', bracketSrcItem, false);
            assert.equal(bracketSrcItem[0].ko, '내일 9시 링크 확인');

            const bracketKeepItem = [{ text: '[Notice] Tomorrow at 9', ko: '' }];
            v12.readTr('1. [공지] 내일 9시', bracketKeepItem, false);
            assert.equal(bracketKeepItem[0].ko, '[공지] 내일 9시');

            const parsedMarkdown = v12.parseActivity('**Alex** @alexm · 10:00\n**중요** *안내* ~~취소~~ [문서](https://example.com) @rhodes_rush #tag 안녕~~\n[Dorm]');
            assert.deepEqual(parsedMarkdown[0].body, ['중요 안내 취소 문서 @rhodes_rush #tag 안녕~~']);
            assert.equal(parsedMarkdown[0].place || '', '');

            const parsedDorm = v12.parseActivity('**Alex** @alexm · 10:00\nhello\n[Dorm]');
            assert.deepEqual(parsedDorm[0].body, ['hello']);
            assert.equal(parsedDorm[0].place || '', '');

            const parsedSpoiler = v12.parseActivity('**Alex** @alexm · 10:00\nhello\n[spoilers ahead]');
            assert.deepEqual(parsedSpoiler[0].body, ['hello']);
            assert.equal(parsedSpoiler[0].place || '', '');

            const parsedMeta = v12.parseActivity('**Alex** @alexm · 10:00\nhello\n[Place: Dorm]\n[Location: Cafe]\n[Mood: sleepy]\n[Photo]');
            assert.deepEqual(parsedMeta[0].body, ['hello']);
            assert.equal(parsedMeta[0].place, 'Dorm');

            // (b) 1.3.3 중복 검사: 완전 동일 원글만 차단, 공백 정리만 적용, 대소문자·문장부호·이모지·유사 문장은 허용
            assert.equal(v12.isExactDuplicatePost('커피 마시고 싶다', ['커피 마시고 싶다']), true);
            assert.equal(v12.isExactDuplicatePost('  커피   마시고 싶다  ', ['커피 마시고 싶다']), true);
            for (const [prev, next] of [
                ['커피 마시고 싶다', '커피 마시고 싶다…'],
                ['걍 검은색 입을걸', '검은색 입을걸 그랬나'],
                ['shut up', 'SHUT UP'],
                ['오늘도 피곤하다', '오늘도 피곤하다 😭'],
                ['내일 축제 정말 기대된다', '내일 축제 결국 취소됐다'],
                ['black shirt looks great', 'black shirt got ruined today'],
                ['I cannot believe we actually stayed up until 3am talking about everything.', 'I cannot believe we actually stayed up until 3am talking about everything!'],
                ['Still thinking about that quiet rainy walk past the old station bakery tonight', 'Really still thinking about that quiet rainy walk past the old station bakery tonight with warm bread'],
            ]) {
                assert.equal(v12.isExactDuplicatePost(next, [prev]), false, `should allow: ${prev} vs ${next}`);
            }

            // (c) 2회차 본편 지침 문구 확인
            assert(!/unrelated/i.test(v12.SW_STORY_SECOND_RULE));
            assert.match(v12.SW_STORY_SECOND_RULE, /Stay grounded in the latest experience/);

            // (d) 1.3.3 중복 재생성 제거, 부작용 차단, 복수 활동 유지, 수동 토스트, 응답 오류 재시도, generationId 차감
            const oldSendDup = v12.api.ConnectionManagerRequestService.sendRequest;
            const oldTrDup = v12.settings().translate;
            const oldMasterDup = v12.settings().masterMode;
            const oldAutoReplyDup = v12.settings().autoReply;
            const oldPhotoAutoDup = v12.settings().photoAuto;
            const oldSheetDup = v12.getView().sheet;
            const oldPostsLenDup = v12.get().posts.length;
            const accADup = v12.get().accounts.A;
            const oldJobDup = accADup?.job;
            const oldStoryCountDup = accADup?.storyGenCount;
            const oldStorySigDup = accADup?.storyGenSig;
            const oldStoryUseDup = accADup?.storyUse ? { ...accADup.storyUse } : undefined;
            const oldUsedKwDup = accADup?.usedKw ? [...accADup.usedKw] : undefined;
            const dupPromptCalls = [];
            let trCallCount = 0;
            let replyCallCount = 0;
            let dupPlan = [];
            const seedText = 'Exact duplicate check seed post for 133 test.';
            const otherSeed = { id: 'p_dup_other_133', by: 'B', text: 'Lovely evening out', at: Date.now() - 4000, likes: 0, likedBy: [] };
            v12.get().posts.push(
                { id: 'p_dup_seed_133', by: 'A', text: seedText, at: Date.now() - 5000, likes: 0 },
                otherSeed,
            );
            v12.settings().translate = true;
            v12.settings().masterMode = false;
            v12.settings().autoReply = true;
            v12.settings().photoAuto = false;
            v12.api.ConnectionManagerRequestService.sendRequest = async (_, messages) => {
                const sysText = String(messages?.[0]?.content || '');
                const userText = String(messages?.[1]?.content || '');
                if (sysText.includes('Translate posts')) { trCallCount++; return { content: '1. 번역됨' }; }
                if (sysText.includes('"replies"') || userText.includes('<participants>')) { replyCallCount++; return { content: '{"replies":[]}' }; }
                dupPromptCalls.push(messages);
                const next = dupPlan.shift() ?? '';
                if (next instanceof Error) throw next;
                return { content: next };
            };
            const runDraftWithJob = async (job, force = true) => {
                v12.drafting.set('A', job);
                accADup.job = job.id;
                try {
                    return await v12.draft('A', force, job);
                } finally {
                    v12.drafting.delete('A');
                    if (oldJobDup === undefined) delete accADup.job; else accADup.job = oldJobDup;
                }
            };
            try {
                // 4, 5, 8: 완전 동일 중복 시 LLM 1회만, 번역·사진·댓글 호출 0회, storyGenCount/storyUse/글감 미소비
                const beforeCount = Number(accADup.storyGenCount || 0);
                const beforeUse = JSON.stringify(accADup.storyUse || {});
                const beforeKw = JSON.stringify(accADup.usedKw || []);
                dupPromptCalls.length = 0; trCallCount = 0; replyCallCount = 0;
                dupPlan = [`**Alex Miller** @alexm · 10:00\n${seedText}`];
                const jobDropped = { id: 'job_dup_drop_133', ctrl: new AbortController(), startedAt: Date.now() };
                const droppedRes = await runDraftWithJob(jobDropped, true);
                assert.equal(droppedRes, null);
                assert.equal(jobDropped.droppedByDuplicate, true);
                assert.equal(dupPromptCalls.length, 1, 'duplicate must NOT trigger second LLM call');
                assert.equal(trCallCount, 0, 'dropped duplicate must NOT call translation');
                assert.equal(replyCallCount, 0, 'dropped duplicate must NOT trigger replies');
                assert.equal(Number(accADup.storyGenCount || 0), beforeCount);
                assert.equal(JSON.stringify(accADup.storyUse || {}), beforeUse);
                assert.equal(JSON.stringify(accADup.usedKw || []), beforeKw);

                // 7: 일반 모드(masterMode=false)에서도 수동 중복 안내 토스트 표시 (격리 클라이언트)
                const t133 = client(new Map(), true, transport('toast133'));
                await t133.loadDb(true);
                t133.api.characters = [{ avatar: 'A', name: 'Alex Miller', description: 'chill student' }];
                t133.get().accounts.A = { handle: 'alexm', bio: 'hi', followers: 100, auto: true, perDay: 2 };
                t133.get().posts.push({ id: 'p_toast_seed_133', by: 'A', text: seedText, at: Date.now() - 5000, likes: 0 });
                t133.settings().translate = false;
                t133.settings().masterMode = false;
                t133.saveDb();
                await t133.writeDb();
                t133.settings().profile = 'p1';
                t133.api.extensionSettings.connectionManager = { profiles: [{ id: 'p1', name: 'mock' }], selectedProfile: 'p1' };
                t133.api.ConnectionManagerRequestService = { sendRequest: async () => ({ content: `**Alex Miller** @alexm · 10:00\n${seedText}` }) };
                const toasts133 = [];
                const origConsoleInfo = console.info;
                console.info = (...args) => { toasts133.push(args.join(' ')); origConsoleInfo(...args); };
                try {
                    t133.toggleDraft('A');
                    for (let i = 0; i < 120 && t133.drafting.has('A'); i++) await new Promise((r) => setTimeout(r, 10));
                    await t133.wait();
                    assert(toasts133.some((m) => m.includes('최근에 같은 글을 올렸어요.')), `expected manual dup toast, got ${JSON.stringify(toasts133)}`);
                } finally {
                    console.info = origConsoleInfo;
                    t133.close();
                }

                // 6: 자동 복수 활동 3개 중 1개만 중복 + 동일 응답 내 동일 원글 2개
                v12.settings().translate = false;
                dupPromptCalls.length = 0;
                dupPlan = [
                    [
                        `**Alex Miller** @alexm · 10:00\n${seedText}`,
                        '***',
                        '**Alex Miller** @alexm · 10:01\nUnique auto post 133.',
                        '***',
                        '**Alex Miller** @alexm · 10:02\nUnique auto post 133.',
                    ].join('\n'),
                ];
                const lenBeforeAuto = v12.get().posts.length;
                const jobAutoMulti = { id: 'job_auto_multi_133', ctrl: new AbortController(), startedAt: Date.now() };
                const autoMultiRes = await runDraftWithJob(jobAutoMulti, false);
                assert(autoMultiRes?.text === 'Unique auto post 133.');
                const addedAuto = v12.get().posts.slice(lenBeforeAuto);
                assert.equal(addedAuto.length, 1, 'duplicate against history and duplicate inside same response must both be dropped');
                assert.equal(dupPromptCalls.length, 1);
                assert(!('dupRetried' in (autoMultiRes.genInfo?.timing || {})));
                assert(!('dupRetryMs' in (autoMultiRes.genInfo?.timing || {})));
                assert(!('dupRetryWaitMs' in (autoMultiRes.genInfo?.timing || {})));
                assert(!('dupRetryRetries' in (autoMultiRes.genInfo?.timing || {})));
                assert(autoMultiRes.genInfo?.generationId, 'new post must carry generationId');

                // 9: 정상적인 빈 응답 재시도는 유지
                dupPromptCalls.length = 0;
                dupPlan = ['', '**Alex Miller** @alexm · 10:05\nRecovered after empty response.'];
                const jobEmpty = { id: 'job_empty_retry_133', ctrl: new AbortController(), startedAt: Date.now() };
                const recovered = await runDraftWithJob(jobEmpty, true);
                assert.equal(recovered?.text, 'Recovered after empty response.');
                assert.equal(dupPromptCalls.length, 2, 'empty response retry must remain intact');

                // SKIP은 droppedByDuplicate=false
                dupPromptCalls.length = 0;
                dupPlan = ['SKIP'];
                const jobSkip = { id: 'job_dup_skip_133', ctrl: new AbortController(), startedAt: Date.now() };
                const skipRes = await runDraftWithJob(jobSkip, false);
                assert.equal(skipRes, null);
                assert(!jobSkip.droppedByDuplicate);
                assert.equal(dupPromptCalls.length, 1);

                // 11, 12, 13: 복수 원글 generationId 공유 차감 + storyApplied=false 보호 + 구버전 게시물 및 timing 호환
                accADup.storyGenSig = 'sig_133';
                accADup.storyGenCount = 2;
                const pGen1 = { id: 'p_gen_133_a', by: 'A', text: 'g1', at: Date.now(), likes: 0, genInfo: { generationId: 'gid_133', storyApplied: true, storySig: 'sig_133', storyPolicy: 'free' } };
                const pGen2 = { id: 'p_gen_133_b', by: 'A', text: 'g2', at: Date.now(), likes: 0, genInfo: { generationId: 'gid_133', storyApplied: true, storySig: 'sig_133', storyPolicy: 'free' } };
                const pNoStory = { id: 'p_nostory_133', by: 'A', text: 'ns', at: Date.now(), likes: 0, genInfo: { generationId: 'gid_ns', storyApplied: false, storySig: '', storyPolicy: 'none' } };
                const pLegacy = {
                    id: 'p_legacy_133', by: 'A', text: 'old', at: Date.now(), likes: 0,
                    genInfo: { storySig: 'sig_133', storyPolicy: 'free', storyChars: 500, timing: { prepMs: 1, genMs: 2, dupRetried: true, dupRetryMs: 3, totalMs: 6 } },
                };
                v12.get().posts.push(pGen1, pGen2, pNoStory, pLegacy);

                v12.removePost('p_nostory_133');
                assert.equal(accADup.storyGenCount, 2, 'storyApplied=false must not decrement storyGenCount');

                v12.removePost('p_gen_133_a');
                assert.equal(accADup.storyGenCount, 2, 'deleting 1 of 2 sibling posts must keep storyGenCount');

                v12.removePost('p_gen_133_b');
                assert.equal(accADup.storyGenCount, 1, 'deleting last sibling post must decrement storyGenCount by 1');

                // 구버전 timing(dupRetried 포함) 마스터 모드 렌더링 오류 없음 + 중복 재생성 줄 미표시
                v12.settings().masterMode = true;
                v12.setView({ sheet: { t: 'gen-info', id: 'p_legacy_133' } });
                const legacyHtml = v12.sheetHtml();
                assert.match(legacyHtml, /글 생성 정보/);
                assert.doesNotMatch(legacyHtml, /중복 재생성/);

                // 구버전 generationId 없는 게시물 호환 차감
                v12.removePost('p_legacy_133');
                assert.equal(accADup.storyGenCount, 0, 'legacy post without generationId must still decrement by 1');
            } finally {
                v12.api.ConnectionManagerRequestService.sendRequest = oldSendDup;
                v12.settings().translate = oldTrDup;
                v12.settings().masterMode = oldMasterDup;
                v12.settings().autoReply = oldAutoReplyDup;
                v12.settings().photoAuto = oldPhotoAutoDup;
                v12.setView({ sheet: oldSheetDup });
                v12.get().posts.length = oldPostsLenDup;
                if (oldJobDup === undefined) delete accADup.job; else accADup.job = oldJobDup;
                if (oldStoryCountDup === undefined) delete accADup.storyGenCount; else accADup.storyGenCount = oldStoryCountDup;
                if (oldStorySigDup === undefined) delete accADup.storyGenSig; else accADup.storyGenSig = oldStorySigDup;
                if (oldStoryUseDup === undefined) delete accADup.storyUse; else accADup.storyUse = oldStoryUseDup;
                if (oldUsedKwDup === undefined) delete accADup.usedKw; else accADup.usedKw = oldUsedKwDup;
                v12.drafting.delete('A');
            }
            console.log('PASS: Switter 1.3.3 (exact duplicate only, no dup retry, manual toast, multi-post generationId delete, legacy compatibility)');

            // 1.3.3 추가 개발: 전역 설정 계정별 자동 활동(글·댓글·하루 글 수) + 계정별 페르소나 연결 회귀 테스트 18종
            const g133 = client(new Map(), true, transport('global133'));
            try {
                await g133.loadDb(true);
                g133.api.characters = [
                    { avatar: 'A', name: 'Ajax Darkh', description: 'loud friend' },
                    { avatar: 'B', name: 'David Kim', description: 'calm roommate' },
                ];
                g133.api.powerUserSettings = {
                    personas: { 'june_1.png': 'June', 'june_2.png': 'June', 'alice.png': 'Alice' },
                    persona_descriptions: {
                        'june_1.png': { description: 'first June', connections: [{ type: 'character', id: 'A' }] },
                        'june_2.png': { description: 'second June', connections: [] },
                        'alice.png': { description: 'Alice', connections: [] },
                    },
                };
                g133.get().accounts = {
                    A: { handle: 'king.ajax', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true },
                    B: { handle: 'david', bio: 'hi', auto: true, autoReply: false, perDay: 1.5, storyRef: true },
                    'persona:june_1.png': { handle: 'june1', bio: 'p1', auto: false, autoReply: true, perDay: 1, storyRef: false },
                };
                g133.settings().auto = true;
                g133.settings().autoReply = true;
                g133.attach({ hidden: true, contains: () => true, setAttribute: () => {}, querySelector: () => null, querySelectorAll: () => [] });

                // 1, 2, 3, 4, 5: 글·댓글 토글, 하루 글 수 독립 변경, 0~6/0.5 단위, 글 OFF 후 유지, 순서(글→댓글→하루 글 수)
                const clickStep = async (key, step) => {
                    const fakeBtn = { disabled: false, dataset: { step: String(step), stepKey: key } };
                    await g133.onClick({ target: { closest: () => fakeBtn }, preventDefault: () => {} });
                };
                const fireChange = async (el) => {
                    await g133.onChange({ target: el });
                };
                g133.setView({ openSec: { autoChars: true, personaLinks: true, storyChars: false, notify: false, prompt: false, adv: false, accLangs: false }, sheet: null });
                const openHtml1 = g133.settingsPage();
                assert.match(openHtml1, /data-acc="A" data-field="auto"[\s\S]*data-acc="A" data-field="autoReply"[\s\S]*data-step-key="A"/);
                assert.match(openHtml1, /2\/3명/); // A(2), B(1.5) 활성; persona(auto:false) 제외

                // 1: 특정 계정 글 토글 OFF (다른 계정 영향 없음, perDay 보존)
                await fireChange({ type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'A', field: 'auto' } });
                assert.equal(g133.get().accounts.A.auto, false);
                assert.equal(g133.get().accounts.A.perDay, 2);
                assert.equal(g133.get().accounts.B.auto, true);
                assert.match(g133.settingsPage(), /sw-per-day compact is-off/);
                assert.match(g133.settingsPage(), /1\/3명/);

                // 5: 글 다시 ON 시 기존 글 수 유지
                await fireChange({ type: 'checkbox', tagName: 'INPUT', checked: true, dataset: { acc: 'A', field: 'auto' } });
                assert.equal(g133.get().accounts.A.auto, true);
                assert.equal(g133.get().accounts.A.perDay, 2);

                // 2: 특정 계정 댓글 토글 변경
                await fireChange({ type: 'checkbox', tagName: 'INPUT', checked: true, dataset: { acc: 'B', field: 'autoReply' } });
                assert.equal(g133.get().accounts.B.autoReply, true);
                assert.equal(g133.get().accounts.A.autoReply, true);

                // 3, 4: 하루 글 수 0.5 단위 증감, 0~6 클램프, perDaySet=true, 다른 계정 영향 없음, 0이면 활성 카운트 제외
                await clickStep('A', 0.5);
                assert.equal(g133.get().accounts.A.perDay, 2.5);
                assert.equal(g133.get().accounts.A.perDaySet, true);
                assert.equal(g133.get().accounts.B.perDay, 1.5);
                for (let i = 0; i < 12; i++) await clickStep('A', 0.5);
                assert.equal(g133.get().accounts.A.perDay, 6);
                for (let i = 0; i < 16; i++) await clickStep('B', -0.5);
                assert.equal(g133.get().accounts.B.perDay, 0);
                assert.match(g133.settingsPage(), /1\/3명/); // B perDay=0 → 활성 카운트 제외

                // 6, 7: 전역 ↔ 개별 설정 반영
                const editA = g133.editSheet('A');
                assert.match(editA, /data-step-key="A"/);
                assert.match(editA, /<b>6개<\/b>/);
                g133.setView({ sheet: { t: 'edit', key: 'A' } });
                await g133.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: '-0.5' } }) }, preventDefault: () => {} });
                assert.equal(g133.get().accounts.A.perDay, 5.5);
                assert.match(g133.settingsPage(), /<b>5\.5<\/b>/);

                // 8: 성격 추천 재분석 시 수동 지정 글 수 보존 (perDaySet=true)
                const oldSendH = g133.api.ConnectionManagerRequestService?.sendRequest;
                g133.settings().profile = 'p1';
                g133.api.extensionSettings.connectionManager = { profiles: [{ id: 'p1', name: 'mock' }], selectedProfile: 'p1' };
                g133.api.ConnectionManagerRequestService = {
                    sendRequest: async () => ({ content: '{"known":50,"stranger":10,"perDay":1,"why":"test"}' }),
                };
                try {
                    await g133.decideHabits('A');
                    assert.equal(g133.get().accounts.A.perDay, 5.5, 'perDaySet=true must preserve manual perDay');
                    assert.equal(g133.get().accounts.A.perDayRec, 1);
                } finally {
                    if (oldSendH) g133.api.ConnectionManagerRequestService.sendRequest = oldSendH;
                }

                // 9: 전체 자동 게시/자동 답글 OFF 시 계정별 설정값 유지
                g133.settings().auto = false;
                g133.settings().autoReply = false;
                assert.equal(g133.get().accounts.A.auto, true);
                assert.equal(g133.get().accounts.A.perDay, 5.5);
                assert.equal(g133.get().accounts.B.autoReply, true);
                g133.settings().auto = true;
                g133.settings().autoReply = true;

                // 10, 11, 12, 13: 전역 페르소나 목록(페르소나 계정 제외), 동명이인 식별자 구분, 전역→개별 반영, 자동 연결 복귀
                const pHtml = g133.settingsPage();
                assert.match(pHtml, /계정별 페르소나 연결/);
                assert.match(pHtml, /2명/); // A, B만 (persona:june_1.png 제외)
                assert.match(pHtml, /value="june_1\.png"/);
                assert.match(pHtml, /value="june_2\.png"/);
                assert.doesNotMatch(pHtml, /sw-persona-row[\s\S]*@june1/);

                // 14, 15: 페르소나 변경 시 캐시·pairNotes 무효화 및 이전 페르소나 메모 혼입 방지
                g133.pairNotes.set(g133.noteKey('A', 'persona:june_1.png'), { text: 'OLD_JUNE_NOTE', at: Date.now() });
                await fireChange({ type: 'select-one', tagName: 'SELECT', value: 'june_2.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(g133.get().accounts.A.persona, 'june_2.png');
                assert.equal(g133.pairNotes.size, 0, 'changing persona must clear pairNotes');
                assert.match(g133.personaGroup('A', g133.get().accounts.A), /value="june_2\.png" selected/);

                // 12: 직접 지정 해제 → 자동 연결 복귀 (june_1.png)
                await fireChange({ type: 'select-one', tagName: 'SELECT', value: '', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(g133.get().accounts.A.persona, '');
                assert.equal(g133.connectedPersona('A'), 'june_1.png');
                assert.equal(g133.linkedPersonaKey('A'), 'persona:june_1.png');
                assert.match(g133.settingsPage(), /자동 \(June\)/);

                // 16: 다른 기기에서 변경한 계정 설정 동기화(mergeForSave)
                const baseDb = JSON.parse(JSON.stringify(g133.get()));
                const localDb = JSON.parse(JSON.stringify(g133.get()));
                const remoteDb = JSON.parse(JSON.stringify(g133.get()));
                remoteDb.accounts.A.perDay = 3.5;
                remoteDb.accounts.A.persona = 'alice.png';
                const merged133 = g133.mergeForSave(baseDb, localDb, remoteDb);
                assert.equal(merged133.accounts.A.perDay, 3.5);
                assert.equal(merged133.accounts.A.persona, 'alice.png');

                // 17: 100개 계정에서 접힌 설정 목록 HTML 생성 생략
                const savedAccs = g133.get().accounts;
                const savedChars = g133.api.characters;
                g133.api.characters = Array.from({ length: 100 }, (_, i) => ({ avatar: `C${i}`, name: `Char ${i}`, description: '' }));
                g133.get().accounts = Object.fromEntries(g133.api.characters.map((c, i) => [c.avatar, { handle: `c${i}`, auto: true, perDay: 1 }]));
                g133.setView({ openSec: { autoChars: false, personaLinks: false, storyChars: false, notify: false, prompt: false, adv: false, accLangs: false } });
                const collapsedHtml = g133.settingsPage();
                assert.match(collapsedHtml, /100\/100명/);
                assert.doesNotMatch(collapsedHtml, /sw-auto-row/);
                assert.doesNotMatch(collapsedHtml, /sw-persona-row/);
                g133.api.characters = savedChars;
                g133.get().accounts = savedAccs;

                // 18: 기존 저장 데이터 마이그레이션 없이 정상 동작 (perDaySet·autoReply·persona 누락)
                g133.get().accounts.Legacy = { handle: 'legacy', auto: true, perDay: 1 };
                g133.api.characters.push({ avatar: 'Legacy', name: 'Legacy Char', description: '' });
                g133.setView({ openSec: { autoChars: true, personaLinks: true, storyChars: false, notify: false, prompt: false, adv: false, accLangs: false } });
                const legHtml = g133.settingsPage();
                assert.match(legHtml, /Legacy Char/);
                assert.match(legHtml, /data-step-key="Legacy"/);
                console.log('PASS: Switter 1.3.3 global settings (auto activity 글/댓글/하루글수, persona links, cache invalidation, sync, 100-account lazy render, legacy)');
            } finally {
                g133.close();
            }

            // 1.3.3 추가 개발: 생성 중 페르소나 변경 잠금 (수동·자동·취소·실패·완료·busyUntil·만료·서버 변경 폐기)
            const pl = client(new Map(), true, transport('personaLock133'));
            try {
                await pl.loadDb(true);
                pl.api.characters = [
                    { avatar: 'A', name: 'Ajax Darkh', description: 'loud friend' },
                    { avatar: 'B', name: 'David Kim', description: 'calm roommate' },
                ];
                pl.api.powerUserSettings = {
                    personas: { 'june_1.png': 'June', 'june_2.png': 'June 2', 'alice.png': 'Alice' },
                    persona_descriptions: {
                        'june_1.png': { description: 'first June', connections: [{ type: 'character', id: 'A' }] },
                        'june_2.png': { description: 'second June', connections: [] },
                        'alice.png': { description: 'Alice', connections: [] },
                    },
                };
                pl.get().offAt = 0;
                pl.get().accounts = {
                    A: { handle: 'king.ajax', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: 'june_1.png', nextAt: 0 },
                    B: { handle: 'david', bio: 'hi', auto: true, autoReply: true, perDay: 1, storyRef: true, persona: '', nextAt: Date.now() + 86400_000 },
                };
                pl.settings().enabled = true;
                pl.settings().auto = true;
                pl.settings().autoReply = true;
                pl.settings().activeStart = 0;
                pl.settings().activeEnd = 24;
                pl.settings().timeMode = 'me';
                pl.settings().translate = false;
                pl.settings().profile = 'p1';
                pl.api.extensionSettings.connectionManager = { profiles: [{ id: 'p1', name: 'mock' }], selectedProfile: 'p1' };
                pl.saveDb();
                await pl.writeDb();
                pl.attach({ hidden: true, contains: () => true, setAttribute: () => {}, querySelector: () => null, querySelectorAll: () => [] });
                pl.setView({ openSec: { autoChars: true, personaLinks: true, storyChars: false, notify: false, prompt: false, adv: false, accLangs: false }, sheet: null });

                const waitTick = () => new Promise((r) => setTimeout(r, 30));
                const waitFor = async (fn, ms = 2000) => {
                    const start = Date.now();
                    while (!fn()) {
                        if (Date.now() - start > ms) throw new Error('waitFor timeout');
                        await new Promise((r) => setTimeout(r, 15));
                    }
                };
                const plChange = (el) => pl.onChange({ target: el });
                const plStep = (key, step) => pl.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: String(step), stepKey: key } }) }, preventDefault: () => {} });
                const assertLockedUI = (key, expectedLocked) => {
                    const gHtml = pl.settingsPage();
                    const iHtml = pl.personaGroup(key, pl.get().accounts[key]);
                    const reDisabled = new RegExp(`data-acc="${key}" data-field="persona" disabled`);
                    const reBusySpan = new RegExp(`sw-persona-ctl is-busy[\\s\\S]*?data-acc="${key}" data-field="persona" disabled[\\s\\S]*?생성 중`);
                    if (expectedLocked) {
                        assert.match(gHtml, reDisabled, `global select for ${key} must be disabled`);
                        assert.match(gHtml, reBusySpan, `global UI for ${key} must show 생성 중`);
                        assert.match(iHtml, reDisabled, `individual select for ${key} must be disabled`);
                        assert.match(iHtml, reBusySpan, `individual UI for ${key} must show 생성 중`);
                    } else {
                        assert.doesNotMatch(gHtml, reDisabled, `global select for ${key} must be enabled`);
                        assert.doesNotMatch(iHtml, reDisabled, `individual select for ${key} must be enabled`);
                        assert.doesNotMatch(iHtml, /생성 중/, `individual UI for ${key} must not show 생성 중`);
                    }
                };

                let resolveSend = null;
                let rejectSend = null;
                let onSendCalled = null;
                pl.api.ConnectionManagerRequestService = {
                    sendRequest: async () => new Promise((res, rej) => {
                        resolveSend = res;
                        rejectSend = rej;
                        onSendCalled?.();
                    }),
                };

                // 1) 수동 생성 중 잠금 (전역·개별) + A 페르소나 변경 차단
                const manualCalled = new Promise((r) => { onSendCalled = r; });
                pl.toggleDraft('A');
                await manualCalled;
                assert.equal(pl.isAccountDrafting('A'), true);
                assert.equal(pl.isAccountDrafting('B'), false);
                assertLockedUI('A', true);
                assertLockedUI('B', false);
                const blockedSel = { type: 'select-one', tagName: 'SELECT', value: 'alice.png', dataset: { acc: 'A', field: 'persona' } };
                await plChange(blockedSel);
                assert.equal(pl.get().accounts.A.persona, 'june_1.png');
                assert.equal(blockedSel.value, 'june_1.png');

                // 2) A 생성 중 다른 계정 B 페르소나 및 A의 다른 설정(auto/autoReply/perDay) 정상 변경
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_2.png', dataset: { acc: 'B', field: 'persona' } });
                assert.equal(pl.get().accounts.B.persona, 'june_2.png');
                await plChange({ type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'A', field: 'auto' } });
                assert.equal(pl.get().accounts.A.auto, false);
                await plChange({ type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'A', field: 'autoReply' } });
                assert.equal(pl.get().accounts.A.autoReply, false);
                await plStep('A', 0.5);
                assert.equal(pl.get().accounts.A.perDay, 2.5);

                // 3) 취소 후 잠금 해제 및 변경 허용
                pl.toggleDraft('A'); // abort
                resolveSend?.({ content: '**Ajax Darkh** @king.ajax · 10:00\nCancelled post' });
                await waitTick();
                assert.equal(pl.isAccountDrafting('A'), false);
                assertLockedUI('A', false);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_2.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'june_2.png');

                // 4) 실패 후 잠금 해제 및 변경 허용
                const failCalled = new Promise((r) => { onSendCalled = r; });
                pl.toggleDraft('A');
                await failCalled;
                assertLockedUI('A', true);
                rejectSend?.(new Error('network boom'));
                await waitFor(() => !pl.isAccountDrafting('A'));
                assertLockedUI('A', false);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'alice.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'alice.png');

                // 5) 자동 생성(tick) 중 잠금 + 완료 후 해제
                pl.get().accounts.A.auto = true;
                pl.get().accounts.A.nextAt = 0;
                const autoCalled = new Promise((r) => { onSendCalled = r; });
                const tickDone = pl.tick();
                await autoCalled;
                assert.equal(pl.isAccountDrafting('A'), true);
                assertLockedUI('A', true);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_1.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'alice.png');
                resolveSend?.({ content: '**Ajax Darkh** @king.ajax · 10:05\nAuto post ok' });
                await tickDone;
                assert.equal(pl.isAccountDrafting('A'), false);
                assertLockedUI('A', false);
                assert.equal(pl.get().posts.filter((p) => p.text === 'Auto post ok').length, 1);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_1.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'june_1.png');

                // 6) 다중 기기 예약(busyUntil) 잠금 + 만료된 예약 해제
                pl.get().accounts.A.busyUntil = Date.now() + 60_000;
                assert.equal(pl.isAccountDrafting('A'), true);
                assertLockedUI('A', true);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_2.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'june_1.png');
                pl.get().accounts.A.busyUntil = Date.now() - 1000;
                assert.equal(pl.isAccountDrafting('A'), false);
                assertLockedUI('A', false);
                await plChange({ type: 'select-one', tagName: 'SELECT', value: 'june_2.png', dataset: { acc: 'A', field: 'persona' } });
                assert.equal(pl.get().accounts.A.persona, 'june_2.png');
                delete pl.get().accounts.A.busyUntil;

                // 7) 생성 도중 서버 변경으로 페르소나가 달라진 경우 최종 게시 직전 폐기
                pl.saveDb();
                await pl.writeDb();
                const postsBefore = pl.get().posts.length;
                const raceCalled = new Promise((r) => { onSendCalled = r; });
                const raceJob = { id: 'race-job', ctrl: new AbortController(), startedAt: Date.now() };
                pl.drafting.set('A', raceJob);
                await pl.reserve('A', raceJob);
                const racePromise = pl.draft('A', true, raceJob);
                await raceCalled;
                pl.get().accounts.A.persona = 'alice.png'; // 서버 동기화로 변경된 상황 모사
                resolveSend?.({ content: '**Ajax Darkh** @king.ajax · 10:10\nStale persona post' });
                const raceRes = await racePromise;
                pl.drafting.delete('A');
                await pl.release('A', raceJob);
                assert.equal(raceRes, null, 'draft must abort posting when persona changed mid-flight');
                assert.equal(pl.get().posts.length, postsBefore, 'stale post must not be pushed');

                console.log('PASS: Switter 1.3.3 persona lock while drafting (manual, auto, cancel, fail, busyUntil, expired, mid-flight persona mismatch)');
            } finally {
                pl.close();
            }

            // 1.3.3 성능 최적화: 설정 부분 갱신·접기/펼치기 부분 갱신·이미지 Observer·무변경 applyServer 차단
            const origIO = globalThis.IntersectionObserver;
            const origCreateElement = globalThis.document?.createElement;
            const ioInstances = [];
            class MockIO {
                constructor(cb, opts) {
                    this.cb = cb;
                    this.opts = opts;
                    this.observed = new Set();
                    this.unobserved = [];
                    this.disconnected = false;
                    ioInstances.push(this);
                }
                observe(el) { this.observed.add(el); }
                unobserve(el) { this.observed.delete(el); this.unobserved.push(el); }
                disconnect() { this.disconnected = true; this.observed.clear(); }
                trigger(targets) {
                    this.cb(targets.map((target) => ({ isIntersecting: true, target })), this);
                }
            }
            const makeClassList = (initial = '') => {
                const set = new Set(String(initial).split(/\s+/).filter(Boolean));
                return {
                    add: (...cs) => cs.forEach((c) => set.add(c)),
                    remove: (...cs) => cs.forEach((c) => set.delete(c)),
                    contains: (c) => set.has(c),
                    toggle: (c, force) => {
                        const on = force === undefined ? !set.has(c) : !!force;
                        if (on) set.add(c); else set.delete(c);
                        return on;
                    },
                    toString: () => [...set].join(' '),
                };
            };
            const makeMockEl = (tag, attrs = {}, ownerDocument = null) => {
                const attrMap = new Map(Object.entries(attrs));
                const ds = {};
                for (const [k, v] of attrMap) {
                    if (k.startsWith('data-')) {
                        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                        ds[camel] = v;
                    }
                }
                const el = {
                    tagName: tag.toUpperCase(),
                    dataset: ds,
                    classList: makeClassList(attrMap.get('class') || ''),
                    children: [],
                    parent: null,
                    textContent: '',
                    disabled: attrMap.has('disabled'),
                    checked: attrMap.has('checked'),
                    value: attrMap.get('value') || '',
                    scrollTop: 0,
                    ownerDocument,
                    isConnected: true,
                    get className() { return this.classList.toString(); },
                    set className(v) { this.classList = makeClassList(v); },
                    get src() { return attrMap.get('src') || ''; },
                    set src(v) { attrMap.set('src', String(v)); },
                    getAttribute(name) { return attrMap.has(name) ? attrMap.get(name) : null; },
                    setAttribute(name, v) { attrMap.set(name, String(v)); },
                    appendChild(child) { child.parent = this; this.children.push(child); return child; },
                    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const match = (n) => {
                            if (sel === '.sw-settings-avatar' || sel === '.sw-settings-avatar[data-avatar-key]') return n.classList.contains('sw-settings-avatar') && (!sel.includes('[') || 'avatarKey' in n.dataset);
                            if (sel === '.sw-per-day b') return n.tagName === 'B' && n.parent?.classList.contains('sw-per-day');
                            if (sel === '.sw-per-day') return n.classList.contains('sw-per-day');
                            if (sel === '.sw-persona-ctl') return n.classList.contains('sw-persona-ctl');
                            if (sel === '.sw-persona-busy') return n.classList.contains('sw-persona-busy');
                            if (sel === '.chev') return n.classList.contains('chev');
                            if (sel === '[data-account-row]') return 'accountRow' in n.dataset;
                            if (sel === 'input[data-field="auto"]') return n.tagName === 'INPUT' && n.dataset.field === 'auto';
                            if (sel === 'input[data-field="autoReply"]') return n.tagName === 'INPUT' && n.dataset.field === 'autoReply';
                            if (sel === 'input[data-field="storyRef"]') return n.tagName === 'INPUT' && n.dataset.field === 'storyRef';
                            if (sel === 'select[data-field="persona"]') return n.tagName === 'SELECT' && n.dataset.field === 'persona';
                            if (sel === 'select[data-field="lang"]') return n.tagName === 'SELECT' && n.dataset.field === 'lang';
                            const mSecBody = sel.match(/^\[data-section-body="([^"]+)"\]$/);
                            if (mSecBody) return n.dataset.sectionBody === mSecBody[1];
                            const mSecVal = sel.match(/^\[data-section-val="([^"]+)"\]$/);
                            if (mSecVal) return n.dataset.sectionVal === mSecVal[1];
                            const mSecHdr = sel.match(/^\[data-act="sec-toggle"\]\[data-sec="([^"]+)"\]$/);
                            if (mSecHdr) return n.dataset.act === 'sec-toggle' && n.dataset.sec === mSecHdr[1];
                            return false;
                        };
                        const walk = (node) => {
                            for (const c of node.children) {
                                if (match(c)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(this);
                        return out;
                    },
                };
                return el;
            };
            const parseAttrs = (str) => {
                const attrs = {};
                const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
                let m;
                while ((m = re.exec(str))) attrs[m[1]] = m[2] ?? '';
                return attrs;
            };
            const buildSectionDom = (section, html, doc) => {
                const body = makeMockEl('div', { 'data-section-body': section }, doc);
                const rowRe = /data-account-row="([^"]+)"[^>]*>([\s\S]*?)(?=<div class="sw-cell subcell|<label class="sw-cell subcell|$)/g;
                let rm;
                while ((rm = rowRe.exec(html))) {
                    const key = rm[1];
                    const chunk = rm[0];
                    const row = makeMockEl('div', { 'data-account-row': key, 'data-section': section }, doc);
                    const imgM = chunk.match(/<img\s+([^>]+)>/);
                    if (imgM) row.appendChild(makeMockEl('img', parseAttrs(imgM[1]), doc));
                    const inpRe = /<input\s+([^>]+)>/g;
                    let im;
                    while ((im = inpRe.exec(chunk))) row.appendChild(makeMockEl('input', parseAttrs(im[1]), doc));
                    const ctlM = chunk.match(/<span class="sw-persona-ctl([^"]*)">([\s\S]*?)<\/span>/);
                    if (ctlM) {
                        const ctl = makeMockEl('span', { class: 'sw-persona-ctl' + ctlM[1] }, doc);
                        const selM = ctlM[2].match(/<select\s+([^>]+)>/);
                        if (selM) ctl.appendChild(makeMockEl('select', parseAttrs(selM[1]), doc));
                        if (ctlM[2].includes('sw-persona-busy')) {
                            const b = makeMockEl('small', { class: 'sw-persona-busy' }, doc);
                            b.textContent = '생성 중';
                            ctl.appendChild(b);
                        }
                        row.appendChild(ctl);
                    } else {
                        const selM = chunk.match(/<select\s+([^>]+)>/);
                        if (selM) row.appendChild(makeMockEl('select', parseAttrs(selM[1]), doc));
                    }
                    const dayM = chunk.match(/<span class="sw-step sw-per-day([^"]*)">[\s\S]*?<b>([^<]*)<\/b>/);
                    if (dayM) {
                        const pd = makeMockEl('span', { class: 'sw-step sw-per-day' + dayM[1] }, doc);
                        const b = makeMockEl('b', {}, doc);
                        b.textContent = dayM[2];
                        pd.appendChild(b);
                        row.appendChild(pd);
                    }
                    body.appendChild(row);
                }
                return body;
            };

            const pf = client(new Map(), true, transport('perf133'));
            try {
                await pf.loadDb(true);
                globalThis.IntersectionObserver = MockIO;
                // 브라우저처럼 detached createElement() 호출 시 Illegal invocation 발생하도록 엄격 모사
                pf.api.testDocument.createElement = function (tag) {
                    if (this !== pf.api.testDocument) throw new TypeError('Illegal invocation');
                    return makeMockEl(tag, {}, pf.api.testDocument);
                };
                pf.api.getThumbnailUrl = (t, f) => `/thumb/${t}/${f}.png`;
                pf.api.saveSettingsDebounced = () => {};
                pf.api.powerUserSettings = {
                    personas: { 'p_a.png': 'Alice', 'p_b.png': 'Bob' },
                    persona_descriptions: { 'p_a.png': { description: 'a', connections: [] }, 'p_b.png': { description: 'b', connections: [] } },
                };

                // 1) 30 / 100 / 200 / 300명 가상 계정: 접힌 상태에서 계정 행 0개, 이미지 0개
                for (const count of [30, 100, 200, 300]) {
                    pf.api.characters = Array.from({ length: count }, (_, i) => ({ avatar: `K${i}`, name: `Char ${i}`, description: '' }));
                    pf.get().accounts = Object.fromEntries(pf.api.characters.map((c, i) => [c.avatar, { handle: `u${i}`, auto: true, autoReply: true, perDay: 1, storyRef: true, persona: '' }]));
                    pf.setView({ stack: [{ t: 'settings' }], sheet: null, openSec: { autoChars: false, storyChars: false, personaLinks: false, accLangs: false, notify: false, prompt: false, adv: false } });
                    const collapsed = pf.settingsPage();
                    assert.equal((collapsed.match(/data-account-row="/g) || []).length, 0, `${count} accounts collapsed must render 0 rows`);
                    assert.equal((collapsed.match(/sw-settings-avatar/g) || []).length, 0, `${count} accounts collapsed must render 0 avatars`);
                }

                // 2) 경량 DOM 패널에서 부분 갱신 검증 (100명 기준)
                pf.api.characters = Array.from({ length: 100 }, (_, i) => ({ avatar: `K${i}`, name: `Char ${i}`, description: '' }));
                pf.get().accounts = Object.fromEntries(pf.api.characters.map((c, i) => [c.avatar, { handle: `u${i}`, auto: true, autoReply: true, perDay: 0.5, storyRef: true, persona: 'p_a.png', lang: '' }]));
                pf.get().accounts['K0'].avatar = undefined;
                pf.settings().enabled = true;
                pf.saveDb();
                await pf.writeDb();

                let fullPanelRenders = 0;
                const doc = pf.api.testDocument;
                const scrollEl = makeMockEl('div', { class: 'sw-scroll' }, doc);
                scrollEl.scrollTop = 742;
                const sectionBodies = {};
                const sectionHeaders = {};
                const sectionVals = {};
                for (const sec of ['accLangs', 'autoChars', 'storyChars', 'personaLinks']) {
                    const hdr = makeMockEl('div', { 'data-act': 'sec-toggle', 'data-sec': sec }, doc);
                    hdr.appendChild(makeMockEl('span', { class: 'chev' }, doc));
                    const val = makeMockEl('span', { 'data-section-val': sec }, doc);
                    const body = makeMockEl('div', { 'data-section-body': sec }, doc);
                    let htmlVal = '';
                    Object.defineProperty(body, 'innerHTML', {
                        get: () => htmlVal,
                        set: (next) => {
                            htmlVal = String(next || '');
                            body.children = [];
                            if (htmlVal) {
                                const parsed = buildSectionDom(sec, htmlVal, doc);
                                for (const ch of parsed.children) body.appendChild(ch);
                            }
                        },
                    });
                    sectionHeaders[sec] = hdr;
                    sectionVals[sec] = val;
                    sectionBodies[sec] = body;
                }
                const mockPanel = {
                    hidden: false,
                    classList: makeClassList(''),
                    style: { setProperty() {}, removeProperty() {} },
                    contains: () => true,
                    setAttribute() {},
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        if (sel === '.sw-page .sw-scroll') return [scrollEl];
                        const mB = sel.match(/^\[data-section-body="([^"]+)"\]$/);
                        if (mB) return sectionBodies[mB[1]] ? [sectionBodies[mB[1]]] : [];
                        const mV = sel.match(/^\[data-section-val="([^"]+)"\]$/);
                        if (mV) return sectionVals[mV[1]] ? [sectionVals[mV[1]]] : [];
                        const mH = sel.match(/^\[data-act="sec-toggle"\]\[data-sec="([^"]+)"\]$/);
                        if (mH) return sectionHeaders[mH[1]] ? [sectionHeaders[mH[1]]] : [];
                        if (sel === 'textarea:focus,input:focus,select:focus') return [];
                        return [];
                    },
                    get innerHTML() { return ''; },
                    set innerHTML(_v) { fullPanelRenders++; },
                };
                pf.attach(mockPanel);
                pf.setView({ stack: [{ t: 'settings' }], sheet: null, openSec: { autoChars: false, storyChars: false, personaLinks: false, accLangs: false, notify: false, prompt: false, adv: false } });
                pf.patchAccountCounts();

                // 접기/펼치기 부분 갱신 + Observer 동작 검증
                assert.equal(pf.toggleAccountSection('autoChars'), true);
                assert.equal(fullPanelRenders, 0, 'toggleAccountSection must not trigger full panel render');
                assert.equal(sectionBodies.autoChars.children.length, 100);
                assert.equal(sectionHeaders.autoChars.querySelector('.chev').classList.contains('open'), true);
                assert.equal(ioInstances.length, 1);
                const autoObs = ioInstances[0];
                assert.equal(autoObs.observed.size, 100);
                const k0Img = sectionBodies.autoChars.children[0].querySelector('.sw-settings-avatar');
                const k1Img = sectionBodies.autoChars.children[1].querySelector('.sw-settings-avatar');
                const k99Img = sectionBodies.autoChars.children[99].querySelector('.sw-settings-avatar');
                assert.equal(k0Img.getAttribute('src'), null, 'observer mode must defer src until intersecting');
                autoObs.trigger([k0Img, k1Img]);
                assert.equal(k0Img.getAttribute('src'), '/thumb/avatar/K0.png');
                assert.equal(k99Img.getAttribute('src'), null, 'far offscreen avatar must not load yet');
                assert.equal(autoObs.observed.size, 98);

                // 다른 목록 펼치기/접기 시 기존 열린 목록 이미지 DOM 유지 + 접힌 영역 unobserve
                assert.equal(pf.toggleAccountSection('storyChars'), true);
                assert.equal(fullPanelRenders, 0);
                assert.equal(sectionBodies.autoChars.children[1].querySelector('.sw-settings-avatar'), k1Img, 'existing avatar DOM must be preserved');
                assert.equal(pf.toggleAccountSection('storyChars'), true); // 접기
                assert.equal(sectionBodies.storyChars.children.length, 0);
                assert.equal(autoObs.unobserved.length >= 102, true, 'closing section must unobserve its avatars');
                assert.equal(sectionBodies.autoChars.children[1].querySelector('.sw-settings-avatar'), k1Img);

                // 글 토글 / 댓글 토글 / 하루 글 수 (0.5→0, 0→0.5) 부분 갱신 + 스크롤 유지 + 포커스 유지 + 프사 DOM 유지
                const focusedEl = { id: 'keep-me' };
                const prevActive = doc.activeElement;
                doc.activeElement = focusedEl;
                await pf.onChange({ target: { type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'K0', field: 'auto' } } });
                assert.equal(fullPanelRenders, 0);
                assert.equal(sectionVals.autoChars.textContent, '99/100명');
                assert.equal(sectionBodies.autoChars.children[0].querySelector('.sw-per-day').classList.contains('is-off'), true);
                assert.equal(scrollEl.scrollTop, 742);
                assert.equal(doc.activeElement, focusedEl);
                assert.equal(sectionBodies.autoChars.children[1].querySelector('.sw-settings-avatar'), k1Img);

                await pf.onChange({ target: { type: 'checkbox', tagName: 'INPUT', checked: true, dataset: { acc: 'K0', field: 'auto' } } });
                await pf.onChange({ target: { type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'K0', field: 'autoReply' } } });
                assert.equal(sectionBodies.autoChars.children[0].querySelector('input[data-field="autoReply"]').checked, false);
                assert.equal(fullPanelRenders, 0);

                // 0.5 → 0 → 0.5 (활성 여부 변경) 및 2 → 2.5 (활성 여부 유지)
                await pf.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: '-0.5', stepKey: 'K0' } }) }, preventDefault() {} });
                assert.equal(pf.get().accounts.K0.perDay, 0);
                assert.equal(sectionBodies.autoChars.children[0].querySelector('.sw-per-day b').textContent, '0');
                assert.equal(sectionVals.autoChars.textContent, '99/100명');
                await pf.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: '0.5', stepKey: 'K0' } }) }, preventDefault() {} });
                assert.equal(pf.get().accounts.K0.perDay, 0.5);
                assert.equal(sectionBodies.autoChars.children[0].querySelector('.sw-per-day b').textContent, '0.5');
                assert.equal(sectionVals.autoChars.textContent, '100/100명');
                for (let s = 0; s < 3; s++) await pf.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: '0.5', stepKey: 'K0' } }) }, preventDefault() {} });
                assert.equal(pf.get().accounts.K0.perDay, 2);
                await pf.onClick({ target: { closest: () => ({ disabled: false, dataset: { step: '0.5', stepKey: 'K0' } }) }, preventDefault() {} });
                assert.equal(pf.get().accounts.K0.perDay, 2.5);
                assert.equal(sectionBodies.autoChars.children[0].querySelector('.sw-per-day b').textContent, '2.5');
                assert.equal(sectionVals.autoChars.textContent, '100/100명');
                assert.equal(fullPanelRenders, 0);
                doc.activeElement = prevActive;

                // 본편 참고 부분 갱신
                assert.equal(pf.toggleAccountSection('storyChars'), true);
                await pf.onChange({ target: { type: 'checkbox', tagName: 'INPUT', checked: false, dataset: { acc: 'K0', field: 'storyRef' } } });
                assert.equal(fullPanelRenders, 0);
                assert.equal(sectionVals.storyChars.textContent, '99/100명');
                assert.equal(sectionBodies.storyChars.children[0].querySelector('input[data-field="storyRef"]').checked, false);

                // 글 언어 부분 갱신
                assert.equal(pf.toggleAccountSection('accLangs'), true);
                await pf.onChange({ target: { type: 'select-one', tagName: 'SELECT', value: 'Korean', dataset: { acc: 'K0', field: 'lang' } } });
                assert.equal(fullPanelRenders, 0);
                assert.equal(sectionVals.accLangs.textContent, '개별 1명');
                assert.equal(sectionBodies.accLangs.children[0].querySelector('select[data-field="lang"]').value, 'Korean');

                // 페르소나 부분 갱신 + 캐시 초기화 + 생성 잠금/해제 (동일 select/img 참조 유지)
                assert.equal(pf.toggleAccountSection('personaLinks'), true);
                const p0Sel = sectionBodies.personaLinks.children[0].querySelector('select[data-field="persona"]');
                const p0Img = sectionBodies.personaLinks.children[0].querySelector('.sw-settings-avatar');
                const p0Ctl = sectionBodies.personaLinks.children[0].querySelector('.sw-persona-ctl');
                pf.pairNotes.set(pf.noteKey('K0', 'persona:p_a.png'), { text: 'OLD', at: Date.now() });
                await pf.onChange({ target: { type: 'select-one', tagName: 'SELECT', value: 'p_b.png', dataset: { acc: 'K0', field: 'persona' } } });
                assert.equal(fullPanelRenders, 0);
                assert.equal(pf.pairNotes.size, 0);
                assert.equal(p0Sel.value, 'p_b.png');
                assert.equal(sectionBodies.personaLinks.children[0].querySelector('.sw-settings-avatar'), p0Img);

                const fakeJob = { id: 'lock-perf', ctrl: new AbortController() };
                pf.drafting.set('K0', fakeJob);
                assert.equal(pf.patchGenerationLock('K0'), true);
                assert.equal(fullPanelRenders, 0);
                assert.equal(p0Sel.disabled, true);
                assert.equal(p0Ctl.classList.contains('is-busy'), true);
                assert.equal(p0Ctl.querySelector('.sw-persona-busy')?.textContent, '생성 중');
                pf.drafting.delete('K0');
                assert.equal(pf.patchGenerationLock('K0'), true);
                assert.equal(fullPanelRenders, 0);
                assert.equal(p0Sel.disabled, false);
                assert.equal(p0Ctl.classList.contains('is-busy'), false);
                assert.equal(p0Ctl.querySelector('.sw-persona-busy'), null);
                assert.equal(sectionBodies.personaLinks.children[0].querySelector('select[data-field="persona"]'), p0Sel);

                // 60초 주기 작업: 설정 화면에서는 전체 render 0회, 만료된 busyUntil 잠금만 부분 해제
                pf.get().accounts.K0.busyUntil = Date.now() + 60_000;
                assert.equal(pf.patchGenerationLock('K0'), true);
                assert.equal(p0Sel.disabled, true);
                pf.get().accounts.K0.busyUntil = Date.now() - 1000;
                const prevAutoVal = pf.settings().auto;
                pf.settings().auto = false; // onPeriodicTick이 새 자동 생성은 시작하지 않도록
                pf.onPeriodicTick();
                pf.settings().auto = prevAutoVal;
                delete pf.get().accounts.K0.busyUntil;
                assert.equal(fullPanelRenders, 0, 'periodic tick on settings must not trigger full render');
                assert.equal(p0Sel.disabled, false, 'expired busyUntil must be unlocked by periodic tick');
                assert.equal(p0Ctl.querySelector('.sw-persona-busy'), null);
                assert.equal(sectionBodies.personaLinks.children[0].querySelector('.sw-settings-avatar'), p0Img);

                // 잠금 UI 갱신 예외가 발생해도 tick()의 finally가 drafting 상태를 반드시 정리
                const origQs = sectionBodies.personaLinks.children[0].querySelector;
                sectionBodies.personaLinks.children[0].querySelector = () => { throw new Error('UI boom'); };
                const savedK0Next = pf.get().accounts.K0.nextAt;
                for (const a of Object.values(pf.get().accounts)) a.nextAt = Date.now() + 86400_000;
                pf.get().accounts.K0.nextAt = 0;
                pf.settings().activeStart = 0;
                pf.settings().activeEnd = 24;
                pf.settings().timeMode = 'me';
                pf.settings().auto = true;
                pf.settings().profile = 'p1';
                pf.api.extensionSettings.connectionManager = { profiles: [{ id: 'p1', name: 'mock' }], selectedProfile: 'p1' };
                pf.api.ConnectionManagerRequestService = { sendRequest: async () => { throw new Error('stop'); } };
                await pf.tick();
                sectionBodies.personaLinks.children[0].querySelector = origQs;
                pf.get().accounts.K0.nextAt = savedK0Next;
                assert.equal(pf.drafting.size, 0, 'UI error during lock update must not leave drafting stuck');
                fullPanelRenders = 0;

                // 저장 완료(writeDb → applyServer) 무변경 시 전체 render 0회
                await pf.writeDb();
                assert.equal(fullPanelRenders, 0, 'no-op writeDb/applyServer must not trigger full panel render');

                // 다른 기기 원격 변경 시 정상 반영
                const remoteCopy = JSON.parse(JSON.stringify(pf.get()));
                remoteCopy.accounts.K1.perDay = 4;
                pf.applyServer(remoteCopy);
                assert.equal(pf.get().accounts.K1.perDay, 4);
                assert.equal(fullPanelRenders, 1, 'real remote change should trigger render once');

                // closePanel / setEnabled(false) 시 Observer 정리 (누수 0)
                pf.clearSettingsAvatarObserver();
                assert.equal(ioInstances.every((io) => io.disconnected), true);
                pf.closePanel();
                assert.equal(ioInstances.every((io) => io.disconnected), true);
                pf.setEnabled(false);
                await pf.writeDb();
                assert.equal(ioInstances.every((io) => io.disconnected), true);

                // IntersectionObserver 미지원 환경 폴백
                globalThis.IntersectionObserver = undefined;
                const fbHtml = pf.settingsAvatar('K0', 26);
                assert.match(fbHtml, /src="\/thumb\/avatar\/K0\.png"/);
                assert.match(fbHtml, /loading="lazy"/);

                console.log('PASS: Switter 1.3.3 settings perf (30-300 lazy, partial updates, 0 full renders, avatar DOM preservation, IO defer/cleanup/fallback, remote sync)');
            } finally {
                globalThis.IntersectionObserver = origIO;
                if (origCreateElement) pf.api.testDocument.createElement = origCreateElement;
                pf.clearSettingsAvatarObserver();
                pf.close();
            }

            // 1.3.3 캐릭터별 페르소나 자동 연결: 섹션 5 인수 기준 14개 전체 검증
            const ap = client(new Map(), true, transport('autoPersona133'), 'active_other.png');
            const origFetchAP = globalThis.fetch;
            try {
                await ap.loadDb(true);
                ap.api.name1 = 'Bella Active';
                ap.api.powerUserSettings = {
                    personas: {
                        'june.png': 'June',
                        'jun.png': 'Jun',
                        'alice.png': 'Alice',
                        'alice_2.png': 'Alice', // 동명이인 다른 ID
                        'bella.png': 'Bella Active',
                        'active_other.png': 'Bella Active',
                    },
                    persona_descriptions: {
                        'june.png': { description: 'JUNE_DESC', connections: [] },
                        'jun.png': { description: 'JUN_DESC', connections: [] },
                        'alice.png': { description: 'ALICE_DESC', connections: [] },
                        'alice_2.png': { description: 'ALICE2_DESC', connections: [] },
                        'bella.png': { description: 'BELLA_DESC', connections: [] },
                        'active_other.png': { description: 'ACTIVE_OTHER_DESC', connections: [] },
                    },
                };
                ap.api.characters = [
                    { avatar: 'Tom', name: 'Tom', description: 'Friend of {{user}}.' },
                    { avatar: 'Xavier', name: 'Xavier', description: 'Friend of {{user}}.' },
                    { avatar: 'Multi', name: 'Multi', description: 'Friend of {{user}}.' },
                    { avatar: 'Edge', name: 'Edge', description: 'Friend of {{user}}.' },
                    { avatar: 'OffChar', name: 'OffChar', description: 'Friend of {{user}}.' },
                ];
                ap.get().accounts = {
                    Tom: { handle: 'tom', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: '', followedAt: 100 },
                    Xavier: { handle: 'xavier', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: '', followedAt: 101 },
                    Multi: { handle: 'multi', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: '', followedAt: 102 },
                    Edge: { handle: 'edge', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: '', followedAt: 103 },
                    OffChar: { handle: 'offchar', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: false, persona: '', followedAt: 104 },
                    'persona:alice.png': { handle: 'alice_sns', kind: 'persona', personaId: 'alice.png', bio: 'alice bio', auto: false, autoReply: true, perDay: 1, storyRef: false, followedAt: 105 },
                };
                ap.get().posts = [];
                ap.get().me = { name: 'Standalone Me', handle: 'me_only', bio: '', avatar: '' };
                ap.get().offAt = 0;
                ap.get().enabled = true;
                ap.settings().enabled = true;
                ap.settings().translate = false;
                ap.settings().storyTokens = 4000;
                ap.settings().profile = 'p1';
                ap.api.extensionSettings.connectionManager = { profiles: [{ id: 'p1', name: 'mock' }], selectedProfile: 'p1' };
                const apPrompts = [];
                ap.api.ConnectionManagerRequestService = {
                    sendRequest: async (_, messages) => {
                        apPrompts.push(messages[1].content);
                        return { content: '**Tom** @tom · 10:00\nPost text ok' };
                    },
                };
                const roomDb = {};
                const chatDb = {};
                let chatListCalls = [];
                let chatGetCalls = [];
                let failListFor = new Set();
                let chatGetHook = null;
                globalThis.fetch = async (u, opts) => {
                    if (String(u) === '/api/characters/chats') {
                        const b = JSON.parse(opts.body);
                        chatListCalls.push(b.avatar_url);
                        if (failListFor.has(b.avatar_url)) return new Response('err', { status: 500 });
                        return new Response(JSON.stringify(roomDb[b.avatar_url] || []), { status: 200 });
                    }
                    if (String(u) === '/api/chats/get') {
                        const b = JSON.parse(opts.body);
                        chatGetCalls.push(`${b.avatar_url}:${b.file_name}`);
                        if (chatGetHook) return chatGetHook(b);
                        return new Response(JSON.stringify(chatDb[`${b.avatar_url}:${b.file_name}`] || []), { status: 200 });
                    }
                    return origFetchAP(u, opts);
                };
                ap.attach({ hidden: true, contains: () => true, setAttribute: () => {}, querySelector: () => null, querySelectorAll: () => [] });
                ap.setView({ stack: [{ t: 'settings' }], sheet: null, openSec: { autoChars: false, personaLinks: true, storyChars: false, accLangs: false, notify: false, prompt: false, adv: false } });

                // 1) 직접 지정 June + 실리 연결 Jun + 최신 대화 Alice → June만 사용, June 방 없으면 본편 없이 생성
                ap.api.powerUserSettings.persona_descriptions['jun.png'].connections = [{ type: 'character', id: 'Tom' }];
                ap.get().accounts.Tom.persona = 'june.png';
                roomDb.Tom = [{ file_id: 'r_alice', file_name: 'r_alice.jsonl', last_mes: '2026-12-20T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                chatDb['Tom:r_alice'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE_SECRET_1', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                    { is_user: false, name: 'Tom', mes: 'ALICE_REPLY_1' },
                ];
                apPrompts.length = 0; chatGetCalls.length = 0;
                await ap.draft('Tom', true);
                assert.match(apPrompts.at(-1), /Friend of June\./);
                assert.match(apPrompts.at(-1), /JUNE_DESC/);
                assert.doesNotMatch(apPrompts.at(-1), /ALICE_SECRET_1|JUN_DESC|Bella Active/);
                assert.equal(chatGetCalls.length, 0, 'manual June must not read Alice room');
                assert.match(ap.formatPersonaResolution('Tom', ap.getPersonaResolution('Tom'), { compact: true }).defaultLabel, /자동으로 되돌리기/);

                // 2) 실리 단일 연결 Jun + 최신 대화 Alice → 자동 (Jun), Alice 본문 미포함
                ap.get().accounts.Tom.persona = '';
                ap.invalidateCharacterPersona('Tom');
                const tomJun = ap.getPersonaResolution('Tom');
                assert.equal(tomJun.personaId, 'jun.png');
                assert.equal(tomJun.source, 'st_single');
                assert.equal(ap.formatPersonaResolution('Tom', tomJun, { compact: true }).defaultLabel, '자동 (Jun)');
                apPrompts.length = 0; chatGetCalls.length = 0;
                await ap.draft('Tom', true);
                assert.match(apPrompts.at(-1), /Friend of Jun\./);
                assert.doesNotMatch(apPrompts.at(-1), /ALICE_SECRET_1|ALICE_DESC/);
                assert.equal(chatGetCalls.length, 0);

                // 3) 실리 복수 연결 + 현재 개인 방에 후보 명시 → 해당 후보 사용, 다른 캐릭터 활성 방 무시
                ap.api.powerUserSettings.persona_descriptions['jun.png'].connections = [{ type: 'character', id: 'Multi' }];
                ap.api.powerUserSettings.persona_descriptions['june.png'].connections = [{ type: 'character', id: 'Multi' }];
                ap.api.characterId = 2; // Multi
                ap.api.chatMetadata = { persona: 'june.png' };
                ap.api.chatId = 'r_multi_curr';
                ap.api.chat = [{ is_user: true, name: 'June', mes: 'hi' }];
                assert.equal(ap.getPersonaResolution('Multi').personaId, 'june.png');
                assert.equal(ap.getPersonaResolution('Multi').source, 'st_multi_chat');
                ap.api.characterId = 0; // 다른 캐릭터(Tom)의 활성 방
                ap.api.chatMetadata = { persona: 'jun.png' };
                assert.equal(ap.getPersonaResolution('Multi').personaId, '');
                assert.equal(ap.getPersonaResolution('Multi').status, 'unchecked');
                delete ap.api.characterId; delete ap.api.chatMetadata; delete ap.api.chatId; delete ap.api.chat;

                // 4) 실리 복수 연결 + 후보 밖 최신 대화(Alice) → 후보 안에서만 결정, 불가 시 선택 필요
                ap.clearStoryCaches();
                roomDb.Multi = [
                    { file_id: 'r_m_alice', file_name: 'r_m_alice.jsonl', last_mes: '2026-12-21T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } },
                    { file_id: 'r_m_june', file_name: 'r_m_june.jsonl', last_mes: '2026-12-20T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'june.png' } },
                ];
                chatDb['Multi:r_m_june'] = [
                    { chat_metadata: { persona: 'june.png' } },
                    { is_user: true, name: 'June', mes: 'JUNE_MULTI_MSG', force_avatar: '/thumbnail?type=persona&file=june.png' },
                ];
                const multiRes = (await ap.resolvePersonaForGeneration('Multi', { force: true })).resolution;
                assert.equal(multiRes.personaId, 'june.png');
                assert.equal(multiRes.source, 'st_multi_recent');
                assert.equal(ap.formatPersonaResolution('Multi', multiRes, { compact: true }).defaultLabel, '자동 (June)');
                roomDb.Multi = [{ file_id: 'r_m_alice', file_name: 'r_m_alice.jsonl', last_mes: '2026-12-21T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                const multiUnresolved = (await ap.resolvePersonaForGeneration('Multi', { force: true })).resolution;
                assert.equal(multiUnresolved.personaId, '');
                assert.equal(multiUnresolved.status, 'needs_selection');
                assert.equal(ap.formatPersonaResolution('Multi', multiUnresolved, { compact: true }).defaultLabel, '선택 필요');

                // 5) 연결 없음 + June 과거 방 + Alice 최신 방 → 활성 인물(Bella) 무관 최근 대화 (Alice)
                ap.api.powerUserSettings.persona_descriptions['jun.png'].connections = [];
                ap.api.powerUserSettings.persona_descriptions['june.png'].connections = [];
                ap.clearStoryCaches();
                roomDb.Tom = [
                    { file_id: 'r_t_alice', file_name: 'r_t_alice.jsonl', last_mes: '2026-12-22T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } },
                    { file_id: 'r_t_june', file_name: 'r_t_june.jsonl', last_mes: '2026-12-10T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'june.png' } },
                ];
                chatDb['Tom:r_t_alice'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE_LATEST_OK', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                ];
                assert.equal(ap.getPersonaResolution('Tom').status, 'unchecked');
                const tomRecent = (await ap.resolvePersonaForGeneration('Tom', { force: true })).resolution;
                assert.equal(tomRecent.personaId, 'alice.png');
                assert.equal(tomRecent.source, 'recent');
                assert.equal(ap.formatPersonaResolution('Tom', tomRecent, { compact: true }).defaultLabel, '최근 대화 (Alice)');
                assert.doesNotMatch(ap.settingsPage(), /현재 \(|현재 페르소나/);

                // 6) 최신 방이 그리팅/시스템 메시지뿐 → 유효한 이전 대화 확인
                ap.clearStoryCaches();
                roomDb.Xavier = [
                    { file_id: 'r_x_greet', file_name: 'r_x_greet.jsonl', last_mes: '2026-12-25T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'june.png' } },
                    { file_id: 'r_x_valid', file_name: 'r_x_valid.jsonl', last_mes: '2026-12-24T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'jun.png' } },
                ];
                chatDb['Xavier:r_x_greet'] = [
                    { chat_metadata: { persona: 'june.png' } },
                    { is_user: false, name: 'Xavier', mes: 'First greeting only.' },
                    { is_user: true, is_system: true, name: 'System', mes: 'System note.' },
                ];
                chatDb['Xavier:r_x_valid'] = [
                    { chat_metadata: { persona: 'jun.png' } },
                    { is_user: true, name: 'Jun', mes: 'JUN_REAL_MSG', force_avatar: '/thumbnail?type=persona&file=jun.png' },
                ];
                const xavRes = (await ap.resolvePersonaForGeneration('Xavier', { force: true })).resolution;
                assert.equal(xavRes.personaId, 'jun.png');
                assert.equal(xavRes.roomId, 'r_x_valid');

                // 7) 직접 선택한 방보다 더 최신의 다른 방 존재 → 선택 범위 유지
                ap.get().accounts.Xavier.storyRoomIds = ['r_x_old_june'];
                roomDb.Xavier.unshift({ file_id: 'r_x_super_new', file_name: 'r_x_super_new.jsonl', last_mes: '2026-12-29T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } });
                roomDb.Xavier.push({ file_id: 'r_x_old_june', file_name: 'r_x_old_june.jsonl', last_mes: '2026-12-01T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'june.png' } });
                chatDb['Xavier:r_x_old_june'] = [
                    { chat_metadata: { persona: 'june.png' } },
                    { is_user: true, name: 'June', mes: 'JUNE_MANUAL_ROOM', force_avatar: '/thumbnail?type=persona&file=june.png' },
                ];
                ap.clearStoryCaches();
                const xavManual = (await ap.resolvePersonaForGeneration('Xavier', { force: true })).resolution;
                assert.equal(xavManual.personaId, 'june.png');
                assert.equal(xavManual.roomId, 'r_x_old_june');
                ap.get().accounts.Xavier.storyRoomIds = [];

                // 8) 동명이인 다른 ID + 한 방 중간 상대 변경 + 메타/발화자 충돌 + 날짜 동률
                const switched = ap.filterMessagesForPersona([
                    { chat_metadata: { persona: '' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE1_ONLY', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                    { is_user: false, name: 'Edge', mes: 'REPLY_TO_ALICE1' },
                    { is_user: true, name: 'Alice', mes: 'ALICE2_ONLY', force_avatar: '/thumbnail?type=persona&file=alice_2.png' },
                    { is_user: false, name: 'Edge', mes: 'REPLY_TO_ALICE2' },
                ], 'Edge', 'alice_2.png', 'Alice');
                assert.equal(switched.personaId, 'alice_2.png');
                assert.match(switched.join('\n'), /ALICE2_ONLY/);
                assert.doesNotMatch(switched.join('\n'), /ALICE1_ONLY|REPLY_TO_ALICE1/);
                assert.equal(ap.inspectRoomMessages([
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'June', mes: 'conflict', force_avatar: '/thumbnail?type=persona&file=june.png' },
                ]).kind, 'conflict');
                assert.equal(ap.filterMessagesForPersona([
                    { chat_metadata: { persona: '' } },
                    { is_user: true, name: 'Alice', mes: 'NO_ID_MSG' },
                ], 'Edge', 'alice.png', 'Alice'), null, 'unidentified room must not match requested persona');
                // 날짜 동률 & 서로 다른 ID → 선택 필요
                ap.clearStoryCaches();
                roomDb.Edge = [
                    { file_id: 'tie_1', file_name: 'tie_1.jsonl', last_mes: '2026-12-20T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } },
                    { file_id: 'tie_2', file_name: 'tie_2.jsonl', last_mes: '2026-12-20T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice_2.png' } },
                ];
                chatDb['Edge:tie_1'] = [{ chat_metadata: { persona: 'alice.png' } }, { is_user: true, name: 'Alice', mes: 'T1', force_avatar: '/thumbnail?type=persona&file=alice.png' }];
                chatDb['Edge:tie_2'] = [{ chat_metadata: { persona: 'alice_2.png' } }, { is_user: true, name: 'Alice', mes: 'T2', force_avatar: '/thumbnail?type=persona&file=alice_2.png' }];
                const edgeTie = (await ap.resolvePersonaForGeneration('Edge', { force: true })).resolution;
                assert.equal(edgeTie.status, 'needs_selection');

                // 9) 본편 꺼짐 / 토큰 0 / 빈 목록 / 통신 실패 → 상태 구분 & 꺼짐·0에서 조회 0회
                chatListCalls.length = 0; chatGetCalls.length = 0;
                assert.equal(ap.getPersonaResolution('OffChar').status, 'story_off');
                await ap.resolvePersonaForGeneration('OffChar', { force: true });
                assert.equal(chatListCalls.length, 0);
                ap.get().accounts.OffChar.storyRef = true;
                ap.get().accounts.OffChar.storyTokens = 0;
                assert.equal(ap.getPersonaResolution('OffChar').status, 'story_off');
                await ap.resolvePersonaForGeneration('OffChar', { force: true });
                assert.equal(chatListCalls.length, 0);
                ap.get().accounts.OffChar.storyTokens = 4000;
                // 빈 목록 → unlinked
                roomDb.OffChar = [];
                assert.equal((await ap.resolvePersonaForGeneration('OffChar', { force: true })).resolution.status, 'unlinked');
                // 통신 실패 → error (빈 목록 미캐시)
                ap.clearStoryCaches();
                failListFor.add('OffChar');
                assert.equal((await ap.resolvePersonaForGeneration('OffChar', { force: true })).resolution.status, 'error');
                failListFor.delete('OffChar');
                assert.equal((await ap.resolvePersonaForGeneration('OffChar', { force: true })).resolution.status, 'unlinked');

                // 10) 첫 자동 판정 중 직접 지정 변경 → 늦은 결과 폐기, 새 설정 보존
                ap.clearStoryCaches();
                let releaseRace = null;
                roomDb.Edge = [{ file_id: 'r_race', file_name: 'r_race.jsonl', last_mes: '2026-12-20T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                chatGetHook = () => new Promise((res) => { releaseRace = () => res(new Response(JSON.stringify([{ chat_metadata: { persona: 'alice.png' } }, { is_user: true, name: 'Alice', mes: 'LATE', force_avatar: '/thumbnail?type=persona&file=alice.png' }]), { status: 200 })); });
                const pRace = ap.resolvePersonaForGeneration('Edge', { force: true });
                for (let i = 0; i < 20 && !releaseRace; i++) await new Promise((r) => setTimeout(r, 10));
                ap.get().accounts.Edge.persona = 'june.png';
                ap.invalidateCharacterPersona('Edge', { clearRelations: true });
                releaseRace();
                await pRace;
                chatGetHook = null;
                assert.equal(ap.get().accounts.Edge.persona, 'june.png');
                assert.equal(ap.getPersonaResolution('Edge').personaId, 'june.png');
                assert.equal(ap.getPersonaResolution('Edge').source, 'manual');

                // 11) 관계 메모/답글: 동일 상대만, 미등록 SNS·수동 stranger 보호, tok=0 시 메모 미주입
                ap.clearStoryCaches();
                roomDb.Tom = [{ file_id: 'r_t_alice', file_name: 'r_t_alice.jsonl', last_mes: '2026-12-22T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                await ap.resolvePersonaForGeneration('Tom', { force: true });
                ap.pairNotes.set(ap.noteKey('Tom', 'persona:alice.png'), { text: 'ALICE_PAIR_NOTE', at: Date.now() });
                assert.equal(await ap.pairContext('Tom', 'persona:alice.png'), 'ALICE_PAIR_NOTE');
                ap.setRelDir('Tom', 'persona:alice.png', 'stranger');
                assert.equal(await ap.pairContext('Tom', 'persona:alice.png'), '');
                ap.setRelDir('Tom', 'persona:alice.png', '');
                ap.get().accounts.Tom.storyTokens = 0;
                assert.equal(await ap.pairContext('Tom', 'persona:alice.png'), '', 'tok=0 must block cached note');
                ap.get().accounts.Tom.storyTokens = 4000;
                assert.equal(await ap.pairContext('Tom', 'persona:june.png'), ''); // 미등록 SNS 계정

                // 12) 삭제된 직접 지정(연결 확인 필요) + 자동 복귀 + 재팔로우 재판정
                ap.get().accounts.Edge.persona = 'deleted_id.png';
                const missRes = ap.getPersonaResolution('Edge');
                assert.equal(missRes.source, 'manual_missing');
                assert.equal(missRes.personaId, '');
                assert.equal(ap.formatPersonaResolution('Edge', missRes, { compact: true }).missingLabel, '연결 확인 필요');
                ap.get().accounts.Edge.persona = '';
                ap.invalidateCharacterPersona('Edge', { clearRelations: true });
                assert.equal(ap.getPersonaResolution('Edge').status, 'unchecked');
                ap.unfollow('Tom');
                assert.equal(ap.getPersonaResolution('Tom').status, 'unchecked');

                // 13) 300계정 설정 진입·펼치기·60초 주기 갱신 시 방 조회 0회
                const savedCharsAP = ap.api.characters;
                const savedAccsAP = ap.get().accounts;
                ap.api.characters = Array.from({ length: 300 }, (_, i) => ({ avatar: `C300_${i}`, name: `Char ${i}`, description: '' }));
                ap.get().accounts = Object.fromEntries(ap.api.characters.map((c, i) => [c.avatar, { handle: `h${i}`, auto: true, perDay: 1, storyRef: true, persona: '' }]));
                chatListCalls.length = 0; chatGetCalls.length = 0;
                ap.settingsPage();
                ap.renderAccountSection('personaLinks');
                ap.onPeriodicTick();
                assert.equal(chatListCalls.length, 0, '300-account settings must not fetch chat list');
                assert.equal(chatGetCalls.length, 0, '300-account settings must not fetch chat bodies');
                ap.api.characters = savedCharsAP;
                ap.get().accounts = savedAccsAP;

                // 14) 한 계정 확인과 생성 동시 시작 → 동일 요청 공유(방 목록 1회), 추가 AI 호출 0회
                ap.clearStoryCaches();
                ap.get().accounts.Tom = { handle: 'tom', bio: 'hi', auto: true, autoReply: true, perDay: 2, storyRef: true, persona: '', followedAt: 999 };
                chatListCalls.length = 0; chatGetCalls.length = 0; apPrompts.length = 0;
                await Promise.all([
                    ap.resolvePersonaForGeneration('Tom', { force: true }),
                    ap.draft('Tom', true),
                ]);
                assert.equal(chatListCalls.filter((x) => x === 'Tom').length, 1, 'concurrent check and draft must share one room list request');
                assert.equal(chatListCalls.filter((x) => x !== 'Tom').length, 0, 'must not probe other accounts');
                assert.equal(apPrompts.length, 1, 'no extra AI call for persona resolution');

                // 추가 회귀 1) 최신 방(12/23 Alice) 503 실패 + 과거 방(12/21 June) 정상 → 확인 실패, June 오연결 금지
                ap.clearStoryCaches();
                roomDb.Tom = [
                    { file_id: 'r_fail_alice', file_name: 'r_fail_alice.jsonl', last_mes: '2026-12-23T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } },
                    { file_id: 'r_ok_june', file_name: 'r_ok_june.jsonl', last_mes: '2026-12-21T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'june.png' } },
                ];
                chatDb['Tom:r_ok_june'] = [
                    { chat_metadata: { persona: 'june.png' } },
                    { is_user: true, name: 'June', mes: 'JUNE_OLD_SECRET', force_avatar: '/thumbnail?type=persona&file=june.png' },
                ];
                chatGetHook = (b) => {
                    if (b.file_name === 'r_fail_alice') return new Response('err', { status: 503 });
                    return new Response(JSON.stringify(chatDb[`${b.avatar_url}:${b.file_name}`] || []), { status: 200 });
                };
                apPrompts.length = 0; chatGetCalls.length = 0;
                const failLatestRes = (await ap.resolvePersonaForGeneration('Tom')).resolution;
                assert.equal(failLatestRes.status, 'error');
                assert.equal(failLatestRes.personaId, '');
                assert.equal(chatGetCalls.includes('Tom:r_ok_june'), false, 'must not fall through to older room when latest fails');
                // 실패 상태는 getPersonaResolution에서 error로 표시되고 설정 진입 시 재요청 0회
                chatListCalls.length = 0; chatGetCalls.length = 0;
                assert.equal(ap.getPersonaResolution('Tom').status, 'error');
                ap.settingsPage();
                assert.equal(chatListCalls.length, 0);
                assert.equal(chatGetCalls.length, 0);

                // 추가 회귀 4) 서버 복구 후 force: false 일반 생성/판정에서 자동 재조회해 정상 연결
                chatGetHook = null;
                chatDb['Tom:r_fail_alice'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE_RECOVERED', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                ];
                apPrompts.length = 0;
                const recoveredRes = (await ap.resolvePersonaForGeneration('Tom', { force: false })).resolution;
                assert.equal(recoveredRes.status, 'ok');
                assert.equal(recoveredRes.personaId, 'alice.png');
                await ap.draft('Tom', true);
                assert.match(apPrompts.at(-1), /ALICE_RECOVERED/);
                assert.doesNotMatch(apPrompts.at(-1), /JUNE_OLD_SECRET/);

                // 추가 회귀 2) 동일 Alice의 최신 그리팅 전용 방 + 이전 실제 대화 방 → 실제 대화만 전달, 중복 fetch 없음
                ap.clearStoryCaches();
                roomDb.Tom = [
                    { file_id: 'r_g_greet', file_name: 'r_g_greet.jsonl', last_mes: '2026-12-26T12:00:00Z', chat_items: 1, chat_metadata: { persona: 'alice.png' } },
                    { file_id: 'r_g_real', file_name: 'r_g_real.jsonl', last_mes: '2026-12-25T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } },
                ];
                chatDb['Tom:r_g_greet'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: false, name: 'Tom', mes: 'GREETING_ONLY_TEXT' },
                ];
                chatDb['Tom:r_g_real'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE_REAL_CONVO', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                    { is_user: false, name: 'Tom', mes: 'TOM_REAL_REPLY' },
                ];
                apPrompts.length = 0; chatGetCalls.length = 0;
                await ap.draft('Tom', true);
                assert.equal(ap.getPersonaResolution('Tom').roomId, 'r_g_real');
                assert.match(apPrompts.at(-1), /ALICE_REAL_CONVO/);
                assert.doesNotMatch(apPrompts.at(-1), /GREETING_ONLY_TEXT/);
                assert.equal(chatGetCalls.filter((x) => x === 'Tom:r_g_real').length, 1, 'must reuse prefetched room without duplicate fetch');

                // 추가 회귀 3) Tom 생성 중 Xavier 채팅 이벤트 및 clearStoryCaches() → Tom 결과 폐기 안 됨 (단, Tom 직접 변경 시에는 폐기)
                ap.clearStoryCaches();
                roomDb.Tom = [{ file_id: 'r_keep', file_name: 'r_keep.jsonl', last_mes: '2026-12-27T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                chatDb['Tom:r_keep'] = [
                    { chat_metadata: { persona: 'alice.png' } },
                    { is_user: true, name: 'Alice', mes: 'ALICE_KEEP_MSG', force_avatar: '/thumbnail?type=persona&file=alice.png' },
                ];
                let releaseTomSend = null;
                let tomSendReady = null;
                ap.api.ConnectionManagerRequestService = {
                    sendRequest: async (_, messages) => {
                        if (!messages[0].content.includes('# Format')) return { content: '{"replies":[]}' };
                        apPrompts.push(messages[1].content);
                        return new Promise((res) => {
                            releaseTomSend = res;
                            tomSendReady?.();
                        });
                    },
                };
                const ready1 = new Promise((r) => { tomSendReady = r; });
                const tomDraft1 = ap.draft('Tom', true);
                await ready1;
                ap.api.characterId = 1; // Xavier
                ap.onMainChatChanged('msg');
                ap.clearStoryCaches({ clearPersonas: false });
                assert.equal(ap.getPersonaResolution('Tom').personaId, 'alice.png', 'Xavier msg must not clear Tom persona cache');
                ap.clearStoryCaches(); // 강제 전체 초기화가 발생해도 unchecked 자체로는 게시 폐기 금지
                releaseTomSend({ content: '**Tom** @tom · 10:00\nKept despite other chat' });
                const keptPost = await tomDraft1;
                assert.equal(keptPost?.text, 'Kept despite other chat');
                delete ap.api.characterId;

                // 반면 Tom 직접 지정 변경 시에는 기존처럼 폐기
                const ready2 = new Promise((r) => { tomSendReady = r; });
                const tomDraft2 = ap.draft('Tom', true);
                await ready2;
                ap.get().accounts.Tom.persona = 'june.png';
                ap.invalidateCharacterPersona('Tom', { clearRelations: true });
                releaseTomSend({ content: '**Tom** @tom · 10:05\nMust be dropped' });
                const droppedPost = await tomDraft2;
                assert.equal(droppedPost, null);
                ap.get().accounts.Tom.persona = '';

                // 추가 회귀 5) clearPairNotesFor가 JSON.stringify noteKey 형식을 정확히 삭제하고 다른 캐릭터 메모는 보존
                ap.clearStoryCaches();
                roomDb.Tom = [{ file_id: 'r_keep', file_name: 'r_keep.jsonl', last_mes: '2026-12-27T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                roomDb.Xavier = [{ file_id: 'r_x_n', file_name: 'r_x_n.jsonl', last_mes: '2026-12-27T12:00:00Z', chat_items: 2, chat_metadata: { persona: 'alice.png' } }];
                chatDb['Xavier:r_x_n'] = [{ chat_metadata: { persona: 'alice.png' } }, { is_user: true, name: 'Alice', mes: 'XN', force_avatar: '/thumbnail?type=persona&file=alice.png' }];
                await ap.resolvePersonaForGeneration('Tom', { force: true });
                await ap.resolvePersonaForGeneration('Xavier', { force: true });
                const tomNk = ap.noteKey('Tom', 'persona:alice.png');
                const xavNk = ap.noteKey('Xavier', 'persona:alice.png');
                assert(tomNk && xavNk && tomNk.startsWith('[') && xavNk.startsWith('['));
                ap.pairNotes.set(tomNk, { text: 'TOM_NOTE', at: Date.now() });
                ap.pairNotes.set(xavNk, { text: 'XAV_NOTE', at: Date.now() });
                ap.clearPairNotesFor('Tom');
                assert.equal(ap.pairNotes.has(tomNk), false, 'clearPairNotesFor must delete JSON-formatted noteKey for Tom');
                assert.equal(ap.pairNotes.has(xavNk), true, 'clearPairNotesFor must keep Xavier note');

                console.log('PASS: Switter 1.3.3 auto persona resolution (14 acceptance criteria, 0 extra requests, isolation, race safety)');
            } finally {
                globalThis.fetch = origFetchAP;
                ap.clearStoryCaches();
                ap.close();
            }
        }
    } finally {
        photos.close();
        v12.close();
        globalThis.fetch = oldFetch;
    }

    console.log('PASS: v1.2.0/v1.2.1 persona accounts, story rooms/isolation, XML prompts, leak guard, font offset, active hours, likes fixes, inspiration keywords/lorebook, live story canon');
} finally {
    http.close();
    rmSync(root, { recursive: true, force: true });
}
