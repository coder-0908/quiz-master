// ============ GAME STATE ============
const gameState = {
  // Configuration
  difficulty: 'easy',
  questionCount: 10,
  gameMode: '',
  category: 'general',
  topic: 'Current Affairs & Latest News',
  questionType: '',
  soundPack: 'arcade',
  hapticPack: 'standard',
  
  // Progress
  currentQuestion: 0,
  score: 0,
  correctAnswers: 0,
  streak: 0,
  bestStreak: 0,
  
  // Timing
  timePerQuestion: [],
  startTime: null,
  timerInterval: null,
  timeRemaining: 60,
  
  // UI State
  currentScreen: 'lobby',
  isAnswering: false,
  isPaused: false,
  skipTokens: 2,
  soundEnabled: true,
  isDarkMode: false,
  voiceReadEnabled: false,
  voiceAnswerEnabled: false,
  feedbackVoiceEnabled: false,
  recognition: null,
  isListening: false,
  lobbyStep: 0,
  preferredVoice: null,
  taxonomyConfig: null,
  taxonomyCategoryId: '',
  taxonomySubcategoryId: '',
  taxonomySelection: null,
  authMode: 'login',
  authUser: null,
  authStats: null,
  
  // Questions
  questions: [],
  maxPossibleScore: 0,
  lastBackendError: '',
  lastQuestionSource: 'online',
};

const QUESTION_PACKS_KEY = 'quiz-offline-packs-v1';
const QUESTION_HISTORY_KEY = 'quiz-question-history-v1';
const QUESTION_TEXT_HISTORY_KEY = 'quiz-question-text-history-v1';
const THEME_PREFERENCE_KEY = 'quiz-theme-preference-v1';
const TAXONOMY_SELECTION_KEY = 'quiz_taxonomy_selection_v1';
const AUTH_TOKEN_KEY = 'quiz-auth-token';
const DEFAULT_TOPIC = 'Current Affairs & Latest News';
const MAX_CACHED_PACKS = 12;
const MAX_HISTORY_ITEMS = 120;
const THEME_TRANSITION_MS = 320;
const RESULTS_INTRO_MS = 1800;
const HIT_FX_MS = 420;

let themeTransitionTimer = null;
let resultsIntroTimer = null;
let hitFxTimer = null;
let answerFlashTimer = null;
let sfxContext = null;
let sfxContextReadyPromise = null;
let bgmInterval = null;
let bgmStep = 0;

function speakStrongVoice(text, { rate = 0.9, pitch = 1.12, volume = 1 } = {}) {
  if (!text || !('speechSynthesis' in window) || document.body.classList.contains('browser-lite')) {
    return Promise.resolve(false);
  }

  const utterance = new SpeechSynthesisUtterance(String(text));
  const preferred = gameState.preferredVoice || pickPreferredVoice();
  if (preferred) {
    gameState.preferredVoice = preferred;
    utterance.voice = preferred;
    utterance.lang = preferred.lang || 'en-IN';
  } else {
    utterance.lang = 'en-IN';
  }

  utterance.rate = rate;
  utterance.pitch = pitch;
  utterance.volume = volume;

  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve(true);
    };

    utterance.onend = done;
    utterance.onerror = done;

    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch {
      done();
      return;
    }

    setTimeout(done, 7000);
  });
}

async function ensureSfxContext() {
  if (!window.AudioContext && !window.webkitAudioContext) return null;
  if (!sfxContext) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      sfxContext = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (sfxContext.state === 'suspended') {
    if (!sfxContextReadyPromise) {
      sfxContextReadyPromise = sfxContext.resume()
        .catch(() => {})
        .finally(() => {
          sfxContextReadyPromise = null;
        });
    }
    await sfxContextReadyPromise;
  }
  return sfxContext;
}

function stopBackgroundMusic() {
  if (bgmInterval) {
    clearInterval(bgmInterval);
    bgmInterval = null;
  }
}

async function playBackgroundPulse() {
  const ctx = await ensureSfxContext();
  if (!ctx) return;

  const leadPattern = [262, 294, 330, 392, 349, 330, 294, 262];
  const leadFreq = leadPattern[bgmStep % leadPattern.length];
  const bassFreq = leadFreq / 2;
  const now = ctx.currentTime;

  const lead = ctx.createOscillator();
  const leadGain = ctx.createGain();
  lead.type = 'triangle';
  lead.frequency.setValueAtTime(leadFreq, now);
  leadGain.gain.setValueAtTime(0.0001, now);
  leadGain.gain.exponentialRampToValueAtTime(0.05, now + 0.08);
  leadGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.64);
  lead.connect(leadGain);
  leadGain.connect(ctx.destination);
  lead.start(now);
  lead.stop(now + 0.66);

  const bass = ctx.createOscillator();
  const bassGain = ctx.createGain();
  bass.type = 'sine';
  bass.frequency.setValueAtTime(bassFreq, now);
  bassGain.gain.setValueAtTime(0.0001, now);
  bassGain.gain.exponentialRampToValueAtTime(0.03, now + 0.05);
  bassGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
  bass.connect(bassGain);
  bassGain.connect(ctx.destination);
  bass.start(now);
  bass.stop(now + 0.78);

  bgmStep += 1;
}

function startBackgroundMusic() {
  if (document.body.classList.contains('browser-lite')) return;
  if (!gameState.soundEnabled) return;
  if (bgmInterval) return;

  void playBackgroundPulse();
  bgmInterval = setInterval(() => {
    void playBackgroundPulse();
  }, 820);
}

function isOperaMiniBrowser() {
  const miniObject = window.operamini;
  if (miniObject && Object.prototype.toString.call(miniObject) === '[object OperaMini]') {
    return true;
  }

  const ua = navigator.userAgent || '';
  return /opera mini/i.test(ua);
}

function shouldForceBrowserLiteMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('browserLite') === '1' || params.get('operaLite') === '1';
  } catch {
    return false;
  }
}

function supportsBackdropFilters() {
  try {
    return Boolean(
      window.CSS?.supports?.('backdrop-filter: blur(1px)') ||
      window.CSS?.supports?.('-webkit-backdrop-filter: blur(1px)')
    );
  } catch {
    return false;
  }
}

function shouldUseLiteCompatibilityMode() {
  if (shouldForceBrowserLiteMode() || isOperaMiniBrowser()) {
    return true;
  }

  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(connection?.saveData);
  const veryLowMemory = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 2;
  const lowCpuThreads = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 2;
  const missingBackdrop = !supportsBackdropFilters();

  return saveData || veryLowMemory || lowCpuThreads || missingBackdrop;
}

function initBrowserCompatibilityMode() {
  if (!shouldUseLiteCompatibilityMode()) {
    document.body.classList.remove('browser-lite');
    document.body.setAttribute('data-browser-mode', 'full');
    return;
  }

  document.body.classList.add('browser-lite');
  document.body.setAttribute('data-browser-mode', 'lite');

  // Constrained browsers work better with lighter JS + rendering paths.
  gameState.soundEnabled = false;
  gameState.voiceReadEnabled = false;
  gameState.voiceAnswerEnabled = false;
  gameState.feedbackVoiceEnabled = false;

  if (elements.voiceActionBtn) {
    elements.voiceActionBtn.setAttribute('hidden', 'hidden');
  }

  if (elements.voiceAnswerToggle) {
    elements.voiceAnswerToggle.setAttribute('hidden', 'hidden');
    elements.voiceAnswerToggle.setAttribute('aria-hidden', 'true');
  }

  if (elements.aiStatus) {
    setAiStatus('Lite mode enabled for Opera and low-capability browser compatibility.', 'info');
  }
}

function isForceMobileMode() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('forceMobile') === '1';
  } catch {
    return false;
  }
}

function applyForceMobileMode() {
  if (!isForceMobileMode()) {
    document.body.classList.remove('force-mobile');
    document.body.removeAttribute('data-force-mobile');
    return;
  }

  document.body.classList.add('force-mobile');
  document.body.setAttribute('data-force-mobile', 'true');
}

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors.
  }
}

function buildPackKey({ count, difficulty, category, topic, questionType, poolKey }) {
  return [
    difficulty || 'easy',
    category || 'general',
    normalizeWhitespace(topic || DEFAULT_TOPIC).toLowerCase(),
    questionType || 'mixed',
    poolKey || 'default',
    String(count || 10),
  ].join('::');
}

function questionFingerprint(question) {
  return normalizeWhitespace(`${question.category}|${question.question}|${question.options.join('|')}`).toLowerCase();
}

function getQuestionHistory() {
  return readJsonStorage(QUESTION_HISTORY_KEY, []);
}

function getQuestionTextHistory() {
  return readJsonStorage(QUESTION_TEXT_HISTORY_KEY, []);
}

function pushQuestionHistory(questions) {
  const current = getQuestionHistory();
  const next = questions.map(questionFingerprint);
  const merged = [...next, ...current].slice(0, MAX_HISTORY_ITEMS);
  writeJsonStorage(QUESTION_HISTORY_KEY, merged);

  const currentTexts = getQuestionTextHistory();
  const nextTexts = questions
    .map((q) => normalizeWhitespace(q?.question || '').toLowerCase())
    .filter(Boolean);
  const mergedTexts = [...nextTexts, ...currentTexts].slice(0, MAX_HISTORY_ITEMS);
  writeJsonStorage(QUESTION_TEXT_HISTORY_KEY, mergedTexts);
}

function cacheQuestionPack(packKey, questions) {
  const current = readJsonStorage(QUESTION_PACKS_KEY, []);
  const entry = {
    key: packKey,
    questions,
    savedAt: Date.now(),
  };
  const filtered = current.filter((item) => item.key !== packKey);
  filtered.unshift(entry);
  writeJsonStorage(QUESTION_PACKS_KEY, filtered.slice(0, MAX_CACHED_PACKS));
}

function getCachedQuestionPack(packKey) {
  const current = readJsonStorage(QUESTION_PACKS_KEY, []);
  return current.find((item) => item.key === packKey)?.questions || [];
}

function sanitizeQuestionCandidate(item, difficulty, fallbackCategory) {
  if (!item || typeof item !== 'object') return null;
  if (typeof item.question !== 'string') return null;
  if (!Array.isArray(item.options) || item.options.length !== 4) return null;
  if (!Number.isInteger(item.correctIndex) || item.correctIndex < 0 || item.correctIndex > 3) return null;

  const options = item.options.map((option) => String(option || '').trim());
  if (options.some((option) => !option)) return null;

  return {
    question: item.question.trim(),
    options,
    correctIndex: item.correctIndex,
    category: item.category ? String(item.category).trim() : fallbackCategory,
    points: Number(item.points) || (difficulty === 'hard' ? 15 : difficulty === 'medium' ? 12 : 10),
  };
}

function normalizeQuestionPack(questions, difficulty, fallbackCategory) {
  return (Array.isArray(questions) ? questions : [])
    .map((item) => sanitizeQuestionCandidate(item, difficulty, fallbackCategory))
    .filter(Boolean);
}

