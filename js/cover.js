/* =========================================================
   cover.js — 표지 관련 도우미 (3D 장면과 정보 패널이 함께 사용)
   ========================================================= */

const COVER_COLORS = [
  '#3a5a78', '#8c3b3b', '#2f5d50', '#6b4e7a', '#b5793a', '#34466b', '#7a6a3a',
  '#4a6f8a', '#9a4a5a', '#4b5e3a', '#6e4a33', '#1f5566', '#7d5a8c', '#a65d3f',
];

/** 제목으로 항상 같은 숫자를 만든다 (표지 색·무늬를 고정하기 위해) */
function hash(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** 표지 이미지가 없을 때 쓸 색과 무늬 번호 */
export function coverOf(book) {
  const h = hash(book.title);
  return { color: COVER_COLORS[h % COVER_COLORS.length], style: h % 4 };
}

/** 이미지의 평균 색 (책등·뒷면 색을 표지와 맞추기 위해) */
export function averageColor(img) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  } catch {
    return null;
  }
}

/**
 * HTML 표지를 채운다 (정보 패널).
 * 실제 표지 이미지가 있으면 이미지를, 없거나 불러오기에 실패하면 CSS 로 만든 표지를 보여 준다.
 */
export function fillCover(el, book, { alt = '' } = {}) {
  const { color, style } = coverOf(book);
  el.style.setProperty('--cover', color);
  el.classList.add(`cover--style-${style}`);
  el.replaceChildren();

  const title = document.createElement('span');
  title.className = 'cover__title';
  title.textContent = book.title;
  const author = document.createElement('span');
  author.className = 'cover__author';
  author.textContent = book.author;
  el.append(title, author);

  if (!book.cover) return;
  const img = document.createElement('img');
  img.className = 'cover__img';
  img.src = book.cover;
  img.alt = alt;
  img.decoding = 'async';
  img.draggable = false;
  el.classList.add('cover--image');
  img.addEventListener('error', () => {
    img.remove();
    el.classList.remove('cover--image');
  });
  el.append(img);
}

/** 3D 장면용: 표지 이미지가 없을 때 캔버스에 제목을 그려 표지를 만든다 */
export function drawCoverCanvas(book) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 552;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = coverOf(book).color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '300 40px Pretendard, sans-serif';
  const words = book.title.split(' ');
  let line = '';
  let y = 90;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > 300 && line) {
      ctx.fillText(line, 40, y);
      line = word;
      y += 54;
    } else {
      line = test;
    }
  }
  ctx.fillText(line, 40, y);
  ctx.font = '200 24px Pretendard, sans-serif';
  ctx.fillText(book.author, 40, 500);
  return canvas;
}
