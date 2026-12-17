// Vibeboard — холст для референсов: картинки, цвета и заметки.
// Доска логического размера 1600×1000 масштабируется под контейнер,
// поэтому координаты карточек одинаковы на экране и в экспортированном PNG.

"use strict";

const byId = (id) => document.getElementById(id);

const viewport = byId("viewport");
const board = byId("board");
const emptyState = byId("emptyState");
const addImageBtn = byId("addImageBtn");
const imageInput = byId("imageInput");
const addColorBtn = byId("addColorBtn");
const colorInput = byId("colorInput");
const addNoteBtn = byId("addNoteBtn");
const exportBtn = byId("exportBtn");
const clearBtn = byId("clearBtn");
const confirmStrip = byId("confirmStrip");
const confirmYes = byId("confirmYes");
const confirmNo = byId("confirmNo");

// Размеры должны совпадать со styles.css — по ним рисуем экспорт
const BOARD_W = 1600;
const BOARD_H = 1000;
const BORDER = 1.5;
const CARD_PAD = 12;
const NOTE_PAD = 16;
const CARD_RADIUS = 16;
const IMG_RADIUS = 8;
const SWATCH_H = 120;
const COLOR_W = 224;
const CAPTION_SIZE = 18;
const CAPTION_LH = 24;
const CAPTION_GAP = 10;
const NOTE_SIZE = 20;
const NOTE_LH = 28;
const GRID_STEP = 40;
const DOT_R = 1.5;
const EXPORT_SCALE = 2; // PNG в двойном разрешении для чёткости
const MAX_FILE_SIZE = 15 * 1024 * 1024;

const UI_FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO_FONT = 'Consolas, "Cascadia Code", "SF Mono", ui-monospace, "Courier New", monospace';

const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

const state = {
  cards: [],
  selected: null,
  topZ: 10,
  nextId: 1,
  scale: 1,
  noteTone: 0,
};

let editing = null; // текущая правка подписи: {el, card, field, old, cancelled}

/* ---------- Тост ---------- */
let toastTimer = null;
function showToast(text) {
  const toast = byId("toast");
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
}

/* ===== Чистые функции: цвет, перенос текста, скругления ===== */

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function linearChannel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const rgb = hexToRgb(hex);
  return 0.2126 * linearChannel(rgb.r) + 0.7152 * linearChannel(rgb.g) + 0.0722 * linearChannel(rgb.b);
}

function contrastRatio(hexA, hexB) {
  const a = luminance(hexA);
  const b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Какой текст читается лучше на этом цвете: белый или чернильный
function bestTextOn(hex) {
  const white = contrastRatio("#FFFFFF", hex);
  const ink = contrastRatio("#1B1726", hex);
  return white >= ink ? "#FFFFFF" : "#1B1726";
}

// Перенос по словам через measureText; слишком длинные слова режем по символам
function wrapText(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = String(text).split("\n");
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(""); continue; }
    let line = "";
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) { lines.push(line); line = ""; }
      let piece = "";
      for (const ch of word) {
        if (piece && ctx.measureText(piece + ch).width > maxWidth) {
          lines.push(piece);
          piece = ch;
        } else {
          piece += ch;
        }
      }
      line = piece;
    }
    if (line) lines.push(line);
  }
  return lines;
}

// Скруглённый прямоугольник вручную — работает во всех браузерах
function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* ===== Работа со страницей ===== */

function fitBoard() {
  state.scale = viewport.clientWidth / BOARD_W;
  board.style.transform = "scale(" + state.scale + ")";
}

function updateEmpty() {
  emptyState.hidden = state.cards.length > 0;
}

/* ---------- Редактирование подписей и заметок ---------- */

function startEdit(el, card, field) {
  if (editing) stopEdit();
  editing = { el: el, card: card, field: field, old: el.innerText, cancelled: false };
  el.contentEditable = "true";
  el.classList.add("editing");
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function stopEdit() {
  if (!editing) return;
  const cur = editing;
  editing = null;
  cur.el.contentEditable = "false";
  cur.el.classList.remove("editing");
  if (cur.cancelled) {
    cur.el.textContent = cur.old;
    return;
  }
  // innerText сохраняет переносы строк, textContent бы их склеил
  const value = cur.el.innerText.replace(/\u00a0/g, " ").trim();
  cur.el.textContent = value;
  cur.card[cur.field] = value;
}

function makeEditable(el, card, field) {
  el.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    startEdit(el, card, field);
  });
  el.addEventListener("keydown", (e) => {
    if (!editing || editing.el !== el) return;
    e.stopPropagation(); // Delete во время правки не должен удалять карточку
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      el.blur();
    } else if (e.key === "Escape") {
      editing.cancelled = true;
      el.blur();
    }
  });
  el.addEventListener("blur", () => {
    if (editing && editing.el === el) stopEdit();
  });
  el.addEventListener("paste", (e) => {
    // вставляем только простой текст, без чужого форматирования
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
  });
}

