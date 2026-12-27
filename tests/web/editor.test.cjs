const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = readFileSync(path.join(__dirname, '../../src/Jellyfin.Plugin.TagEditor/Web/toolkit.js'), 'utf8') + '\n' + readFileSync(path.join(__dirname, '../../src/Jellyfin.Plugin.TagEditor/Web/tag-editor.js'), 'utf8');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) {
    for (let count = 0; count < 80; count++) {
        if (predicate()) return;
        await delay(15);
    }
    assert.fail('Timed out waiting for the editor');
}

function setup(t, admin = true) {
    const dom = new JSDOM('<!doctype html><body><div class="itemDetailPage page"><div class="itemTags">Tags: Original</div></div></body>', {
        url: 'http://localhost/jellyfin/web/index.html#/details?id=11111111111111111111111111111111',
        runScripts: 'outside-only', pretendToBeVisual: true
    });
    const { window } = dom;
    const state = { admin, user: 'first-user', tags: ['Original'], calls: [], fail: null };
    window.ApiClient = {
        getCurrentUserId: () => state.user,
        getCurrentUser: async () => ({ Policy: { IsAdministrator: state.admin } }),
        getUrl: route => {
            if (!route) throw new Error('Url name cannot be empty');
            return `http://localhost/jellyfin/${route}`;
        },
        getJSON: async () => ({ Tags: ['Drama', '<b>unsafe</b>'] }),
        ajax: async options => {
            state.calls.push(options);
            if (state.fail) throw state.fail;
            if (options.type === 'PUT') state.tags = JSON.parse(options.data).Tags;
            return { Id: '11111111111111111111111111111111', Name: '<img src=x onerror=alert(1)>', Tags: state.tags };
        }
    };
    const getJSON = window.ApiClient.getJSON;
    window.ApiClient.getJSON = url => url.includes('/Suggestions/') ? null : getJSON(url);
    window.eval(source);
    t.after(() => { window.JellyfinTagEditor.destroy(); window.close(); });
    const launcher = () => window.document.querySelector('.jfte-tag-editor__button');
    const dialog = () => window.document.querySelector('[role="dialog"]');
    const open = async () => {
        await until(launcher);
        launcher().focus();
        launcher().click();
        await until(dialog);
        return dialog();
    };
    return { window, state, launcher, dialog, open };
}

test('administrator can cancel and reopen repeatedly, with safe item names', async t => {
    const { window, dialog, open, launcher } = setup(t);
    const first = await open();
    assert.match(first.querySelector('h2').textContent, /<img/);
    assert.equal(first.querySelector('img'), null);
    first.querySelector('[data-cancel]').click();
    assert.equal(dialog(), null);
    assert.equal(window.document.activeElement, launcher());
    await open();
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(dialog(), null);
    await open();
});

test('save includes pending input and writes only tags through the plugin endpoint', async t => {
    const { window, state, open } = setup(t);
    const modal = await open();
    const input = modal.querySelector('input');
    input.value = '<svg onload=alert(1)>';
    modal.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !modal.isConnected);
    const save = state.calls.find(call => call.type === 'PUT');
    assert.match(save.url, /\/jellyfin\/TagEditor\/Items\/.+\/Tags$/);
    const payload = JSON.parse(save.data);
    assert.deepEqual(Object.keys(payload).sort(), ['OriginalTags', 'Tags']);
    assert.deepEqual(payload.Tags, ['Original', '<svg onload=alert(1)>']);
    assert.deepEqual(payload.OriginalTags, ['Original']);
    assert.equal(window.document.querySelector('svg'), null);
    assert.equal(window.document.querySelector('.itemTags').textContent, 'Tags: Original, <svg onload=alert(1)>');
});

test('non-administrators never receive a launcher', async t => {
    const { state, launcher } = setup(t, false);
    await delay(180);
    assert.equal(launcher(), null);
    assert.equal(state.calls.length, 0);
});

test('switching to a non-admin account removes controls and closes dialogs', async t => {
    const { window, state, open, launcher, dialog } = setup(t);
    await open();
    state.user = 'second-user';
    state.admin = false;
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await until(() => !launcher() && !dialog());
});