function shuffleArray(items) {
  const copy = items.slice();
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function makeQuestionsFresh(questions, count) {
  const history = new Set(getQuestionHistory());
  const seenInBatch = new Set();
  const unseen = [];
  const seenAgain = [];

  questions.forEach((question) => {
    if (!question || !Array.isArray(question.options) || question.options.length !== 4) {
      return;
    }
    const fingerprint = questionFingerprint(question);
    if (seenInBatch.has(fingerprint)) {
      return;
    }
    seenInBatch.add(fingerprint);

    if (history.has(fingerprint)) {
      seenAgain.push(question);
    } else {
      unseen.push(question);
    }
  });

  const ordered = [...shuffleArray(unseen), ...shuffleArray(seenAgain)];
  return ordered.slice(0, count);
}

// ============ DOM CACHING ============
const elements = {
  // Screens
  splashScreen: document.getElementById('splashScreen'),
  loadingScreen: document.getElementById('loadingScreen'),
  loadingTitle: document.getElementById('loadingTitle'),
  loadingSubtitle: document.getElementById('loadingSubtitle'),
  lobbyScreen: document.getElementById('lobbyScreen'),
  gameScreen: document.getElementById('gameScreen'),
  resultsScreen: document.getElementById('resultsScreen'),
  
  // Lobby Elements
  difficultySelector: document.getElementById('difficultySelector'),
  questionChipsContainer: document.getElementById('questionChipsContainer'),
  gameModeSelector: document.getElementById('gameModeSelector'),
  questionTypeSelector: document.getElementById('questionTypeSelector'),
  startButton: document.getElementById('startChallengeBtn') || document.querySelector('.start-button'),
  lobbySteps: document.querySelectorAll('.lobby-step'),
  lobbyBackBtn: document.getElementById('lobbyBackBtn'),
  lobbyNextBtn: document.getElementById('lobbyNextBtn'),
  lobbyNavWrap: document.getElementById('lobbyNavWrap'),
  lobbyStepMeta: document.getElementById('lobbyStepMeta'),
  lobbyFlowPill: document.getElementById('lobbyFlowPill'),
  lobbyFlowDots: document.querySelectorAll('#lobbyFlowDots .flow-dot'),
  previewDifficulty: document.getElementById('previewDifficulty'),
  previewCount: document.getElementById('previewCount'),
  previewTime: document.getElementById('previewTime'),
  taxonomyCategoryRow: document.getElementById('taxonomyCategoryRow'),
  taxonomySubcategoryGrid: document.getElementById('taxonomySubcategoryGrid'),
  taxonomySelectedPill: document.getElementById('taxonomySelectedPill'),
  soundPackSelector: document.getElementById('soundPackSelector'),
  hapticPackSelector: document.getElementById('hapticPackSelector'),
  aiStatus: document.getElementById('aiStatus'),
  voiceReadToggle: document.getElementById('voiceReadToggle'),
  voiceAnswerToggle: document.getElementById('voiceAnswerToggle'),
  taxonomyContext: document.getElementById('taxonomyContext'),
  taxonomyContextTitle: document.getElementById('taxonomyContextTitle'),
  taxonomyContextSub: document.getElementById('taxonomyContextSub'),
  changeTaxonomyBtn: document.getElementById('changeTaxonomyBtn'),
  
  // Game Elements
  progressFill: document.getElementById('progressFill'),
  progressText: document.getElementById('progressText'),
  hudScore: document.getElementById('hudScore'),
  hudStreak: document.getElementById('hudStreak'),
  streakValue: document.getElementById('streakValue'),
  hudTimer: document.getElementById('hudTimer'),
  voiceActionBtn: document.getElementById('voiceActionBtn'),
  exitGameBtn: document.getElementById('exitGameBtn'),
  pauseGameBtn: document.getElementById('pauseGameBtn'),
  skipQuestionBtn: document.getElementById('skipQuestionBtn'),
  sessionModePill: document.getElementById('sessionModePill'),
  sessionFocusLabel: document.getElementById('sessionFocusLabel'),
  sessionCallout: document.getElementById('sessionCallout'),
  sessionFocusFill: document.getElementById('sessionFocusFill'),
  sessionPaceLabel: document.getElementById('sessionPaceLabel'),
  answerFlash: document.getElementById('answerFlash'),
  
  questionCategory: document.getElementById('questionCategory'),
  questionCard: document.querySelector('.question-card'),
  questionText: document.getElementById('questionText'),
  questionNumber: document.getElementById('questionNumber'),
  optionsZone: document.getElementById('optionsZone'),
  
  // Results Elements
  resultsBadgeIcon: document.getElementById('resultsBadgeIcon'),
  resultsTitle: document.getElementById('resultsTitle'),
  resultsSubtitle: document.getElementById('resultsSubtitle'),
  scoreValue: document.getElementById('scoreValue'),
  scoreMax: document.getElementById('scoreMax'),
  correctCount: document.getElementById('correctCount'),
  accuracyPercent: document.getElementById('accuracyPercent'),
  bestStreakResult: document.getElementById('bestStreakResult'),
  timeResult: document.getElementById('timeResult'),
  xpGained: document.getElementById('xpGained'),
  levelName: document.getElementById('levelName'),
  levelFill: document.getElementById('levelFill'),
  
  // Buttons
  playAgainBtn: document.getElementById('playAgainBtn'),
  tryHarderBtn: document.getElementById('tryHarderBtn'),
  chooseNewTopicBtn: document.getElementById('chooseNewTopicBtn'),
  gameNextBtn: document.getElementById('gameNextBtn'),
  incorrectCount: document.getElementById('incorrectCount'),
  soundToggle: document.getElementById('soundToggle'),
  soundToggleIcon: document.getElementById('soundToggleIcon'),
  themeToggle: document.getElementById('themeToggle'),
  themeToggleIcon: document.getElementById('themeToggleIcon'),
  themeToggleText: document.getElementById('themeToggleText'),
  authToggle: document.getElementById('authToggle'),
  authToggleIcon: document.getElementById('authToggleIcon'),
  authPanel: document.getElementById('authPanel'),
  authCloseBtn: document.getElementById('authCloseBtn'),
  authForm: document.getElementById('authForm'),
  authTitle: document.getElementById('authTitle'),
  authEmail: document.getElementById('authEmail'),
  authPassword: document.getElementById('authPassword'),
  authSubmitBtn: document.getElementById('authSubmitBtn'),
  authModeBtns: document.querySelectorAll('[data-auth-mode]'),
  authUser: document.getElementById('authUser'),
  authUserEmail: document.getElementById('authUserEmail'),
  authLogoutBtn: document.getElementById('authLogoutBtn'),
  authStatCorrect: document.getElementById('authStatCorrect'),
  authStatIncorrect: document.getElementById('authStatIncorrect'),
  authStatGames: document.getElementById('authStatGames'),
  authMessage: document.getElementById('authMessage'),
};

function sanitizeTaxonomyText(value, fallback = '') {
  const safe = normalizeWhitespace(String(value || ''));
  if (!safe) return fallback;
  return safe.slice(0, 80);
}

function parseTaxonomySelectionFromLocation() {
  const params = new URLSearchParams(window.location.search);
  const categoryId = sanitizeTaxonomyText(params.get('category')).toLowerCase();
  const categoryTitle = sanitizeTaxonomyText(params.get('categoryTitle'));
  const subcategoryId = sanitizeTaxonomyText(params.get('subcategory')).toLowerCase();
  const subcategoryTitle = sanitizeTaxonomyText(params.get('subcategoryTitle'));
  const poolKey = sanitizeTaxonomyText(params.get('pool')).toLowerCase();
  const soundPack = sanitizeTaxonomyText(params.get('soundPack'), 'arcade').toLowerCase();
  const hapticPack = sanitizeTaxonomyText(params.get('hapticPack'), 'standard').toLowerCase();

  if (!categoryId || !subcategoryId || !subcategoryTitle) {
    return null;
  }

  return {
    categoryId,
    categoryTitle: categoryTitle || formatCategoryLabel(categoryId),
    subcategoryId,
    subcategoryTitle,
    poolKey,
    soundPack,
    hapticPack,
  };
}

function readTaxonomySelectionFromStorage() {
  try {
    const raw = sessionStorage.getItem(TAXONOMY_SELECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const categoryId = sanitizeTaxonomyText(parsed.categoryId).toLowerCase();
    const categoryTitle = sanitizeTaxonomyText(parsed.categoryTitle);
    const subcategoryId = sanitizeTaxonomyText(parsed.subcategoryId).toLowerCase();
    const subcategoryTitle = sanitizeTaxonomyText(parsed.subcategoryTitle);
    const poolKey = sanitizeTaxonomyText(parsed.poolKey).toLowerCase();
    const soundPack = sanitizeTaxonomyText(parsed.soundPack, 'arcade').toLowerCase();
    const hapticPack = sanitizeTaxonomyText(parsed.hapticPack, 'standard').toLowerCase();
    if (!categoryId || !subcategoryId || !subcategoryTitle) return null;
    return {
      categoryId,
      categoryTitle: categoryTitle || formatCategoryLabel(categoryId),
      subcategoryId,
      subcategoryTitle,
      poolKey,
      soundPack,
      hapticPack,
    };
  } catch {
    return null;
  }
}

function applyTaxonomySelectionContext() {
  const selection = parseTaxonomySelectionFromLocation();
  if (!selection) {
    return;
  }

  gameState.category = selection.categoryId;
  gameState.topic = selection.subcategoryTitle;
  gameState.taxonomyCategoryId = selection.categoryId;
  gameState.taxonomySubcategoryId = selection.subcategoryId;
  gameState.taxonomySelection = selection;
  gameState.soundPack = selection.soundPack || gameState.soundPack;
  gameState.hapticPack = selection.hapticPack || gameState.hapticPack;

  try {
    sessionStorage.setItem(TAXONOMY_SELECTION_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage failures.
  }
}

function getTaxonomyCategoryById(categoryId) {
  if (!gameState.taxonomyConfig?.categories?.length) return null;
  return gameState.taxonomyConfig.categories.find((category) => category.id === categoryId) || null;
}

function getTaxonomySubcategoriesForActiveCategory() {
  return getTaxonomyCategoryById(gameState.taxonomyCategoryId)?.subcategories || [];
}

function persistTaxonomySelection() {
  if (!gameState.taxonomySelection) return;
  try {
    sessionStorage.setItem(TAXONOMY_SELECTION_KEY, JSON.stringify(gameState.taxonomySelection));
  } catch {
    // Ignore storage failures.
  }
}

function renderTaxonomySelectionContext() {
  const selection = gameState.taxonomySelection;
  const categoryId = gameState.taxonomyCategoryId;

  if (!selection && !categoryId) {
    elements.taxonomyContext?.classList.add('hidden');
    return;
  }

  if (selection) {
    if (elements.taxonomyContextTitle) elements.taxonomyContextTitle.textContent = selection.categoryTitle;
    if (elements.taxonomyContextSub) elements.taxonomyContextSub.textContent = selection.subcategoryTitle;
  } else {
    const category = gameState.taxonomyConfig?.categories?.find(c => c.id === categoryId);
    if (elements.taxonomyContextTitle) elements.taxonomyContextTitle.textContent = category?.title || categoryId;
    if (elements.taxonomyContextSub) elements.taxonomyContextSub.textContent = '';
  }

  elements.taxonomyContext?.classList.remove('hidden');

  if (elements.changeTaxonomyBtn) {
    elements.changeTaxonomyBtn.onclick = () => {
      gameState.taxonomySelection = null;
      gameState.taxonomySubcategoryId = '';
      updateTaxonomySelectionPill();
      renderTaxonomySelectionContext();
      renderTaxonomySubcategoryGrid();
      goToLobbyStep(2);
      setAiStatus('Choose category and subcategory to continue', 'info');
    };
  }
}

function updateTaxonomySelectionPill() {
  if (!elements.taxonomySelectedPill) return;
  if (!gameState.taxonomySelection) {
    elements.taxonomySelectedPill.textContent = 'Select a subcategory to continue.';
    return;
  }

  elements.taxonomySelectedPill.textContent = `${gameState.taxonomySelection.categoryTitle} • ${gameState.taxonomySelection.subcategoryTitle}`;
}

function renderTaxonomySubcategoryGrid() {
  if (!elements.taxonomySubcategoryGrid) return;
  const subcategories = getTaxonomySubcategoriesForActiveCategory();
  elements.taxonomySubcategoryGrid.innerHTML = '';

  subcategories.forEach((subcategory) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'taxonomy-subcategory-btn';
    button.dataset.subcategory = subcategory.id;
    const subIcon = document.createElement('span');
    subIcon.className = 'material-symbols-rounded sub-icon';
    subIcon.textContent = getCategoryIcon(subcategory.id);
    button.appendChild(subIcon);
    button.appendChild(document.createTextNode(subcategory.title));

    if (subcategory.id === gameState.taxonomySubcategoryId) {
      button.classList.add('active');
    }

    button.addEventListener('click', () => {
      gameState.taxonomySubcategoryId = subcategory.id;
      gameState.topic = subcategory.title;
      gameState.category = gameState.taxonomyCategoryId || 'general';
      gameState.taxonomySelection = {
        categoryId: gameState.taxonomyCategoryId,
        categoryTitle: getTaxonomyCategoryById(gameState.taxonomyCategoryId)?.title || formatCategoryLabel(gameState.taxonomyCategoryId),
        subcategoryId: subcategory.id,
        subcategoryTitle: subcategory.title,
        poolKey: sanitizeTaxonomyText(subcategory.poolKey, '').toLowerCase(),
        soundPack: gameState.soundPack || 'arcade',
        hapticPack: gameState.hapticPack || 'standard',
      };

      persistTaxonomySelection();
      updateTaxonomySelectionPill();
      renderTaxonomySelectionContext();
      renderTaxonomySubcategoryGrid();
      refreshLobbyStepControls();
      setAiStatus(`Selected ${subcategory.title}`, 'success');
      playSound('select');
    });

    elements.taxonomySubcategoryGrid.appendChild(button);
  });
}

const CATEGORY_ICONS = {
  nature: 'eco', general: 'public', bollywood: 'theaters', hollywood: 'local_movies',
  sports: 'sports_soccer', literature: 'menu_book', technology: 'devices', education: 'school',
  science: 'science', geography: 'map', food: 'restaurant', business: 'trending_up',
  kids: 'toys', math: 'calculate', logic: 'extension', india: 'flag',
  history: 'history', tv: 'tv', mythology: 'account_balance', world: 'language',
  music: 'music_note', art: 'palette', movies: 'movie', language: 'translate',
  entertainment: 'theaters',
};

const SUBCATEGORY_ICONS = {
  // Nature
  'nature-name-animals':          'cruelty_free',
  'nature-cats':                  'pets',
  'nature-dog-breeds':            'pets',
  'nature-birds':                 'eco',
  'nature-plants-trees':          'park',
  'nature-mammals':               'cruelty_free',
  // General
  'general-true-false':           'check_circle',
  'general-video-quiz':           'videocam',
  'general-odd-one-out':          'join_inner',
  'general-emoji-mann-moji':      'emoji_emotions',
  'general-watch-closely':        'visibility',
  'general-listen-answer':        'hearing',
  'general-symbolism':            'category',
  'general-match-it':             'compare_arrows',
  'general-special-celebrity':    'star',
  'general-mixed-trivia':         'quiz',
  // Bollywood
  'bollywood-movie-trivia':       'movie',
  'bollywood-guess-celebrity':    'person_search',
  'bollywood-dialogue-quiz':      'record_voice_over',
  'bollywood-actors':             'person',
  'bollywood-actresses':          'face_3',
  'bollywood-awards':             'emoji_events',
  'bollywood-picture-perfect':    'photo_camera',
  'bollywood-sun-zara':           'music_note',
  // Hollywood
  'hollywood-movies':             'local_movies',
  'hollywood-awards':             'emoji_events',
  'hollywood-actors':             'person',
  'hollywood-actresses':          'face_3',
  // Sports
  'sports-ipl-pro':               'sports_cricket',
  'sports-hockey':                'sports_hockey',
  'sports-tennis':                'sports_tennis',
  'sports-basketball':            'sports_basketball',
  'sports-football':              'sports_soccer',
  'sports-wrestling':             'fitness_center',
  'sports-badminton':             'sports_tennis',
  'sports-baseball':              'sports_baseball',
  // Literature
  'literature-novels':            'menu_book',
  'literature-sci-fi-fantasy':    'auto_stories',
  'literature-bestsellers':       'star',
  'literature-movie-based-books': 'local_movies',
  'literature-name-author':       'person_search',
  'literature-famous-quotes':     'format_quote',
  // Technology
  'technology-computer-science':        'computer',
  'technology-computer-abbreviations':  'abc',
  'technology-file-extensions':         'folder',
  'technology-programming-languages':   'code',
  'technology-general-computer-facts':  'info',
  // Education
  'education-buzz-word':          'record_voice_over',
  'education-hindi-muhavare':     'translate',
  'education-grammar-check':      'spellcheck',
  'education-spelling':           'abc',
  'education-fill-blanks':        'text_fields',
  'education-find-odd':           'find_in_page',
  'education-thesaurus':          'menu_book',
  // Science
  'science-scientists':           'engineering',
  'science-biology':              'biotech',
  'science-physics':              'bolt',
  'science-chemistry':            'science',
  // Geography
  'geography-airports':           'local_airport',
  'geography-islands':            'water',
  'geography-country-capitals':   'apartment',
  'geography-which-country':      'flag',
  'geography-which-city':         'location_city',
  'geography-landmarks':          'tour',
  // Food & Drink
  'food-drink-which-food':        'restaurant',
  'food-drink-fruits':            'spa',
  'food-drink-vegetables':        'eco',
  'food-drink-food-health':       'health_and_safety',
  // Business
  'business-logos':               'image_search',
  'business-jobs-occupation':     'work',
  'business-slogans':             'campaign',
  'business-general':             'trending_up',
  // Kids
  'kids-cartoon-animation':       'brush',
  'kids-movies':                  'movie',
  'kids-gk':                      'school',
  // Math & Logic
  'math-logical-one-2-ka-4':      'calculate',
  'math-logical-words-numbers':   'sort_by_alpha',
  'math-logical-measurement':     'straighten',
  // Discover India
  'discover-india-art-facts':     'palette',
  'discover-india-desi-tadka':    'restaurant',
  'discover-india-motherland':    'flag',
  // History
  'history-war-history':          'military_tech',
  'history-important-days-dates': 'calendar_month',
  'history-medieval-history':     'castle',
  // TV Shows
  'tv-shows-indian':              'tv',
  'tv-shows-international':       'public',
  // Mythology
  'mythology-hindu':              'temple_hindu',
  'mythology-greek':              'account_balance',
  'mythology-roman-deities':      'account_balance',
  'mythology-egyptian':           'diamond',
  // The World
  'the-world-leaders':            'groups',
  'the-world-celebrations':       'celebration',
  'the-world-currency':           'currency_exchange',
  'the-world-freedom-fighters':   'shield',
  'the-world-languages':          'translate',
};

function getCategoryIcon(id) {
  if (SUBCATEGORY_ICONS[id]) return SUBCATEGORY_ICONS[id];
  const key = Object.keys(CATEGORY_ICONS).find(k => id.includes(k));
  return key ? CATEGORY_ICONS[key] : 'quiz';
}

function renderTaxonomyCategoryRow() {
  if (!elements.taxonomyCategoryRow || !gameState.taxonomyConfig?.categories?.length) return;
  elements.taxonomyCategoryRow.innerHTML = '';

  gameState.taxonomyConfig.categories.forEach((category) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'taxonomy-category-btn';
    button.dataset.category = category.id;
    const icon = document.createElement('span');
    icon.className = 'material-symbols-rounded cat-icon';
    icon.textContent = getCategoryIcon(category.id);
    button.appendChild(icon);
    button.appendChild(document.createTextNode(category.title));

    if (category.id === gameState.taxonomyCategoryId) {
      button.classList.add('active');
    }

    button.addEventListener('click', () => {
      gameState.taxonomyCategoryId = category.id;
      gameState.category = category.id;
      const availableSubcategories = category.subcategories || [];
      const currentStillValid = availableSubcategories.some((sub) => sub.id === gameState.taxonomySubcategoryId);
      if (!currentStillValid) {
        gameState.taxonomySubcategoryId = '';
        gameState.taxonomySelection = null;
      }

      renderTaxonomyCategoryRow();
      renderTaxonomySubcategoryGrid();
      updateTaxonomySelectionPill();
      renderTaxonomySelectionContext();
      refreshLobbyStepControls();
      playSound('select');
    });

    elements.taxonomyCategoryRow.appendChild(button);
  });
}

function initializeTaxonomySelectionState() {
  const categories = gameState.taxonomyConfig?.categories || [];
  if (!categories.length) return;
  const preselectedCategory = getTaxonomyCategoryById(gameState.taxonomyCategoryId);
  if (!preselectedCategory) {
    gameState.taxonomyCategoryId = '';
  }
}

async function loadTaxonomyConfig() {
  try {
    const response = await fetch('/categories.config.json', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (!Array.isArray(data?.categories) || !data.categories.length) {
      throw new Error('Invalid category config');
    }

    gameState.taxonomyConfig = data;
    initializeTaxonomySelectionState();
    renderTaxonomyCategoryRow();
    renderTaxonomySubcategoryGrid();
    updateTaxonomySelectionPill();

    if (gameState.taxonomySelection) {
      const category = getTaxonomyCategoryById(gameState.taxonomySelection.categoryId);
      const subcategory = category?.subcategories?.find((sub) => sub.id === gameState.taxonomySelection.subcategoryId);
      if (category && subcategory) {
        gameState.taxonomyCategoryId = category.id;
        gameState.taxonomySubcategoryId = subcategory.id;
        gameState.category = category.id;
        gameState.topic = subcategory.title;
        gameState.taxonomySelection = {
          categoryId: category.id,
          categoryTitle: category.title,
          subcategoryId: subcategory.id,
          subcategoryTitle: subcategory.title,
          poolKey: sanitizeTaxonomyText(subcategory.poolKey, '').toLowerCase(),
          soundPack: gameState.taxonomySelection.soundPack || gameState.soundPack || 'arcade',
          hapticPack: gameState.taxonomySelection.hapticPack || gameState.hapticPack || 'standard',
        };
        gameState.soundPack = gameState.taxonomySelection.soundPack;
        gameState.hapticPack = gameState.taxonomySelection.hapticPack;
      }
      renderTaxonomyCategoryRow();
      renderTaxonomySubcategoryGrid();
      updateTaxonomySelectionPill();
      renderTaxonomySelectionContext();
    }
  } catch (error) {
    setAiStatus('Could not load categories. Please refresh and try again.', 'error');
    console.error('Taxonomy config load failed:', error);
  }
}

function hasValidTaxonomySelection() {
  return Boolean(
    gameState.taxonomySelection?.categoryId &&
    gameState.taxonomySelection?.subcategoryId &&
    gameState.taxonomySelection?.subcategoryTitle
  );
}

// ============ LOBBY INTERACTIONS ============
async function initLobby() {
  // Difficulty Selection
  elements.difficultySelector.querySelectorAll('.difficulty-card').forEach(btn => {
    btn.addEventListener('click', () => {
      elements.difficultySelector.querySelectorAll('.difficulty-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gameState.difficulty = btn.dataset.difficulty;
      updateChallengePreview();
      playSound('select');
    });
  });

  // Question Count Selection
  elements.questionChipsContainer.querySelectorAll('.question-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      elements.questionChipsContainer.querySelectorAll('.question-chip').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gameState.questionCount = parseInt(btn.dataset.questions);
      updateChallengePreview();
      playSound('select');
    });
  });

  // Game Mode Selection
  elements.gameModeSelector.querySelectorAll('.gamemode-card').forEach(btn => {
    btn.addEventListener('click', () => {
      elements.gameModeSelector.querySelectorAll('.gamemode-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gameState.gameMode = btn.dataset.mode;
      refreshLobbyStepControls();
      playSound('select');
    });
  });

  // Question Type Selection
  elements.questionTypeSelector.querySelectorAll('.question-type-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      elements.questionTypeSelector.querySelectorAll('.question-type-chip').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      gameState.questionType = btn.dataset.qtype;
      refreshLobbyStepControls();
      playSound('select');
    });
  });

  // Sound/Haptic Pack Selection
  const wirePackSelector = (selectorEl, dataKey, stateKey) => {
    if (!selectorEl) return;
    const chips = Array.from(selectorEl.querySelectorAll('.pack-chip'));
    if (!chips.length) return;

    const activeChip = chips.find((chip) => chip.classList.contains('active')) || chips[0];
    if (activeChip) {
      gameState[stateKey] = activeChip.dataset[dataKey] || gameState[stateKey];
    }

    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        chips.forEach((item) => item.classList.remove('active'));
        chip.classList.add('active');
        gameState[stateKey] = chip.dataset[dataKey] || gameState[stateKey];
        if (gameState.taxonomySelection) {
          gameState.taxonomySelection = {
            ...gameState.taxonomySelection,
            soundPack: gameState.soundPack || 'arcade',
            hapticPack: gameState.hapticPack || 'standard',
          };
          persistTaxonomySelection();
        }
        playSound('select');
      });
    });
  };

  wirePackSelector(elements.soundPackSelector, 'soundPack', 'soundPack');
  wirePackSelector(elements.hapticPackSelector, 'hapticPack', 'hapticPack');

  // Start Button
  if (elements.startButton) {
    elements.startButton.addEventListener('click', initGame);
  }

  if (elements.lobbyBackBtn) {
    elements.lobbyBackBtn.addEventListener('click', () => {
      goToLobbyStep(gameState.lobbyStep - 1);
      playSound('select');
    });
  }

  if (elements.lobbyNextBtn) {
    elements.lobbyNextBtn.addEventListener('click', () => {
      if (!canProceedFromLobbyStep(gameState.lobbyStep)) {
        if (gameState.lobbyStep === 1) {
          setAiStatus('Pick a Question Style and Game Mode to continue', 'warn');
        } else if (gameState.lobbyStep === 2) {
          setAiStatus('Choose a category to continue', 'warn');
        } else if (gameState.lobbyStep === 3) {
          setAiStatus('Choose a subcategory to continue', 'warn');
        }
        return;
      }
      goToLobbyStep(gameState.lobbyStep + 1);
      playSound('select');
    });
  }

  if (elements.voiceReadToggle) {
    elements.voiceReadToggle.addEventListener('click', () => {
      gameState.voiceReadEnabled = !gameState.voiceReadEnabled;
      elements.voiceReadToggle.classList.toggle('active', gameState.voiceReadEnabled);
      localStorage.setItem('quiz-voice-read', gameState.voiceReadEnabled ? '1' : '0');
      playSound('select');
    });
  }

  if (elements.voiceAnswerToggle) {
    elements.voiceAnswerToggle.addEventListener('click', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR && !gameState.voiceAnswerEnabled) {
        setAiStatus('Voice answer is not available on this device', 'warn');
        return;
      }
      gameState.voiceAnswerEnabled = !gameState.voiceAnswerEnabled;
      elements.voiceAnswerToggle.classList.toggle('active', gameState.voiceAnswerEnabled);
      elements.voiceAnswerToggle.setAttribute('aria-pressed', gameState.voiceAnswerEnabled ? 'true' : 'false');
      localStorage.setItem('quiz-voice-answer', gameState.voiceAnswerEnabled ? '1' : '0');
      playSound('select');
    });
  }

  if (elements.exitGameBtn) {
    elements.exitGameBtn.addEventListener('click', exitGameToLobby);
  }

  if (elements.pauseGameBtn) {
    elements.pauseGameBtn.addEventListener('click', togglePauseGame);
  }

  if (elements.skipQuestionBtn) {
    elements.skipQuestionBtn.addEventListener('click', skipCurrentQuestion);
  }

  await loadTaxonomyConfig();

  const savedVoiceRead = localStorage.getItem('quiz-voice-read');
  if (savedVoiceRead === '0') {
    gameState.voiceReadEnabled = false;
    elements.voiceReadToggle?.classList.remove('active');
  }
  const savedVoiceAnswer = localStorage.getItem('quiz-voice-answer');
  if (savedVoiceAnswer === '1') {
    gameState.voiceAnswerEnabled = true;
    elements.voiceAnswerToggle?.classList.add('active');
    elements.voiceAnswerToggle?.setAttribute('aria-pressed', 'true');
  } else {
    elements.voiceAnswerToggle?.setAttribute('aria-pressed', 'false');
  }

  renderTaxonomySelectionContext();
  updateTaxonomySelectionPill();

  goToLobbyStep(0, true);
  updateChallengePreview();
  refreshLobbyStepControls();
  setAiStatus(hasValidTaxonomySelection() ? 'Ready to play' : 'Choose category to begin topic setup', hasValidTaxonomySelection() ? 'success' : 'info');
}