function makeCaption(card) {
  const cap = document.createElement("div");
  cap.className = "caption";
  cap.dataset.placeholder = "Двойной клик — подпись";
  cap.textContent = card.caption || "";
  makeEditable(cap, card, "caption");
  return cap;
}

/* ---------- Карточки ---------- */

function createCardElement(card) {
  const el = document.createElement("div");
  el.className = "vb-card vb-" + card.type;
  el.tabIndex = 0;
  el.style.left = card.x + "px";
  el.style.top = card.y + "px";
  el.style.zIndex = card.z;

  if (card.type === "image") {
    const img = document.createElement("img");
    img.src = card.dataUrl;
    img.width = card.imgW;   // атрибуты задают размер сразу, до загрузки,
    img.height = card.imgH;  // поэтому карточка не «прыгает»
    img.alt = "Изображение-референс";
    img.draggable = false;
    el.appendChild(img);
    el.appendChild(makeCaption(card));
  } else if (card.type === "color") {
    el.style.width = COLOR_W + "px";
    const block = document.createElement("div");
    block.className = "color-block";
    block.style.background = card.hex;
    const hexLabel = document.createElement("span");
    hexLabel.className = "color-hex";
    hexLabel.textContent = card.hex;
    hexLabel.style.color = bestTextOn(card.hex);
    block.appendChild(hexLabel);
    el.appendChild(block);
    el.appendChild(makeCaption(card));
  } else {
    el.classList.add(card.tone === "accent" ? "tone-accent" : "tone-teal");
    const text = document.createElement("div");
    text.className = "note-text";
    text.dataset.placeholder = "Двойной клик — текст";
    text.textContent = card.text;
    makeEditable(text, card, "text");
    el.appendChild(text);
  }

  const del = document.createElement("button");
  del.type = "button";
  del.className = "card-delete";
  del.setAttribute("aria-label", "Удалить карточку");
  del.innerHTML = ICON_X;
  del.addEventListener("pointerdown", (e) => e.stopPropagation());
  del.addEventListener("click", (e) => {
    e.stopPropagation();
    removeCard(card);
  });
  el.appendChild(del);

  el.addEventListener("pointerdown", (e) => onCardPointerDown(e, card));
  el.addEventListener("pointermove", (e) => onCardPointerMove(e, card));
  el.addEventListener("pointerup", () => onCardPointerUp(card));
  el.addEventListener("pointercancel", () => onCardPointerUp(card));
  el.addEventListener("focus", () => selectCard(card));

  card.el = el;
  board.appendChild(el);
}

function selectCard(card) {
  if (state.selected && state.selected !== card) {
    state.selected.el.classList.remove("selected");
  }
  state.selected = card;
  card.el.classList.add("selected");
  state.topZ += 1; // выделенная карточка поднимается наверх
  card.z = state.topZ;
  card.el.style.zIndex = card.z;
}

function deselect() {
  if (!state.selected) return;
  state.selected.el.classList.remove("selected");
  state.selected = null;
}

function placeCard(card, x, y) {
  card.id = state.nextId++;
  state.topZ += 1;
  card.z = state.topZ;
  card.x = x;
  card.y = y;
  createCardElement(card);
  // размеры известны после вставки в DOM — ограничиваем позицию доской
  card.x = clamp(x, 0, BOARD_W - card.el.offsetWidth);
  card.y = clamp(y, 0, BOARD_H - card.el.offsetHeight);
  card.el.style.left = card.x + "px";
  card.el.style.top = card.y + "px";
  state.cards.push(card);
  updateEmpty();
  selectCard(card);
}

function removeCard(card) {
  card.el.remove();
  state.cards = state.cards.filter((c) => c !== card);
  if (state.selected === card) state.selected = null;
  updateEmpty();
}

/* ---------- Перетаскивание ---------- */

function onCardPointerDown(e, card) {
  if (editing) return; // во время правки текста не таскаем
  if (e.target.closest(".card-delete")) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  selectCard(card);
  e.preventDefault();
  card.el.setPointerCapture(e.pointerId);
  card.drag = {
    startClientX: e.clientX,
    startClientY: e.clientY,
    startX: card.x,
    startY: card.y,
  };
  card.el.classList.add("dragging");
}

