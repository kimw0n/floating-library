/* =========================================================
   app.js — 데이터 불러오기, 키워드 검색, 책 정보 패널
   ========================================================= */
import { createScene } from './scene.js?v=8';
import { fillCover } from './cover.js?v=8';

const MAX_KEYWORDS = 6;
const KEYWORD_COLORS = ['#d6c39a', '#9fb6cc', '#cfa3a6', '#a9c1a6', '#b6acd0', '#d3ae8a'];
const SUGGESTIONS = ['우주', '성장', '사랑', '가족', '기억', '바다', '디스토피아', '위로', '추리', '마법'];

const $ = (selector) => document.querySelector(selector);

const sceneEl = $('#scene');
const statusEl = $('#scene-status');
const hintEl = $('#scene-hint');
const form = $('#finder-form');
const input = $('#search-input');
const message = $('#finder-message');
const chips = $('#finder-chips');
const motionBtn = $('#motion-toggle');
const clearBtn = $('#clear-all');
const resetBtn = $('#reset-view');
const gridBtn = $('#grid-toggle');
const bookList = $('#book-list');
const detail = $('#detail');
const detailClose = $('#detail-close');

let books = [];
const activeKeywords = []; // { term, color }
let lastFocused = null;

const scene = createScene({
  root: sceneEl,
  labelsLayer: $('#scene-labels'),
  tooltip: $('#tooltip'),
  getSpawnPoint() {
    // 키워드는 검색창 위치에서 떠오른다
    const sceneRect = sceneEl.getBoundingClientRect();
    const formRect = form.getBoundingClientRect();
    return {
      x: formRect.left + formRect.width / 2 - sceneRect.left,
      y: formRect.top - sceneRect.top,
    };
  },
  onSelect: openDetail,
});

/* ---------- 1. 책 데이터 불러오기 (D1 fetch, D2 async/await, D3 json, D5 try...catch) ---------- */
async function loadBooks() {
  statusEl.textContent = '책을 꺼내 오는 중…';
  try {
    const response = await fetch('data/books.json');
    if (!response.ok) throw new Error(`서버 응답 ${response.status}`);
    const data = await response.json();
    books = data.books;
    scene.setBooks(books); // D4: 반복문으로 책을 만들어 공간에 띄운다
    renderBookList(books);
    statusEl.textContent = '';
  } catch (error) {
    console.error(error);
    statusEl.textContent = '책 목록을 불러오지 못했어요. 잠시 후 새로고침해 주세요.';
  }
}

/** 키보드 사용자용 책 목록 (A3: Tab 포커스) — 고른 책 앞으로 카메라가 날아간다 */
function renderBookList(list) {
  for (const book of list) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'book-list__item';
    btn.textContent = `${book.title} — ${book.author}`;
    btn.addEventListener('focus', () => scene.focusBook(book.id));
    btn.addEventListener('blur', () => scene.blurBook());
    btn.addEventListener('click', () => openDetail(book));
    li.append(btn);
    bookList.append(li);
  }
}

/* ---------- 2. 키워드 검색 ---------- */
const normalize = (text) => String(text).toLowerCase().replace(/\s+/g, '');

function findBooks(term) {
  const q = normalize(term);
  return books
    .filter((book) => {
      const fields = [book.title, book.author, book.genre, book.country, book.description, ...book.keywords];
      return fields.some((field) => normalize(field).includes(q));
    })
    .map((book) => book.id);
}

function showMessage(text, isError = true) {
  message.textContent = text;
  message.style.color = isError ? '' : 'var(--ink-soft)';
}

/** U7: 빈 값·중복·개수 제한 검사 */
function addKeyword(rawTerm) {
  const term = rawTerm.trim();

  if (!term) {
    showMessage('키워드를 입력해 주세요.');
    input.setAttribute('aria-invalid', 'true');
    form.classList.remove('finder__form--error');
    void form.offsetWidth; // 흔들림 애니메이션을 다시 재생하기 위해
    form.classList.add('finder__form--error');
    input.focus();
    return;
  }
  if (activeKeywords.some((k) => normalize(k.term) === normalize(term))) {
    showMessage(`'${term}'은(는) 이미 떠 있어요.`);
    return;
  }
  if (activeKeywords.length >= MAX_KEYWORDS) {
    showMessage(`키워드는 ${MAX_KEYWORDS}개까지 띄울 수 있어요. 하나를 지워 주세요.`);
    return;
  }

  const bookIds = findBooks(term);
  if (bookIds.length === 0) {
    showMessage(`'${term}'과(와) 이어진 책이 없어요. 다른 단어를 띄워 볼까요?`);
    return;
  }

  input.removeAttribute('aria-invalid');
  const used = activeKeywords.map((k) => k.color);
  const color = KEYWORD_COLORS.find((c) => !used.includes(c)) ?? KEYWORD_COLORS[0];
  activeKeywords.push({ term, color });

  const result = scene.addKeyword({ term, color, bookIds });
  renderChips();
  input.value = '';
  announce(result, `'${term}'에 책 ${bookIds.length}권이 이어졌어요.`);
}