function updateChallengePreview() {
  if (elements.previewDifficulty) {
    elements.previewDifficulty.textContent = formatCategoryLabel(gameState.difficulty);
  }
  if (elements.previewCount) {
    elements.previewCount.textContent = String(gameState.questionCount);
  }
  if (elements.previewTime) {
    const minMinutes = Math.max(2, Math.round((gameState.questionCount * 30) / 60));
    const maxMinutes = minMinutes + 2;
    elements.previewTime.textContent = `${minMinutes}-${maxMinutes} min`;
  }
}

function canProceedFromLobbyStep(stepIndex) {
  if (stepIndex === 1) {
    return Boolean(gameState.questionType) && Boolean(gameState.gameMode);
  }
  if (stepIndex === 2) {
    return Boolean(gameState.taxonomyCategoryId);
  }
  if (stepIndex === 3) {
    return hasValidTaxonomySelection();
  }
  return true;
}

function refreshLobbyStepControls(maxStep = (Array.from(elements.lobbySteps || []).length - 1)) {
  const safeStep = gameState.lobbyStep;
  const labels = ['Continue', 'Continue', 'Continue', 'Continue', 'Finalize & Start'];

  if (elements.lobbyFlowDots?.length) {
    elements.lobbyFlowDots.forEach((dot, idx) => {
      dot.classList.toggle('active', idx <= safeStep);
    });
  }

  if (elements.lobbyBackBtn) {
    const isFirstStep = safeStep === 0;
    elements.lobbyBackBtn.disabled = isFirstStep;
    elements.lobbyBackBtn.classList.toggle('hidden', isFirstStep);
  }

  if (elements.lobbyNavWrap) {
    elements.lobbyNavWrap.classList.toggle('single-action', safeStep === 0);
  }

  if (elements.lobbyNextBtn) {
    const wasDisabled = elements.lobbyNextBtn.disabled;
    const isLastStep = safeStep === maxStep;
    const canProceed = canProceedFromLobbyStep(safeStep);
    elements.lobbyNextBtn.classList.toggle('hidden', isLastStep);
    const nowDisabled = isLastStep || !canProceed;
    elements.lobbyNextBtn.disabled = nowDisabled;
    elements.lobbyNextBtn.textContent = labels[safeStep] || 'Continue';
    if (wasDisabled && !nowDisabled) {
      elements.lobbyNextBtn.classList.remove('btn-glow-ready');
      void elements.lobbyNextBtn.offsetWidth;
      elements.lobbyNextBtn.classList.add('btn-glow-ready');
    }
  }

  if (elements.startButton) {
    const isLastStep = safeStep === maxStep;
    elements.startButton.classList.toggle('hidden', !isLastStep);
    const canStart = hasValidTaxonomySelection();
    elements.startButton.disabled = isLastStep ? !canStart : false;
  }

  // Update Step 4 specific elements
  if (safeStep === 4 && gameState.taxonomySelection) {
    setAiStatus(`Selected ${gameState.taxonomySelection.subcategoryTitle}`, 'success');
  }
}

