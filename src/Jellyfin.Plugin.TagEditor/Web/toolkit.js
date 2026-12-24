// Shared by the home page and the item editor. Delivered inside the client asset closure.
function createTagToolkit(session, reloadHome) {
    'use strict';
    let modal;
    let history = [];
    let owner;
    const lower = s => s.toLowerCase();
    const same = (a, b) => lower(a) === lower(b);
    const distinct = values => [...new Map(values.map(v => [lower(v), v])).values()];
    const split = text => distinct(text.split(',').map(v => v.trim()).filter(Boolean));
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value || min));
    const read = (ctx, key) => {
        try { return JSON.parse(localStorage.getItem('jfte:' + ctx.session + ':' + key)) || []; }
        catch { return []; }
    };
    function write(ctx, key, value) {
        try { localStorage.setItem('jfte:' + ctx.session + ':' + key, JSON.stringify(value)); }
        catch { window.alert('Browser storage is unavailable. Changes will not persist.'); }
    }

    function element(type, text, className) {
        const node = document.createElement(type);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function button(label, action, className = 'jft-button') {
        const b = element('button', label, className);
        b.type = 'button';
        b.onclick = action;
        return b;
    }

    function input(label, onInput) {
        const el = element('input');
        el.type = 'search';
        el.placeholder = label;
        el.setAttribute('aria-label', label);
        el.oninput = onInput;
        return el;
    }

    function select(label, values, onChange) {
        const el = element('select');
        el.setAttribute('aria-label', label);
        values.forEach(value => el.add(new Option(value, value)));
        el.onchange = onChange;
        return el;
    }

    function row(...children) {
        const box = element('div', undefined, 'jft-row');
        box.append(...children);
        return box;
    }

    // Jellyfin and TestServer may use different JSON naming policies.
    function fields(value) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), v]));
    }
    async function get(ctx, route) {
        const result = await ctx.api.getJSON(ctx.api.getUrl('TagEditor/' + route));
        return result && (Array.isArray(result) ? result.map(fields) : fields(result));
    }

    function reset(session) {
        modal?.remove();
        modal = null;
        searchPanel?.remove();
        searchPanel = null;
        if (owner !== session) {
            history = [];
            settings = undefined;
            adminCheck = undefined;
            document.querySelectorAll('.jft-profile').forEach(entry => entry.remove());
        }
        owner = session;
    }

    async function smart(ctx, container, current, add) {
        try {
            const data = await get(ctx, 'Suggestions/' + encodeURIComponent(ctx.id));
            if (!data?.Names || !container.isConnected) return;
            const recent = data.UseRecentTags ? read(ctx, 'recent') : [];
            const limit = clamp(data.SuggestionLimit, 1, 16);
            const render = () => {
                const tags = current();
                const choices = distinct([...data.Names.slice(0, Math.max(1, limit - 2)), ...recent, ...data.Names])
                    .filter(name => !tags.some(t => same(t, name))).slice(0, limit);
                container.replaceChildren();
                if (choices.length) container.append(element('span', 'Suggested'), ...choices.map(name =>
                    button('+ ' + name, () => add(name))));
            };
            container.refresh = render;
            if (data.UseRecentTags) container.remember = names => {
                if (names.length) write(ctx, 'recent', distinct([...names, ...recent]).slice(0, 16));
            };
            render();
        } catch { /* Offline recommendations must never block editing. */ }
    }

    async function loadHome(ctx) {
        const config = await configuration(ctx);
        const rows = config.ShowPopularTags || config.ShowFavoriteTags || config.ShowRecentTags
            || config.ShowTrendingTags || config.ShowRandomTags;
        const data = rows ? await get(ctx, 'Home').catch(() => ({ unavailable: true })) : {};
        return { config, data };
    }

    function home(ctx, state, section, addRow) {
        const { config, data } = state;
        const actions = row();
        const available = (data.Available || []).map(fields);
        if (config.ShowFavoriteTags && !data.unavailable) actions.append(button('Choose favorites', () => {
            const dialog = show('Favorite tags');
            const selected = new Set(read(ctx, 'pins'));
            const list = element('div', undefined, 'jft-list');
            const search = input('Filter tags', render);
            function render() {
                const matches = available.filter(t => lower(t.Name).includes(lower(search.value)));
                paginate(list, matches, t => {
                    const b = button(t.Name, () => {
                        if (selected.has(t.Name)) selected.delete(t.Name);
                        else selected.add(t.Name);
                        b.setAttribute('aria-pressed', selected.has(t.Name));
                    });
                    b.setAttribute('aria-pressed', selected.has(t.Name));
                    return b;
                }, 50);
            }
            dialog.append(row(search, button('Save favorites', () => {
                write(ctx, 'pins', [...selected]);
                dialog.remove();
                section.replaceChildren();
                home(ctx, state, section, addRow);
            }, 'jft-primary')), list);
            render();
        }));
        if (actions.childElementCount) {
            actions.classList.add('jft-home-actions');
            section.append(actions);
        }
        if (data.unavailable) section.append(element('small', 'Could not load home tags. Refresh to retry.'));
        const pins = read(ctx, 'pins');
        const favorites = pins.map(name => available.find(t => t.Name === name)).filter(Boolean);
        addRow('Favorite tags', favorites.slice(0, config.HomeLimit));
        addRow('Popular tags', data.Popular);
        addRow('Recently added', data.Recent);
        addRow('Trending for you', data.Trending);
        addRow('Discover tags', data.Random);
    }

    function show(title) {
        modal?.remove();
        const dialog = element('dialog', undefined, 'jft-dialog');
        modal = dialog;
        dialog.setAttribute('aria-label', title);
        const close = button('Close', () => dialog.remove());
        dialog.append(row(element('h2', title), close));
        document.body.append(dialog);
        if (dialog.showModal) dialog.showModal();
        else dialog.open = true;
        dialog.onclose = () => dialog.remove();
        dialog.onclick = e => {
            if (e.target !== dialog || dialog.dataset.busy) return;
            const r = dialog.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.remove();
        };
        return dialog;
    }

    function paginate(container, items, build, size) {
        let page = 0;
        function render() {
            const start = page * size;
            const end = Math.min(start + size, items.length);
            const nav = row(element('span', items.length ? (start + 1) + '–' + end + ' of ' + items.length : 'No matches'));
            if (start) nav.append(button('Previous', () => { page--; render(); }));
            if (end < items.length) nav.append(button('Next', () => { page++; render(); }));
            container.replaceChildren(nav, ...items.slice(start, end).map(build));
        }
        render();
    }

    function title(i) {
        const prefix = i.Series ? i.Series + ' · S' + (i.Season ?? '?') + ' E' + (i.Number ?? '?') + ' · ' : '';
        return prefix + i.Name + (i.ProductionYear ? ' (' + i.ProductionYear + ')' : '');
    }

    function indexTags(items) {
        const tags = new Map();
        for (const item of items) {
            for (const tag of new Set(item.Tags)) {
                if (!tags.has(tag)) tags.set(tag, []);
                tags.get(tag).push(item);
            }
        }
        return tags;
    }

    let settings;
    let adminCheck;
    let navigationKey;
    let searchPanel;

    function configuration(ctx) {
        settings ??= get(ctx, 'Settings').catch(error => {
            if (owner === ctx.session) settings = undefined;
            throw error;
        });
        return settings;
    }

    // Support both the avatar dropdown and clients where the avatar opens Preferences.
    function profileEntry(ctx, config, anchor, menu, manage) {
        const title = manage ? 'Manage tags' : 'Find by tags';
        const key = manage ? 'jft-manage' : 'jft-find';
        const glyph = manage ? 'local_offer' : 'label';
        if (!anchor || anchor.parentElement.querySelector('.' + key)) return;
        const entry = button(title, () => {
            if (menu) {
                const backdrop = menu.closest('.MuiModal-root, #app-user-menu')?.querySelector('.MuiBackdrop-root');
                if (backdrop) backdrop.click();
                else menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            }
            open(ctx, config, manage);
        }, anchor.className + ' jft-profile ' + key);
        entry.setAttribute('aria-label', title);
        if (menu) {
            entry.setAttribute('role', 'menuitem');
            entry.tabIndex = -1;
            const icon = anchor.querySelector('.MuiListItemIcon-root')?.cloneNode(false) || element('span');
            const label = anchor.querySelector('.MuiListItemText-root')?.cloneNode(false) || element('span');
            icon.append(element('span', glyph, 'material-icons'));
            icon.setAttribute('aria-hidden', 'true');
            label.textContent = title;
            entry.replaceChildren(icon, label);
        } else {
            const icon = element('span', glyph, 'material-icons listItemIcon listItemIcon-transparent');
            icon.setAttribute('aria-hidden', 'true');
            const item = element('div', undefined, 'listItem');
            item.append(icon, element('div', title, 'listItemBody'));
            entry.replaceChildren(item);
        }
        const finder = manage && !anchor.getAttribute('href')?.includes('/metadata') && anchor.parentElement.querySelector('.jft-find');
        (finder || anchor).after(entry);
    }

    const searchPath = /(^|\/)search(?:\.html)?\/?$/i;
    const itemKey = id => lower(id.replaceAll('-', ''));

    // KefinTweaks replaces the hash with just query and type during a search.
    // Keep our criteria across those writes without patching the router.
    function urlFilters() {
        const [path, query] = location.hash.split('?');
        const params = new URLSearchParams(searchPath.test(path) ? query : '');
        return {
            include: params.getAll('tag').filter(Boolean),
            exclude: params.getAll('excludeTag').filter(Boolean),
            mode: params.get('tagMatch')
        };
    }

    let pendingFilters = urlFilters();
    function navigate() {
        pendingFilters = urlFilters();
        if (searchPath.test(location.hash.split('?')[0])) searchPanel?.restore(pendingFilters);
    }

    function searchTab(page) {
        const tab = page.querySelector('.smart-search-btn.active')?.id.replace('smart-search-', '');
        return tab === 'core' ? 'videos' : tab;
    }

    function storeFilters(filters, tab) {
        const [path, query] = location.hash.split('?');
        if (!searchPath.test(path)) return;
        pendingFilters = filters;
        const params = new URLSearchParams(query);
        if (tab) params.set('type', tab);
        for (const key of ['tag', 'excludeTag', 'tagMatch']) params.delete(key);
        for (const tag of filters.include) params.append('tag', tag);
        for (const tag of filters.exclude) params.append('excludeTag', tag);
        if (filters.include.length > 1) params.set('tagMatch', filters.mode);
        const hash = path + (params.size ? '?' + params : '');
        if (hash !== location.hash) window.history.replaceState(window.history.state, '', hash);
    }

    // Stock Jellyfin Web keeps cardBuilder private. Use its registered scroller,
    // items container and item actions, with the same structure as SearchResultsRow.
    function jellyfinRow(ctx, name, items, shape) {
        const section = element('div', undefined, 'verticalSection');
        section.innerHTML = `<h2 class="sectionTitle sectionTitle-cards focuscontainer-x padded-left padded-right"></h2>
            <div is="emby-scroller" data-horizontal="true" data-centerfocus="card" class="padded-top-focusscale padded-bottom-focusscale">
                <div is="emby-itemscontainer" class="focuscontainer-x itemsContainer scrollSlider"></div>
            </div>`;
        section.querySelector('h2').textContent = name;
        const slider = section.querySelector('.itemsContainer');
        items.forEach((item, index) => {
            const card = element('div', undefined, 'card overflow' + shape + 'Card card-hoverable card-withuserdata');
            const serverId = ctx.api.serverId();
            Object.assign(card.dataset, { id: item.Id, serverid: serverId, type: item.Type, index,
                isfolder: !!item.IsFolder, mediatype: item.MediaType || 'Unknown' });
            card.innerHTML = `<div class="cardBox cardBox-bottompadded"><div class="cardScalable">
                <div class="cardPadder"><span class="cardImageIcon material-icons movie" aria-hidden="true"></span></div>
                <a class="cardImageContainer cardContent itemAction" data-action="link"></a>
                <div class="cardOverlayContainer itemAction" data-action="link">
                    <button type="button" is="paper-icon-button-light" class="cardOverlayButton cardOverlayButton-hover itemAction cardOverlayFab-primary" data-action="resume" title="Play">
                        <span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover play_arrow" aria-hidden="true"></span>
                    </button>
                    <div class="cardOverlayButton-br flex">
                        <button type="button" is="emby-playstatebutton" class="cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light" data-action="none">
                            <span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover check" aria-hidden="true"></span>
                        </button>
                        <button type="button" is="emby-ratingbutton" class="cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light" data-action="none">
                            <span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover favorite" aria-hidden="true"></span>
                        </button>
                        <button type="button" is="paper-icon-button-light" class="cardOverlayButton cardOverlayButton-hover itemAction" data-action="menu" title="More">
                            <span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover more_vert" aria-hidden="true"></span>
                        </button>
                    </div>
                </div></div>
                <div class="cardText cardTextCentered cardText-first"><a class="itemAction textActionButton" data-action="link"></a></div></div>`;
            card.querySelector('.cardPadder').classList.add('cardPadder-overflow' + shape);
            const image = card.querySelector('.cardImageContainer');
            const link = card.querySelector('.textActionButton');
            image.href = link.href = '#/details?' + new URLSearchParams({ id: item.Id, serverId });
            link.textContent = item.Name;
            image.setAttribute('aria-label', item.Name);
            for (const control of card.querySelectorAll('[data-action="none"]')) {
                Object.assign(control.dataset, { id: item.Id, serverid: serverId, itemtype: item.Type });
            }
            card.querySelector('[is="emby-playstatebutton"]').dataset.played = !!item.UserData?.Played;
            card.querySelector('[is="emby-ratingbutton"]').dataset.isfavorite = !!item.UserData?.IsFavorite;
            const tag = item.ImageTags?.Primary;
            if (tag) {
                const url = ctx.api.getImageUrl(item.Id, { type: 'Primary', tag, maxWidth: 600, quality: 90 });
                image.style.backgroundImage = 'url("' + url + '")';
            }
            const subtitle = item.SeriesName || item.AlbumArtist || item.ProductionYear;
            if (subtitle) card.firstChild.append(element('div', subtitle, 'cardText cardTextCentered cardText-secondary'));
            slider.append(card);
        });
        return section;
    }

    const searchGroups = [
        ['Movie', 'Movies', 'Portrait'], ['Series', 'TV Shows', 'Portrait'],
        ['Episode', 'Episodes', 'Backdrop'], ['Video', 'Videos', 'Backdrop'],
        ['MusicAlbum', 'Albums', 'Square'], ['MusicVideo', 'Music Videos', 'Backdrop']
    ];

    async function renderSearchRow(ctx, host, type, name, shape, cards) {
        // A static KefinTweaks search section renders the matched items directly.
        if (window.cardBuilder?.renderProgressiveSections) {
            const config = {
                id: 'jft-search-' + type, name, enabled: true, order: 0,
                items: cards, userConfigurable: false,
                cardFormat: type === 'Episode' ? 'Thumb' : shape === 'Square' ? 'Square' : null
            };
            host.replaceChildren();
            try {
                await window.cardBuilder.renderProgressiveSections(host, [
                    Promise.resolve({ config, result: { data: cards } })
                ]);
                if (host.querySelector('.card[data-id]')) return;
            } catch (error) {
                console.warn('[Tag Toolkit] Using Jellyfin search controls', error);
            }
            if (!host.isConnected) return;
        }
        const section = jellyfinRow(ctx, name, cards, shape);
        host.replaceChildren(section);
        section.querySelector('[is="emby-scroller"]').scroller?.reload();
    }

    function tagRows(ctx, root, items, scope, size) {
        for (const [type, name, shape] of searchGroups) {
            if (scope !== 'all' && scope !== (type.startsWith('Music') ? 'music' : 'videos')) continue;
            const group = items.filter(item => item.Type === type);
            if (!group.length) continue;
            const host = element('div');
            root.append(host);
            async function render(start) {
                const batch = group.slice(start, start + size);
                const status = element('div', 'Loading ' + name.toLowerCase() + '…', 'padded-left');
                host.replaceChildren(status);
                try {
                    // The tag catalog is intentionally lightweight. Fetch artwork and
                    // user data for just the visible batch, without sending a fake query.
                    const data = await ctx.api.getItems(ctx.userId, {
                        Ids: batch.map(i => itemKey(i.Id)).join(','),
                        Fields: 'PrimaryImageAspectRatio,DateCreated,ProductionYear,RecursiveItemCount,ChildCount,ProviderIds,MediaSourceCount',
                        ImageTypeLimit: 1, EnableTotalRecordCount: false
                    });
                    if (!status.isConnected || session()?.session !== ctx.session) return;
                    const byId = new Map(data.Items.map(i => [itemKey(i.Id), i]));
                    const cards = batch.map(i => byId.get(itemKey(i.Id))).filter(Boolean);
                    if (cards.length) await renderSearchRow(ctx, host, type, name, shape, cards);
                    else status.textContent = 'No results match these tags.';
                    if (group.length > size) {
                        const nav = row();
                        nav.classList.add('padded-left');
                        if (start) nav.append(button('Previous ' + name, () => render(start - size)));
                        if (start + size < group.length) nav.append(button('More ' + name, () => render(start + size)));
                        host.append(nav);
                    }
                } catch (error) {
                    if (host.isConnected) showError(host, error);
                }
            }
            render(0);
        }
        if (!root.childElementCount) root.append(element('div', 'No results match these tags.', 'centerMessage'));
    }

    function restoreCards(page) {
        page.querySelector('.jft-tag-results')?.remove();
        page.classList.remove('jft-tags-only');
        page.querySelectorAll('.jft-unmatched').forEach(node => node.classList.remove('jft-unmatched'));
    }

    function filterCards(page, matches) {
        const sections = new Map();
        let count = 0;
        const smart = page.querySelector('#smart-search-results, .smart-search-results');
        const results = smart && smart.style.display !== 'none' ? smart : page.querySelector('.searchResults');
        if (!results) return '';
        const cards = results.querySelectorAll('.card[data-id]:not(.skeleton-card)');
        for (const card of cards) {
            const visible = matches(itemKey(card.dataset.id));
            if (visible) count++;
            card.classList.toggle('jft-unmatched', !visible);
            const section = card.closest('.verticalSection');
            if (section) sections.set(section, sections.get(section) || visible);
        }
        for (const [section, visible] of sections) section.classList.toggle('jft-unmatched', !visible);
        if (!cards.length) return '';
        return count ? count + ' of ' + cards.length + ' results' : 'No results match these tags.';
    }

    function attachSearch(ctx, config, native, parentId) {
        const page = native.closest('#searchPage');
        const host = native.closest('.searchFields') || native.closest('#smart-search-wrapper')?.parentElement;
        const inner = host?.querySelector('.smart-search-buttons') || host?.querySelector('.searchFieldsInner');
        if (!inner) return;
        const panel = element('div', undefined, 'jft-search jft-body');
        panel.id = 'jft-search-panel';
        const toggle = button('Filter by tags', () => {
            const expanded = toggle.getAttribute('aria-expanded') !== 'true';
            expand(expanded);
            if (expanded) load();
        }, 'jft-button jft-toggle');
        toggle.setAttribute('aria-controls', panel.id);
        let view;
        let loading = false;
        let previousHash = location.hash;
        // replaceState emits neither popstate nor hashchange and a cached result
        // need not mutate the DOM. Watch only while the search page is mounted.
        const watch = window.setInterval(() => {
            if (location.hash !== previousHash) changed();
        }, 350);
        function expand(expanded) {
            toggle.setAttribute('aria-expanded', expanded);
            panel.classList.toggle('jft-folded', !expanded);
            if (expanded) panel.querySelector('input')?.focus();
        }
        async function load() {
            if (loading || view) return;
            loading = true;
            panel.textContent = 'Loading tags…';
            try {
                const items = await get(ctx, 'Catalog');
                if (!panel.isConnected || session()?.session !== ctx.session) return;
                panel.replaceChildren();
                view = searchLibrary(ctx, config, panel, items, { native, page, parentId, expand });
            } catch (error) {
                if (panel.isConnected) showError(panel, error);
            } finally {
                loading = false;
            }
        }
        function restore(filters) {
            if (view) view.restore(filters);
            else if (filters.include.length || filters.exclude.length) load();
        }
        function changed() {
            if (!panel.isConnected || !searchPath.test(location.hash.split('?')[0])) return;
            if (location.hash !== previousHash) {
                if (pendingFilters.include.length || pendingFilters.exclude.length) storeFilters(pendingFilters);
                previousHash = location.hash;
            }
            view?.refresh();
        }
        expand(false);
        inner.append(toggle);
        host.append(panel);
        // KefinTweaks changes the active media tab without changing the URL
        // when the text field is empty.
        function tabChanged(event) {
            if (!event.target.closest('.smart-search-btn') || !page.classList.contains('jft-tags-only')) return;
            storeFilters(pendingFilters, searchTab(page));
            changed();
        }
        inner.addEventListener('click', tabChanged);
        native.addEventListener('input', changed);
        restore(pendingFilters);
        return {
            native, parentId, changed, restore,
            remove() {
                window.clearInterval(watch);
                inner.removeEventListener('click', tabChanged);
                native.removeEventListener('input', changed);
                restoreCards(page);
                panel.remove();
                toggle.remove();
            }
        };
    }

    async function sync(ctx, route) {
        const path = searchPath.test(route.path) ? '/search' : route.path.toLowerCase();
        if (owner !== ctx?.session || navigationKey !== path) {
            if (navigationKey && navigationKey !== path) pendingFilters = urlFilters();
            reset(ctx?.session);
            navigationKey = path;
        }
        if (!ctx) return;
        const menu = document.querySelector('#app-user-menu [role="menu"], [role="menu"]#app-user-menu');
        const profile = path.endsWith('mypreferencesmenu') && document.querySelector('.page:not(.hide) a[href*="userprofile"]');
        const native = path === '/search' && document.querySelector('#searchPage:not(.hide) #searchTextInput');
        const parentId = new URLSearchParams(route.query).get('parentId');
        if (searchPanel && (searchPanel.native !== native || searchPanel.parentId !== parentId)) {
            searchPanel.remove();
            searchPanel = null;
        }
        if (!menu && !profile && !native) return;
        try {
            const config = await configuration(ctx);
            if (owner !== ctx.session || navigationKey !== path) return;
            if (native?.isConnected && config.EnableCombinations && config.ShowSearchFilters !== false) {
                searchPanel ??= attachSearch(ctx, config, native, parentId);
                searchPanel?.changed();
            }
            const place = manage => {
                if (menu?.isConnected) {
                    const anchor = (manage && menu.querySelector('a[href*="/metadata"]'))
                        || menu.querySelector('a[href*="mypreferencesmenu"]') || menu.querySelector('[role=menuitem]');
                    profileEntry(ctx, config, anchor, menu, manage);
                }
                if (profile?.isConnected) profileEntry(ctx, config, profile, null, manage);
            };
            if (config.EnableCombinations) place(false);
            if ((menu || profile) && (config.EnableManagement || config.EnableBulk)) {
                adminCheck ??= ctx.api.getCurrentUser().catch(error => { adminCheck = undefined; throw error; });
                const user = await adminCheck;
                if (user.Policy?.IsAdministrator && owner === ctx.session && navigationKey === path) place(true);
            }
        } catch (error) {
            console.debug('[Tag Toolkit] Could not load navigation.', error);
        }
    }

    function showError(body, error) {
        const status = error?.status || error?.statusCode;
        const message = status === 401 ? 'Sign in again to load tags.'
            : status === 403 ? 'This account does not have permission to load these tags.'
            : status === 404 ? 'Tag search or management is disabled or unavailable.'
            : status >= 500 ? 'Jellyfin could not load the tags. Check the server log for TagEditor errors.'
            : 'Could not display the library. Close and retry, or check the browser console.';
        body.textContent = message;
        console.warn('[Tag Toolkit] Library load failed', status || error?.message);
    }

    async function open(ctx, config, manage) {
        const dialog = show(manage ? 'Manage tags' : 'Find by tags');
        const body = element('div', 'Loading library…', 'jft-body');
        dialog.append(body);
        try {
            const result = await get(ctx, manage ? 'Management' : 'Catalog');
            if (!dialog.isConnected || session()?.session !== ctx.session) return;
            const items = (manage ? result.Items.map(fields) : result).sort((a, b) => a.Name.localeCompare(b.Name));
            body.replaceChildren();
            if (manage) dashboard(ctx, config, dialog, body, items, result.Protected.map(lower));
            else searchLibrary(ctx, config, body, items);
        } catch (error) {
            showError(body, error);
        }
    }

    function searchLibrary(ctx, config, body, items, inline) {
        const names = distinct([...indexTags(items).keys()]).sort((a, b) => a.localeCompare(b));
        const include = new Set();
        const exclude = new Set();
        const match = select('Match', ['Match all', 'Match any'], () => update());
        match.selectedIndex = config.MatchAllByDefault ? 0 : 1;
        const search = input('Search tags', choices);
        const selected = row();
        const suggestions = element('div', undefined, 'jft-options');
        const list = element('div', undefined, 'jft-list');
        list.setAttribute('aria-live', 'polite');
        const saved = row();
        const save = button('Save search', () => {
            const name = window.prompt('Name this search')?.trim();
            if (!name) return;
            write(ctx, 'searches', [...read(ctx, 'searches').filter(s => s.name !== name),
                { name, include: [...include], exclude: [...exclude], any: match.selectedIndex }]);
            presets();
        });
        function presets() {
            saved.replaceChildren();
            for (const entry of read(ctx, 'searches')) {
                const remove = button('×', () => {
                    write(ctx, 'searches', read(ctx, 'searches').filter(s => s.name !== entry.name));
                    presets();
                });
                remove.setAttribute('aria-label', 'Delete ' + entry.name);
                saved.append(row(button(entry.name, () => {
                    include.clear();
                    exclude.clear();
                    entry.include.forEach(t => include.add(t));
                    entry.exclude.forEach(t => exclude.add(t));
                    match.selectedIndex = entry.any;
                    update();
                }), remove));
            }
        }
        function choices() {
            const picked = new Set([...include, ...exclude].map(lower));
            const found = names.filter(t => lower(t).includes(lower(search.value)) && !picked.has(lower(t)));
            const exact = found.findIndex(name => same(name, search.value));
            if (exact > 0) found.unshift(...found.splice(exact, 1));
            suggestions.replaceChildren(...found.slice(0, 10).map(name => {
                const pick = set => {
                    set.add(name);
                    search.value = '';
                    update();
                    if (inline) {
                        inline.expand(false);
                        inline.native.focus();
                    } else search.focus();
                };
                const yes = button('+ ' + name, () => pick(include));
                const no = button('−', () => pick(exclude));
                no.setAttribute('aria-label', 'Exclude ' + name);
                no.title = 'Exclude ' + name;
                return row(yes, no);
            }));
        }
        const byId = inline && new Map(items.map(item => [itemKey(item.Id), item]));
        let scoped;
        let refresh = () => {};
        function results() {
            const required = [...include].map(lower);
            const blocked = [...exclude].map(lower);
            function matches(item) {
                const tags = item?.Tags.map(lower) || [];
                return !blocked.some(t => tags.includes(t)) && (!required.length ||
                    required[match.selectedIndex ? 'some' : 'every'](t => tags.includes(t)));
            }

            if (!inline) {
                return paginate(list, items.filter(matches), item => {
                    const link = element('a', title(item), 'jft-result');
                    link.href = '#/details?' + new URLSearchParams({ id: item.Id.replaceAll('-', ''), serverId: ctx.api.serverId() });
                    link.append(element('small', item.Tags.join(' · ') || item.Type));
                    return link;
                }, clamp(config.ResultsPerPage, 5, 100));
            }

            const { page, native, parentId } = inline;
            const active = Boolean(required.length || blocked.length);
            restoreCards(page);
            list.replaceChildren();
            refresh = () => {};
            if (!active) return;

            // The text provider owns its results. Keep tag rows separate so a
            // delayed render or provider cleanup cannot overwrite the other view.
            let previous;
            refresh = async () => {
                const mode = native.value.trim() ? 'text' : searchTab(page) || 'all';
                if (mode !== previous) {
                    previous = mode;
                    restoreCards(page);
                    list.replaceChildren();
                    if (mode !== 'text') {
                        page.classList.add('jft-tags-only');
                        const root = element('div', undefined, 'jft-tag-results');
                        body.parentElement.after(root);
                        try {
                            let filtered = items.filter(matches);
                            if (parentId) {
                                scoped ??= ctx.api.getItems(ctx.userId, {
                                    Recursive: true, ParentId: parentId, EnableImages: false,
                                    EnableUserData: false, EnableTotalRecordCount: false
                                });
                                const data = await scoped;
                                if (!root.isConnected || session()?.session !== ctx.session) return;
                                const ids = new Set(data.Items.map(i => itemKey(i.Id)));
                                filtered = filtered.filter(i => ids.has(itemKey(i.Id)));
                            }
                            tagRows(ctx, root, filtered, mode, clamp(config.ResultsPerPage || 30, 5, 100));
                        } catch (error) {
                            scoped = undefined;
                            if (root.isConnected) showError(root, error);
                        }
                    }
                }
                if (mode !== 'text') return;
                const info = filterCards(page, id => matches(byId.get(id)));
                if (list.textContent !== info) list.textContent = info;
            };
            refresh();
        }
        function update() {
            selected.replaceChildren();
            for (const set of [include, exclude]) {
                for (const tag of set) selected.append(button((set === include ? 'Include ' : 'Exclude ') + tag + ' ×',
                    () => { set.delete(tag); update(); }, set === include ? 'jft-primary' : 'jft-danger'));
            }
            save.disabled = !include.size && !exclude.size;
            if (inline) {
                if (!save.disabled) selected.append(clear);
                const tab = !save.disabled && !inline.native.value.trim() ? searchTab(inline.page) : undefined;
                storeFilters({ include: [...include], exclude: [...exclude], mode: match.selectedIndex ? 'any' : 'all' }, tab);
            }
            choices();
            results();
        }
        const tools = row(search, match);
        const clear = inline && button('Clear tags', () => {
            include.clear();
            exclude.clear();
            search.value = '';
            update();
            inline.expand(false);
            inline.native.focus();
        });
        search.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || !search.value.trim() || event.isComposing) return;
            event.preventDefault();
            suggestions.querySelector('button')?.click();
        });
        if (config.AllowSavedSearches) { tools.append(save); presets(); }
        const picker = element('div', undefined, 'jft-picker');
        picker.append(saved, tools, element('small', 'Use + to include a tag or − to exclude it.'), suggestions);
        body.append(selected, picker, list);
        if (!inline) {
            update();
            search.focus();
            return;
        }
        function restore(filters) {
            include.clear();
            exclude.clear();
            filters.include.forEach(t => include.add(t));
            filters.exclude.forEach(t => exclude.add(t));
            match.selectedIndex = filters.mode ? Number(filters.mode === 'any') : Number(!config.MatchAllByDefault);
            update();
        }
        restore(pendingFilters);
        if (!body.classList.contains('jft-folded')) search.focus();
        return { restore, refresh: () => refresh() };
    }

    function dashboard(ctx, config, dialog, body, items, protectedTags) {
        const limit = clamp(config.BatchSize, 1, 100);
        const pageSize = 30;
        const locked = name => protectedTags.includes(lower(name.trim()));
        const status = element('p', '', 'jft-status');
        status.setAttribute('role', 'status');
        const panel = element('div');
        const menu = row();
        const undo = button('Undo', () => preview('undo', history[0].changes, 'Undo ' + history[0].label));
        const directory = button('Tags', () => view(false));
        const bulk = button('Bulk edit', () => view(true));
        if (config.EnableManagement) menu.append(directory);
        if (config.EnableBulk) menu.append(bulk);
        menu.append(undo);
        body.append(menu, status, panel);
        let bulkMode = !config.EnableManagement;
        function view(useBulk) {
            bulkMode = useBulk;
            menu.hidden = false;
            directory.setAttribute('aria-pressed', !useBulk);
            bulk.setAttribute('aria-pressed', useBulk);
            undo.hidden = !history.length || !config.UndoDepth;
            if (history.length) undo.textContent = 'Undo last change (' + history[0].changes.length + ')';
            panel.replaceChildren();
            if (useBulk) selection();
            else tags();
        }

        function tags() {
            const index = indexTags(items);
            const names = [...index.keys()].sort((a, b) => index.get(b).length - index.get(a).length || a.localeCompare(b));
            const normalized = name => lower(name).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
            const aliases = new Map();
            for (const name of names) {
                const key = normalized(name);
                if (!aliases.has(key)) aliases.set(key, []);
                aliases.get(key).push(name);
            }
            const search = input('Filter tags', render);
            const kind = select('Usage', ['All tags', 'Rare', 'Possible duplicates', 'Protected'], render);
            const list = element('div', undefined, 'jft-list');
            function render() {
                const found = names.filter(name => lower(name).includes(lower(search.value))
                    && [true, index.get(name).length <= config.RareThreshold, aliases.get(normalized(name)).length > 1, locked(name)][kind.selectedIndex]);
                paginate(list, found, name => {
                    const variants = aliases.get(normalized(name)).filter(v => v !== name);
                    const label = element('strong', name + ' · ' + index.get(name).length);
                    if (variants.length) label.append(element('small', 'Similar to ' + variants.join(', ')));
                    const actions = row(label);
                    if (locked(name)) actions.append(element('small', 'Protected by parental controls'));
                    else {
                        if (config.AllowRename) actions.append(button('Rename or merge', () => edit(name, true)));
                        if (config.AllowRemoval) actions.append(button('Remove', () => edit(name, false), 'jft-danger'));
                    }
                    return actions;
                }, pageSize);
            }
            panel.append(row(search, kind), list);
            render();
        }

        function edit(name, rename) {
            const target = input('New or existing tag', update);
            target.maxLength = 256;
            const scope = select('Scope', ['All matching items', 'Videos only', 'Movies', 'Episodes', 'Series', 'Music albums'], update);
            const affected = items.filter(i => i.Tags.some(t => same(t, name)));
            const list = element('div', undefined, 'jft-list');
            const previous = [...panel.childNodes];
            const label = rename ? 'Rename or merge “' + name + '”' : 'Remove “' + name + '”';
            let changes;
            const confirm = button('', () => {
                if (rename) preview('rename', changes, name + ' → ' + target.value.trim(), name, target.value.trim());
                else run('remove', changes, label, name);
            }, rename ? 'jft-primary' : 'jft-danger jft-confirm');
            function update() {
                const selected = affected.filter(i => [true, !['Series', 'MusicAlbum'].includes(i.Type), i.Type === 'Movie',
                    i.Type === 'Episode', i.Type === 'Series', i.Type === 'MusicAlbum'][scope.selectedIndex]);
                const destination = target.value.trim();
                changes = selected.map(item => {
                    const next = item.Tags.filter(t => !same(t, name));
                    if (rename && !next.some(t => same(t, destination))) next.push(destination);
                    return change(item, next);
                });
                const count = changes.length;
                confirm.textContent = (rename ? 'Preview ' : 'Remove from ') + count + (count === 1 ? ' item' : ' items');
                confirm.disabled = !count || (rename && (!destination || locked(destination)));
                if (!rename) paginate(list, selected, item => element('div', title(item)), pageSize);
            }
            panel.replaceChildren(element('h3', label));
            if (rename) panel.append(target, element('p', 'An existing destination merges the tags. Protected destinations cannot be used.'));
            else panel.append(element('p', 'Only this tag will be removed. All other tags stay on these titles.'));
            panel.append(row(scope, confirm, button('Cancel', () => panel.replaceChildren(...previous))), list);
            update();
            dialog.scrollTop = 0;
        }

        function selection() {
            const chosen = new Set();
            const search = input('Title or series', render);
            const tag = input('Has exact tag', render);
            const kind = select('Media type', ['All types', ...new Set(items.map(i => i.Type))], render);
            const add = input('Add tags, comma separated', update);
            const remove = input('Remove tags, comma separated', update);
            remove.hidden = config.BulkAllowRemoval === false;
            const list = element('div', undefined, 'jft-list');
            const all = button('Select all matches', () => { filtered().forEach(i => chosen.add(i)); render(); });
            const clear = button('Clear selection', () => { chosen.clear(); render(); });
            const check = button('Preview', () => {
                const additions = split(add.value);
                const removals = split(remove.value).map(lower);
                const changes = [...chosen].map(item => {
                    const next = item.Tags.filter(t => !removals.includes(lower(t)));
                    for (const name of additions) if (!next.some(t => same(t, name))) next.push(name);
                    return change(item, next);
                });
                preview('bulk', changes, 'Bulk edit');
            }, 'jft-primary');
            const note = element('small');
            function update() {
                const names = [...split(add.value), ...split(remove.value)];
                const invalid = names.some(t => locked(t) || t.length > 256);
                note.textContent = invalid ? 'Protected tags and names longer than 256 characters cannot be used.' : '';
                check.textContent = 'Preview selection (' + chosen.size + ')';
                check.disabled = !chosen.size || !names.length || invalid;
            }
            function filtered() {
                return items.filter(i => lower(title(i)).includes(lower(search.value)) && (!kind.selectedIndex || i.Type === kind.value)
                    && (!tag.value.trim() || i.Tags.some(t => same(t, tag.value.trim()))));
            }
            function render() {
                const found = filtered();
                all.textContent = 'Select all ' + found.length + ' matches';
                paginate(list, found, item => {
                    const box = element('input');
                    box.type = 'checkbox';
                    box.checked = chosen.has(item);
                    box.onchange = () => { if (box.checked) chosen.add(item); else chosen.delete(item); update(); };
                    const label = element('label');
                    label.append(box, ' ' + title(item), element('small', item.Tags.join(' · ') || 'Untagged'));
                    const result = row(label);
                    if (item.Tags.length) result.append(button('Copy tags', () => {
                        add.value = item.Tags.filter(t => !locked(t) && !t.includes(',')).join(', ');
                        update();
                        if (item.Tags.some(t => locked(t) || t.includes(','))) note.textContent = 'Skipped protected tags and names containing commas.';
                    }));
                    if (item.Type === 'Series') result.append(button('Select episodes', () => {
                        items.filter(i => i.SeriesId === item.Id).forEach(i => chosen.add(i));
                        render();
                    }));
                    return result;
                }, pageSize);
                update();
            }
            const collections = select('Select collection', ['Select a collection…'], async () => {
                if (!collections.selectedIndex) return;
                collections.disabled = true;
                try {
                    const result = await ctx.api.getItems(ctx.userId, { ParentId: collections.value, EnableImages: false });
                    const ids = new Set(result.Items.map(i => i.Id.replaceAll('-', '').toLowerCase()));
                    const matches = items.filter(i => ids.has(i.Id.replaceAll('-', '').toLowerCase()));
                    matches.forEach(i => chosen.add(i));
                    render();
                    status.textContent = matches.length + ' supported collection items selected. Review the selection before saving.';
                } catch { status.textContent = 'Unable to load this collection.'; }
                finally { collections.selectedIndex = 0; collections.disabled = false; }
            });
            collections.hidden = true;
            ctx.api.getItems?.(ctx.userId, { IncludeItemTypes: 'BoxSet', Recursive: true, SortBy: 'SortName', EnableImages: false })
                .then(result => {
                    result.Items.forEach(i => collections.add(new Option(i.Name, i.Id)));
                    collections.hidden = !result.Items.length;
                }).catch(() => { /* Selection by title remains available. */ });
            panel.append(row(search, tag, kind), row(all, clear, collections), row(add, remove), row(check, note), list);
            render();
        }

        function change(item, next) {
            return { Id: item.Id, OriginalTags: item.Tags, Tags: next };
        }

        const byId = new Map(items.map(item => [item.Id, item]));
        function preview(operation, edits, label, source, target) {
            const changes = edits.filter(e => JSON.stringify(e.Tags) !== JSON.stringify(e.OriginalTags));
            if (!changes.length) { status.textContent = 'No changes needed.'; return; }
            const invalid = changes.some(e => e.Tags.length > Math.max(100, e.OriginalTags.length) && operation !== 'undo');
            if (invalid) { status.textContent = 'One or more items would exceed 100 tags. Reduce the selection or additions.'; return; }
            const list = element('div', undefined, 'jft-list');
            paginate(list, changes, e => {
                const text = element('div', byId.has(e.Id) ? title(byId.get(e.Id)) : 'Unavailable item');
                text.append(element('small', 'Before · ' + (e.OriginalTags.join(', ') || 'None')),
                    element('small', 'After · ' + (e.Tags.join(', ') || 'None')));
                return text;
            }, pageSize);
            const apply = button('Apply to ' + changes.length + ' items', () => run(operation, changes, label, source, target), 'jft-primary');
            menu.hidden = true;
            const previous = [...panel.childNodes];
            panel.replaceChildren(row(element('h3', label), apply, button('Cancel', () => {
                menu.hidden = false;
                panel.replaceChildren(...previous);
            })), list);
            dialog.scrollTop = 0;
        }

        async function run(operation, changes, label, source, target) {
            const reverse = [];
            let processed = 0;
            let stop = false;
            const cancel = button('Stop after current batch', () => { stop = true; cancel.disabled = true; });
            dialog.dataset.busy = 'true';
            dialog.oncancel = e => e.preventDefault();
            const close = dialog.querySelector('button');
            close.disabled = true;
            panel.replaceChildren(cancel);
            const failed = [];
            try {
                for (let start = 0; start < changes.length && !stop; start += limit) {
                    if (!dialog.isConnected || session()?.session !== ctx.session) return;
                    status.textContent = 'Saving ' + start + ' of ' + changes.length + '…';
                    const batch = changes.slice(start, start + limit);
                    const results = await ctx.api.ajax({
                        url: ctx.api.getUrl('TagEditor/Batch'), type: 'POST', dataType: 'json', contentType: 'application/json',
                        data: JSON.stringify({ Operation: operation, Items: batch, Source: source, Target: target })
                    });
                    if (session()?.session !== ctx.session) return;
                    const outcomes = new Map(results.map(fields).map(r => [r.Id, r.Status]));
                    for (const edit of batch) {
                        processed++;
                        if (outcomes.get(edit.Id) !== 'Updated') {
                            failed.push((byId.get(edit.Id)?.Name || edit.Id) + ' (' + (outcomes.get(edit.Id) || 'unknown') + ')');
                            continue;
                        }
                        const item = byId.get(edit.Id);
                        if (item) item.Tags = edit.Tags;
                        reverse.push({ Id: edit.Id, OriginalTags: edit.Tags, Tags: edit.OriginalTags });
                    }
                }
            } catch {
                failed.push('Request failed. Reopen the dashboard to verify the last batch.');
            } finally {
                delete dialog.dataset.busy;
                dialog.oncancel = null;
                close.disabled = false;
                if (owner === ctx.session && reverse.length) {
                    if (operation === 'undo') {
                        const restored = new Set(reverse.map(e => e.Id));
                        history[0].changes = changes.filter(e => !restored.has(e.Id));
                        if (!history[0].changes.length) history.shift();
                    } else if (config.UndoDepth) {
                        history.unshift({ label, changes: reverse });
                        history.length = Math.min(history.length, config.UndoDepth);
                    }
                    reloadHome();
                }
                status.textContent = reverse.length + ' updated. ' + (changes.length - processed) + ' unconfirmed or skipped. ' +
                    (failed.length ? 'Issues (' + failed.length + ') ' + failed.slice(0, 5).join(', ') : '');
                view(bulkMode);
            }
        }

        view(bulkMode);
    }

    return { loadHome, home, smart, reset, sync, navigate };
}