function removeKeyword(term) {
  const index = activeKeywords.findIndex((k) => k.term === term);
  if (index === -1) return;
  activeKeywords.splice(index, 1);
  const result = scene.removeKeyword(term);
  renderChips();
  announce(result, `'${term}'을(를) 내렸어요.`);
}

function announce({ max, glowCount }, text) {
  const glowText = glowCount > 0 ? ` 키워드 ${max}개와 이어진 책 ${glowCount}권이 빛나고 있어요.` : '';
  showMessage(text + glowText, false);
}

function renderChips() {
  chips.replaceChildren();
  for (const { term, color } of activeKeywords) {
    const li = document.createElement('li');
    li.className = 'chip';
    li.style.setProperty('--kw', color);
    const label = document.createElement('span');
    label.textContent = `#${term}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chip__remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `${term} 키워드 내리기`);
    remove.addEventListener('click', () => removeKeyword(term));
    li.append(label, remove);
    chips.append(li);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  addKeyword(input.value);
});
form.addEventListener('animationend', () => form.classList.remove('finder__form--error'));
input.addEventListener('input', () => {
  if (input.value.trim()) {
    input.removeAttribute('aria-invalid');
    showMessage('');
  }
});

clearBtn.addEventListener('click', () => {
  [...activeKeywords].forEach((k) => removeKeyword(k.term));
  showMessage('');
});

/* ---------- 3. 책 정보 패널 (U3 classList.toggle) ---------- */
function openDetail(book) {
  lastFocused = document.activeElement;
  const cover = $('#detail-cover');
  cover.className = 'detail__cover cover';
  fillCover(cover, book, { alt: `${book.title} 표지` });
  if (book.cover) {
    cover.removeAttribute('role');
    cover.removeAttribute('aria-label');
  } else {
    cover.setAttribute('role', 'img');
    cover.setAttribute('aria-label', `${book.title} 표지`);
  }

  $('#detail-meta').textContent = `${book.genre} · ${book.country} · ${book.year}`;
  $('#detail-edition').textContent = book.publisher ? `표지: ${book.publisher} 판` : '';
  $('#detail-title').textContent = book.title;
  $('#detail-author').textContent = book.author;
  $('#detail-desc').textContent = book.description;

  const list = $('#detail-keywords');
  list.replaceChildren();
  for (const keyword of book.keywords) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'detail__keyword';
    btn.textContent = `#${keyword}`;
    btn.addEventListener('click', () => addKeyword(keyword));
    li.append(btn);
    list.append(li);
  }

  toggleDetail(true);
}

function toggleDetail(open) {
  const isOpen = detail.classList.toggle('detail--open', open);
  detail.inert = !isOpen;
  if (isOpen) {
    detailClose.focus();
  } else if (lastFocused) {
    lastFocused.focus();
  }
}

detailClose.addEventListener('click', () => toggleDetail(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && detail.classList.contains('detail--open')) toggleDetail(false);
});

resetBtn.addEventListener('click', () => scene.resetView());

/* 격자 켜기/끄기 (U3 classList.toggle) */
gridBtn.addEventListener('click', () => {
  const on = gridBtn.classList.toggle('header__btn--active');
  gridBtn.setAttribute('aria-pressed', String(on));
  scene.setGridVisible(on);
});

/* ---------- 4. 멈춤 버튼 (U3 classList.toggle) ---------- */
motionBtn.addEventListener('click', () => {
  const paused = motionBtn.classList.toggle('header__btn--active');
  motionBtn.setAttribute('aria-pressed', String(paused));
  motionBtn.textContent = paused ? '다시 떠다니기' : '멈춤';
  scene.setPaused(paused);
});

/* ---------- 5. 추천 키워드 자동 순환 (U5 setInterval, U6 clearInterval) ---------- */
let suggestionTimer = null;
let suggestionIndex = 0;

function startSuggestions() {
  if (suggestionTimer) return;
  suggestionTimer = setInterval(() => {
    suggestionIndex = (suggestionIndex + 1) % SUGGESTIONS.length;
    input.placeholder = `예: ${SUGGESTIONS[suggestionIndex]}`;
  }, 3000);
}

function stopSuggestions() {
  clearInterval(suggestionTimer);
  suggestionTimer = null;
  input.placeholder = '키워드를 입력하세요';
}

input.addEventListener('focus', stopSuggestions);
input.addEventListener('blur', () => {
  if (!input.value) {
    input.placeholder = `예: ${SUGGESTIONS[suggestionIndex]}`;
    startSuggestions();
  }
});

/* ---------- 6. 안내 문구 자동 숨김 (U4 setTimeout) ---------- */
setTimeout(() => hintEl.classList.add('scene__hint--hidden'), 9000);

input.placeholder = `예: ${SUGGESTIONS[0]}`;
startSuggestions();
loadBooks();