function onCardPointerMove(e, card) {
  if (!card.drag) return;
  // делим на масштаб: доска уменьшена через transform
  const dx = (e.clientX - card.drag.startClientX) / state.scale;
  const dy = (e.clientY - card.drag.startClientY) / state.scale;
  card.x = clamp(card.drag.startX + dx, 0, BOARD_W - card.el.offsetWidth);
  card.y = clamp(card.drag.startY + dy, 0, BOARD_H - card.el.offsetHeight);
  card.el.style.left = card.x + "px";
  card.el.style.top = card.y + "px";
}

function onCardPointerUp(card) {
  if (!card.drag) return;
  card.drag = null;
  card.el.classList.remove("dragging");
}

board.addEventListener("pointerdown", (e) => {
  if (e.target === board) deselect();
});

/* ---------- Добавление изображений ---------- */

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      // уменьшаем до 1600px по большей стороне — экспорт быстрее, память целее
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url); // адрес больше не нужен
      // JPEG — для фотографий (легче), PNG — для картинок с прозрачностью
      const isJpeg = file.type === "image/jpeg";
      const dataUrl = canvas.toDataURL(isJpeg ? "image/jpeg" : "image/png", 0.92);
      const imgW = Math.min(320, w);
      const imgH = Math.round(imgW * h / w);
      resolve({ type: "image", canvas: canvas, dataUrl: dataUrl, imgW: imgW, imgH: imgH, caption: "" });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Не изображение"));
    };
    img.src = url;
  });
}

function addImageFiles(files, dropPoint) {
  const images = files.filter((f) => f.type.startsWith("image/"));
  if (images.length === 0) {
    showToast("Файл не похож на изображение");
    return;
  }
  images.forEach((file, i) => {
    if (file.size > MAX_FILE_SIZE) {
      showToast("Слишком большой файл");
      return;
    }
    loadImageFile(file).then((card) => {
      const offset = i * 28; // несколько файлов раскладываем лесенкой
      let x, y;
      if (dropPoint) {
        x = dropPoint.x - card.imgW / 2 + offset;
        y = dropPoint.y - 40 + offset;
      } else {
        x = 60 + (state.cards.length % 6) * 36 + offset;
        y = 60 + (state.cards.length % 6) * 28 + offset;
      }
      placeCard(card, x, y);
    }).catch(() => showToast("Файл не похож на изображение"));
  });
}

addImageBtn.addEventListener("click", () => imageInput.click());
imageInput.addEventListener("change", () => {
  addImageFiles(Array.from(imageInput.files), null);
  imageInput.value = "";
});

addColorBtn.addEventListener("click", () => colorInput.click());
colorInput.addEventListener("change", () => {
  placeCard(
    { type: "color", hex: colorInput.value.toUpperCase(), caption: "" },
    60 + (state.cards.length % 6) * 36,
    60 + (state.cards.length % 6) * 28
  );
});

addNoteBtn.addEventListener("click", () => {
  const tone = state.noteTone % 2 === 0 ? "accent" : "teal"; // чередуем пастельные фоны
  state.noteTone += 1;
  placeCard(
    { type: "note", tone: tone, text: "Новая заметка" },
    60 + (state.cards.length % 6) * 36,
    60 + (state.cards.length % 6) * 28
  );
});

/* ---------- Очистка с inline-подтверждением ---------- */

function hideConfirm() {
  confirmStrip.hidden = true;
}

clearBtn.addEventListener("click", () => {
  if (state.cards.length === 0) {
    showToast("Пока пусто — добавьте изображение");
    return;
  }
  confirmStrip.hidden = false;
});
confirmNo.addEventListener("click", hideConfirm);
confirmYes.addEventListener("click", () => {
  state.cards.forEach((card) => card.el.remove());
  state.cards = [];
  state.selected = null;
  updateEmpty();
  hideConfirm();
  showToast("Доска очищена");
});

/* ---------- Перетаскивание файлов на доску ---------- */

function hasFiles(e) {
  return e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
}

let dragDepth = 0;
viewport.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth += 1;
  viewport.classList.add("drop-hover");
});
viewport.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
viewport.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) viewport.classList.remove("drop-hover");
});
viewport.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  viewport.classList.remove("drop-hover");
  const rect = viewport.getBoundingClientRect();
  const point = {
    x: (e.clientX - rect.left) / state.scale,
    y: (e.clientY - rect.top) / state.scale,
  };
  addImageFiles(Array.from(e.dataTransfer.files), point);
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => e.preventDefault());