function goToLobbyStep(stepIndex, immediate = false) {
  const steps = Array.from(elements.lobbySteps || []);
  if (!steps.length) return;

  const previousStep = gameState.lobbyStep;
  const maxStep = steps.length - 1;
  const safeStep = Math.max(0, Math.min(stepIndex, maxStep));
  const direction = safeStep >= previousStep ? 'forward' : 'backward';
  document.body.setAttribute('data-lobby-direction', direction);
  gameState.lobbyStep = safeStep;

  steps.forEach((step, index) => {
    step.classList.remove('active', 'step-enter');
    if (index === safeStep) {
      step.classList.add('active');
      if (immediate) {
        step.classList.add('step-enter');
      } else {
        requestAnimationFrame(() => step.classList.add('step-enter'));
      }
    }
  });

  refreshLobbyStepControls(maxStep);

  if (elements.lobbyNextBtn && !elements.lobbyNextBtn.disabled && !elements.lobbyNextBtn.classList.contains('hidden')) {
    elements.lobbyNextBtn.classList.remove('btn-glow-ready');
    void elements.lobbyNextBtn.offsetWidth;
    elements.lobbyNextBtn.classList.add('btn-glow-ready');
  }
}

function getModeLabel() {
  const labels = {
    solo: 'SOLO MODE',
    timed: 'TIMED RUSH',
    survival: 'SURVIVAL',
  };
  return labels[gameState.gameMode] || 'QUIZ RUN';
}

function getSessionEnergyState() {
  const answeredCount = Math.max(0, gameState.currentQuestion);
  const currentQuestion = gameState.questions[gameState.currentQuestion] || null;
  const basePercent = gameState.questionCount > 0 ? (answeredCount / gameState.questionCount) * 52 : 0;
  const streakBoost = Math.min(36, gameState.streak * 10);
  const paceBoost = gameState.gameMode === 'timed' ? 8 : gameState.gameMode === 'survival' ? 14 : 0;
  const fill = Math.max(8, Math.min(100, Math.round(basePercent + streakBoost + paceBoost)));

  let label = 'Warm up run';
  let callout = 'Build a streak to enter flow.';

  if (gameState.isPaused) {
    label = 'Run paused';
    callout = 'Catch your breath, then jump back in.';
  } else if (gameState.streak >= 5) {
    label = 'On fire';
    callout = 'You are in the zone. Keep the chain alive.';
  } else if (gameState.streak >= 3) {
    label = 'Momentum rising';
    callout = 'Sharp answers. One more and the pressure flips.';
  } else if (gameState.currentQuestion >= Math.max(1, gameState.questionCount - 2)) {
    label = 'Final push';
    callout = 'Close strong. Every decision matters now.';
  } else if (gameState.gameMode === 'timed') {
    label = 'Beat the clock';
    callout = 'Fast reads, clean picks, no hesitation.';
  } else if (gameState.gameMode === 'survival') {
    label = 'One-life focus';
    callout = 'No reset here. Trust the read and commit.';
  } else if (currentQuestion) {
    label = `${formatCategoryLabel(gameState.questionType)} pressure`;
    callout = `${currentQuestion.points || 10} points in play. Read the trap before you tap.`;
  }

  return {
    fill,
    label,
    callout,
  };
}

function showAnswerFlash(message, state = 'neutral') {
  if (!elements.answerFlash) return;

  if (answerFlashTimer) {
    clearTimeout(answerFlashTimer);
  }

  elements.answerFlash.textContent = message;
  elements.answerFlash.dataset.state = state;
  elements.answerFlash.classList.remove('show');
  void elements.answerFlash.offsetWidth;
  elements.answerFlash.classList.add('show');

  answerFlashTimer = window.setTimeout(() => {
    elements.answerFlash?.classList.remove('show');
    answerFlashTimer = null;
  }, 1500);
}

function updateSessionExperience(overrides = {}) {
  const { fill, label, callout } = getSessionEnergyState();
  const nextFill = overrides.fill ?? fill;
  const nextLabel = overrides.label ?? label;
  const nextCallout = overrides.callout ?? callout;
  const nextPace = overrides.pace ?? `+${gameState.score}`;

  if (elements.sessionModePill) {
    elements.sessionModePill.textContent = getModeLabel();
  }

  if (elements.sessionFocusLabel) {
    elements.sessionFocusLabel.textContent = nextLabel;
  }

  if (elements.sessionCallout) {
    elements.sessionCallout.textContent = nextCallout;
  }

  if (elements.sessionFocusFill) {
    elements.sessionFocusFill.style.width = `${nextFill}%`;
  }

  if (elements.sessionPaceLabel) {
    elements.sessionPaceLabel.textContent = nextPace;
  }
}

function animateQuestionEntry() {
  elements.questionCard?.classList.remove('question-swap-in', 'question-swap-out');
  elements.optionsZone?.classList.remove('options-swap-in', 'options-swap-out');
  void elements.questionCard?.offsetWidth;

  elements.questionCard?.classList.add('question-swap-in');
  elements.optionsZone?.classList.add('options-swap-in');
}

function animateQuestionExit() {
  elements.questionCard?.classList.remove('question-swap-in');
  elements.optionsZone?.classList.remove('options-swap-in');
  elements.questionCard?.classList.add('question-swap-out');
  elements.optionsZone?.classList.add('options-swap-out');
}

function renderQuestionContent(question) {
  // Update HUD
  updateProgress();

  // Show question
  elements.questionCategory.textContent = formatCategoryLabel(question.category || 'Knowledge Check');
  elements.questionText.textContent = normalizeWhitespace(question.question);
  elements.questionNumber.textContent = `QUESTION ${gameState.currentQuestion + 1} OF ${gameState.questions.length}`;

  // Show options
  const safeOptions = Array.isArray(question.options) ? question.options.slice(0, 4) : [];
  while (safeOptions.length < 4) {
    safeOptions.push(`Option ${safeOptions.length + 1}`);
  }

  const optionBtns = elements.optionsZone.querySelectorAll('.option-btn');
  optionBtns.forEach((btn, index) => {
    btn.classList.remove('correct', 'wrong', 'locked');
    btn.disabled = false;
    btn.removeAttribute('aria-disabled');
    btn.style.opacity = '';
    btn.style.pointerEvents = '';
    btn.style.animation = '';
    btn.querySelector(`#option-${index}`).textContent = normalizeWhitespace(safeOptions[index]);
  });

  updateQuestionActionButtons();

  // Attach option handlers
  optionBtns.forEach((btn, index) => {
    btn.onclick = () => handleOptionSelect(index);
  });

  updateSessionExperience({
    label: gameState.currentQuestion === 0 ? 'Opening move' : getSessionEnergyState().label,
    callout: `${question.points || 10} points live. ${formatCategoryLabel(question.category || 'Knowledge')} is on deck.`,
  });

  showAnswerFlash(`Question ${gameState.currentQuestion + 1}. ${question.points || 10} points live.`, 'neutral');
}

