/* Loaded automatically by the Tag Toolkit server plugin. No credentials are stored here. */
(function tagEditor() {
    'use strict';

    window.JellyfinTagEditor?.destroy();

    const ROOT = 'jfte-tag-editor';
    const listeners = new AbortController();
    let destroyed = false;
    let timer;
    let revision = 0;
    let activeKey = '';
    let activeEligible = false;
    let permissionKey = '';
    let permission;
    let dialogState;
    let opening = false;
    const toolkit = createTagToolkit(session, reloadHome);
    let homeKey = '';
    let homePendingKey = '';
    let homeLoadedKey = '';
    let homeTags = null;

    function route() {
        const current = window.location.hash.slice(1) || window.location.pathname;
        const [path, query = window.location.search.slice(1)] = current.split('?');
        return { path, query };
    }

    function session() {
        const api = window.ApiClient;
        const userId = api?.getCurrentUserId();
        if (!api || !userId) return null;
        const key = `${api.getUrl('TagEditor')}:${userId}`;
        return { api, userId, session: key };
    }

    function context() {
        const { path, query } = route();
        if (!/(^|\/)details\/?$/i.test(path)) return null;
        const id = new URLSearchParams(query).get('id');
        const current = session();
        if (!id || !current) return null;
        return { ...current, id, key: `${current.session}:${id}` };
    }

    function homeContext() {
        const { path } = route();
        if (!/(^|\/)(home|home\.html)\/?$/i.test(path)) return null;
        return session();
    }

    function visiblePage() {
        return document.querySelector('.itemDetailPage:not(.hide)')
            || document.querySelector('.page:not(.hide)') || document.body;
    }

    function request(ctx, method, data) {
        return ctx.api.ajax({
            url: ctx.api.getUrl(`TagEditor/Items/${encodeURIComponent(ctx.id)}/Tags`),
            type: method,
            dataType: 'json',
            contentType: 'application/json',
            ...(data ? { data: JSON.stringify(data) } : {})
        }).then(item => ({
            id: item.Id ?? item.id,
            name: item.Name ?? item.name,
            tags: [...(item.Tags ?? item.tags ?? [])]
        }));
    }

    function removeLauncher() {
        document.querySelectorAll(`.${ROOT}`).forEach(element => element.remove());
    }

    function placeLauncher(control) {
        const page = visiblePage();
        const tags = page.querySelector('.itemTags');
        const inline = tags && !tags.classList.contains('hide') && tags.textContent.trim();
        const button = control.querySelector('button');
        const label = inline ? 'Edit tags' : 'Add tags';
        if (button.title !== label) {
            button.title = label;
            button.setAttribute('aria-label', label);
            button.innerHTML = inline
                ? '<span class="material-icons" aria-hidden="true" data-icon="edit"></span>'
                : '<span class="material-icons" aria-hidden="true" data-icon="add"></span>Add tags';
        }
        const anchor = tags || page.querySelector('.detailPagePrimaryContainer, .nameContainer');
        if (anchor) {
            // Avoid mutations when already placed; our own observer must not loop.
            if (inline) {
                if (control.parentNode !== tags) tags.append(control);
            } else if (anchor.nextElementSibling !== control) {
                anchor.after(control);
            }
            control.classList.remove(`${ROOT}__button--fallback`);
        } else {
            if (!control.isConnected) page.append(control);
            control.classList.add(`${ROOT}__button--fallback`);
        }
    }

    async function refresh() {
        if (destroyed) return;
        const ctx = context();
        if (!ctx) {
            ++revision;
            activeKey = '';
            removeLauncher();
            dialogState?.close(true);
            return;
        }
        const existing = document.querySelector(`.${ROOT}`);
        if (ctx.key === activeKey && existing) {
            placeLauncher(existing);
            return;
        }
        if (ctx.key === activeKey && !activeEligible) return;

        const run = ++revision;
        activeKey = ctx.key;
        activeEligible = false;
        removeLauncher();
        dialogState?.close(true);
        try {
            if (permissionKey !== ctx.session) {
                permissionKey = ctx.session;
                permission = ctx.api.getCurrentUser().then(user => Boolean(user.Policy?.IsAdministrator));
            }
            if (!await permission || run !== revision || destroyed) return;
            await request(ctx, 'GET');
            if (destroyed || run !== revision || context()?.key !== ctx.key) return;

            activeEligible = true;

            const control = document.createElement('span');
            control.className = ROOT;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `${ROOT}__button`;
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                open(ctx, button);
            });
            control.append(button);
            placeLauncher(control);
        } catch (error) {
            if (destroyed || run !== revision || context()?.key !== ctx.key) return;
            // Unsupported item types and expired/non-admin sessions do not get a launcher.
            const status = error?.status || error?.statusCode;
            if (![400, 401, 403, 404].includes(status)) {
                activeKey = ''; // Retry a transient failure on the next page event.
                permissionKey = '';
                console.debug('[Tag Editor] Could not load the item.', error);
            }
        }
    }

    function schedule() {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
            refresh();
            toolkit.sync(session(), route());
            refreshPopularTags();
        }, 80);
    }

    function removePopularTags() {
        document.querySelectorAll(`.${ROOT}__popular`).forEach(element => element.remove());
    }

    function renderPopularTags(ctx, state) {
        const page = document.querySelector('.homePage:not(.hide)');
        const container = page?.querySelector('.homeSectionsContainer, .sections');
        if (!container) return;

        const section = document.createElement('section');
        section.className = `${ROOT}__popular verticalSection padded-left padded-right`;
        section.setAttribute('aria-label', 'Tag Toolkit');
        toolkit.home(ctx, state, section, (heading, tags) => {
            if (!tags?.length) return;
            const title = document.createElement('h2');
            title.className = 'sectionTitle';
            title.textContent = heading;
            const row = document.createElement('div');
            row.className = `${ROOT}__popular-row`;

            tags.forEach(tag => {
                const name = tag.Name ?? tag.name;
                if (!name) return;
                const link = document.createElement('a');
                const query = new URLSearchParams({
                    type: 'tag',
                    tag: name,
                    serverId: ctx.api.serverId() || ''
                });
                link.href = `#/list?${query}`;
                link.className = `${ROOT}__popular-tag`;
                link.textContent = name;
                const count = Number(tag.Count ?? tag.count);
                if (state.config.ShowCounts !== false && Number.isFinite(count) && count > 0) {
                    const badge = document.createElement('span');
                    badge.className = `${ROOT}__popular-count`;
                    badge.textContent = count.toLocaleString();
                    link.append(badge);
                }
                row.append(link);
            });

            if (!row.childElementCount) return;
            section.append(title, row);
        });
        if (section.childElementCount) container.prepend(section);
    }

    function reloadHome() {
        if (destroyed) return;
        homeLoadedKey = '';
        removePopularTags();
        schedule();
    }

    async function refreshPopularTags() {
        if (destroyed) return;
        const ctx = homeContext();
        const key = ctx?.session || '';
        if (homeKey !== key) {
            homeKey = key;
            homeLoadedKey = '';
            homePendingKey = '';
            homeTags = null;
            removePopularTags();
        }
        if (!ctx || homePendingKey === key) return;
        if (homeLoadedKey !== key) {
            homePendingKey = key;
            try {
                const state = await toolkit.loadHome(ctx);
                if (destroyed || homeContext()?.session !== key) return;
                homeTags = state;
                homeLoadedKey = key;
            } catch (error) {
                console.debug('[Tag Toolkit] Could not load settings.', error);
                return;
            } finally {
                if (homePendingKey === key) homePendingKey = '';
            }
        }
        if (!document.querySelector(`.${ROOT}__popular`)) renderPopularTags(ctx, homeTags);
    }

    async function suggestions(ctx) {
        // The legacy filter endpoint can return an empty Tags array even for
        // a tagged library. Older Filters2 responses only contain genres.
        const load = path => ctx.api.getJSON(ctx.api.getUrl(path, {
            UserId: ctx.api.getCurrentUserId(), Recursive: true
        }));
        let filters;
        try {
            filters = await load('Items/Filters2');
        } catch (error) {
            if ((error?.status ?? error?.statusCode) !== 404) throw error;
        }
        if (!Array.isArray(filters?.Tags ?? filters?.tags)) filters = await load('Items/Filters');
        return (filters.Tags ?? filters.tags ?? [])
            .map(tag => typeof tag === 'string' ? tag : tag?.Name ?? tag?.name)
            .filter(tag => typeof tag === 'string' && tag.trim())
            .map(tag => ({ name: tag.trim(), key: tag.trim().toLowerCase() }));
    }

    async function open(ctx, launcher) {
        if (opening || dialogState || destroyed) return;
        opening = true;
        launcher.disabled = true;
        try {
            const item = await request(ctx, 'GET');
            if (destroyed || context()?.key !== ctx.key) return;
            showDialog(ctx, item, launcher);
        } catch {
            if (!destroyed) window.alert('Unable to load tags. Check your connection and administrator permissions.');
        } finally {
            opening = false;
            launcher.disabled = false;
        }
    }

    function showDialog(ctx, item, launcher) {
        const dialogListeners = new AbortController();
        const dialog = document.createElement('div');
        dialog.className = `${ROOT}__dialog`;
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('aria-labelledby', 'jfte-title');
        dialog.innerHTML = `
            <form class="${ROOT}__panel">
                <h2 id="jfte-title" class="${ROOT}__title"></h2>
                <div class="${ROOT}__label">
                    <label for="jfte-input">Tags</label>
                    <button type="button" class="${ROOT}__info" aria-label="How to add tags" aria-describedby="jfte-tip">i</button>
                    <span id="jfte-tip" role="tooltip">Type a comma or press Enter to finish a tag and start another.</span>
                </div>
                <div class="${ROOT}__tag-editor">
                    <input id="jfte-input" class="${ROOT}__tag-input" role="combobox" aria-autocomplete="list" aria-controls="jfte-options" aria-expanded="false" maxlength="256" autocomplete="off" placeholder="Add a tag">
                </div>
                <div id="jfte-options" class="${ROOT}__suggestions" role="listbox" aria-label="Suggested tags" hidden></div>
                <div class="jft-row jft-smart"></div>
                <p class="${ROOT}__error" role="alert" hidden></p>
                <div class="${ROOT}__actions">
                    <button type="button" data-cancel>Cancel</button>
                    <button type="submit" class="${ROOT}__save">Save</button>
                </div>
            </form>`;
        dialog.querySelector('h2').textContent = `Edit tags — ${item.name}`;
        const form = dialog.querySelector('form');
        const input = dialog.querySelector('input');
        const editor = dialog.querySelector(`.${ROOT}__tag-editor`);
        const list = dialog.querySelector(`.${ROOT}__suggestions`);
        const error = dialog.querySelector('[role="alert"]');
        const smart = dialog.querySelector('.jft-smart');
        let tags = [...item.tags];
        let knownTags;
        let debounce;
        let generation = 0;
        let selected = -1;
        let busy = false;

        function close(force = false) {
            if (busy && !force) return;
            hideSuggestions();
            dialogListeners.abort();
            dialog.remove();
            dialogState = undefined;
            if (launcher.isConnected && !destroyed) launcher.focus();
        }

        function add(value) {
            const tag = value.trim();
            if (tag && !tags.some(existing => existing.toLowerCase() === tag.toLowerCase())) tags.push(tag);
            input.value = '';
            render();
        }

        function hideSuggestions() {
            window.clearTimeout(debounce);
            ++generation;
            selected = -1;
            input.removeAttribute('aria-activedescendant');
            input.setAttribute('aria-expanded', 'false');
            list.hidden = true;
            list.replaceChildren();
        }

        function scheduleSuggestions() {
            hideSuggestions();
            const query = input.value.trim().toLowerCase();
            if (busy || !query) return;
            const run = generation;
            debounce = window.setTimeout(async () => {
                knownTags ??= suggestions(ctx).catch(() => {
                    // Keep manual entry available and retry on the next pause.
                    knownTags = undefined;
                    return [];
                });
                const names = await knownTags;
                if (run !== generation || !dialog.isConnected) return;
                const seen = new Set(tags.map(tag => tag.toLowerCase()));
                const prefixes = [];
                const others = [];
                for (const { name, key } of names) {
                    if (seen.has(key) || !key.includes(query)) continue;
                    seen.add(key);
                    const group = key.startsWith(query) ? prefixes : others;
                    if (key === query) prefixes.unshift(name);
                    else if (group.length < 8) group.push(name);
                }
                const matches = prefixes.concat(others).slice(0, 8);
                if (!matches.length) return;
                matches.forEach((name, index) => {
                    const option = document.createElement('div');
                    option.id = `jfte-option-${index}`;
                    option.setAttribute('role', 'option');
                    option.className = `${ROOT}__suggestion`;
                    const start = name.toLowerCase().indexOf(query);
                    const match = document.createElement('strong');
                    match.textContent = name.slice(start, start + query.length);
                    option.append(name.slice(0, start), match, name.slice(start + query.length));
                    option.addEventListener('click', () => { add(name); input.focus(); });
                    list.append(option);
                });
                list.hidden = false;
                input.setAttribute('aria-expanded', 'true');
                list.firstElementChild.scrollIntoView?.({ block: 'nearest' });
            }, 180);
        }

        function render() {
            editor.querySelectorAll(`.${ROOT}__pill`).forEach(pill => pill.remove());
            tags.forEach((tag, index) => {
                const pill = document.createElement('span');
                pill.className = `${ROOT}__pill`;
                pill.append(document.createTextNode(tag));
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = `${ROOT}__remove`;
                remove.setAttribute('aria-label', `Remove ${tag}`);
                remove.textContent = '×';
                remove.addEventListener('click', () => { tags.splice(index, 1); render(); input.focus(); });
                pill.append(remove);
                editor.insertBefore(pill, input);
            });
            smart.refresh?.();
            scheduleSuggestions();
        }

        input.addEventListener('input', scheduleSuggestions);
        // Keep the form from shifting under a pointer before its click fires.
        form.addEventListener('mousedown', event => {
            if (!list.hidden && event.target.closest('button, [role="option"]')) event.preventDefault();
        });
        input.addEventListener('blur', hideSuggestions);
        input.addEventListener('focus', scheduleSuggestions);
        const info = dialog.querySelector(`.${ROOT}__info`);
        info.addEventListener('click', () => info.focus());
        input.addEventListener('keydown', event => {
            if (event.isComposing) return;
            if (!list.hidden && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                event.preventDefault();
                const options = list.children;
                options[selected]?.removeAttribute('aria-selected');
                if (selected < 0 && event.key === 'ArrowUp') selected = 0;
                selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
                const option = options[selected];
                option.setAttribute('aria-selected', 'true');
                input.setAttribute('aria-activedescendant', option.id);
                option.scrollIntoView?.({ block: 'nearest' });
            } else if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                add(selected < 0 ? input.value : list.children[selected].textContent);
            } else if (event.key === 'Backspace' && !input.value && tags.length) {
                tags.pop();
                render();
            }
        });
        dialog.querySelector('[data-cancel]').addEventListener('click', () => close());
        dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (!list.hidden) hideSuggestions();
                else close();
            } else if (event.key === 'Tab') {
                const focusable = [...form.elements]
                    .filter(element => !element.disabled && !element.closest('[hidden]'));
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (!first) { event.preventDefault(); return; }
                if (!dialog.contains(document.activeElement)) {
                    event.preventDefault(); first.focus();
                } else if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault(); last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault(); first.focus();
                }
            }
        }, { capture: true, signal: dialogListeners.signal });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (busy) return;
            add(input.value); // Save also commits a tag that has not yet been followed by Enter.
            error.hidden = true;
            busy = true;
            form.querySelectorAll('button, input').forEach(element => { element.disabled = true; });
            list.hidden = true;
            try {
                const saved = await request(ctx, 'PUT', { Tags: tags, OriginalTags: item.tags });
                if (destroyed || !dialog.isConnected) return;
                smart.remember?.(saved.tags.filter(t => !item.tags.includes(t)));
                renderSavedTags(saved.tags);
                close(true);
            } catch (failure) {
                if (!dialog.isConnected) return;
                const status = failure?.status || failure?.statusCode;
                error.textContent = status === 409
                    ? 'Tags changed while this editor was open. Copy your changes, then close and reopen the editor.'
                    : status === 401 || status === 403
                        ? 'Administrator permissions are required. Your session may have expired.'
                        : 'Unable to save tags. Check your connection and try again (maximum 100 tags, 256 characters each).';
                error.hidden = false;
            } finally {
                busy = false;
                form.querySelectorAll('button, input').forEach(element => { element.disabled = false; });
            }
        });
        dialogState = { close };
        render();
        document.body.append(dialog);
        toolkit.smart(ctx, smart, () => tags, name => {
            const pending = input.value;
            add(name);
            input.value = pending;
            input.focus();
            scheduleSuggestions();
        });
        input.focus();
    }

    function renderSavedTags(tags) {
        const container = visiblePage().querySelector('.itemTags');
        if (!container) return;
        const template = container.querySelector('a') || document.createElement('a');
        if (!template.hash) {
            template.className = 'button-link';
            template.href = '#/list?' + new URLSearchParams({ type: 'tag', serverId: window.ApiClient.serverId?.() || '' });
        }
        const prefix = template.isConnected && container.firstChild?.nodeType === Node.TEXT_NODE
            ? container.firstChild.textContent : 'Tags: ';
        const children = [document.createTextNode(prefix)];
        tags.forEach((tag, index) => {
            if (index) children.push(document.createTextNode(', '));
            if (template && template.hash.includes('?')) {
                const link = template.cloneNode(false);
                const [path, query] = template.hash.split('?');
                const parameters = new URLSearchParams(query);
                parameters.set('tag', tag);
                link.hash = `${path}?${parameters}`;
                link.textContent = tag;
                children.push(link);
            } else {
                children.push(document.createTextNode(tag));
            }
        });
        const control = document.querySelector(`.${ROOT}`);
        container.replaceChildren(...children);
        container.classList.toggle('hide', !tags.length);
        if (control) placeLauncher(control);
    }

    document.addEventListener('viewshow', schedule, { signal: listeners.signal });
    window.addEventListener('popstate', toolkit.navigate, { signal: listeners.signal });
    window.addEventListener('hashchange', schedule, { signal: listeners.signal });
    const observer = new MutationObserver(() => {
        if (!dialogState) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-id'] });
    // ApiClient is initialized asynchronously and may change when switching accounts/servers.
    const sessionWatcher = window.setInterval(() => {
        const current = context();
        const home = homeContext();
        if ((current?.key || '') !== activeKey || (home?.session || '') !== homeKey) schedule();
    }, 1000);

    window.JellyfinTagEditor = {
        refresh: () => { activeKey = ''; schedule(); },
        destroy: () => {
            destroyed = true;
            toolkit.reset();
            ++revision;
            listeners.abort();
            observer.disconnect();
            window.clearTimeout(timer);
            window.clearInterval(sessionWatcher);
            dialogState?.close(true);
            removeLauncher();
            removePopularTags();
        }
    };
    schedule();
}());
