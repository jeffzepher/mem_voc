(() => {
    const MODES = { practice: '普通练习', review: '错题本', permanent: '永久错题', stubborn: '顽固错题' };
    const RESULTS = { correct: '答对', wrong: '答错', timeout: '超时' };
    const DETAILS_PAGE_SIZE = 30;
    const JOURNAL_PREFIX = 'vocweb-daily-attempt:';
    const dateInput = document.getElementById('dailyDate');
    const datasetInput = document.getElementById('dailyDataset');
    const typeInput = document.getElementById('dailyType');
    const modeInput = document.getElementById('dailyMode');
    const content = document.getElementById('dailyContent');
    const notice = document.getElementById('dailyNotice');
    const unsaved = new Map();
    const pending = new Map();
    let database;
    let attempts = [];
    let view = 0;
    let detailsRows = [];
    let page = 0;

    function dateKey(date) {
        const pad = value => String(value).padStart(2, '0');
        return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
    }

    function openDatabase() {
        if (database) return database;
        database = new Promise((resolve, reject) => {
            const request = indexedDB.open('vocweb-daily-stats', 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('attempts', { autoIncrement: true });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        database.catch(() => { database = null; });
        return database;
    }

    function record(answer, timestamp) {
        const id = window.crypto?.randomUUID?.() ?? `${timestamp}-${Math.random().toString(36).slice(2)}`;
        const entry = { ...answer, id, day: dateKey(new Date(timestamp)), timestamp };
        try {
            localStorage.setItem(JOURNAL_PREFIX + id, JSON.stringify(entry));
        } catch (_) {
            unsaved.set(id, entry);
        }
        persist(entry);
    }

    function persist(entry) {
        if (pending.has(entry.id)) return;
        const write = openDatabase().then(db => new Promise((resolve, reject) => {
            const transaction = db.transaction('attempts', 'readwrite');
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error);
            transaction.objectStore('attempts').put(entry, entry.id);
        })).then(() => {
            unsaved.delete(entry.id);
            try { localStorage.removeItem(JOURNAL_PREFIX + entry.id); } catch (_) {}
        }).catch(() => {}).finally(() => pending.delete(entry.id));
        pending.set(entry.id, write);
    }

    function readJournal() {
        const entries = [];
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (!key?.startsWith(JOURNAL_PREFIX)) continue;
                try {
                    const entry = JSON.parse(localStorage.getItem(key));
                    if (entry?.id && typeof entry.word === 'string') entries.push(entry);
                } catch (_) {}
            }
        } catch (_) {}
        return entries;
    }

    async function readAttempts() {
        const db = await openDatabase();
        return new Promise((resolve, reject) => {
            const request = db.transaction('attempts').objectStore('attempts').getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function populateSelect(input, labels) {
        const selected = input.value;
        input.replaceChildren(input.options[0], ...Array.from(labels, ([value, name]) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = name;
            return option;
        }));
        input.value = labels.has(selected) ? selected : '';
    }

    async function show() {
        const request = ++view;
        dateInput.max = dateKey(new Date());
        dateInput.value = dateInput.max;
        datasetInput.value = '';
        typeInput.value = '';
        modeInput.value = '';
        content.textContent = '正在读取答题记录…';
        const localEntries = readJournal();
        const memoryEntries = [...unsaved.values()];
        for (const entry of [...localEntries, ...memoryEntries]) persist(entry);
        let stored = attempts;
        let readLimited = false;
        let timer;
        try {
            stored = await Promise.race([
                readAttempts(),
                new Promise((_, reject) => { timer = setTimeout(reject, 1500); })
            ]);
        } catch (_) {
            readLimited = true;
        } finally {
            clearTimeout(timer);
        }
        if (request !== view) return;
        const unique = new Map();
        const legacy = [];
        for (const entry of [...stored, ...localEntries, ...readJournal(), ...memoryEntries, ...unsaved.values()]) {
            if (entry.id) unique.set(entry.id, entry);
            else legacy.push(entry);
        }
        attempts = [...legacy, ...unique.values()].sort((a, b) => a.timestamp - b.timestamp);
        notice.textContent = unsaved.size
            ? '有部分答题暂未能保存。刷新前请确认浏览器允许站点使用存储。'
            : '当前显示可读取的答题记录。浏览器数据库暂时无法读取，较早的记录可能稍后才会显示。';
        notice.hidden = !readLimited && !unsaved.size;
        const datasets = new Map(attempts.map(row => [row.datasetId, row.datasetName]));
        for (const item of datasetCatalog) datasets.set(item.id, item.name);
        if (activeDatasetName) datasets.set(activeDatasetId, activeDatasetName);
        populateSelect(datasetInput, datasets);
        populateSelect(typeInput, new Map(Object.entries(WORD_TYPE_LABELS)));
        render();
    }

    function addAttempt(groups, key, entry, wordKey) {
        if (!groups.has(key)) groups.set(key, {
            total: 0, correct: 0, timeout: 0, entry, words: new Set(), first: { total: 0, correct: 0 }
        });
        const group = groups.get(key);
        group.total++;
        if (entry.result === 'correct') group.correct++;
        if (entry.result === 'timeout') group.timeout++;
        if (!group.words.has(wordKey)) {
            group.words.add(wordKey);
            group.first.total++;
            if (entry.result === 'correct') group.first.correct++;
        }
        return group;
    }

    const rate = group => 100 * group.correct / group.total;
    const percent = group => group ? `${Number(rate(group).toFixed(1))}%` : '—';
    const shortDate = key => key.slice(5).replace('-', '/');

    function changeLabel(current, previous) {
        if (!current || !previous) return '<span class="daily-muted">—</span>';
        const change = Number((rate(current) - rate(previous)).toFixed(1));
        if (change === 0) return '<span class="daily-even">持平</span>';
        const tone = change > 0 ? 'up' : 'down';
        return `<span class="daily-${tone}">${change > 0 ? '↑ +' : '↓ −'}${Math.abs(change)} 个百分点</span>`;
    }

    function comparisonBar(title, group) {
        return `<div class="daily-bar-row">
            <span>${title}</span>
            <span class="daily-bar-track" aria-hidden="true"><span style="width:${group ? rate(group) : 0}%"></span></span>
            <strong>${percent(group)}</strong>
            <small>${group ? `${group.correct} / ${group.total} 词条` : '无记录'}</small>
        </div>`;
    }

    function trendChart(day, daily) {
        const date = new Date(`${day}T12:00:00`);
        const dates = [];
        for (let offset = 13; offset >= 0; offset--) {
            const cell = new Date(date);
            cell.setDate(cell.getDate() - offset);
            dates.push(dateKey(cell));
        }
        return `<div class="daily-trend">
            <div class="daily-axis" aria-hidden="true"><span>100%</span><span>50%</span><span>0%</span></div>
            <div class="daily-plot">${dates.map(key => {
                const group = daily.get(key)?.first;
                const label = group ? `${key}：首答正确率 ${percent(group)}，共 ${group.total} 个词条` : `${key}：无记录`;
                return `<div class="daily-column${key === day ? ' is-selected' : ''}">
                    ${group
                        ? `<button type="button" data-day="${key}" aria-label="${label}" title="${label}"><span style="height:${rate(group)}%"></span></button>`
                        : '<div class="daily-gap" role="img" aria-label="无记录"></div>'}
                    <span class="daily-tick">${shortDate(key)}</span>
                </div>`;
            }).join('')}</div>
        </div>`;
    }

    function renderDetails() {
        const rows = content.querySelector('#dailyDetailRows');
        if (!rows) return;
        const start = page * DETAILS_PAGE_SIZE;
        rows.innerHTML = detailsRows.slice(start, start + DETAILS_PAGE_SIZE).map(entry => `<tr>
            <td>${new Date(entry.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</td>
            <td>${escapeHtml(entry.datasetName)}</td>
            <td>${WORD_TYPE_LABELS[entry.type]}</td>
            <td>${MODES[entry.mode]}</td>
            <td>#${entry.number}</td>
            <td><strong>${escapeHtml(entry.word)}</strong></td>
            <td>${entry.repeat ? '重做' : '首答'}</td>
            <td class="daily-${entry.result === 'correct' ? 'up' : 'down'}">${RESULTS[entry.result]}</td>
        </tr>`).join('');
        content.querySelector('#dailyDetailPage').textContent =
            `${start + 1}–${Math.min(start + DETAILS_PAGE_SIZE, detailsRows.length)} / ${detailsRows.length}`;
        content.querySelector('#dailyDetailPrev').disabled = page === 0;
        content.querySelector('#dailyDetailNext').disabled = start + DETAILS_PAGE_SIZE >= detailsRows.length;
    }

    function render() {
        const day = dateInput.value || dateInput.max;
        const selectedDataset = datasetInput.value;
        const selectedType = typeInput.value;
        const selectedMode = modeInput.value;
        const daily = new Map();
        const byGroup = new Map();
        detailsRows = [];
        page = 0;
        for (const entry of attempts) {
            if ((selectedDataset && entry.datasetId !== selectedDataset) ||
                (selectedType && entry.type !== selectedType) ||
                (selectedMode && entry.mode !== selectedMode)) continue;
            const wordKey = JSON.stringify([entry.datasetId, entry.type, entry.word.toLowerCase()]);
            const repeat = daily.get(entry.day)?.words.has(wordKey) ?? false;
            const dayStats = addAttempt(daily, entry.day, entry, wordKey);
            const key = JSON.stringify([entry.datasetId, entry.type, entry.mode]);
            addAttempt(dayStats.groups ??= new Map(), key, entry, wordKey);
            if (entry.day === day) detailsRows.push({ ...entry, repeat });
        }
        const current = daily.get(day);
        const priorDays = Array.from(daily.keys()).filter(key => key < day).sort().reverse();
        const priorDay = priorDays[0];
        const previous = daily.get(priorDay);
        for (const key of priorDays) {
            for (const [groupKey, group] of daily.get(key).groups) {
                if (!byGroup.has(groupKey)) byGroup.set(groupKey, { group, day: key });
            }
        }
        detailsRows.sort((a, b) => b.timestamp - a.timestamp);
        const today = day === dateInput.max;
        const title = today ? '今日' : shortDate(day);
        document.getElementById('dailyTitle').textContent = today ? '今日统计' : `${shortDate(day)} 学习统计`;
        const groupRows = Array.from(current?.groups || []).map(([key, group]) => {
            const { entry } = group;
            const prior = byGroup.get(key);
            return `<tr><th scope="row">${escapeHtml(entry.datasetName)}</th><td>${WORD_TYPE_LABELS[entry.type]}</td>
                <td>${MODES[entry.mode]}</td><td>${group.total}</td><td>${group.first.total}</td><td>${group.correct}</td><td>${group.timeout}</td>
                <td><strong>${percent(group.first)}</strong></td><td>${prior ? `${percent(prior.group.first)} <small>${shortDate(prior.day)} · ${prior.group.first.total} 词条</small>` : '—'}</td>
                <td>${changeLabel(group.first, prior?.group.first)}</td></tr>`;
        }).join('');

        content.innerHTML = `
            <div class="daily-metrics">
                <div><span>作答次数</span><strong>${current?.total ?? 0}</strong></div>
                <div><span>不同词条</span><strong>${current?.first.total ?? 0}</strong></div>
                <div><span>首答正确率</span><strong>${percent(current?.first)}</strong></div>
                <div><span>比上次练习日</span><strong>${changeLabel(current?.first, previous?.first)}</strong></div>
            </div>
            <section class="daily-panel" aria-labelledby="dailyComparisonTitle">
                <h3 id="dailyComparisonTitle">首答正确率对比</h3>
                ${comparisonBar(title, current?.first)}
                ${comparisonBar(priorDay ? `上次 · ${shortDate(priorDay)}` : '上次', previous?.first)}
                <p class="daily-note">按当前筛选条件，每个词库、词性下同一个词只取当天最早一次作答。重置前后的作答都计入次数。${previous ? '' : ' 暂无更早的练习记录。'}</p>
            </section>
            <section class="daily-panel" aria-labelledby="dailyTrendTitle">
                <h3 id="dailyTrendTitle">近 14 天首答正确率</h3>
                ${trendChart(day, daily)}
                <p class="daily-note">空白日期没有答题记录。点击柱形可查看当天明细。</p>
            </section>
            <section class="daily-panel" aria-labelledby="dailyGroupsTitle">
                <h3 id="dailyGroupsTitle">分项统计</h3>
                ${current ? `<div class="daily-table-wrap" tabindex="0" role="region" aria-label="词库与词性统计">
                    <table><thead><tr><th scope="col">词库</th><th scope="col">词性</th><th scope="col">模式</th><th scope="col">作答次数</th><th scope="col">不同词条</th><th scope="col">答对次数</th><th scope="col">超时次数</th><th scope="col">首答正确率</th><th scope="col">上次首答正确率</th><th scope="col">变化</th></tr></thead>
                    <tbody>${groupRows}</tbody></table>
                </div><p class="daily-note">每行按该模式内的首答计算，与同一词库、词性和模式的上一个练习日比较。超时计为答错。</p>`
                : '<p class="daily-empty">这一天没有符合筛选条件的答题记录。统计从功能更新后的作答开始。</p>'}
            </section>
            ${current ? `<details class="daily-panel">
                <summary>逐题明细 <span>${detailsRows.length} 条</span></summary>
                <div class="daily-table-wrap" tabindex="0" role="region" aria-label="逐题答题记录">
                    <table><thead><tr><th scope="col">时间</th><th scope="col">词库</th><th scope="col">词性</th><th scope="col">模式</th><th scope="col">词库题号</th><th scope="col">单词</th><th scope="col">作答</th><th scope="col">结果</th></tr></thead>
                    <tbody id="dailyDetailRows"></tbody></table>
                </div>
                <div class="daily-pagination">
                    <button id="dailyDetailPrev" type="button">上一页</button><span id="dailyDetailPage"></span><button id="dailyDetailNext" type="button">下一页</button>
                </div>
            </details>` : ''}`;
        renderDetails();
    }

    for (const filter of [dateInput, datasetInput, typeInput, modeInput]) filter.addEventListener('change', render);
    content.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.dataset.day) {
            dateInput.value = button.dataset.day;
            render();
            dateInput.focus();
        } else if (button.id === 'dailyDetailPrev' || button.id === 'dailyDetailNext') {
            page += button.id === 'dailyDetailPrev' ? -1 : 1;
            renderDetails();
        }
    });
    window.VocabDailyStats = { record, show };
})();