// ============ GAME INITIALIZATION ============
async function initGame() {
  setLoadingScreen(
    true,
    'Setting Up Your Quiz',
    'Building smart questions for your selected level and topic.'
  );
  setStartButtonLoading(true, 'Generating...');

  if (!hasValidTaxonomySelection()) {
    setAiStatus('Please choose category and subcategory in Topic Setup.', 'warn');
    setStartButtonLoading(false, 'Start Challenge');
    setLoadingScreen(false);
    goToLobbyStep(2);
    return;
  }

  gameState.topic = gameState.taxonomySelection?.subcategoryTitle || DEFAULT_TOPIC;
  gameState.category = gameState.taxonomySelection?.categoryId || gameState.category || 'general';
  void ensureSfxContext();
  void playSound('gameStart');

  setAiStatus(`Creating your ${gameState.questionCount}-question challenge...`, 'loading');
  const questions = await fetchQuestionsFromBackend({
    count: gameState.questionCount,
    difficulty: gameState.difficulty,
    category: gameState.category,
    topic: gameState.topic,
    questionType: gameState.questionType,
    poolKey: gameState.taxonomySelection?.poolKey || '',
  });

  if (!questions.length) {
    setAiStatus('Could not create challenge right now. Please try again.', 'error');
    setStartButtonLoading(false, 'Start Challenge');
    setLoadingScreen(false);
    return;
  }

  if (gameState.lastQuestionSource === 'offline') {
    setAiStatus('Offline practice mode: using your saved question pack.', 'warn');
  } else {
    setAiStatus('Fresh challenge ready. Good luck!', 'success');
  }

  gameState.questions = questions;
  gameState.currentQuestion = 0;
  gameState.score = 0;
  gameState.correctAnswers = 0;
  gameState.streak = 0;
  gameState.bestStreak = 0;
  gameState.timePerQuestion = [];
  gameState.skipTokens = 2;
  gameState.isPaused = false;
  clearInterval(gameState.timerInterval);
  gameState.maxPossibleScore = gameState.questions.reduce((sum, q) => sum + (q.points || 10), 0);
  pushQuestionHistory(gameState.questions);
  
  // Set timer based on mode
  if (gameState.gameMode === 'timed') gameState.timeRemaining = 60;
  if (gameState.gameMode === 'survival') gameState.timeRemaining = 25;
  
  // Switch screens
  switchScreen('game');
  loadQuestion();
  setStartButtonLoading(false, 'Start Challenge');
  setLoadingScreen(false);
}

// ============ QUESTION LOADING ============
function loadQuestion() {
  if (gameState.currentQuestion >= gameState.questions.length) {
    endGame();
    return;
  }

  const question = gameState.questions[gameState.currentQuestion];
  gameState.isAnswering = false;
  gameState.isPaused = false;
  gameState.startTime = Date.now();

  if (gameState.currentQuestion > 0) {
    animateQuestionExit();
    setTimeout(() => {
      renderQuestionContent(question);
      animateQuestionEntry();
    }, 120);
  } else {
    renderQuestionContent(question);
    animateQuestionEntry();
  }

  // Timer behavior per mode
  if (gameState.gameMode === 'timed' || gameState.gameMode === 'survival') {
    startTimer();
  } else {
    clearInterval(gameState.timerInterval);
    elements.hudTimer.classList.remove('warning');
    elements.hudTimer.textContent = 'FREE';
  }

  updateSessionExperience();
}

// ============ OPTION SELECTION ============
async function handleOptionSelect(selectedIndex) {
  if (gameState.isAnswering || gameState.isPaused) return;
  
  gameState.isAnswering = true;
  const question = gameState.questions[gameState.currentQuestion];
  const isCorrect = selectedIndex === question.correctIndex;
  // Record selected index for later persistence
  try { question.selectedIndex = selectedIndex; } catch (e) { /* ignore */ }
  
  // Record time
  const timeTaken = (Date.now() - gameState.startTime) / 1000;
  gameState.timePerQuestion.push(timeTaken);
  
  // Update buttons
  const optionBtns = elements.optionsZone.querySelectorAll('.option-btn');
  optionBtns.forEach(btn => btn.disabled = true);
  clearInterval(gameState.timerInterval);
  
  // Show correct answer
  optionBtns[question.correctIndex].classList.add('correct');
  playSound('correct');
  const feedbackSpeechPromise = Promise.resolve(false);
  
  if (isCorrect) {
    // Correct Answer
    optionBtns[selectedIndex].classList.add('correct');
    gameState.score += question.points || 10;
    gameState.correctAnswers++;
    gameState.streak++;
    if (gameState.streak > gameState.bestStreak) {
      gameState.bestStreak = gameState.streak;
    }
    
    playSound('success');
    triggerHaptic('success');
    triggerCorrectFeedback();
    showAnswerFlash(`Perfect hit. +${question.points || 10} points.`, 'success');
    updateSessionExperience({
      label: gameState.streak >= 5 ? 'Unstoppable' : gameState.streak >= 3 ? 'Combo building' : 'Clean hit',
      callout: gameState.streak >= 3 ? `Streak ${gameState.streak}. The room is yours now.` : 'Quick answer. Keep the tempo high.',
      fill: Math.min(100, 22 + gameState.streak * 14 + ((gameState.currentQuestion + 1) / gameState.questionCount) * 36),
    });
  } else {
    // Wrong Answer
    if (selectedIndex >= 0 && optionBtns[selectedIndex]) {
      optionBtns[selectedIndex].classList.add('wrong');
    }
    gameState.streak = 0;
    
    playSound('error');
    triggerHaptic('error');
    triggerWrongFeedback();
    showAnswerFlash(selectedIndex < 0 ? 'Time burned out. Reset and go again.' : 'Wrong read. Reset the flow and recover.', 'error');
    updateSessionExperience({
      label: selectedIndex < 0 ? 'Clock punished' : 'Combo broken',
      callout: gameState.gameMode === 'survival' ? 'One miss can end the run. Slow the panic.' : 'Reset the read. The next pick sets the tone.',
      fill: Math.max(10, ((gameState.currentQuestion + 1) / gameState.questionCount) * 28),
    });
  }
  
  // Update HUD
  updateHUD();

  // Show NEXT button after answer
  if (elements.gameNextBtn) elements.gameNextBtn.style.display = '';

  // Survival mode ends on first wrong answer
  if (gameState.gameMode === 'survival' && !isCorrect) {
    await Promise.all([waitMs(900), feedbackSpeechPromise]);
    if (elements.gameNextBtn) elements.gameNextBtn.style.display = 'none';
    endGame();
    return;
  }

  // Next question (auto-advance after delay, or user clicks NEXT)
  await Promise.all([waitMs(900), feedbackSpeechPromise]);
  if (elements.gameNextBtn) elements.gameNextBtn.style.display = 'none';
  gameState.currentQuestion++;
  loadQuestion();
}

// ============ HUD UPDATES ============
function updateProgress() {
  const progress = ((gameState.currentQuestion) / gameState.questionCount) * 100;
  elements.progressFill.style.width = progress + '%';
  elements.progressText.textContent = `${gameState.currentQuestion + 1}/${gameState.questionCount}`;
}

function updateHUD() {
  elements.hudScore.textContent = gameState.score;
  
  if (gameState.streak > 0) {
    elements.hudStreak.style.display = 'flex';
    elements.streakValue.textContent = gameState.streak;
    const tier = gameState.streak >= 5 ? 3 : gameState.streak >= 3 ? 2 : 1;
    elements.hudStreak.classList.remove('streak-tier-1', 'streak-tier-2', 'streak-tier-3');
    elements.hudStreak.classList.add(`streak-tier-${tier}`);
  } else {
    elements.hudStreak.style.display = 'none';
    elements.hudStreak.classList.remove('streak-tier-1', 'streak-tier-2', 'streak-tier-3');
  }

  updateQuestionActionButtons();
  updateSessionExperience();
}

function updateQuestionActionButtons() {
  if (elements.pauseGameBtn) {
    elements.pauseGameBtn.textContent = gameState.isPaused ? 'Resume' : 'Pause';
    elements.pauseGameBtn.disabled = gameState.currentScreen !== 'game';
  }

  if (elements.skipQuestionBtn) {
    elements.skipQuestionBtn.disabled = gameState.currentScreen !== 'game' || gameState.isPaused || gameState.skipTokens <= 0;
    elements.skipQuestionBtn.textContent = gameState.skipTokens > 0 ? `Skip (${gameState.skipTokens})` : 'Skip';
  }

  if (elements.exitGameBtn) {
    elements.exitGameBtn.disabled = gameState.currentScreen !== 'game';
  }
}

// ============ TIMER ============
function startTimer(reset = true) {
  if (reset || !Number.isFinite(gameState.timeRemaining) || gameState.timeRemaining <= 0) {
    gameState.timeRemaining = gameState.gameMode === 'survival' ? 25 : 60;
  }
  elements.hudTimer.classList.remove('warning');
  updateTimerDisplay();
  
  clearInterval(gameState.timerInterval);
  gameState.timerInterval = setInterval(() => {
    if (gameState.isPaused) return;
    gameState.timeRemaining--;
    updateTimerDisplay();
    
    if (gameState.timeRemaining === 10) {
      elements.hudTimer.classList.add('warning');
      playSound('warning');
      showAnswerFlash('Ten seconds. Trust the instinct, not the panic.', 'warning');
      updateSessionExperience({
        label: 'Final seconds',
        callout: 'Commit now. The timer is squeezing the run.',
      });
    }
    
    if (gameState.timeRemaining === 0) {
      clearInterval(gameState.timerInterval);
      handleOptionSelect(-1); // Auto-fail
    }
  }, 1000);
}

function updateTimerDisplay() {
  elements.hudTimer.textContent = gameState.timeRemaining;
}

function pauseGame() {
  if (gameState.currentScreen !== 'game' || gameState.isAnswering || gameState.isPaused) return;
  gameState.isPaused = true;
  clearInterval(gameState.timerInterval);
  elements.hudTimer.classList.remove('warning');
  updateQuestionActionButtons();
  showAnswerFlash('Run paused. Re-enter when you are ready.', 'neutral');
  updateSessionExperience({
    label: 'Run paused',
    callout: 'Hold the state. Come back sharp.',
  });
  playSound('select');
}

function resumeGame() {
  if (gameState.currentScreen !== 'game' || !gameState.isPaused) return;
  gameState.isPaused = false;
  if (gameState.gameMode === 'timed' || gameState.gameMode === 'survival') {
    startTimer(false);
  }
  updateQuestionActionButtons();
  showAnswerFlash('Back in. Find the right answer fast.', 'neutral');
  updateSessionExperience({
    label: 'Back in flow',
    callout: 'The next answer sets the next wave.',
  });
  playSound('select');
}

function togglePauseGame() {
  if (gameState.isPaused) {
    resumeGame();
  } else {
    pauseGame();
  }
}

async function skipCurrentQuestion() {
  if (gameState.currentScreen !== 'game' || gameState.isAnswering || gameState.isPaused || gameState.skipTokens <= 0) return;

  gameState.skipTokens -= 1;
  gameState.isAnswering = true;
  clearInterval(gameState.timerInterval);

  const optionBtns = elements.optionsZone.querySelectorAll('.option-btn');
  optionBtns.forEach((btn) => {
    btn.disabled = true;
    btn.classList.add('locked');
  });

  gameState.timePerQuestion.push((Date.now() - gameState.startTime) / 1000);
  gameState.streak = 0;
  updateHUD();
  showAnswerFlash(`Skip burned. ${gameState.skipTokens} token${gameState.skipTokens === 1 ? '' : 's'} left.`, 'warning');
  updateSessionExperience({
    label: 'Skip used',
    callout: 'You bought space. Make the next read count.',
    fill: Math.max(12, ((gameState.currentQuestion + 1) / gameState.questionCount) * 24),
  });
  playSound('select');
  await waitMs(300);
  gameState.currentQuestion += 1;
  loadQuestion();
}

function exitGameToLobby() {
  const shouldExit = window.confirm('Exit this game and return to the lobby? Your current run will be lost.');
  if (!shouldExit) return;

  clearInterval(gameState.timerInterval);
  gameState.isAnswering = false;
  gameState.isPaused = false;
  stopAllVoicePlayback();
  switchScreen('lobby');
  updateQuestionActionButtons();
  playSound('select');
}