test('navigation removes controls and detached controls are restored', async t => {
    const { window, launcher } = setup(t);
    await until(launcher);
    launcher().parentElement.remove();
    await until(launcher);
    window.location.hash = '#/movies';
    await until(() => !launcher());
});

test('stale-editor failures keep edits open and show a useful error', async t => {
    const { window, state, open } = setup(t);
    const modal = await open();
    state.fail = { status: 409 };
    modal.querySelector('input').value = 'Pending';
    modal.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !modal.querySelector('[role="alert"]').hidden);
    assert.match(modal.querySelector('[role="alert"]').textContent, /changed while/);
    assert.equal(modal.isConnected, true);
    assert.equal(modal.querySelector('button[type="submit"]').disabled, false);
    assert.match(modal.textContent, /Pending/);
});

test('keyboard focus stays in the dialog and Escape restores the launcher', async t => {
    const { window, open, launcher } = setup(t);
    const modal = await open();
    const buttons = modal.querySelectorAll('button');
    buttons[buttons.length - 1].focus();
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    assert.equal(window.document.activeElement, modal.querySelector('button'));
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(window.document.activeElement, launcher());
});

test('destroy during an in-flight request cannot insert controls later', async t => {
    const { window, launcher } = setup(t);
    let resolve;
    window.ApiClient.ajax = () => new Promise(done => { resolve = done; });
    await until(() => resolve);
    window.JellyfinTagEditor.destroy();
    resolve({ Id: '11111111111111111111111111111111', Tags: [] });
    await delay(100);
    assert.equal(launcher(), null);
});

test('empty items offer Add tags and saving moves the pencil inline and back', async t => {
    const { window, state, open, launcher } = setup(t);
    const container = window.document.querySelector('.itemTags');
    container.replaceChildren();
    container.classList.add('hide');
    state.tags = [];
    const modal = await open();
    assert.equal(launcher().textContent, 'Add tags');
    assert.equal(container.contains(launcher()), false);
    assert.match(modal.querySelector('[role="tooltip"]').textContent, /comma/);
    const input = modal.querySelector('input');
    input.value = 'Comedy';
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: ',' }));
    assert.equal(input.value, '');
    modal.querySelector('[type="submit"]').click();
    await until(() => !modal.isConnected);
    assert.equal(container.contains(launcher()), true);
    assert.equal(launcher().title, 'Edit tags');
    const reopened = await open();
    reopened.querySelector('[aria-label="Remove Comedy"]').click();
    reopened.querySelector('[type="submit"]').click();
    await until(() => !reopened.isConnected);
    assert.equal(container.contains(launcher()), false);
    assert.equal(launcher().title, 'Add tags');
});

test('suggestions debounce, prioritize prefixes, skip duplicates and support keyboard and click', async t => {
    const { window, state, open } = setup(t);
    let requests = 0;
    state.tags = ['Cooking'];
    window.ApiClient.getJSON = async url => {
        if (url.includes('/Suggestions/')) return null;
        requests++;
        return { tags: ['Disco', 'Comedy', 'COMEDY', 'cooking', { name: 'Cold' }] };
    };
    const modal = await open();
    const input = modal.querySelector('input');
    const list = modal.querySelector('[role="listbox"]');
    const type = value => { input.value = value; input.dispatchEvent(new window.Event('input')); };
    const key = key => input.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }));
    type('c');
    type('co');
    assert.equal(requests, 0);
    await until(() => !list.hidden);
    assert.deepEqual([...list.children].map(option => option.textContent), ['Comedy', 'Cold', 'Disco']);
    key('ArrowDown');
    key('Enter');
    assert.ok(modal.querySelector('[aria-label="Remove Comedy"]'));
    assert.ok(list.hidden);
    type('co');
    await until(() => !list.hidden);
    list.firstChild.click();
    assert.ok(modal.querySelector('[aria-label="Remove Cold"]'));
    type('co');
    await until(() => !list.hidden);
    key('Escape');
    assert.ok(list.hidden && modal.isConnected);
    assert.equal(requests, 1);
});