/* ---------- Клавиатура ---------- */

document.addEventListener("keydown", (e) => {
  if (editing) return;
  const target = e.target;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
  if ((e.key === "Delete" || e.key === "Backspace") && state.selected) {
    e.preventDefault();
    removeCard(state.selected);
  } else if (e.key === "Escape") {
    deselect();
    hideConfirm();
  }
});

/* ---------- Экспорт PNG ---------- */

function drawCaption(ctx, text, x, y, maxWidth) {
  if (!text) return; // пустые подписи и подсказки в экспорт не попадают
  ctx.font = CAPTION_SIZE + "px " + UI_FONT;
  ctx.fillStyle = "#1B1726";
  ctx.textBaseline = "top";
  const lines = wrapText(ctx, text, maxWidth);
  lines.forEach((line, i) => {
    // +3 — поправка на межстрочный интервал, чтобы текст лёг как в DOM
    ctx.fillText(line, x, y + i * CAPTION_LH + 3);
  });
}

function drawCard(ctx, card) {
  const x = card.el.offsetLeft;
  const y = card.el.offsetTop;
  const w = card.el.offsetWidth;
  const h = card.el.offsetHeight;
  const pad = card.type === "note" ? NOTE_PAD : CARD_PAD;
  const contentW = card.el.clientWidth - pad * 2;
  const innerX = x + BORDER + pad;
  const innerY = y + BORDER + pad;

  // фон карточки с мягкой тенью, как в CSS
  ctx.save();
  ctx.shadowColor = "rgba(27,23,38,.10)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  let bg = "#FFFFFF";
  if (card.type === "note") bg = card.tone === "accent" ? "#ECEAFF" : "#CDEAE3";
  roundedRectPath(ctx, x, y, w, h, CARD_RADIUS);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  // тонкая граница
  roundedRectPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, CARD_RADIUS - 1);
  ctx.strokeStyle = "#E4DFD6";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (card.type === "image") {
    ctx.save();
    roundedRectPath(ctx, innerX, innerY, card.imgW, card.imgH, IMG_RADIUS);
    ctx.clip();
    ctx.drawImage(card.canvas, innerX, innerY, card.imgW, card.imgH);
    ctx.restore();
    drawCaption(ctx, card.caption, innerX, innerY + card.imgH + CAPTION_GAP, contentW);
  } else if (card.type === "color") {
    roundedRectPath(ctx, innerX, innerY, contentW, SWATCH_H, IMG_RADIUS);
    ctx.fillStyle = card.hex;
    ctx.fill();
    ctx.font = "16px " + MONO_FONT;
    ctx.fillStyle = bestTextOn(card.hex);
    ctx.textBaseline = "bottom";
    ctx.fillText(card.hex, innerX + 10, innerY + SWATCH_H - 8);
    drawCaption(ctx, card.caption, innerX, innerY + SWATCH_H + CAPTION_GAP, contentW);
  } else {
    ctx.font = NOTE_SIZE + "px " + UI_FONT;
    ctx.fillStyle = "#1B1726";
    ctx.textBaseline = "top";
    const lines = wrapText(ctx, card.text, contentW);
    lines.forEach((line, i) => {
      ctx.fillText(line, innerX, innerY + i * NOTE_LH + 4);
    });
  }
  // рамку выделения и крестик удаления не рисуем — это элементы интерфейса
}

function drawBoard(ctx) {
  ctx.fillStyle = "#F6F3EE";
  ctx.fillRect(0, 0, BOARD_W, BOARD_H);
  // сетка точек — как фон доски в интерфейсе
  ctx.fillStyle = "#E4DFD6";
  for (let gy = GRID_STEP / 2; gy < BOARD_H; gy += GRID_STEP) {
    for (let gx = GRID_STEP / 2; gx < BOARD_W; gx += GRID_STEP) {
      ctx.beginPath();
      ctx.arc(gx, gy, DOT_R, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const sorted = state.cards.slice().sort((a, b) => a.z - b.z);
  sorted.forEach((card) => drawCard(ctx, card));
}

exportBtn.addEventListener("click", () => {
  if (state.cards.length === 0) {
    showToast("Пока пусто — добавьте изображение");
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = BOARD_W * EXPORT_SCALE;
  canvas.height = BOARD_H * EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
  drawBoard(ctx);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "vibeboard.png";
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast("Готово — PNG сохранён");
});

/* ---------- Старт ---------- */
window.addEventListener("resize", fitBoard);
fitBoard();
updateEmpty();