// ============ SCREEN TRANSITIONS ============
function switchScreen(screenName) {
  if (screenName !== 'game') {
    stopBackgroundMusic();
    stopAllVoicePlayback();
  } else {
    startBackgroundMusic();
  }

  // Hide all screens
  elements.lobbyScreen.classList.add('hidden');
  elements.gameScreen.classList.add('hidden');
  elements.resultsScreen.classList.add('hidden');
  elements.lobbyScreen.classList.remove('screen-enter');
  elements.gameScreen.classList.remove('screen-enter');
  elements.resultsScreen.classList.remove('screen-enter');
  elements.lobbyScreen.classList.remove('screen-choreo-in');
  elements.gameScreen.classList.remove('screen-choreo-in');
  elements.resultsScreen.classList.remove('screen-choreo-in');
  elements.resultsScreen.classList.remove('results-victory-intro');
  elements.resultsScreen.querySelectorAll('.level-up-badge').forEach((badge) => badge.remove());
  document.body.classList.remove('screen-hit');
  
  // Show target screen
  switch (screenName) {
    case 'lobby':
      elements.lobbyScreen.classList.remove('hidden');
      elements.lobbyScreen.classList.add('screen-enter');
      goToLobbyStep(0, true);
      break;
    case 'game':
      elements.gameScreen.classList.remove('hidden');
      elements.gameScreen.classList.add('screen-enter');
      break;
    case 'results':
      elements.resultsScreen.classList.remove('hidden');
      elements.resultsScreen.classList.add('screen-enter');
      break;
  }

  const target = screenName === 'lobby'
    ? elements.lobbyScreen
    : screenName === 'game'
      ? elements.gameScreen
      : elements.resultsScreen;

  if (target) {
    requestAnimationFrame(() => {
      target.classList.add('screen-choreo-in');
      setTimeout(() => {
        target.classList.remove('screen-choreo-in');
      }, 420);
    });
  }
  
  gameState.currentScreen = screenName;
  document.body.setAttribute('data-screen', screenName);
}

// ============ FEEDBACK ANIMATIONS ============
function triggerCorrectFeedback() {
  const btn = elements.optionsZone.querySelector('.option-btn.correct');
  if (!btn) return;
  
  // Scale animation
  btn.style.animation = 'none';
  setTimeout(() => {
    btn.style.animation = 'scoreCounter 0.4s cubic-bezier(0.4, 0, 0.2, 1)';
  }, 10);
  
  burstParticles(btn, 'success');
}

function triggerWrongFeedback() {
  const btn = elements.optionsZone.querySelector('.option-btn.wrong');
  if (!btn) return;
  btn.style.animation = 'wrongShake 0.4s cubic-bezier(0.4, 0, 0.2, 1)';
  burstParticles(btn, 'error');
  triggerScreenHitFx();
}

function triggerScreenHitFx() {
  document.body.classList.remove('screen-hit');
  void document.body.offsetWidth;
  document.body.classList.add('screen-hit');

  if (hitFxTimer) {
    clearTimeout(hitFxTimer);
  }
  hitFxTimer = setTimeout(() => {
    document.body.classList.remove('screen-hit');
    hitFxTimer = null;
  }, HIT_FX_MS);
}

function burstParticles(element, type = 'success') {
  const rect = element.getBoundingClientRect();
  const particleCount = type === 'error' ? 11 : 13;
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  
  for (let i = 0; i < particleCount; i++) {
    const particle = document.createElement('div');
    particle.className = `particle particle-dot particle-dot--${type}`;
    particle.style.left = centerX + 'px';
    particle.style.top = centerY + 'px';
    
    const angle = (i / particleCount) * Math.PI * 2 + (Math.random() * 0.42);
    const velocity = (type === 'error' ? 86 : 104) + Math.random() * 116;
    const driftY = (Math.random() - 0.5) * 14;
    const tx = Math.cos(angle) * velocity;
    const ty = Math.sin(angle) * velocity + driftY;
    const size = (type === 'error' ? 5 : 6) + Math.random() * 5;
    
    particle.style.setProperty('--tx', tx + 'px');
    particle.style.setProperty('--ty', ty + 'px');
    particle.style.setProperty('--particle-size', `${size}px`);
    particle.style.animation = `particleBurst ${type === 'error' ? '0.72s' : '0.86s'} ease-out forwards`;
    
    document.body.appendChild(particle);
    setTimeout(() => particle.remove(), 900);
  }
}

function runResultsVictoryEntrance(perfPercent) {
  if (!elements.resultsScreen) return;

  const grade = perfPercent === 100
    ? 'perfect'
    : perfPercent >= 80
      ? 'great'
      : perfPercent >= 60
        ? 'good'
        : 'normal';

  elements.resultsScreen.setAttribute('data-result-grade', grade);
  elements.resultsScreen.classList.remove('results-victory-intro');
  void elements.resultsScreen.offsetWidth;

  const statCards = elements.resultsScreen.querySelectorAll('.stat-card');
  statCards.forEach((card, index) => {
    card.style.setProperty('--result-delay', `${120 + index * 70}ms`);
  });

  const ctaButtons = elements.resultsScreen.querySelectorAll('.results-cta .btn-secondary, .results-cta .btn-primary');
  ctaButtons.forEach((btn, index) => {
    btn.style.setProperty('--result-delay', `${420 + index * 90}ms`);
  });

  elements.resultsScreen.classList.add('results-victory-intro');

  if (resultsIntroTimer) {
    clearTimeout(resultsIntroTimer);
  }
  resultsIntroTimer = setTimeout(() => {
    elements.resultsScreen.classList.remove('results-victory-intro');
    resultsIntroTimer = null;
  }, RESULTS_INTRO_MS);
}

// ============ GAME END ============
function endGame() {
  clearInterval(gameState.timerInterval);
  showResults();
}

