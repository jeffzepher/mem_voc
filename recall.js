(() => {
    const dialog = document.getElementById('recallDialog');
    const dueButton = document.getElementById('recallDueBtn');
    const title = document.getElementById('recallTitle');
    const meaning = document.getElementById('recallMeaning');
    const example = document.getElementById('recallExample');
    const hint = document.getElementById('recallHint');
    const next = document.getElementById('recallNext');
    const missed = document.getElementById('recallMissed');
    const temporary = new Map();
    let card;

    function dateKey(days = 0) {
        const date = new Date();
        date.setDate(date.getDate() + days);
        const pad = value => String(value).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    function storageKey() {
        return `vocweb-recall-v1:${activeDatasetId}:${state.activeType}`;
    }

    function load(key) {
        if (temporary.has(key)) return temporary.get(key);
        try {
            const saved = JSON.parse(localStorage.getItem(key));
            if (Number.isSafeInteger(saved?.step) && saved.items && typeof saved.items === 'object') {
                saved.items = Object.assign(Object.create(null), saved.items);
                return saved;
            }
        } catch (_) {}
        return { step: 0, items: Object.create(null) };
    }

    function save(key, saved) {
        try {
            localStorage.setItem(key, JSON.stringify(saved));
            temporary.delete(key);
        } catch (_) {
            temporary.set(key, saved);
        }
    }

    function deferWord(saved, word, stage = 0) {
        saved.items[word] = { after: saved.step + 3, day: dateKey(1), stage };
    }

    function dueWords(saved, finishShortRound = false) {
        const today = dateKey();
        const allowed = new Set(state.questions.map(question => question.en));
        return Object.keys(saved.items).filter(word => {
            const item = saved.items[word];
            return allowed.has(word) && (item.day <= today ||
                (item.after !== null && (item.after <= saved.step || (finishShortRound && item.stage === 0))));
        });
    }

    function update() {
        dueButton.hidden = !state.isStubbornReviewMode;
        if (dueButton.hidden) return;
        const saved = load(storageKey());
        const count = dueWords(saved, roundComplete()).length;
        dueButton.disabled = count === 0;
        dueButton.textContent = `背词待复习 ${count}`;
    }

    function roundComplete() {
        return state.questions.every(question => question.result !== null);
    }

    function renderCard() {
        const studying = card.phase === 'study';
        const hidden = card.phase === 'recall';
        const word = card.word;
        title.textContent = studying ? '记住这个词' : '回忆词义';
        document.getElementById('recallWord').textContent = word.en;
        meaning.textContent = hidden ? '' : word.cn;
        example.textContent = hidden ? '' : (EXAMPLE_DATA[`${state.activeType}:${word.en}`] || '');
        meaning.hidden = hidden;
        example.hidden = !example.textContent;
        hint.textContent = studying
            ? '读一遍单词和释义，然后盖住中文，试着自己说出来。'
            : hidden ? '先说出中文意思，再揭晓答案。' : '揭晓之前，你想起来了吗？';
        if (temporary.has(card.key)) hint.textContent += ' 浏览器暂时无法保存，记录仅在本次页面有效。';
        next.textContent = studying ? '盖住释义' : hidden ? '揭晓答案' : '想起来了';
        missed.hidden = card.phase !== 'reveal';
    }

    function openCard(word, scheduled) {
        card = { word, key: storageKey(), scheduled, phase: scheduled ? 'recall' : 'study' };
        renderCard();
        if (!dialog.open) {
            dialog.showModal();
            pauseQuestionCountdown();
        }
        next.focus();
    }

    function openDue(saved, finishShortRound = false) {
        const [word] = dueWords(saved, finishShortRound);
        const entry = state.words.find(item => item.en === word);
        if (entry) openCard(entry, true);
        return Boolean(entry);
    }

    function afterAnswer(question) {
        const key = storageKey();
        const saved = load(key);
        saved.step++;
        if (question.result === 'wrong') deferWord(saved, question.en);
        save(key, saved);
        if (question.result === 'wrong') openCard(question, false);
        else openDue(saved);
    }

    function later() {
        if (!card) return;
        if (card.scheduled) {
            const saved = load(card.key);
            const word = card.word.en;
            if (Object.hasOwn(saved.items, word)) {
                deferWord(saved, word, saved.items[word].stage);
                save(card.key, saved);
            }
        }
        card = null;
        dialog.close();
        update();
    }

    next.addEventListener('click', () => {
        if (card.phase !== 'reveal') {
            card.phase = card.phase === 'study' ? 'recall' : 'reveal';
            renderCard();
            return;
        }
        const saved = load(card.key);
        if (card.scheduled && Object.hasOwn(saved.items, card.word.en)) {
            const word = card.word.en;
            const stage = saved.items[word].stage;
            if (stage === 2) delete saved.items[word];
            else saved.items[word] = { after: null, day: dateKey(stage === 0 ? 1 : 3), stage: stage + 1 };
            save(card.key, saved);
        }
        const finishedInitialRecall = !card.scheduled;
        if (finishedInitialRecall && openDue(saved)) return;
        card = null;
        dialog.close();
        update();
    });

    missed.addEventListener('click', () => {
        const saved = load(card.key);
        deferWord(saved, card.word.en);
        save(card.key, saved);
        card.scheduled = false;
        card.phase = 'study';
        renderCard();
        next.focus();
    });

    document.getElementById('recallLater').addEventListener('click', later);
    dialog.addEventListener('cancel', event => { event.preventDefault(); later(); });
    dueButton.addEventListener('click', () => {
        if (state.isStubbornReviewMode) openDue(load(storageKey()), roundComplete());
    });

    window.VocabRecall = { afterAnswer, update };
})();