test('typing com finds library tags even when the legacy filter and smart suggestions are empty', async t => {
    const { window, open, state } = setup(t);
    state.tags = [];
    const lookups = [];
    window.ApiClient.getJSON = async url => {
        if (url.includes('/Suggestions/')) return { Names: [] };
        lookups.push(url);
        return url.endsWith('/Items/Filters2')
            ? { Tags: ['Romantic comedy', 'Compilations', 'COMPILATIONS', 'Comedy', 'Community', 'Other'] }
            : { Tags: [] };
    };
    const modal = await open();
    const input = modal.querySelector('input');
    const type = value => { input.value = value; input.dispatchEvent(new window.Event('input')); };
    type('c');
    type('co');
    type('com');
    assert.equal(lookups.length, 0);
    await until(() => input.getAttribute('aria-expanded') === 'true');
    const options = [...modal.querySelectorAll('[role="option"]')];
    assert.deepEqual(options.map(o => o.textContent), ['Compilations', 'Comedy', 'Community', 'Romantic comedy']);
    assert.equal(options[0].querySelector('strong').textContent, 'Com');
    options[0].click();
    assert.equal(input.value, '');
    assert.ok(modal.querySelector('[aria-label="Remove Compilations"]'));
    type('com');
    await until(() => input.getAttribute('aria-expanded') === 'true');
    assert.doesNotMatch(modal.querySelector('[role="listbox"]').textContent, /compilations/i);
    assert.equal(lookups.length, 1);
});

test('autocomplete falls back when Filters2 only returns genres', async t => {
    const { window, open } = setup(t);
    window.ApiClient.getJSON = async url => {
        if (url.includes('/Suggestions/')) return null;
        if (url.endsWith('/Items/Filters2')) return { Genres: [] };
        if (url.endsWith('/Items/Filters')) return { Tags: ['Comedy'] };
    };
    const modal = await open();
    const input = modal.querySelector('input');
    input.value = 'COM';
    input.dispatchEvent(new window.Event('input'));
    await until(() => modal.querySelector('[role="option"]'));
    assert.equal(modal.querySelector('[role="option"]').textContent, 'Comedy');
});

test('a transient lookup failure can recover in the same dialog', async t => {
    const { window, open } = setup(t);
    let attempts = 0;
    window.ApiClient.getJSON = async url => {
        if (url.includes('/Suggestions/')) return null;
        if (++attempts === 1) throw { status: 503 };
        return { Tags: ['Compilations'] };
    };
    const modal = await open();
    const input = modal.querySelector('input');
    input.value = 'co';
    input.dispatchEvent(new window.Event('input'));
    await until(() => attempts === 1);
    input.value = 'com';
    input.dispatchEvent(new window.Event('input'));
    await until(() => modal.querySelector('[role="option"]'));
    assert.equal(attempts, 2);
});

test('late suggestion results stay dismissed after a comma', async t => {
    const { window, open } = setup(t);
    let resolve;
    window.ApiClient.getJSON = url => url.includes('/Suggestions/') ? null : new Promise(done => { resolve = done; });
    const modal = await open();
    const input = modal.querySelector('input');
    input.value = 'co';
    input.dispatchEvent(new window.Event('input'));
    await until(() => resolve);
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: ',' }));
    resolve({ Tags: ['Comedy'] });
    await delay(10);
    assert.ok(modal.querySelector('[role="listbox"]').hidden);
});

test('popular tags use Jellyfin page gutters and preserve filtered links and counts', async t => {
    const { window } = setup(t);
    window.document.body.innerHTML = '<div class="homePage"><div class="homeSectionsContainer"></div></div>';
    window.location.hash = '#/home';
    window.ApiClient.serverId = () => 'server';
    window.ApiClient.getJSON = async url => url.endsWith('/Settings')
        ? { ShowPopularTags: true } : { Popular: [{ Name: 'Rock & roll', Count: 12 }] };
    await until(() => window.document.querySelector('section.padded-left.padded-right a'));
    const link = window.document.querySelector('section a');
    assert.equal(link.querySelector('span').textContent, '12');
    assert.equal(new URLSearchParams(link.hash.split('?')[1]).get('tag'), 'Rock & roll');
});