function showResults() {
  // Calculate stats
  const accuracy = Math.round((gameState.correctAnswers / gameState.questionCount) * 100);
  const avgTime = gameState.timePerQuestion.length > 0 
    ? (gameState.timePerQuestion.reduce((a, b) => a + b, 0) / gameState.timePerQuestion.length).toFixed(1)
    : 0;
  
  // Determine badge and messages
  const perfPercent = accuracy;
  let badgeIcon = 'military_tech';
  let title = 'Good Game!';
  let subtitle = 'Keep practicing!';
  
  if (perfPercent === 100) {
    badgeIcon = 'stars';
    title = 'Perfect Score!';
    subtitle = 'You\'re unstoppable!';
    playSound('victory');
  } else if (perfPercent >= 80) {
    badgeIcon = 'workspace_premium';
    title = 'Stellar Performance!';
    subtitle = 'Outstanding focus and consistency.';
    playSound('victory');
  } else if (perfPercent >= 60) {
    badgeIcon = 'thumb_up';
    title = 'Nice Work!';
    subtitle = 'Strong run. Keep stacking wins.';
    playSound('success');
  } else {
    badgeIcon = 'trending_up';
    title = 'Good Effort!';
    subtitle = 'Stay sharp. Your next run will be better.';
  }
  
  // Update results screen
  elements.resultsBadgeIcon.textContent = badgeIcon;
  elements.resultsTitle.textContent = title;
  elements.resultsSubtitle.textContent = subtitle;
  const incorrectAnswers = gameState.questionCount - gameState.correctAnswers;
  const totalSeconds = Math.round(gameState.timePerQuestion.reduce((a, b) => a + b, 0));
  const timeDisplay = totalSeconds >= 60
    ? `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
    : totalSeconds + 's';

  elements.scoreValue.textContent = gameState.score;
  elements.scoreMax.textContent = `Final Score`;
  elements.correctCount.textContent = gameState.correctAnswers;
  if (elements.incorrectCount) elements.incorrectCount.textContent = incorrectAnswers;
  elements.accuracyPercent.textContent = accuracy + '%';
  elements.bestStreakResult.textContent = gameState.bestStreak;
  elements.timeResult.textContent = timeDisplay;
  
  // XP & Level
  const xpGained = gameState.correctAnswers * 15;
  animateXpAndLevel(xpGained);
  
  // Switch to results
  switchScreen('results');
  runResultsVictoryEntrance(perfPercent);
  // Persist results for logged-in users (best-effort)
  try { persistQuizResults(); } catch (e) { /* ignore */ }
}

function readAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function saveAuthToken(token) {
  try { localStorage.setItem(AUTH_TOKEN_KEY, token); } catch {}
}

function clearAuthToken() {
  try { localStorage.removeItem(AUTH_TOKEN_KEY); } catch {}
}

function getAuthHeaders() {
  const token = readAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function setAuthMessage(message, type = 'info') {
  if (!elements.authMessage) return;
  elements.authMessage.textContent = message || '';
  elements.authMessage.classList.toggle('error', type === 'error');
  elements.authMessage.classList.toggle('success', type === 'success');
}

function extractApiError(data, fallback) {
  const detail = data?.detail || data?.message;
  if (Array.isArray(detail)) {
    return detail.map((item) => item?.msg || item?.message || String(item)).join(' ');
  }
  if (typeof detail === 'string') return detail;
  return fallback;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(extractApiError(data, `HTTP ${response.status}`));
  }
  return data;
}

function setAuthMode(mode) {
  gameState.authMode = mode === 'register' ? 'register' : 'login';
  elements.authModeBtns?.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.authMode === gameState.authMode);
  });
  if (elements.authTitle) {
    elements.authTitle.textContent = gameState.authMode === 'register' ? 'Create account' : 'Sign in';
  }
  if (elements.authSubmitBtn) {
    elements.authSubmitBtn.textContent = gameState.authMode === 'register' ? 'Create account' : 'Sign in';
  }
  if (elements.authPassword) {
    elements.authPassword.setAttribute(
      'autocomplete',
      gameState.authMode === 'register' ? 'new-password' : 'current-password'
    );
  }
}

function updateAuthUi() {
  const signedIn = Boolean(gameState.authUser);
  const stats = gameState.authStats || gameState.authUser?.stats || {};

  elements.authToggle?.classList.toggle('active', signedIn);
  if (elements.authToggleIcon) {
    elements.authToggleIcon.textContent = signedIn ? 'verified_user' : 'account_circle';
  }
  elements.authForm?.classList.toggle('hidden', signedIn);
  elements.authUser?.classList.toggle('hidden', !signedIn);

  if (elements.authUserEmail) {
    elements.authUserEmail.textContent = gameState.authUser?.email || '';
  }
  if (elements.authStatCorrect) {
    elements.authStatCorrect.textContent = String(stats.total_correct || 0);
  }
  if (elements.authStatIncorrect) {
    elements.authStatIncorrect.textContent = String(stats.total_incorrect || 0);
  }
  if (elements.authStatGames) {
    elements.authStatGames.textContent = String(stats.total_games || 0);
  }

  if (signedIn && elements.authTitle) {
    elements.authTitle.textContent = 'Your stats';
  } else {
    setAuthMode(gameState.authMode);
  }
}

async function refreshMyStats() {
  if (!readAuthToken()) return null;
  const stats = await fetchJson('/api/stats/me', {
    headers: getAuthHeaders(),
  });
  gameState.authStats = stats;
  if (gameState.authUser) {
    gameState.authUser.stats = stats;
  }
  updateAuthUi();
  return stats;
}

async function loadAuthSession() {
  if (!readAuthToken()) {
    updateAuthUi();
    return;
  }
  try {
    const user = await fetchJson('/auth/me', {
      headers: getAuthHeaders(),
    });
    gameState.authUser = user;
    gameState.authStats = user.stats || null;
    updateAuthUi();
    await refreshMyStats();
  } catch {
    clearAuthToken();
    gameState.authUser = null;
    gameState.authStats = null;
    updateAuthUi();
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (!elements.authEmail || !elements.authPassword || !elements.authSubmitBtn) return;

  const email = elements.authEmail.value.trim();
  const password = elements.authPassword.value;
  if (!email || !password) {
    setAuthMessage('Enter email and password.', 'error');
    return;
  }

  elements.authSubmitBtn.disabled = true;
  setAuthMessage(gameState.authMode === 'register' ? 'Creating account...' : 'Signing in...');
  try {
    const endpoint = gameState.authMode === 'register' ? '/auth/register' : '/auth/login';
    const data = await fetchJson(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    saveAuthToken(data.access_token);
    gameState.authUser = data.user;
    gameState.authStats = data.user?.stats || null;
    elements.authPassword.value = '';
    updateAuthUi();
    setAuthMessage('Account ready.', 'success');
    await refreshMyStats();
  } catch (error) {
    setAuthMessage(error.message || 'Authentication failed.', 'error');
  } finally {
    elements.authSubmitBtn.disabled = false;
  }
}

function logoutAuthUser() {
  clearAuthToken();
  gameState.authUser = null;
  gameState.authStats = null;
  updateAuthUi();
  setAuthMessage('Signed out.');
}

function initAuthPanel() {
  elements.authToggle?.addEventListener('click', () => {
    elements.authPanel?.classList.toggle('hidden');
    setAuthMessage('');
    playSound('select');
  });
  elements.authCloseBtn?.addEventListener('click', () => {
    elements.authPanel?.classList.add('hidden');
    playSound('select');
  });
  elements.authModeBtns?.forEach((btn) => {
    btn.addEventListener('click', () => {
      setAuthMode(btn.dataset.authMode);
      setAuthMessage('');
      playSound('select');
    });
  });
  elements.authForm?.addEventListener('submit', handleAuthSubmit);
  elements.authLogoutBtn?.addEventListener('click', logoutAuthUser);
  setAuthMode('login');
  updateAuthUi();
}

async function persistQuizResults() {
  const token = readAuthToken();
  if (!token) return; // guest mode — skip

  const answers = gameState.questions.map((q, i) => ({
    questionIndex: i,
    selectedIndex: (q && typeof q.selectedIndex !== 'undefined') ? q.selectedIndex : -1,
  }));

  try {
    const response = await fetch('/submit-answers', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, getAuthHeaders()),
      body: JSON.stringify({ questions: gameState.questions, answers }),
    });
    if (response.status === 401) {
      logoutAuthUser();
      return;
    }
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const data = await response.json();
        message = extractApiError(data, message);
      } catch {
        // no-op
      }
      throw new Error(message);
    }
    await refreshMyStats();
  } catch (e) {
    console.warn('Failed to persist quiz results', e);
    setAuthMessage('Could not save this result.', 'error');
  }
}

function animateXpAndLevel(xpGained) {
  const baseLevel = 5;
  const baseProgress = 48;
  const total = baseProgress + xpGained;
  const levelUps = Math.floor(total / 100);
  const finalLevel = baseLevel + levelUps;
  const finalProgress = total % 100;

  const duration = 1200;
  const start = performance.now();

  if (elements.levelName) {
    elements.levelName.textContent = `Level ${finalLevel}`;
  }
  elements.resultsScreen.querySelectorAll('.level-up-badge').forEach((badge) => badge.remove());

  function frame(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const currentProgress = finalProgress * eased;
    const currentXp = Math.round(xpGained * eased);

    elements.levelFill.style.width = `${currentProgress}%`;
    elements.xpGained.textContent = `+${currentXp} XP`;

    if (t < 1) {
      requestAnimationFrame(frame);
      return;
    }

    elements.levelFill.style.width = `${finalProgress}%`;
    elements.xpGained.textContent = `+${xpGained} XP`;
    if (levelUps > 0) {
      elements.levelFill.classList.remove('level-up-pop');
      void elements.levelFill.offsetWidth;
      elements.levelFill.classList.add('level-up-pop');
      showLevelUpBadge(finalLevel, levelUps);
    }
  }

  requestAnimationFrame(frame);
}

function showLevelUpBadge(finalLevel, levelUps) {
  if (!elements.resultsScreen) return;

  playSound('levelUp');

  const badge = document.createElement('div');
  badge.className = 'level-up-badge';
  badge.innerHTML = `<span class="level-up-badge-title">Level Up!</span><span class="level-up-badge-sub">Level ${finalLevel}</span>`;
  if (levelUps > 1) {
    badge.setAttribute('data-multi-level', 'true');
    badge.querySelector('.level-up-badge-sub').textContent = `+${levelUps} Levels · Now ${finalLevel}`;
  }

  elements.resultsScreen.appendChild(badge);

  setTimeout(() => {
    badge.classList.add('hide');
  }, 1700);

  setTimeout(() => {
    badge.remove();
  }, 2150);
}

async function fetchQuestionsFromBackend({ count, difficulty, category, topic, questionType, poolKey }) {
  const packKey = buildPackKey({ count, difficulty, category, topic, questionType, poolKey });
  const recentQuestions = getQuestionTextHistory().slice(0, 24);
  const fallbackCategory = topic || category;

  try {
    gameState.lastBackendError = '';
    const res = await fetch('/api/quiz', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        count,
        difficulty,
        category,
        topic,
        questionType,
        poolKey,
        recentQuestions,
        requestNonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      }),
    });

    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        if (err?.message) {
          message = err.message;
        }
      } catch {
        // no-op
      }
      gameState.lastBackendError = message;
      const cached = normalizeQuestionPack(getCachedQuestionPack(packKey), difficulty, fallbackCategory);
      if (cached.length) {
        gameState.lastQuestionSource = 'offline';
        return makeQuestionsFresh(cached, count);
      }
      gameState.lastQuestionSource = 'offline';
      return generateQuestions(count, difficulty, category, topic);
    }

    const data = await res.json();
    if (!Array.isArray(data?.questions)) {
      return [];
    }

    const uniqueByFingerprint = new Set();
    const cleaned = data.questions
      .map((q) => {
        if (!q || typeof q !== 'object') return null;
        if (typeof q.question !== 'string') return null;
        if (!Array.isArray(q.options) || q.options.length !== 4) return null;
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) return null;
        return {
          question: q.question.trim(),
          options: q.options.map((o) => String(o).trim()),
          correctIndex: q.correctIndex,
          category: q.category ? String(q.category).trim() : (topic || category),
          points: Number(q.points) || (difficulty === 'hard' ? 15 : difficulty === 'medium' ? 12 : 10),
        };
      })
      .filter(Boolean)
      .filter((q) => q.question && q.options.every(Boolean))
      .filter((q) => {
        const key = questionFingerprint(q);
        if (uniqueByFingerprint.has(key)) return false;
        uniqueByFingerprint.add(key);
        return true;
      });

    if (!cleaned.length) {
      const cached = normalizeQuestionPack(getCachedQuestionPack(packKey), difficulty, fallbackCategory);
      if (cached.length) {
        gameState.lastQuestionSource = 'offline';
        return makeQuestionsFresh(cached, count);
      }
      gameState.lastQuestionSource = 'offline';
      return generateQuestions(count, difficulty, category, topic);
    }

    const result = [];
    while (result.length < count) {
      result.push(...cleaned);
    }

    const freshResult = makeQuestionsFresh(shuffleArray(result), count);
    cacheQuestionPack(packKey, freshResult);
    gameState.lastQuestionSource = 'online';
    return freshResult;
  } catch (err) {
    gameState.lastBackendError = err?.message || 'Network error. Start backend with npm start.';
    const cached = normalizeQuestionPack(getCachedQuestionPack(packKey), difficulty, fallbackCategory);
    if (cached.length) {
      gameState.lastQuestionSource = 'offline';
      return makeQuestionsFresh(cached, count);
    }
    gameState.lastQuestionSource = 'offline';
    return generateQuestions(count, difficulty, category, topic);
  }
}

function injectIcon(name) {
  const icons = {
    bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>',
    sentiment_satisfied: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 10h.01M15 10h.01"/></svg>',
    tune: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h8M4 12h16M4 18h10"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="18" r="2"/></svg>',
    emergency: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 16H3L12 3z"/><path d="M12 9v4M12 16h.01"/></svg>',
    person: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3"/><path d="M5 20c1.5-3 4-5 7-5s5.5 2 7 5"/></svg>',
    timer: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 13l3-2M9 3h6"/></svg>',
    local_fire_department: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s4 3 4 7a4 4 0 1 1-8 0c0-2 1-4 4-7z"/><path d="M10 14a2 2 0 1 0 4 0c0-1-1-2-2-3-1 1-2 2-2 3z"/></svg>',
    auto_awesome: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.6 3.4L17 8l-3.4 1.6L12 13l-1.6-3.4L7 8l3.4-1.6L12 3z"/><path d="M19 14l.8 1.7L22 16.5l-2.2.8L19 19l-.8-1.7L16 16.5l2.2-.8L19 14z"/></svg>',
    science: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 17l-5-9V3"/><path d="M8 14h8"/></svg>',
    history_edu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16H6z"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>',
    sports_esports: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="18" height="8" rx="3"/><path d="M8 13h2M9 12v2M15 12h.01M17 14h.01"/></svg>',
    mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="4" width="6" height="10" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3M9 20h6"/></svg>',
    workspace_premium: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.8 5.7L21 9.6l-4.5 4.4 1 6.2L12 17.6l-5.5 2.6 1-6.2L3 9.6l6.2-.9L12 3z"/></svg>',
    done_all: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12l3 3 5-5"/><path d="M10 12l3 3 8-8"/></svg>',
    query_stats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5M10 19v-8M16 19v-4M22 19v-10"/></svg>',
    hourglass_bottom: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12M6 21h12M8 3v4l4 4-4 4v6M16 3v4l-4 4 4 4v6"/></svg>',
    volume_up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z"/><path d="M16 9a5 5 0 0 1 0 6"/></svg>',
    volume_off: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h4l5-4v12l-5-4H4z"/><path d="M16 9l4 6M20 9l-4 6"/></svg>',
    dark_mode: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 1 0 9.8 9.8z"/></svg>',
    light_mode: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>',
    military_tech: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3-8 3-8-3 8-3z"/><path d="M6 9v4a6 6 0 0 0 12 0V9"/></svg>',
    stars: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 4.5L19 8.2l-3.5 3.4.8 4.8L12 14l-4.3 2.4.8-4.8L5 8.2l4.8-.7L12 3z"/></svg>',
    thumb_up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 10V5l-4 5v9h8a2 2 0 0 0 2-2l1-5a2 2 0 0 0-2-2h-5z"/><path d="M4 10h4v9H4z"/></svg>',
    trending_up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16l6-6 4 4 6-6"/><path d="M14 8h6v6"/></svg>',
  };

  return icons[name] || '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';
}

function hydrateIcons() {
  document.querySelectorAll('.material-symbols-rounded').forEach((el) => {
    const key = (el.textContent || '').trim();
    if (!key) return;
    el.innerHTML = injectIcon(key);
    el.dataset.iconName = key;
  });
}

function speakQuestion(question) {
  if (!('speechSynthesis' in window)) {
    return;
  }
  const text = `${question.question}. Option A: ${question.options[0]}. Option B: ${question.options[1]}. Option C: ${question.options[2]}. Option D: ${question.options[3]}.`;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.0;
  utterance.pitch = 1.0;
  window.speechSynthesis.speak(utterance);
}

function pickPreferredVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices?.length) return null;

  // Prefer Indian English first, then any Indian locale, then English.
  const exactIndianEnglish = voices.find((v) => /en-in/i.test(v.lang));
  if (exactIndianEnglish) return exactIndianEnglish;

  const indianByLang = voices.find((v) => /-in/i.test(v.lang));
  if (indianByLang) return indianByLang;

  const indianByName = voices.find((v) => /india|indian/i.test(v.name));
  if (indianByName) return indianByName;

  const englishFallback = voices.find((v) => /^en/i.test(v.lang));
  return englishFallback || voices[0];
}

function getFeedbackLine(isCorrect) {
  const positive = [
    'Excellent. That is the right answer.',
    'Brilliant choice. You nailed it.',
    'Great job. Keep this momentum going.',
    'Perfect. You are playing really well.',
  ];

  const negative = [
    'Not this time. Stay focused for the next one.',
    'Close call. You can bounce back right now.',
    'That was incorrect. Trust your first instinct next time.',
    'No worries. Next question is your comeback moment.',
  ];

  const bank = isCorrect ? positive : negative;
  return bank[Math.floor(Math.random() * bank.length)];
}

function speakAnswerFeedback(isCorrect) {
  if (!gameState.feedbackVoiceEnabled || !('speechSynthesis' in window)) {
    return Promise.resolve(false);
  }

  const line = getFeedbackLine(isCorrect);
  const utterance = new SpeechSynthesisUtterance(line);
  const preferred = gameState.preferredVoice || pickPreferredVoice();
  if (preferred) {
    gameState.preferredVoice = preferred;
    utterance.voice = preferred;
    utterance.lang = preferred.lang || 'en-IN';
  } else {
    utterance.lang = 'en-IN';
  }

  // Slightly expressive tuning for a more engaging, friendly tone.
  utterance.rate = isCorrect ? 0.97 : 0.95;
  utterance.pitch = isCorrect ? 1.08 : 0.92;
  utterance.volume = 1;

  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve(true);
    };

    utterance.onend = done;
    utterance.onerror = done;

    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch {
      done();
      return;
    }

    // Fallback in case browser never fires events.
    setTimeout(done, 7000);
  });
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startVoiceRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || gameState.isListening || gameState.isAnswering) {
    return;
  }

  const recognition = new SR();
  gameState.recognition = recognition;
  recognition.lang = 'en-US';
  recognition.continuous = false;
  recognition.interimResults = false;
  gameState.isListening = true;
  elements.voiceActionBtn?.classList.add('active');

  recognition.onresult = (event) => {
    const transcript = String(event.results?.[0]?.[0]?.transcript || '').toLowerCase();
    const picked = parseVoiceAnswer(transcript);
    if (picked !== null) {
      handleOptionSelect(picked);
    }
  };

  recognition.onend = () => {
    gameState.isListening = false;
    elements.voiceActionBtn?.classList.remove('active');
  };

  recognition.onerror = () => {
    gameState.isListening = false;
    elements.voiceActionBtn?.classList.remove('active');
  };

  recognition.start();
}

function stopVoiceRecognition() {
  if (gameState.recognition) {
    try {
      gameState.recognition.stop();
    } catch {
      // no-op
    }
  }
  gameState.isListening = false;
  elements.voiceActionBtn?.classList.remove('active');
}

function stopAllVoicePlayback() {
  stopBackgroundMusic();
  stopVoiceRecognition();
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function parseVoiceAnswer(transcript) {
  const t = transcript.trim();
  if (!t) return null;

  if (/\b(a|hey|eight|1|one)\b/.test(t)) return 0;
  if (/\b(b|bee|be|2|two)\b/.test(t)) return 1;
  if (/\b(c|see|sea|3|three)\b/.test(t)) return 2;
  if (/\b(d|dee|the|4|four)\b/.test(t)) return 3;

  const q = gameState.questions[gameState.currentQuestion];
  if (!q) return null;
  return q.options.findIndex((opt) => t.includes(String(opt).toLowerCase()));
}

function setAiStatus(text, type = 'info') {
  if (elements.aiStatus) {
    let icon = 'info';
    if (type === 'success') icon = 'check_circle';
    else if (type === 'error') icon = 'error';
    else if (type === 'warn') icon = 'warning';
    else if (type === 'loading') icon = 'hourglass_empty';

    elements.aiStatus.innerHTML = `<span class="material-symbols-rounded">${icon}</span> <span>${text}</span>`;
    elements.aiStatus.className = `ai-status ai-status-${type}`;
  }
}

function setStartButtonLoading(isLoading, label) {
  if (!elements.startButton) return;
  elements.startButton.disabled = isLoading;
  elements.startButton.textContent = label;
}

function setLoadingScreen(show, title, subtitle) {
  if (!elements.loadingScreen) return;

  if (show) {
    if (elements.loadingTitle && title) {
      elements.loadingTitle.textContent = title;
    }
    if (elements.loadingSubtitle && subtitle) {
      elements.loadingSubtitle.textContent = subtitle;
    }
  }

  elements.loadingScreen.setAttribute('aria-busy', show ? 'true' : 'false');
  elements.loadingScreen.classList.toggle('hidden', !show);
}

function updateBrandLogos(isDarkMode) {
  const logoPath = isDarkMode ? 'Logo/White.png' : 'Logo/Black.png';
  document.querySelectorAll('[data-brand-logo]').forEach((img) => {
    img.setAttribute('src', logoPath);
  });
}

function registerVoiceLifecycleGuards() {
  window.addEventListener('beforeunload', stopAllVoicePlayback);
  window.addEventListener('pagehide', stopAllVoicePlayback);
  window.addEventListener('popstate', stopAllVoicePlayback);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAllVoicePlayback();
    }
  });
}

function initSplash() {
  if (!elements.splashScreen) return;

  const dismissSplash = () => {
    elements.splashScreen.classList.add('hide');
    elements.splashScreen.setAttribute('aria-hidden', 'true');

    window.setTimeout(() => {
      if (elements.splashScreen?.classList.contains('hide')) {
        elements.splashScreen.style.display = 'none';
      }
    }, 560);
  };

  if (document.body.classList.contains('browser-lite')) {
    dismissSplash();
    return;
  }

  const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const splashDurationMs = prefersReducedMotion ? 900 : 2300;

  setTimeout(() => {
    dismissSplash();
  }, splashDurationMs);
}

// ============ UTILITIES ============
function generateQuestions(count, difficulty, category, topic) {
  // This would typically fetch from an API or database
  // For now, returning mock questions
  const questionBank = {
    general: [
      {
        question: 'What is the capital of France?',
        options: ['London', 'Paris', 'Berlin', 'Madrid'],
        correctIndex: 1,
          category: topic || 'General'
      },
      {
        question: 'Who wrote "Romeo and Juliet"?',
        options: ['Mark Twain', 'Shakespeare', 'Austen', 'Dickens'],
        correctIndex: 1,
        category: topic || 'General'
      }
    ],
    science: [
      {
        question: 'Which planet is closest to the Sun?',
        options: ['Venus', 'Mercury', 'Earth', 'Mars'],
        correctIndex: 1,
        category: 'Science'
      },
      {
        question: 'What gas do plants absorb from the atmosphere?',
        options: ['Oxygen', 'Hydrogen', 'Carbon Dioxide', 'Nitrogen'],
        correctIndex: 2,
        category: 'Science'
      }
    ],
    history: [
      {
        question: 'In which year did World War II end?',
        options: ['1943', '1944', '1945', '1946'],
        correctIndex: 2,
        category: 'History'
      },
      {
        question: 'Which civilization built Machu Picchu?',
        options: ['Maya', 'Inca', 'Roman', 'Greek'],
        correctIndex: 1,
        category: 'History'
      }
    ],
    sports: [
      {
        question: 'How many players are on a football team on the field?',
        options: ['9', '10', '11', '12'],
        correctIndex: 2,
        category: 'Sports'
      },
      {
        question: 'Which sport uses the term "love"?',
        options: ['Cricket', 'Tennis', 'Golf', 'Basketball'],
        correctIndex: 1,
        category: 'Sports'
      }
    ]
  };

  const fallback = [
    {
      question: 'What is 15 × 12?',
      options: ['150', '160', '180', '200'],
      correctIndex: 2,
      category: topic || 'General'
    }
  ];

  const seed = (questionBank[category] || []).concat(fallback);
  const adjusted = seed.map((q) => ({
    ...q,
    options: q.options.slice(),
    points: difficulty === 'hard' ? 15 : difficulty === 'medium' ? 12 : 10,
  }));
  
  const looped = [];
  while (looped.length < count) {
    looped.push(...adjusted);
  }
  
  return looped.slice(0, count);
}

async function playSound(type) {
  if (!gameState.soundEnabled || document.body.classList.contains('browser-lite')) return;

  const ctx = await ensureSfxContext();
  if (!ctx) return;

  try {

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.setValueAtTime(0.001, now);
    master.gain.exponentialRampToValueAtTime(0.32, now + 0.01);
    master.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    const playTone = (frequency, startOffset, length, wave = 'triangle', gainValue = 0.11) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(frequency, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(Math.max(gainValue, 0.16), now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + length);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + length + 0.02);
    };

    switch (type) {
      case 'select':
        playTone(420, 0, 0.1, 'triangle', 0.15);
        break;
      case 'success':
      case 'correct':
        playTone(520, 0, 0.1, 'sine', 0.18);
        playTone(680, 0.07, 0.14, 'triangle', 0.2);
        break;
      case 'error':
      case 'warning':
        playTone(240, 0, 0.12, 'sawtooth', 0.18);
        playTone(190, 0.09, 0.14, 'sawtooth', 0.18);
        break;
      case 'victory':
        playTone(520, 0, 0.11, 'triangle', 0.2);
        playTone(660, 0.1, 0.14, 'triangle', 0.22);
        playTone(820, 0.2, 0.16, 'triangle', 0.24);
        break;
      case 'gameStart':
        playTone(330, 0, 0.1, 'square', 0.18);
        playTone(440, 0.08, 0.12, 'triangle', 0.2);
        break;
      case 'levelUp':
        playTone(494, 0, 0.1, 'triangle', 0.18);
        playTone(659, 0.08, 0.12, 'triangle', 0.2);
        playTone(880, 0.17, 0.18, 'sine', 0.22);
        break;
      default:
        playTone(380, 0, 0.1, 'triangle', 0.15);
        break;
    }
  } catch {
    // Ignore audio errors on unsupported/restricted environments.
  }
}

function triggerHaptic(type) {
  if (!navigator.vibrate) return;
  if (type === 'success') {
    navigator.vibrate([18, 10, 22]);
    return;
  }
  if (type === 'error') {
    navigator.vibrate([45]);
    return;
  }
  navigator.vibrate([20]);
}

function normalizeWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function formatCategoryLabel(label) {
  const normalized = normalizeWhitespace(label).toLowerCase();
  return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
}

function resolveInitialTheme() {
  const savedTheme = localStorage.getItem(THEME_PREFERENCE_KEY);
  if (savedTheme === 'dark' || savedTheme === 'light') {
    return savedTheme === 'dark';
  }

  return true; // always default to dark theme
}

function beginThemeTransition() {
  if (
    !document.body ||
    document.body.classList.contains('browser-lite') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }

  document.body.classList.remove('theme-switching');
  void document.body.offsetWidth;
  document.body.classList.add('theme-switching');

  if (themeTransitionTimer) {
    clearTimeout(themeTransitionTimer);
  }

  themeTransitionTimer = window.setTimeout(() => {
    document.body.classList.remove('theme-switching');
    themeTransitionTimer = null;
  }, THEME_TRANSITION_MS);
}

function applyTheme(isDarkMode) {
  gameState.isDarkMode = isDarkMode;

  const theme = isDarkMode ? 'dark' : 'light';
  const nextTheme = isDarkMode ? 'light' : 'dark';

  document.body.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDarkMode ? '#0f172a' : '#7c3aed');

  if (elements.themeToggle) {
    const buttonLabel = `Switch to ${nextTheme} mode`;
    elements.themeToggle.setAttribute('aria-label', buttonLabel);
    elements.themeToggle.setAttribute('title', buttonLabel);
  }

  if (elements.themeToggleIcon) {
    elements.themeToggleIcon.textContent = isDarkMode ? 'light_mode' : 'dark_mode';
  }

  if (elements.themeToggleText) {
    elements.themeToggleText.textContent = isDarkMode ? 'Light' : 'Dark';
  }

  updateBrandLogos(isDarkMode);
}

// ============ THEME TOGGLE ============
function initThemeToggle() {
  applyTheme(resolveInitialTheme());

  if (!elements.themeToggle) return;

  elements.themeToggle.addEventListener('click', () => {
    beginThemeTransition();
    applyTheme(!gameState.isDarkMode);
    localStorage.setItem(THEME_PREFERENCE_KEY, gameState.isDarkMode ? 'dark' : 'light');
    playSound('select');
  });
}

// ============ SOUND TOGGLE ============
function initSoundToggle() {
  elements.soundToggle.addEventListener('click', () => {
    gameState.soundEnabled = !gameState.soundEnabled;
    elements.soundToggleIcon.textContent = gameState.soundEnabled ? 'volume_up' : 'volume_off';
    if (!gameState.soundEnabled) {
      stopBackgroundMusic();
      stopAllVoicePlayback();
    } else if (gameState.currentScreen === 'game') {
      startBackgroundMusic();
    }
  });
}

function initVoiceActionButton() {
  if (!elements.voiceActionBtn) return;
  elements.voiceActionBtn.addEventListener('click', () => {
    const q = gameState.questions[gameState.currentQuestion];
    if (!q) return;

    if (gameState.isListening) {
      stopVoiceRecognition();
      return;
    }

    if (gameState.voiceAnswerEnabled) {
      startVoiceRecognition();
    } else if (gameState.voiceReadEnabled) {
      speakQuestion(q);
    }
  });
}

// ============ RESULTS BUTTON HANDLERS ============
function initResultsButtons() {
  elements.playAgainBtn.addEventListener('click', () => {
    switchScreen('lobby');
    playSound('select');
  });

  // "Back" button on results – go back to lobby
  elements.tryHarderBtn.addEventListener('click', () => {
    switchScreen('lobby');
    playSound('select');
  });

  // "Choose New Topic" – go to lobby step 2 (category)
  if (elements.chooseNewTopicBtn) {
    elements.chooseNewTopicBtn.addEventListener('click', () => {
      switchScreen('lobby');
      goToLobbyStep(2);
      playSound('select');
    });
  }

  // NEXT button in game screen – advance immediately
  if (elements.gameNextBtn) {
    elements.gameNextBtn.style.display = 'none';
    elements.gameNextBtn.addEventListener('click', () => {
      if (gameState.isAnswering) return;
      elements.gameNextBtn.style.display = 'none';
      gameState.currentQuestion++;
      loadQuestion();
    });
  }
}

// ============ INITIALIZATION ============
document.addEventListener('DOMContentLoaded', async () => {
  document.body.setAttribute('data-screen', 'lobby');
  applyForceMobileMode();
  applyTaxonomySelectionContext();
  initBrowserCompatibilityMode();
  initAuthPanel();
  await loadAuthSession();
  if ('speechSynthesis' in window) {
    gameState.preferredVoice = pickPreferredVoice();
    window.speechSynthesis.onvoiceschanged = () => {
      gameState.preferredVoice = pickPreferredVoice();
    };
  }
  initSplash();
  await initLobby();
  initThemeToggle();
  initSoundToggle();
  initVoiceActionButton();
  initResultsButtons();
  registerVoiceLifecycleGuards();
  
  updateHUD();
});
