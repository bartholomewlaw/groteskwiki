// -------------------------------------------------
//  Copyright (c) 2026 bartholomewlaw
//  All Rights Reserved
// -------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
    // ---------- Элементы DOM ----------
    const palette = document.getElementById('artifact-palette');
    const buildZone = document.getElementById('build-zone');
    const statsPanel = document.getElementById('calculation-result');
    const searchInput = document.getElementById('palette-search');
    const countDisplay = document.getElementById('artifact-count-display');
    const selectBuilds = document.getElementById('saved-builds-select');
    const deleteBuildBtn = document.getElementById('delete-build');
    const loadFromUrlInput = document.getElementById('load-from-url');
    const loadUrlBtn = document.getElementById('load-url-btn');
    
    // ---------- Тултип ----------
    let tooltip = null;
    let currentTooltipArtifact = null;

    // ---------- Переменные состояния ----------
    let allArtifacts = [];
    let buildList = [];
    let currentLoadedBuildName = null;
    const STORAGE_KEY = 'grotesk_artifact_builds_new';
    const LINKS_KEY = 'grotesk_artifact_builds_links_new';
    let CFG = {};
    const LINKS_MAX = 15;
    const START_CODE = new URLSearchParams(window.location.hash.slice(1)).get('b') || new URLSearchParams(window.location.search).get('b');
    let hashReady = false;

    // ---------- Глобальные переменные для фильтров ----------
    let activeFilterMode = 'category';
    let currentFilterValue = 'all';
    let availableStats = new Set();

    // ---------- Системная модалка ----------
    const modalOverlay = document.getElementById('modalOverlay');
    const modalTitle = document.getElementById('modalTitle');
    const modalBody = document.getElementById('modalBody');
    const modalActions = document.getElementById('modalActions');
    const modalClose = document.querySelector('.modal-close');
	
	// ---------- Сжатое кодирование сборок ----------
    // Формат: [[artifactIndex, tier, copies], ...]
    const ARTIFACT_INDEX = {}; // Заполняется при загрузке art.json

    function compactToBuild(compact) {
        return compact.map(([idx, tier, copies]) => {
            const art = allArtifacts[idx];
            if (!art) return null;
            return {
                id: art.id,
                name: art.name,
                tier: tier,
                copies: copies,
                img: art.tiers[tier - 1]?.img || art.tiers[0]?.img || ''
            };
        }).filter(i => i !== null);
    }

    function b64url(binary) {
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function unb64url(s) {
        let base64 = s.replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4) base64 += '=';
        return atob(base64);
    }

    function encodeBuild(buildList) {
        const json = JSON.stringify(buildList.map(i => [i.name, i.tier, i.copies]));
        if (typeof pako !== 'undefined') {
            const compressed = pako.deflate(json, { level: 9 });
            let binary = '';
            for (let i = 0; i < compressed.length; i++) binary += String.fromCharCode(compressed[i]);
            return 'z.' + b64url(binary);
        }
        return 'j.' + b64url(unescape(encodeURIComponent(json)));
    }

    function namedToBuild(arr) {
        if (!Array.isArray(arr)) return [];
        return arr.map(e => {
            if (!Array.isArray(e)) return null;
            const art = allArtifacts.find(a => a.name === String(e[0]));
            if (!art) return null;
            const tier = Math.min(art.tiers.length, Math.max(1, parseInt(e[1]) || 1));
            const copies = Math.max(1, Math.min(200, parseInt(e[2]) || 1));
            return { id: art.id, name: art.name, tier, copies, img: art.tiers[tier - 1]?.img || '' };
        }).filter(Boolean);
    }

    function decodeBuild(b64) {
        if (b64.startsWith('z.') || b64.startsWith('j.')) {
            try {
                const binary = unb64url(b64.slice(2));
                let json;
                if (b64[0] === 'z') {
                    const bytes = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                    json = pako.inflate(bytes, { to: 'string' });
                } else {
                    json = decodeURIComponent(escape(binary));
                }
                return namedToBuild(JSON.parse(json));
            } catch (e) {
                console.warn('Decode error:', e);
                return [];
            }
        }
        try {
            let base64 = b64.replace(/-/g, '+').replace(/_/g, '/');
            while (base64.length % 4) base64 += '=';
            
            let json;
            // Пробуем распаковать как gzip
            if (typeof pako !== 'undefined') {
                try {
                    const binary = atob(base64);
                    const compressed = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i++) {
                        compressed[i] = binary.charCodeAt(i);
                    }
                    json = pako.inflate(compressed, { to: 'string' });
                } catch {
                    // Если не gzip — декодируем как обычный JSON
                    json = decodeURIComponent(escape(atob(base64)));
                }
            } else {
                json = decodeURIComponent(escape(atob(base64)));
            }
            
            const compact = JSON.parse(json);
            return Array.isArray(compact) ? compactToBuild(compact) : [];
        } catch (e) {
            console.warn('Decode error:', e);
            return [];
        }
    }

    function showModal(title, bodyHtml, buttons) {
        modalTitle.textContent = title;
        modalBody.innerHTML = bodyHtml;
        modalActions.innerHTML = '';
        buttons.forEach(btn => {
            const b = document.createElement('button');
            b.textContent = btn.label;
            if (btn.danger) b.classList.add('danger');
            b.onclick = () => { if (btn.action) btn.action(); hideModal(); };
            modalActions.appendChild(b);
        });
        modalOverlay.classList.add('active');
    }
    function hideModal() { modalOverlay.classList.remove('active'); }
    if (modalClose) modalClose.onclick = hideModal;
    if (modalOverlay) modalOverlay.onclick = (e) => { if (e.target === modalOverlay) hideModal(); };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideModal(); });

    // ---------- Автоскролл зоны сборки ----------
    function scrollToBuildBottom() {
        requestAnimationFrame(() => { if (buildZone) buildZone.scrollTop = buildZone.scrollHeight; });
    }

    // ---------- Показ тултипа ----------
    function createTooltip() {
        if (tooltip) return;
        tooltip = document.createElement('div');
        tooltip.className = 'artifact-tooltip';
        document.body.appendChild(tooltip);
    }

    function showTooltip(e, artifactId, tier) {
        if (!allArtifacts.length) return;
        const artifact = allArtifacts.find(a => a.id === artifactId);
        if (!artifact) return;
        const tierData = artifact.tiers.find(t => t.tier === tier) || artifact.tiers[0];
        if (!tierData) return;

        createTooltip();
        currentTooltipArtifact = { artifact, tier: tierData };

        let statsHtml = '';
        const skipKeys = ['Имя', 'Тир', 'images', 'name', 'level', 'tier'];

        function getTooltipColor(key, val) {
            const k = key.toLowerCase();
            if (k.includes('накопление радиации') || k.includes('шанс') || k.includes('заражение')) return 'negative';
            if (k.includes('защита') || k.includes('лечение') || k.includes('вывод радиации') ||
                k.includes('выносливость') || k.includes('стойкость') || k.includes('здоровье') ||
                k.includes('кровь') || k.includes('вода') || k.includes('еда') || k.includes('высота прыжка')) {
                return val > 0 ? 'positive' : (val < 0 ? 'negative' : '');
            }
            if (k === 'температура') return (val >= -20 && val <= 40) ? '' : 'negative';
            return val > 0 ? 'positive' : (val < 0 ? 'negative' : '');
        }

        Object.entries(tierData.stats).forEach(([key, value]) => {
            if (skipKeys.includes(key)) return;
            const numValue = parseFloat(value) || 0;
            const formattedValue = numValue > 0 ? `+${numValue}` : `${numValue}`;
            const colorClass = getTooltipColor(key, numValue);
            statsHtml += `<span class="stat-name">${key}</span><span class="stat-value ${colorClass}">${formattedValue}</span>`;
        });

        tooltip.innerHTML = `
            <div class="tooltip-header">
                <span class="tooltip-name">${artifact.name}</span>
                <span class="tooltip-tier">T${tier}</span>
            </div>
            <div class="tooltip-stats">${statsHtml}</div>
        `;
        updateTooltipPosition(e);
        tooltip.classList.add('visible');
    }

    function updateTooltipPosition(e) {
        if (!tooltip) return;
        const rect = tooltip.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        let x = e.clientX + 15;
        let y = e.clientY + 15;
        if (x + rect.width > viewportWidth) x = e.clientX - rect.width - 10;
        if (y + rect.height > viewportHeight) y = e.clientY - rect.height - 10;
        if (x < 10) x = 10;
        if (y < 10) y = 10;
        tooltip.style.left = x + 'px';
        tooltip.style.top = y + 'px';
    }

    function hideTooltip() {
        if (tooltip) {
            tooltip.classList.remove('visible');
            setTimeout(() => {
                if (tooltip && !tooltip.matches('.visible')) {
                    tooltip.remove();
                    tooltip = null;
                }
            }, 150);
        }
        currentTooltipArtifact = null;
    }

    // ---------- Парсер обратной совместимости ----------
    function normalizeSharedBuild(rawData) {
        try {
            const data = JSON.parse(rawData);
            if (data && data.a && Array.isArray(data.a)) {
                return data.a.map(item => {
                    if (Array.isArray(item) && item.length >= 3) {
                        const [rawName, rawTier, rawCopies] = item;
                        const name = String(rawName).trim();
                        const tier = parseInt(rawTier) || 1;
                        const copies = parseInt(rawCopies) || 1;
                        const match = allArtifacts.find(a => a.name === name);
                        if (match) {
                            const tData = match.tiers.find(t => t.tier === tier) || match.tiers[0];
                            return { id: match.id, name: match.name, tier, copies, img: tData ? tData.img : '' };
                        }
                    }
                    return null;
                }).filter(i => i !== null && i.name);
            }
            if (Array.isArray(data)) {
                return data.map(item => {
                    const name = item.name || item['Имя'] || item.title || item.artifact || '';
                    const tier = parseInt(item.tier || item['Тир'] || item.level || item.rank || 1) || 1;
                    const copies = parseInt(item.copies || item.count || item['Копии'] || item.quantity || 1) || 1;
                    let id = item.id || item['Имя'] || name;
                    let img = item.img || item['images'] || item.icon || '';
                    if (!id || !img) {
                        const match = allArtifacts.find(a => a.name === name || a.id === id);
                        if (match) {
                            id = match.id;
                            if (!img) {
                                const tData = match.tiers.find(t => t.tier === tier) || match.tiers[0];
                                img = tData ? tData.img : '';
                            }
                        }
                    }
                    return { id, name, tier, img, copies };
                }).filter(i => i.name && i.id);
            }
            return [];
        } catch (e) {
            console.warn('Не удалось распарсить сборку:', e);
            return [];
        }
    }

    // ---------- Загрузка данных ----------
    fetch('data/artefact/art_new.json', { cache: "no-cache" })
        .then(res => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
        .then(pack => {
            CFG = pack.cfg;
            const data = pack.arts;
            allArtifacts = data.map(art => ({
                id: art['Имя'] || art.name || 'unknown',
                name: art['Имя'] || art.name || 'Без названия',
                tiers: (art['Варианты'] || []).map((v, i) => ({
                    tier: i + 1,
                    img: (v.images || v['images'] || [])[0] || '',
                    stats: toDisplay(v),
                    raw: v
                }))
            }));
            
			// Заполняем индекс артефактов для компактного кодирования
            allArtifacts.forEach((art, idx) => {
                ARTIFACT_INDEX[art.id] = idx;
                ARTIFACT_INDEX[art.name] = idx;
            });
			
            extractStats();
            renderFilters();
            renderPalette(allArtifacts);
            updateBuildsDropdown();
            tryLoadFromUrl();
            hashReady = true;
            updateStats();
            window.ArtCalc = {
                artifacts: () => allArtifacts,
                build: () => buildList.map(i => ({ ...i })),
                setBuild: list => { buildList = list.map(i => ({ ...i })); renderBuild(); updateStats(); setCurrentLoadedBuild(null); }
            };
            document.dispatchEvent(new CustomEvent('artcalc:ready'));
        })
        .catch(err => {
            console.error('Ошибка загрузки art_new.json:', err);
            if (palette) palette.innerHTML = '<p class="loading">Ошибка загрузки данных</p>';
        });

    const SHOW = [
        ['Health', 'Здоровье', 1], ['Blood', 'Кровь', 1], ['Shock', 'Стойкость', 1],
        ['Food', 'Еда', 1], ['Water', 'Вода', 1], ['Temperature', 'Температура', 1],
        ['Stamina', 'Выносливость %', 100], ['JumpMod', 'Высота прыжка', 1],
        ['ProtectMelee', 'Защита от ударов %', 100], ['ProtectProjectives', 'Защита от пуль %', 100],
        ['ProtectAnomaly', 'Защита от аномалий %', 100], ['DodgeChance', 'Уклонение от мутантов %', 100],
        ['BleedingChance', 'Шанс пореза %', 100], ['RemoveBleedingChance', 'Лечение порезов %', 100],
        ['LegBrakeChance', 'Шанс перелома %', 100], ['LegHealChance', 'Лечение переломов %', 100],
        ['CoughtChance', 'Шанс кашля %', 100], ['AuraHealth', 'Лечение группы', 1],
        ['Repair', 'Самопочинка %', 100], ['Stabilize', 'Ослабляет минусы других %', 100],
        ['Amplify', 'Усиливает плюсы других %', 100], ['AmpProtect', 'Усиливает защиты других %', 100],
        ['AmpLife', 'Усиливает здоровье и кровь других %', 100], ['AmpFood', 'Усиливает еду и воду других %', 100]
    ];

    function toDisplay(v) {
        const res = {};
        const rad = Number(v.Radiation || 0);
        if (rad > 0) res['Накопление радиации'] = r2(rad);
        else if (rad < 0) res['Вывод радиации'] = r2(-rad);
        SHOW.forEach(([k, label, mul]) => {
            const x = Number(v[k] || 0) * mul;
            if (Math.abs(x) >= 0.005) res[label] = r2(x);
        });
        return res;
    }

    function r2(x) { return Math.round(x * 100) / 100; }

    function parseStats(obj) {
        const res = {};
        const skipKeys = ['Имя', 'Тир', 'images', 'name'];
        for (const [k, v] of Object.entries(obj)) {
            if (skipKeys.includes(k)) continue;
            const num = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : Number(v);
            if (!isNaN(num) && num !== 0) res[k] = num;
        }
        return res;
    }

    function extractStats() {
        availableStats.clear();
        allArtifacts.forEach(art => {
            art.tiers.forEach(t => {
                if (t.stats) Object.keys(t.stats).forEach(k => availableStats.add(k));
            });
        });
    }

    // ---------- Рендер палитры ----------
    function renderPalette(arts) {
        if (!palette) return;
        palette.innerHTML = '';
        if (!arts || arts.length === 0) {
            palette.innerHTML = '<div class="loading">Ничего не найдено</div>';
            return;
        }

        arts.forEach(art => {
            const row = document.createElement('div');
            row.className = 'artifact-row';

            const nameCell = document.createElement('div');
            nameCell.className = 'artifact-name';
            nameCell.textContent = art.name;
            row.appendChild(nameCell);

            art.tiers.forEach(t => {
                const cell = document.createElement('div');
                cell.className = 'tier-cell';
                cell.draggable = true;
                cell.innerHTML = '<img src="' + t.img + '" alt="T' + t.tier + '" loading="lazy"><span class="tier-label">T' + t.tier + '</span>';
                cell.dataset.artifactId = art.id;
                cell.dataset.tier = t.tier;

                // --- Логика подсветки фильтров ---
                let isMatch = false, isGood = false, isBad = false;

                if (currentFilterValue !== 'all' && t.stats) {
                    Object.entries(t.stats).forEach(([key, val]) => {
                        const k = key.toLowerCase();
                        const v = parseFloat(val) || 0;
                        let relevant = false;

                        if (activeFilterMode === 'category') {
                            if (currentFilterValue === 'radiation' && k.includes('радиации')) relevant = true;
                            if (currentFilterValue === 'protection' && (k.includes('защита') || k === 'стойкость')) relevant = true;
                            if (currentFilterValue === 'food' && (k === 'еда' || k === 'вода')) relevant = true;
                            if (currentFilterValue === 'healing' && (k.includes('лечение') || k.includes('здоровье') || k.includes('кровь'))) relevant = true;
                            if (currentFilterValue === 'healing' && k.includes('шанс')) relevant = true;
                            if (currentFilterValue === 'stats' && (k.includes('выносливость') || k.includes('прыжка') || k === 'температура')) relevant = true;
                        }

                        if (activeFilterMode === 'detailed' && k === currentFilterValue.toLowerCase()) relevant = true;

                        if (relevant) {
                            isMatch = true;
                            if (k.includes('шанс') || k.includes('накопление')) {
                                if (v > 0) isBad = true; else isGood = true;
                            } else if (k === 'температура') {
                                if (v < -20 || v > 40) isBad = true; else isGood = true;
                            } else {
                                if (k.includes('накопление') && k.includes('радиации')) {
                                    if (v > 0) isBad = true; else isGood = true;
                                } else if (k.includes('вывод') || k.includes('защита') || k === 'стойкость') {
                                    if (v > 0) isGood = true; else isBad = true; // Стойкость: минус = плохо
                                } else {
                                    if (v > 0) isGood = true; else isBad = true;
                                }
                            }
                        }
                    });
                }

                // Применение классов подсветки
                cell.classList.remove('highlight-good', 'highlight-bad', 'highlight-mixed');
                if (isMatch) {
                    if (isGood && isBad) cell.classList.add('highlight-mixed');
                    else if (isBad) cell.classList.add('highlight-bad');
                    else if (isGood) cell.classList.add('highlight-good');
                }

                // Двойной клик
                cell.addEventListener('dblclick', () => {
                    addArtifactToBuild({ id: art.id, name: art.name, tier: t.tier, img: t.img });
                    cell.style.transform = 'scale(0.9)';
                    setTimeout(() => cell.style.transform = '', 100);
                });

                // Тултип
                cell.addEventListener('mouseenter', (e) => { showTooltip(e, art.id, t.tier); });
                cell.addEventListener('mousemove', (e) => {
                    if (currentTooltipArtifact && currentTooltipArtifact.artifact.id === art.id) updateTooltipPosition(e);
                });
                cell.addEventListener('mouseleave', () => { hideTooltip(); });

                cell.addEventListener('dragstart', e => {
                    e.dataTransfer.setData('text/plain', JSON.stringify({ id: art.id, name: art.name, tier: t.tier, img: t.img }));
                    e.dataTransfer.effectAllowed = 'copy';
                });
                row.appendChild(cell);
            });
            palette.appendChild(row);
        });
    }

    // ---------- Управление фильтрами ----------
    const filterContainer = document.getElementById('filters');
    const modeCategoryBtn = document.getElementById('mode-category');
    const modeDetailedBtn = document.getElementById('mode-detailed');

    const categories = [
        { id: 'all', label: 'Все' },
        { id: 'radiation', label: 'Радиация' },
        { id: 'protection', label: 'Защита' },
        { id: 'food', label: 'Пища' },
        { id: 'healing', label: 'Лечение' },
        { id: 'stats', label: 'Параметры' }
    ];

    function renderFilters() {
        if (!filterContainer) return;
        filterContainer.innerHTML = '';

        const categoryEmojis = { 'all': '🔄', 'radiation': '☢️', 'protection': '🛡️', 'food': '🍽️', 'healing': '❤️', 'stats': '⚡' };
        const statEmojis = {
            'вода': '💧', 'вывод радиации': '🔻☢️', 'выносливость': '💪', 'высота прыжка': '🦘', 'еда': '🍖',
            'защита от аномалий': '🛡🌀', 'защита от пуль': '🛡🔫', 'защита от ударов': '🛡👊',
            'здоровье': '💊❤️', 'кровь': '💊🩸', 'лечение переломов': '💊🦴', 'лечение порезов': '💊🩹',
            'накопление радиации': '🔺☢️', 'стойкость': '🧱', 'температура': '🌡️',
            'шанс на порез': '⚠️🩹', 'шанс перелома': '⚠️🦴', 'уклонение': '💨', 'аура лечения': '💞'
        };

        const resetBtn = document.createElement('button');
        resetBtn.className = 'filter-btn ' + (currentFilterValue === 'all' ? 'active' : '');
        resetBtn.textContent = categoryEmojis['all'];
        resetBtn.title = 'Все';
        resetBtn.onclick = () => { currentFilterValue = 'all'; renderFilters(); renderPalette(allArtifacts); };
        filterContainer.appendChild(resetBtn);

        if (activeFilterMode === 'category') {
            categories.forEach(cat => {
                if (cat.id === 'all') return;
                const btn = document.createElement('button');
                btn.className = 'filter-btn ' + (currentFilterValue === cat.id ? 'active' : '');
                btn.textContent = categoryEmojis[cat.id] || '❓';
                btn.title = cat.label;
                btn.onclick = () => { currentFilterValue = cat.id; renderFilters(); renderPalette(allArtifacts); };
                filterContainer.appendChild(btn);
            });
        } else {
            Array.from(availableStats).sort().forEach(stat => {
                const btn = document.createElement('button');
                const statLower = stat.toLowerCase();
                btn.className = 'filter-btn ' + (currentFilterValue === stat ? 'active' : '');
                btn.textContent = statEmojis[statLower] || '📦';
                btn.title = stat;
                btn.onclick = () => { currentFilterValue = stat; renderFilters(); renderPalette(allArtifacts); };
                filterContainer.appendChild(btn);
            });
        }
    }

    if (modeCategoryBtn) modeCategoryBtn.onclick = () => {
        activeFilterMode = 'category'; currentFilterValue = 'all';
        modeCategoryBtn.classList.add('active');
        if (modeDetailedBtn) modeDetailedBtn.classList.remove('active');
        renderFilters(); renderPalette(allArtifacts);
    };

    if (modeDetailedBtn) modeDetailedBtn.onclick = () => {
        activeFilterMode = 'detailed'; currentFilterValue = 'all';
        modeDetailedBtn.classList.add('active');
        if (modeCategoryBtn) modeCategoryBtn.classList.remove('active');
        renderFilters(); renderPalette(allArtifacts);
    };

    if (searchInput) searchInput.addEventListener('input', e => {
        const q = e.target.value.toLowerCase().trim();
        const filtered = allArtifacts.filter(a => a.name.toLowerCase().includes(q));
        renderPalette(filtered);
    });

    if (buildZone) {
        buildZone.addEventListener('dragover', e => { e.preventDefault(); buildZone.classList.add('drag-over'); e.dataTransfer.dropEffect = 'copy'; });
        buildZone.addEventListener('dragleave', e => { if (!buildZone.contains(e.relatedTarget)) buildZone.classList.remove('drag-over'); });
        buildZone.addEventListener('drop', e => {
            e.preventDefault(); buildZone.classList.remove('drag-over');
            try {
                const rawData = e.dataTransfer.getData('text/plain');
                if (!rawData || rawData.trim() === '') { console.warn('Drop: пустые данные'); return; }
                const data = JSON.parse(rawData);
                if (!data.id || !data.name) throw new Error('Некорректная структура');
                addArtifactToBuild(data);
            } catch (err) { console.error('Drop error:', err); }
        });
    }

    function addArtifactToBuild(data) {
        const existing = buildList.find(b => b.id === data.id && b.tier === data.tier);
        if (existing) existing.copies++; else buildList.push({ ...data, copies: 1 });
        renderBuild(); updateStats(); setCurrentLoadedBuild(null); scrollToBuildBottom();
    }

    function renderBuild() {
        if (!buildZone) return;
        buildZone.innerHTML = '';
        if (countDisplay) countDisplay.textContent = 'Артефактов в сборке: ' + buildList.reduce((a, b) => a + b.copies, 0);
        
        if (buildList.length === 0) {
            buildZone.innerHTML = '<div class="drop-placeholder">Перетащите артефакты сюда</div>';
            return;
        }
        
        buildList.forEach((item, idx) => {
            const slot = document.createElement('div');
            slot.className = 'build-slot';
            slot.innerHTML = '<button class="remove">&times;</button><img src="' + item.img + '"><div class="name-tier">' + item.name + ' <span>T' + item.tier + '</span></div><div class="qty-controls"><button class="qty-btn dec">&minus;</button><span class="qty-val">' + item.copies + '</span><button class="qty-btn inc">&plus;</button></div><div class="tier-btns"><button class="tier-btn" data-t="1">1</button><button class="tier-btn" data-t="2">2</button><button class="tier-btn" data-t="3">3</button><button class="tier-btn" data-t="4">4</button></div>';

            const img = slot.querySelector('img');
            if (img) {
                img.addEventListener('mouseenter', (e) => { showTooltip(e, item.id, item.tier); });
                img.addEventListener('mousemove', (e) => { if (currentTooltipArtifact && currentTooltipArtifact.artifact.id === item.id) updateTooltipPosition(e); });
                img.addEventListener('mouseleave', () => { hideTooltip(); });
            }

            const removeBtn = slot.querySelector('.remove');
            if (removeBtn) removeBtn.onclick = () => { buildList.splice(idx, 1); renderBuild(); updateStats(); setCurrentLoadedBuild(null); scrollToBuildBottom(); };
            
            const decBtn = slot.querySelector('.dec');
            if (decBtn) decBtn.onclick = () => { item.copies > 1 ? item.copies-- : buildList.splice(idx, 1); renderBuild(); updateStats(); setCurrentLoadedBuild(null); scrollToBuildBottom(); };
            
            const incBtn = slot.querySelector('.inc');
            if (incBtn) incBtn.onclick = () => { item.copies++; renderBuild(); updateStats(); setCurrentLoadedBuild(null); scrollToBuildBottom(); };
            
            slot.querySelectorAll('.tier-btn').forEach(btn => {
                const t = parseInt(btn.dataset.t);
                if (t === item.tier) btn.classList.add('active');
                btn.onclick = () => {
                    const artData = allArtifacts.find(a => a.id === item.id);
                    if (artData && artData.tiers[t-1]) { item.tier = t; item.img = artData.tiers[t-1].img; renderBuild(); updateStats(); setCurrentLoadedBuild(null); scrollToBuildBottom(); }
                };
            });
            buildZone.appendChild(slot);
        });
    }

    function resolve(list) {
        const res = [];
        list.forEach(item => {
            const art = allArtifacts.find(x => x.id === item.id);
            if (!art) return;
            const t = art.tiers[item.tier - 1];
            if (!t) return;
            for (let c = 0; c < item.copies; c++) res.push({ fam: art.id, tier: item.tier, a: t.raw });
        });
        const g = (o, k) => Number(o[k] || 0);
        const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
        const dup = clamp(CFG.DupFactor, 0, 1);
        let st = 0, am = 0, ap = 0, al = 0, af = 0, dups = 0;
        res.forEach((w, i) => {
            w.dup = 1;
            for (let k = 0; k < res.length; k++) {
                if (k === i || res[k].fam !== w.fam) continue;
                if (res[k].tier > w.tier || (res[k].tier === w.tier && k < i)) { w.dup = dup; break; }
            }
            if (w.dup < 1) dups++;
            st += g(w.a, 'Stabilize') * w.dup; am += g(w.a, 'Amplify') * w.dup;
            ap += g(w.a, 'AmpProtect') * w.dup; al += g(w.a, 'AmpLife') * w.dup; af += g(w.a, 'AmpFood') * w.dup;
        });
        const kc = CFG.FocusAmpCap;
        res.forEach(w => {
            const amp = clamp(am - g(w.a, 'Amplify') * w.dup, 0, CFG.AmplifyCap);
            const stab = clamp(st - g(w.a, 'Stabilize') * w.dup, 0, CFG.StabilizeCap);
            w.plus = w.dup * (1 + amp);
            w.prot = w.dup * (1 + amp + clamp(ap - g(w.a, 'AmpProtect') * w.dup, 0, kc));
            w.life = w.dup * (1 + amp + clamp(al - g(w.a, 'AmpLife') * w.dup, 0, kc));
            w.food = w.dup * (1 + amp + clamp(af - g(w.a, 'AmpFood') * w.dup, 0, kc));
            w.minus = 1 - stab;
        });
        const T = {};
        const add = (k, v) => { T[k] = (T[k] || 0) + v; };
        const up = (w, k, plus) => { const v = g(w.a, k); return v > 0 ? v * plus : v * w.minus; };
        const down = (w, k) => { const v = g(w.a, k); return v > 0 ? v * w.minus : v * w.plus; };
        res.forEach(w => {
            ['Health', 'Blood', 'Shock', 'RemoveBleedingChance', 'LegHealChance', 'AuraHealth'].forEach(k => add(k, up(w, k, w.life)));
            ['Food', 'Water'].forEach(k => add(k, up(w, k, w.food)));
            ['ProtectMelee', 'ProtectAnomaly', 'ProtectProjectives', 'DodgeChance'].forEach(k => add(k, up(w, k, w.prot)));
            ['Stamina', 'JumpMod', 'Repair'].forEach(k => add(k, up(w, k, w.plus)));
            ['BleedingChance', 'CoughtChance', 'LegBrakeChance', 'Radiation'].forEach(k => add(k, down(w, k)));
            add('Temperature', g(w.a, 'Temperature'));
        });
        return {
            T, count: res.length, dups,
            stab: clamp(st, 0, CFG.StabilizeCap), amp: clamp(am, 0, CFG.AmplifyCap),
            ap: clamp(ap, 0, kc), al: clamp(al, 0, kc), af: clamp(af, 0, kc)
        };
    }
    window.ArtCalcResolve = resolve;
    window.ArtCalcConfig = () => CFG;

    function fmt(x) { const v = Math.round(x * 10) / 10; return Math.abs(v) >= 1 || v === 0 ? String(v) : String(Math.round(x * 100) / 100); }

    function updateStats() {
        if (!statsPanel) return;
        if (!CFG.DupFactor) { syncHash(); return; }
        const R = resolve(buildList);
        const T = R.T;
        document.dispatchEvent(new CustomEvent('artcalc:rad', { detail: -(T.Radiation || 0) }));
        statsPanel.innerHTML = '';
        const tick = fmt(CFG.TickTimer);
        function row(group, text, cls) {
            const r = document.createElement('div');
            r.className = ('stat-row ' + (cls || '')).trim();
            r.innerHTML = text;
            group.appendChild(r);
        }
        function line(group, v, mul, unit, plusText, minusText, opt) {
            opt = opt || {};
            let x = (v || 0) * mul;
            if (Math.abs(x) < 0.005) return;
            let note = '';
            if (opt.cap !== undefined && x > opt.cap) { note = ` <small>(работает ${opt.cap}${unit})</small>`; }
            const good = opt.inverse ? x < 0 : x > 0;
            const sign = x > 0 ? '+' : '-';
            const shownSign = opt.signFlip && x < 0 ? '+' : sign;
            row(group, `<span>${x > 0 ? plusText : minusText}</span><span>${shownSign}${fmt(Math.abs(x))}${unit}${note}</span>`, good ? 'positive' : 'negative');
        }
        function group(title) {
            const d = document.createElement('div');
            d.className = 'stat-group';
            const h = document.createElement('div');
            h.className = 'stat-row';
            h.innerHTML = `<b>${title}</b>`;
            d.appendChild(h);
            return d;
        }
        if (!R.count) {
            const d = group('Наденьте артефакты');
            statsPanel.appendChild(d);
            syncHash();
            return;
        }
        const gp = group('Защита');
        line(gp, T.ProtectMelee, 100, '%', 'Защита от ударов', 'Защита от ударов', { cap: 95 });
        line(gp, T.ProtectProjectives, 100, '%', 'Защита от пуль', 'Защита от пуль', { cap: 95 });
        line(gp, T.ProtectAnomaly, 100, '%', 'Защита от аномалий', 'Защита от аномалий', { cap: 95 });
        line(gp, T.DodgeChance, 100, '%', 'Уклонение от мутантов', 'Уклонение от мутантов', { cap: Math.round(CFG.DodgeCap * 100) });
        line(gp, T.Shock, 1, '', 'Стойкость', 'Стойкость');
        const gl = group(`Здоровье (плавно, сумма за ${tick} с)`);
        line(gl, T.Health, 1, '', 'Здоровье', 'Здоровье');
        line(gl, T.Blood, 1, '', 'Кровь', 'Кровь');
        line(gl, T.RemoveBleedingChance, 100, '%', 'Лечение порезов', 'Лечение порезов');
        line(gl, T.LegHealChance, 100, '%', 'Лечение переломов', 'Лечение переломов');
        line(gl, T.BleedingChance, 100, '%', 'Шанс пореза', 'Шанс пореза', { inverse: true });
        line(gl, T.LegBrakeChance, 100, '%', 'Шанс перелома', 'Шанс перелома', { inverse: true });
        line(gl, T.CoughtChance, 100, '%', 'Шанс кашля', 'Шанс кашля', { inverse: true });
        line(gl, T.Radiation, 1, '', 'Накопление радиации', 'Вывод радиации', { inverse: true, signFlip: true });
        const gf = group(`Еда и вода (раз в ${tick} с)`);
        line(gf, T.Food, 1, '', 'Еда', 'Еда');
        line(gf, T.Water, 1, '', 'Вода', 'Вода');
        const go = group('Прочее');
        line(go, T.Stamina, 100, '%', 'Выносливость', 'Выносливость');
        line(go, T.JumpMod, 1, '', 'Высота прыжка', 'Высота прыжка');
        const temp = T.Temperature || 0;
        if (Math.abs(temp) >= 0.005) row(go, `<span>Температура</span><span>${temp > 0 ? '+' : ''}${fmt(temp)}</span>`, temp >= -20 && temp <= 40 ? '' : 'negative');
        if ((T.AuraHealth || 0) > 0) row(go, `<span>Лечение группы рядом (${fmt(CFG.AuraRadius)} м, не себя)</span><span>+${fmt(T.AuraHealth)} здоровья, +${fmt(T.AuraHealth * CFG.AuraBloodMul)} крови</span>`, 'positive');
        if ((T.Repair || 0) > 0) row(go, `<span>Самопочинка вещи раз в ${fmt(CFG.RepairEvery)} с</span><span>+${fmt(T.Repair * 100)}%</span>`, 'positive');
        const gi = group('Иммунитет (пока бонус держится)');
        const imm = (v, lim, text, need) => {
            if (!lim) return;
            if (v >= lim - 0.0001) row(gi, `<span>${text}</span><span>есть</span>`, 'positive');
            else if (v > 0) row(gi, `<span>${text}</span><span>${need}</span>`, '');
        };
        imm(T.RemoveBleedingChance || 0, CFG.ImmuneBleed, 'Порезы не накладываются', `лечение порезов ${fmt((T.RemoveBleedingChance || 0) * 100)} из ${fmt(CFG.ImmuneBleed * 100)}%`);
        imm(T.LegHealChance || 0, CFG.ImmuneLegs, 'Переломы не накладываются', `лечение переломов ${fmt((T.LegHealChance || 0) * 100)} из ${fmt(CFG.ImmuneLegs * 100)}%`);
        imm(T.Shock || 0, CFG.ImmuneShock, 'Шок не проходит, не вырубает', `стойкость ${fmt(T.Shock || 0)} из ${fmt(CFG.ImmuneShock)}`);
        imm(T.Stamina || 0, CFG.ImmuneStamina, 'Бесконечная выносливость', `выносливость ${fmt((T.Stamina || 0) * 100)} из ${fmt(CFG.ImmuneStamina * 100)}%`);
        const gb = group('Сборка (уже учтено выше)');
        if (R.stab > 0) row(gb, `<span>Минусы артефактов слабее</span><span>-${fmt(R.stab * 100)}%</span>`, 'positive');
        if (R.amp > 0) row(gb, `<span>Плюсы артефактов сильнее</span><span>+${fmt(R.amp * 100)}%</span>`, 'positive');
        if (R.ap > 0) row(gb, `<span>Защиты и уклонение сильнее</span><span>+${fmt(R.ap * 100)}%</span>`, 'positive');
        if (R.al > 0) row(gb, `<span>Здоровье, кровь, лечение сильнее</span><span>+${fmt(R.al * 100)}%</span>`, 'positive');
        if (R.af > 0) row(gb, `<span>Еда и вода сильнее</span><span>+${fmt(R.af * 100)}%</span>`, 'positive');
        if (R.dups > 0) row(gb, `<span>Повторов (каждый даёт ${fmt(CFG.DupFactor * 100)}% плюсов)</span><span>${R.dups}</span>`, 'negative');
        [gp, gl, gf, go, gi, gb].forEach(d => { if (d.children.length > 1) statsPanel.appendChild(d); });
        syncHash();
    }

    function syncHash() {
        if (!hashReady) return;
        const base = window.location.pathname;
        const url = buildList.length ? base + '#b=' + encodeBuild(buildList) : base;
        if (url !== window.location.pathname + window.location.search + window.location.hash) history.replaceState(null, '', url);
    }

    function buildSummary(list) {
        const total = list.reduce((a, b) => a + b.copies, 0);
        const top = list.slice().sort((a, b) => b.copies - a.copies).slice(0, 3)
            .map(i => i.name + ' T' + i.tier + (i.copies > 1 ? ' ×' + i.copies : '')).join(', ');
        return total + ' шт: ' + top + (list.length > 3 ? '…' : '');
    }

    function getSavedBuilds() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; } }
    function saveBuilds(builds) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(builds)); updateBuildsDropdown(); } catch { showModal('Ошибка', 'Не удалось сохранить.', [{ label: 'OK' }]); } }
    function getLinkBuilds() { try { const v = JSON.parse(localStorage.getItem(LINKS_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } }
    function saveLinkBuilds(list) { try { localStorage.setItem(LINKS_KEY, JSON.stringify(list.slice(0, LINKS_MAX))); } catch { } updateBuildsDropdown(); }

    function rememberLinkBuild(code, list) {
        const links = getLinkBuilds().filter(l => l.code !== code);
        const d = new Date();
        const when = String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        links.unshift({ code, name: when + ' · ' + buildSummary(list) });
        saveLinkBuilds(links);
    }

    function updateBuildsDropdown() {
        if (!selectBuilds) return;
        const builds = getSavedBuilds();
        const links = getLinkBuilds();
        selectBuilds.innerHTML = '<option value="">Загрузить сборку...</option>';
        const mine = Object.keys(builds).sort();
        if (mine.length) {
            const g = document.createElement('optgroup'); g.label = 'Мои сборки';
            mine.forEach(name => { const opt = document.createElement('option'); opt.value = 'my:' + name; opt.textContent = name; g.appendChild(opt); });
            selectBuilds.appendChild(g);
        }
        if (links.length) {
            const g = document.createElement('optgroup'); g.label = 'Открытые по ссылке';
            links.forEach(l => { const opt = document.createElement('option'); opt.value = 'link:' + l.code; opt.textContent = l.name; g.appendChild(opt); });
            selectBuilds.appendChild(g);
        }
        if (currentLoadedBuildName && !buildExists(currentLoadedBuildName)) setCurrentLoadedBuild(null);
        else if (selectBuilds) selectBuilds.value = currentLoadedBuildName || '';
    }

    function buildExists(key) {
        if (key.startsWith('my:')) return !!getSavedBuilds()[key.slice(3)];
        if (key.startsWith('link:')) return getLinkBuilds().some(l => l.code === key.slice(5));
        return false;
    }

    function setCurrentLoadedBuild(key) { currentLoadedBuildName = key; if (selectBuilds) selectBuilds.value = key || ''; if (deleteBuildBtn) deleteBuildBtn.disabled = !key; }

    const saveBtn = document.getElementById('save-build');
    if (saveBtn) saveBtn.onclick = () => {
        if (!buildList.length) return showModal('Внимание', 'Сборка пуста.', [{ label: 'OK' }]);
        showModal('Сохранить сборку', '<input type="text" id="save-build-name" placeholder="Название..." autofocus>', [
            { label: 'Отмена' }, { label: 'Сохранить', action: () => {
                const name = document.getElementById('save-build-name').value.trim();
                if (!name) return showModal('Ошибка', 'Введите название.', [{ label: 'OK' }]);
                const builds = getSavedBuilds(); builds[name] = JSON.parse(JSON.stringify(buildList));
                saveBuilds(builds); setCurrentLoadedBuild('my:' + name);
                showModal('Успех', 'Сборка сохранена.', [{ label: 'OK' }]);
            }}
        ]);
        setTimeout(() => { const inp = document.getElementById('save-build-name'); if (inp) inp.focus(); }, 50);
    };

    if (selectBuilds) selectBuilds.onchange = () => {
        const key = selectBuilds.value; if (!key) return;
        let list = [];
        if (key.startsWith('my:')) list = getSavedBuilds()[key.slice(3)] || [];
        else if (key.startsWith('link:')) list = decodeBuild(key.slice(5));
        if (!list.length) return;
        buildList = JSON.parse(JSON.stringify(list)); renderBuild(); updateStats(); setCurrentLoadedBuild(key); scrollToBuildBottom();
    };

    if (deleteBuildBtn) deleteBuildBtn.onclick = () => {
        const key = currentLoadedBuildName;
        if (!key) return;
        const title = selectBuilds && selectBuilds.selectedOptions[0] ? selectBuilds.selectedOptions[0].textContent : key;
        showModal('Удалить сборку?', 'Удалить «' + title + '» из списка?', [
            { label: 'Отмена' }, { label: 'Удалить', danger: true, action: () => {
                if (key.startsWith('my:')) { const builds = getSavedBuilds(); delete builds[key.slice(3)]; saveBuilds(builds); }
                else if (key.startsWith('link:')) saveLinkBuilds(getLinkBuilds().filter(l => l.code !== key.slice(5)));
                setCurrentLoadedBuild(null);
                showModal('Готово', 'Сборка удалена из списка.', [{ label: 'OK' }]);
            }}
        ]);
    };

    function codeFromText(text) {
        const t = text.trim();
        const hashPart = t.includes('#') ? t.slice(t.indexOf('#') + 1) : '';
        const fromHash = hashPart ? new URLSearchParams(hashPart).get('b') : null;
        if (fromHash) return fromHash;
        if (t.includes('?')) {
            const q = t.slice(t.indexOf('?') + 1).split('#')[0];
            const fromQuery = new URLSearchParams(q).get('b');
            if (fromQuery) return fromQuery;
        }
        return t.includes('/') || t.includes(' ') ? '' : t;
    }

    function decodeAny(code) {
        let normalized = decodeBuild(code);
        if (normalized.length === 0 && !code.startsWith('z.') && !code.startsWith('j.')) {
            try {
                normalized = normalizeSharedBuild(decodeURIComponent(escape(unb64url(code))));
            } catch (e) {
                console.warn('Fallback decode error:', e);
            }
        }
        return normalized;
    }

    function applyLinkBuild(code) {
        const list = decodeAny(code);
        if (!list.length) return false;
        buildList = list;
        renderBuild(); updateStats();
        const canon = encodeBuild(buildList);
        rememberLinkBuild(canon, buildList);
        setCurrentLoadedBuild('link:' + canon);
        scrollToBuildBottom();
        return true;
    }

    function loadBuildFromUrlField() {
        const text = loadFromUrlInput ? loadFromUrlInput.value : '';
        if (!text.trim()) return;
        const code = codeFromText(text);
        if (code && applyLinkBuild(code)) {
            if (loadFromUrlInput) loadFromUrlInput.value = '';
            showModal('Успех', 'Сборка загружена и добавлена в список «Открытые по ссылке».', [{ label: 'OK' }]);
        } else {
            showModal('Ошибка', 'Не удалось распознать ссылку на сборку.', [{ label: 'OK' }]);
        }
    }
    if (loadUrlBtn) loadUrlBtn.onclick = loadBuildFromUrlField;
    if (loadFromUrlInput) loadFromUrlInput.addEventListener('keypress', e => { if (e.key === 'Enter') loadBuildFromUrlField(); });

    function tryLoadFromUrl() {
        if (!START_CODE) return;
        if (!applyLinkBuild(START_CODE)) console.warn('Ссылка на сборку не распознана');
    }

    window.addEventListener('hashchange', () => {
        const code = new URLSearchParams(window.location.hash.slice(1)).get('b');
        if (!code || (buildList.length && code === encodeBuild(buildList))) return;
        applyLinkBuild(code);
    });

    const clearBtn = document.getElementById('clear-build');
    if (clearBtn) clearBtn.onclick = () => {
        if (!buildList.length) return;
        showModal('Очистить?', 'Удалить все артефакты?', [
            { label: 'Отмена' }, { label: 'Очистить', danger: true, action: () => { buildList = []; renderBuild(); updateStats(); setCurrentLoadedBuild(null); } }
        ]);
    };

    const shareBtn = document.getElementById('share-build');
    if (shareBtn) shareBtn.onclick = () => {
        if (!buildList.length) return showModal('Внимание', 'Сборка пуста.', [{ label: 'OK' }]);
        const url = window.location.origin + window.location.pathname + '#b=' + encodeBuild(buildList);
        showModal('Ссылка на сборку', '<input type="text" id="share-url" value="' + url + '" readonly>', [
            { label: 'Закрыть' }, { label: 'Копировать', action: async () => {
                try { await navigator.clipboard.writeText(url); showModal('Готово', 'Скопировано.', [{ label: 'OK' }]); }
                catch { showModal('Внимание', 'Скопируйте вручную.', [{ label: 'Понял' }]); }
            }}
        ]);
    };
});