function toolkitHome(t, settings = {}) {
    const { window, state } = setup(t);
    const doc = window.document;
    doc.body.innerHTML = '<div class="homePage"><div class="homeSectionsContainer"></div></div><div id="app-user-menu"><div role="menu"><a href="#/mypreferencesmenu">Settings</a></div></div>';
    window.location.hash = '#/home';
    window.ApiClient.serverId = () => 'server';
    const items = [
        { Id: 'a', Name: 'Film A', Type: 'Movie', Tags: ['Sci-Fi', 'Space', 'Restricted'] },
        { Id: 'b', Name: 'Film B', Type: 'Movie', Tags: ['Sci-Fi', 'Drama'] },
        { Id: 'c', Name: 'Film C', Type: 'Series', Tags: ['Sci-Fi comedy', 'Space'] }
    ];
    window.ApiClient.getJSON = async url => {
        if (url.endsWith('/Settings')) return {
            EnableCombinations: true, EnableManagement: true, EnableBulk: true, AllowRemoval: true,
            AllowRename: true, MatchAllByDefault: true, AllowSavedSearches: true, ShowFavoriteTags: true,
            UndoDepth: 5, BatchSize: 1, HomeLimit: 10, ...settings
        };
        if (url.endsWith('/Catalog')) return items;
        if (url.endsWith('/Management')) return { Items: items, Protected: ['Restricted'] };
        return { Available: [{ Name: 'Space', Count: 2 }] };
    };
    window.ApiClient.ajax = async options => {
        const data = JSON.parse(options.data);
        state.calls.push(data);
        return data.Items.map(item => ({ Id: item.Id, Status: item.Id === state.fail ? 'Conflict' : 'Updated' }));
    };
    const find = label => [...doc.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label') === label);
    const click = async label => { await until(() => find(label)); find(label).click(); };
    return { state, doc, click, find, window };
}

test('tag combinations include, exclude, save, reopen and pin favorites', async t => {
    const { doc, click, window } = toolkitHome(t);
    window.prompt = () => 'My search';
    await click('Find by tags');
    await click('+ Space');
    assert.equal(doc.querySelectorAll('.jft-result').length, 2);
    doc.querySelector('[aria-label="Exclude Sci-Fi"]').click();
    assert.equal(doc.querySelectorAll('.jft-result').length, 1);
    assert.match(doc.querySelector('.jft-result').textContent, /Film C/);
    await click('Save search');
    await click('Close');
    await click('Find by tags');
    await click('My search');
    assert.equal(doc.querySelectorAll('.jft-result').length, 1);
    await click('Close');
    await click('Choose favorites');
    await click('Space');
    await click('Save favorites');
    assert.match(doc.querySelector('.jfte-tag-editor__popular-tag').textContent, /Space/);
});

test('preview and undo remove only exact matches, recording only successful edits', async t => {
    const { state, doc, click } = toolkitHome(t);
    state.fail = 'b';
    await click('Manage tags');
    await until(() => doc.querySelector('.jft-list strong'));
    const entry = [...doc.querySelectorAll('.jft-list strong')].find(n => n.textContent.startsWith('Sci-Fi ·'));
    entry.parentElement.querySelector('.jft-danger').click();
    const scope = doc.querySelector('[aria-label="Scope"]');
    assert.ok(scope);
    assert.match(doc.querySelector('.jft-list').textContent, /Film A/);
    scope.selectedIndex = 3;
    scope.onchange();
    assert.ok(doc.querySelector('.jft-confirm').disabled);
    scope.selectedIndex = 0;
    scope.onchange();
    assert.equal(state.calls.length, 0);
    await click('Remove from 2 items');
    await until(() => doc.querySelector('.jft-status').textContent.includes('Conflict'));
    assert.deepEqual(state.calls.flatMap(c => c.Items.map(i => i.Tags)), [['Space', 'Restricted'], ['Drama']]);
    await click('Undo last change (1)');
    await click('Apply to 1 items');
    await until(() => state.calls.length === 3);
    assert.deepEqual(state.calls[2].Items[0].Tags, ['Sci-Fi', 'Space', 'Restricted']);
});

test('bulk editing works independently and preserves unselected tags', async t => {
    const { doc, state, click, find, window } = toolkitHome(t, { EnableManagement: false, EnableCombinations: false });
    await click('Manage tags');
    await click('Select all 3 matches');
    assert.ok(!find('Tags') && !find('Find by tags'));
    const add = doc.querySelector('[placeholder^="Add tags"]');
    add.value = 'New';
    add.dispatchEvent(new window.Event('input'));
    await click('Preview selection (3)');
    await click('Apply to 3 items');
    await until(() => state.calls.length === 3);
    assert.deepEqual(state.calls[0].Items[0].Tags, ['Sci-Fi', 'Space', 'Restricted', 'New']);
});

test('smart suggestions are clickable and preserve unfinished text', async t => {
    const { window, open } = setup(t);
    window.ApiClient.getJSON = async () => ({ Names: ['Original', 'Mystery'], SuggestionLimit: 6 });
    const dialog = await open();
    const input = dialog.querySelector('input');
    input.value = 'work in progress';
    dialog.querySelector('.jft-smart button').click();
    assert.equal(input.value, 'work in progress');
    assert.ok(dialog.querySelector('[aria-label="Remove Mystery"]'));
});

test('settings load and save each feature independently and preserve unrelated options', async t => {
    const html = readFileSync(path.join(__dirname, '../../src/Jellyfin.Plugin.TagEditor/Configuration/config.html'), 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const { window } = dom;
    t.after(() => window.close());
    const config = { ShowPopularTags: true, EnableManagement: true, EnableBulk: false,
        HomeLimit: 12, PopularOrder: 'Random', FutureOption: 123 };
    let updated;
    window.ApiClient = {
        getPluginConfiguration: async () => ({ ...config }),
        updatePluginConfiguration: async (_, value) => { updated = value; }
    };
    window.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() {}, processPluginConfigurationUpdateResult() {} };
    window.eval(window.document.querySelector('script').textContent);
    const form = window.document.querySelector('form');
    form.parentElement.closest('.page').dispatchEvent(new window.Event('pageshow'));
    await until(() => !form.querySelector('button').disabled);
    const fields = form.elements;
    assert.equal(fields.EnableManagement.checked, true);
    assert.equal(fields.EnableBulk.checked, false);
    assert.equal(fields.PopularOrder.value, 'Random');
    fields.EnableBulk.checked = true;
    fields.EnableManagement.checked = false;
    fields.HomeLimit.value = 24;
    fields.EnableSmartSuggestions.checked = true;
    fields.EnableCombinations.checked = true;
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await until(() => updated);
    assert.equal(updated.EnableBulk, true);
    assert.equal(updated.EnableManagement, false);
    assert.equal(updated.EnableSmartSuggestions, true);
    assert.equal(updated.EnableCombinations, true);
    assert.equal(updated.ShowPopularTags, true);
    assert.equal(updated.HomeLimit, 24);
    assert.equal(updated.FutureOption, 123);
});

test('profile dropdown opens the finder outside Home without duplicating menu entries', async t => {
    const { doc, click, window } = toolkitHome(t);
    await until(() => doc.querySelector('.jft-profile'));
    assert.doesNotMatch(doc.querySelector('.homePage').textContent, /Find by tags/);
    window.location.hash = '#/movies';
    await until(() => !doc.querySelector('.jfte-tag-editor__popular'));
    await click('Find by tags');
    await click('+ Drama');
    assert.equal(doc.querySelectorAll('.jft-result').length, 1);
    assert.equal(doc.querySelectorAll('#app-user-menu .jft-find').length, 1);
    window.location.hash = '#/mypreferencesmenu';
    doc.body.innerHTML = '<div class="page"><a href="#/userprofile?userId=1">Profile</a></div>';
    await until(() => doc.querySelector('.page .jft-profile'));
});

function showSearch(window, doc) {
    window.location.hash = '#/search?parentId=library';
    doc.body.innerHTML = '<div id="searchPage"><div class="searchFields"><div class="searchFieldsInner"><input id="searchTextInput"></div></div><div class="searchResults">Original</div></div>';
    return doc.querySelector('#searchTextInput');
}

test('Search filters native cards in place, including new results, and restores them on clear', async t => {
    const { doc, click, window } = toolkitHome(t);
    const native = showSearch(window, doc);
    native.value = 'Film';
    const results = doc.querySelector('.searchResults');
    results.innerHTML = '<div class="verticalSection"><a class="card" data-id="B">Film B</a></div>' +
        '<div class="verticalSection"><a class="card" data-id="a">Film A</a></div>';
    const original = results.querySelector('a');
    await click('Filter by tags');
    await click('+ Space');
    assert.equal(doc.querySelector('.jft-result'), null);
    assert.ok(original.classList.contains('jft-unmatched'));
    assert.ok(original.parentElement.classList.contains('jft-unmatched'));
    assert.match(window.location.hash, /parentId=library&tag=Space/);
    results.lastChild.insertAdjacentHTML('beforeend', '<a class="card" data-id="b">Another result</a>');
    await until(() => results.lastChild.lastChild.classList.contains('jft-unmatched'));
    await click('Clear tags');
    assert.equal(doc.querySelector('.jft-unmatched'), null);
    assert.equal(results.querySelector('a'), original);
    assert.equal(native.value, 'Film');
    assert.equal(window.location.hash, '#/search?parentId=library');
});

test('search.html restores a shared tag URL and keeps filters through smart search URL rewrites', async t => {
    const { doc, window, click } = toolkitHome(t);
    window.location.hash = '#/search.html?query=party&type=videos&tag=Space&excludeTag=Sci-Fi';
    doc.body.innerHTML = '<div id="searchPage"><div class="searchFields"><div id="smart-search-wrapper">' +
        '<input id="searchTextInput" value="party"><div class="smart-search-buttons"></div></div></div>' +
        '<div id="smart-search-results"><div class="verticalSection"><a data-id="a" class="card">A</a>' +
        '<a data-id="c" class="card">C</a></div></div></div>';
    await until(() => doc.querySelector('.smart-search-buttons .jft-toggle') && doc.querySelector('.jft-unmatched'));
    assert.equal(doc.querySelector('.card:not(.jft-unmatched)').textContent, 'C');
    window.history.replaceState({ state: 42 }, '', '#/search.html?query=spell&type=all');
    await until(() => window.location.hash.includes('tag=Space'));
    assert.equal(window.history.state.state, 42);
    assert.equal(window.location.hash, '#/search.html?query=spell&type=all&tag=Space&excludeTag=Sci-Fi');
    await click('Clear tags');
    assert.equal(window.location.hash, '#/search.html?query=spell&type=all');
    assert.equal(doc.querySelector('.jft-unmatched'), null);
});

test('tag-only search stays library scoped and ignores late scope responses after typing', async t => {
    const { doc, click, window } = toolkitHome(t);
    const native = showSearch(window, doc);
    let complete;
    window.ApiClient.getItems = (user, query) => {
        assert.equal(query.SearchTerm, undefined);
        if (query.Ids) {
            assert.equal(query.Ids, 'a');
            return Promise.resolve({ Items: [{ Id: 'a', Name: '<Film A>', Type: 'Movie', ImageTags: { Primary: 'poster' } }] });
        }
        assert.equal(query.ParentId, 'library');
        return new Promise(resolve => { complete = resolve; });
    };
    await click('Filter by tags');
    await click('+ Space');
    await until(() => complete);
    native.value = 'Film';
    native.dispatchEvent(new window.Event('input'));
    complete({ Items: [{ Id: 'a' }] });
    await delay(30);
    assert.equal(doc.querySelector('.jft-tag-results'), null);
    window.ApiClient.getImageUrl = (id, options) => '/Items/' + id + '/Images/' + options.type;
    native.value = '';
    native.dispatchEvent(new window.Event('input'));
    await until(() => doc.querySelector('.jft-tag-results .card'));
    assert.equal(doc.querySelectorAll('.card').length, 1);
    assert.equal(doc.querySelector('.jft-result'), null);
    assert.equal(doc.querySelector('.jft-search .card'), null);
    const section = doc.querySelector('#searchPage > .jft-tag-results .verticalSection');
    assert.equal(section.querySelector('h2').textContent, 'Movies');
    const card = section.querySelector('[is="emby-itemscontainer"] .card[data-id=a]');
    assert.equal(card.querySelector('.cardText').textContent, '<Film A>');
    assert.equal(card.querySelector('film'), null);
    assert.match(card.querySelector('.cardImageContainer').style.backgroundImage, /Items\/a\/Images\/Primary/);
    assert.equal(card.querySelector('a').hash, '#/details?id=a&serverId=server');
    assert.ok(card.querySelector('[data-action=resume]'));
    await click('Clear tags');
    assert.equal(doc.querySelector('.jft-tag-results'), null);
    assert.equal(doc.querySelector('.searchResults').textContent, 'Original');
});

test('tag-first URLs use KefinTweaks sections, honor the active tab and hand off to text search', async t => {
    const { doc, window, click } = toolkitHome(t);
    window.location.hash = '#/search.html?type=videos&tag=Space';
    doc.body.innerHTML = '<div id="searchPage"><div class="searchFields"><div id="smart-search-wrapper">' +
        '<input id="searchTextInput"><div class="smart-search-buttons">' +
        '<button class="smart-search-btn active" id="smart-search-core">Movies/TV</button>' +
        '<button class="smart-search-btn" id="smart-search-music">Music</button></div></div></div>' +
        '<div id="smart-search-results"><div class="verticalSection"><a class="card" data-id="b">Film B</a></div></div></div>';
    const provider = doc.querySelector('#smart-search-results .card');
    const native = doc.querySelector('#searchTextInput');
    const sections = [];
    window.ApiClient.getItems = async (user, query) => {
        assert.equal(user, 'first-user');
        assert.equal(query.SearchTerm, undefined);
        return { Items: [{ Id: query.Ids, Name: query.Ids, ImageTags: { Primary: 'poster' } }] };
    };
    window.cardBuilder = {
        async renderProgressiveSections(host, promises) {
            const { config, result } = await promises[0];
            sections.push([config.name, result.data[0].Id, result.data[0].ImageTags.Primary]);
            const card = doc.createElement('div');
            card.className = 'card';
            card.dataset.id = result.data[0].Id;
            host.append(card);
        }
    };
    const rows = () => doc.querySelectorAll('.jft-tag-results .card').length;
    await until(() => rows() === 2);
    assert.deepEqual(sections, [['Movies', 'a', 'poster'], ['TV Shows', 'c', 'poster']]);
    doc.querySelector('#smart-search-core').classList.remove('active');
    doc.querySelector('#smart-search-music').classList.add('active');
    await click('Music');
    assert.match(window.location.hash, /type=music/);
    assert.equal(rows(), 0);
    assert.match(doc.querySelector('.jft-tag-results').textContent, /No results/);
    native.value = 'party';
    native.dispatchEvent(new window.Event('input'));
    assert.equal(doc.querySelector('.jft-tag-results'), null);
    assert.ok(provider.classList.contains('jft-unmatched'));
    await click('Clear tags');
    assert.equal(provider, doc.querySelector('#smart-search-results .card'));
    assert.equal(provider.classList.contains('jft-unmatched'), false);
});

test('tag-only rows page through matching IDs without fetching the whole library', async t => {
    const { doc, window, click } = toolkitHome(t, { ResultsPerPage: 5 });
    const movies = Array.from({ length: 6 }, (_, i) => ({ Id: String(i), Type: 'Movie', Name: 'Film ' + i, Tags: ['Space'] }));
    const get = window.ApiClient.getJSON;
    window.ApiClient.getJSON = url => url.endsWith('/Catalog') ? movies : get(url);
    const batches = [];
    window.ApiClient.getItems = async (user, query) => {
        batches.push(query.Ids);
        return { Items: query.Ids.split(',').reverse().map(id => movies[id]) };
    };
    showSearch(window, doc);
    window.location.hash = '#/search?tag=Space';
    await until(() => doc.querySelectorAll('.card').length === 5);
    assert.equal(doc.querySelector('.card').dataset.id, '0');
    await click('More Movies');
    await until(() => doc.querySelector('.card')?.dataset.id === '5');
    await click('Previous Movies');
    await until(() => doc.querySelectorAll('.card').length === 5);
    assert.deepEqual(batches, ['0,1,2,3,4', '5', '0,1,2,3,4']);
});

test('a slow tag poster fetch cannot overwrite a new search or cleared filters', async t => {
    const { doc, window, click } = toolkitHome(t);
    const native = showSearch(window, doc);
    window.location.hash = '#/search?tag=Drama';
    const pending = [];
    window.ApiClient.getItems = () => new Promise(resolve => pending.push(resolve));
    await until(() => pending.length === 1);
    native.value = 'film';
    native.dispatchEvent(new window.Event('input'));
    native.value = '';
    native.dispatchEvent(new window.Event('input'));
    await until(() => pending.length === 2);
    pending[0]({ Items: [{ Id: 'b', Name: 'Old result' }] });
    await delay(20);
    assert.equal(doc.querySelector('.card'), null);
    await click('Clear tags');
    pending[1]({ Items: [{ Id: 'b', Name: 'Late result' }] });
    await delay(20);
    assert.equal(doc.querySelector('.jft-tag-results, .jft-tags-only, .card'), null);
});

test('Manage tags only appears for admins and works independently of tag search', async t => {
    const { doc, window, state } = toolkitHome(t, { EnableCombinations: false });
    await until(() => doc.querySelector('#app-user-menu .jft-manage'));
    assert.doesNotMatch(doc.querySelector('.homePage').textContent, /Manage tags/);
    assert.equal(doc.querySelector('.jft-find'), null);
    state.admin = false;
    state.user = 'viewer';
    window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    await until(() => !doc.querySelector('.jft-manage'));
});

test('Search filter setting is independent of the profile finder', async t => {
    const { doc, window } = toolkitHome(t, { ShowSearchFilters: false });
    await until(() => doc.querySelector('.jft-profile'));
    showSearch(window, doc);
    await delay(200);
    assert.equal(doc.querySelector('.jft-toggle'), null);
});

test('management distinguishes server errors from permission errors', async t => {
    const { doc, window, click } = toolkitHome(t);
    await until(() => doc.querySelector('.jfte-tag-editor__popular'));
    window.ApiClient.getJSON = async () => { throw { status: 500 }; };
    await click('Manage tags');
    await until(() => doc.querySelector('.jft-body').textContent.includes('server log'));
    assert.doesNotMatch(doc.querySelector('.jft-body').textContent, /permission/);
});

test('multiple includes and exclusions round trip in URLs with reserved characters', async t => {
    const { doc, window, click } = toolkitHome(t);
    const native = showSearch(window, doc);
    native.value = 'party';
    const base = '#/search.html?query=party&type=videos';
    window.location.hash = base + '&tag=Space&tag=Rock+%26+Roll&tagMatch=any&excludeTag=Drama';
    doc.querySelector('.searchResults').innerHTML = '<a class="card" data-id="c">Film C</a>';
    await until(() => doc.querySelector('.jft-search .jft-primary'));
    assert.equal(doc.querySelector('.jft-unmatched'), null);
    assert.match(doc.querySelector('.jft-search').textContent, /Rock & Roll/);
    const match = doc.querySelector('[aria-label="Match"]');
    match.selectedIndex = 0;
    match.dispatchEvent(new window.Event('change'));
    assert.ok(doc.querySelector('.card.jft-unmatched'));
    assert.match(window.location.hash, /tagMatch=all/);
    assert.match(window.location.hash, /tag=Rock\+%26\+Roll/);
    await click('Clear tags');
    assert.equal(window.location.hash, base);
    window.location.hash = base + '&tag=Drama';
    await until(() => doc.querySelector('.card.jft-unmatched'));
    window.history.back();
    await until(() => !doc.querySelector('.jft-unmatched'));
});
