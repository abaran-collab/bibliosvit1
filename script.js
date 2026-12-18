/* =====================================================================
   БІБЛІОСВІТ — Налаштування Google Sheets та Google Forms
   ===================================================================== */
const CONFIG = {
  BOOKS_CSV_URL:
    "https://docs.google.com/spreadsheets/d/e/2PACX-1vQnvm5oVmKkn2ooJyz1hzvTOoDapMhtFlnq0bAtrKI_RB2FBdmVvw2Q2W4DS4QbDabA6lHDdVJR7Inj/pub?gid=0&single=true&output=csv",
  EVENTS_CSV_URL:
    "https://docs.google.com/spreadsheets/d/e/2PACX-1vQnvm5oVmKkn2ooJyz1hzvTOoDapMhtFlnq0bAtrKI_RB2FBdmVvw2Q2W4DS4QbDabA6lHDdVJR7Inj/pub?gid=1968799427&single=true&output=csv",

  REGISTRATION_FORM_URL:
    "https://docs.google.com/forms/d/e/1FAIpQLScujYTGhTPI5K5qSzURN6AFy1p6p4Sq0XT4Rogw0zu412PI2A/viewform?usp=dialog",
  BOOKING_FORM_URL:
    "https://docs.google.com/forms/d/e/1FAIpQLSdKZEUU5qNMIqa55RWLOtfgvSGRCZiL139up4mO9o0FwVVhig/viewform?usp=publish-editor",

  // Необов'язкові entry ID для автозаповнення Google Форми бронювання.
  // Якщо залишити порожніми (""), відкриється звичайна форма без вигаданих ID.
  BOOKING_ENTRY_IDS: {
    bookId: "",       // наприклад: "entry.123456789"
    bookTitle: "",    // наприклад: "entry.234567890"
    readerName: "",   // наприклад: "entry.345678901"
    ticketNumber: ""  // наприклад: "entry.456789012"
  },

  REQUIRED_BOOK_COLUMNS: ["ID", "Назва", "Автор", "Жанр", "Рік", "Опис", "URL_обкладинки", "Статус", "Новинка"],
  REQUIRED_EVENT_COLUMNS: ["ID", "Назва_події", "Дата", "Час", "Місце", "Опис", "URL_банера"],
  TICKET_STORAGE_KEY: "bibliosvit_last_ticket_seq_2026"
};

/* =====================================================================
   Стан застосунку
   ===================================================================== */
const state = {
  books: [],
  events: [],
  viewMode: "grid",
  selectedBookForBooking: null,
  currentTicket: null,
  qrInstance: null
};

/* =====================================================================
   Утиліти
   ===================================================================== */
function cleanText(value) {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeForSearch(value) {
  return cleanText(value).toLocaleLowerCase("uk-UA");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3000);
}

function withCacheBuster(url) {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}_ts=${Date.now()}`;
}

function buildCsvErrorMessage(err) {
  if (window.location.protocol === "file:") {
    return "Браузер може блокувати fetch() при відкритті через file://. Запустіть сайт через локальний сервер (наприклад, Live Server) або опублікуйте на GitHub Pages.";
  }
  return err?.message || "Не вдалося отримати дані з Google Таблиці. Перевірте інтернет-з’єднання та доступність таблиці.";
}

async function fetchAndParseCsv(url, requiredColumns, label) {
  if (typeof Papa === "undefined") {
    throw new Error("Бібліотека PapaParse не завантажилась. Перевірте інтернет-з’єднання.");
  }

  const response = await fetch(withCacheBuster(url), {
    method: "GET",
    mode: "cors",
    cache: "no-store"
  });

  if (!response.ok) {
    throw new Error(`Помилка сервера (${response.status}) під час завантаження «${label}».`);
  }

  const buffer = await response.arrayBuffer();
  const decoder = new TextDecoder("utf-8");
  const rawCsv = decoder.decode(buffer).replace(/^\uFEFF/, "");

  if (!rawCsv.trim()) {
    throw new Error(`Таблиця «${label}» порожня або тимчасово недоступна.`);
  }

  return new Promise((resolve, reject) => {
    Papa.parse(rawCsv, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => cleanText(header),
      transform: (value) => cleanText(value),
      complete: (results) => {
        const fields = (results.meta?.fields || []).map(cleanText);
        const missing = requiredColumns.filter((col) => !fields.includes(col));

        if (missing.length > 0) {
          reject(
            new Error(
              `У таблиці «${label}» відсутні обов’язкові стовпці: ${missing.join(", ")}.`
            )
          );
          return;
        }

        const rows = (results.data || []).filter((row) =>
          requiredColumns.some((col) => cleanText(row[col]) !== "")
        );
        resolve(rows);
      },
      error: (parseErr) => {
        reject(new Error(`Помилка обробки CSV «${label}»: ${parseErr.message}`));
      }
    });
  });
}

/* =====================================================================
   Завантаження Books CSV
   ===================================================================== */
async function loadBooks() {
  const statusEl = document.getElementById("catalogStatus");
  const gridEl = document.getElementById("catalogGrid");
  const newEl = document.getElementById("newArrivalsContainer");
  const countEl = document.getElementById("catalogCount");

  statusEl.innerHTML = `
    <div class="state-box">
      <div class="spinner" aria-hidden="true"></div>
      <p>Завантажуємо каталог книг із Google Таблиці…</p>
    </div>
  `;
  gridEl.innerHTML = "";
  newEl.innerHTML = `
    <div class="state-box">
      <div class="spinner" aria-hidden="true"></div>
      <p>Завантажуємо новинки…</p>
    </div>
  `;
  countEl.textContent = "Завантаження каталогу…";

  try {
    const rawBooks = await fetchAndParseCsv(
      CONFIG.BOOKS_CSV_URL,
      CONFIG.REQUIRED_BOOK_COLUMNS,
      "Books"
    );

    state.books = rawBooks.map((row) => ({
      id: cleanText(row["ID"]),
      title: cleanText(row["Назва"]),
      author: cleanText(row["Автор"]),
      genre: cleanText(row["Жанр"]),
      year: cleanText(row["Рік"]),
      yearNum: parseInt(cleanText(row["Рік"]), 10) || 0,
      description: cleanText(row["Опис"]),
      coverUrl: cleanText(row["URL_обкладинки"]),
      status: normalizeForSearch(row["Статус"]) === "заброньована" ? "Заброньована" : "Вільна",
      isNew: normalizeForSearch(row["Новинка"]) === "так"
    }));

    statusEl.innerHTML = "";
    populateGenreFilter();
    renderNewArrivals();
    applyCatalogFilters();
    updateStats();
  } catch (err) {
    state.books = [];
    updateStats();
    const message = buildCsvErrorMessage(err);
    statusEl.innerHTML = `
      <div class="state-box error">
        <h4>Не вдалося завантажити каталог книг</h4>
        <p>${escapeHtml(message)}</p>
        <button type="button" class="btn btn-primary btn-sm" id="retryBooksBtn">Спробувати ще раз</button>
      </div>
    `;
    newEl.innerHTML = `
      <div class="state-box error">
        <p>Новинки тимчасово недоступні, оскільки не завантажилася база книг.</p>
      </div>
    `;
    countEl.textContent = "Каталог тимчасово недоступний";
    document.getElementById("retryBooksBtn")?.addEventListener("click", loadBooks);
  }
}

/* =====================================================================
   Завантаження Events CSV
   ===================================================================== */
async function loadEvents() {
  const statusEl = document.getElementById("eventsStatus");
  const gridEl = document.getElementById("eventsGrid");

  statusEl.innerHTML = `
    <div class="state-box">
      <div class="spinner" aria-hidden="true"></div>
      <p>Завантажуємо події з Google Таблиці…</p>
    </div>
  `;
  gridEl.innerHTML = "";

  try {
    const rawEvents = await fetchAndParseCsv(
      CONFIG.EVENTS_CSV_URL,
      CONFIG.REQUIRED_EVENT_COLUMNS,
      "Events"
    );

    state.events = rawEvents.map((row) => ({
      id: cleanText(row["ID"]),
      title: cleanText(row["Назва_події"]),
      date: cleanText(row["Дата"]),
      time: cleanText(row["Час"]),
      place: cleanText(row["Місце"]),
      description: cleanText(row["Опис"]),
      bannerUrl: cleanText(row["URL_банера"])
    }));

    statusEl.innerHTML = "";
    renderEvents();
    updateStats();
  } catch (err) {
    state.events = [];
    updateStats();
    const message = buildCsvErrorMessage(err);
    statusEl.innerHTML = `
      <div class="state-box error">
        <h4>Не вдалося завантажити події</h4>
        <p>${escapeHtml(message)}</p>
        <button type="button" class="btn btn-primary btn-sm" id="retryEventsBtn">Спробувати ще раз</button>
      </div>
    `;
    document.getElementById("retryEventsBtn")?.addEventListener("click", loadEvents);
  }
}

/* =====================================================================
   Рендеринг карток книг та новинок
   ===================================================================== */
function createCoverHtml(book) {
  const safeTitle = escapeHtml(book.title);
  const safeAuthor = escapeHtml(book.author);

  if (!book.coverUrl) {
    return `
      <div class="cover-placeholder">
        <span class="cover-placeholder-icon" aria-hidden="true">✦</span>
        <span class="cover-placeholder-title">${safeTitle}</span>
        <span class="cover-placeholder-author">${safeAuthor}</span>
      </div>
    `;
  }

  return `
    <img
      src="${escapeHtml(book.coverUrl)}"
      alt="Обкладинка книги «${safeTitle}»"
      class="book-cover"
      loading="lazy"
      onerror="this.outerHTML = '<div class=\\'cover-placeholder\\'><span class=\\'cover-placeholder-icon\\'>✦</span><span class=\\'cover-placeholder-title\\'>${safeTitle.replace(/'/g, "\\'")}</span><span class=\\'cover-placeholder-author\\'>${safeAuthor.replace(/'/g, "\\'")}</span></div>';"
    />
  `;
}

function createBookCardHtml(book) {
  const isBooked = book.status === "Заброньована";
  const statusBadgeClass = isBooked ? "badge-booked" : "badge-available";

  return `
    <article class="book-card" data-book-id="${escapeHtml(book.id)}">
      <div class="book-cover-wrap">
        ${createCoverHtml(book)}
        <div class="book-badges">
          <span class="badge ${statusBadgeClass}">${escapeHtml(book.status)}</span>
          ${book.isNew ? `<span class="badge badge-new">Новинка</span>` : ""}
        </div>
      </div>
      <div class="book-body">
        <div class="book-meta">
          <span>${escapeHtml(book.genre || "Без жанру")}</span>
          <span>${escapeHtml(book.year || "—")}</span>
        </div>
        <h3 class="book-title">${escapeHtml(book.title)}</h3>
        <p class="book-author">${escapeHtml(book.author)}</p>
        <p class="book-desc">${escapeHtml(book.description || "Опис готується.")}</p>
        <div class="book-actions">
          <button type="button" class="btn btn-secondary" data-action="details" data-id="${escapeHtml(book.id)}">
            Детальніше
          </button>
          <button
            type="button"
            class="btn btn-primary"
            data-action="book"
            data-id="${escapeHtml(book.id)}"
            ${isBooked ? "disabled" : ""}
          >
            ${isBooked ? "Заброньована" : "Забронювати"}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderNewArrivals() {
  const container = document.getElementById("newArrivalsContainer");
  const newBooks = state.books.filter((b) => b.isNew);

  if (newBooks.length === 0) {
    container.innerHTML = `
      <div class="state-box">
        <p>Наразі немає книг із позначкою «Новинка: Так».</p>
      </div>
    `;
    return;
  }

  container.innerHTML = newBooks.map(createBookCardHtml).join("");
}

function populateGenreFilter() {
  const select = document.getElementById("genreFilter");
  const prevValue = select.value;
  const genres = [...new Set(state.books.map((b) => b.genre).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "uk")
  );

  select.innerHTML = `<option value="">Усі жанри</option>` +
    genres.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");

  if (genres.includes(prevValue)) {
    select.value = prevValue;
  }
}

function applyCatalogFilters() {
  const query = normalizeForSearch(document.getElementById("searchInput").value);
  const genre = document.getElementById("genreFilter").value;
  const status = document.getElementById("statusFilter").value;
  const sortBy = document.getElementById("sortSelect").value;

  const gridEl = document.getElementById("catalogGrid");
  const statusEl = document.getElementById("catalogStatus");
  const countEl = document.getElementById("catalogCount");

  let filtered = state.books.filter((book) => {
    const matchesQuery =
      !query ||
      normalizeForSearch(book.title).includes(query) ||
      normalizeForSearch(book.author).includes(query) ||
      normalizeForSearch(book.genre).includes(query);

    const matchesGenre = !genre || book.genre === genre;
    const matchesStatus = !status || book.status === status;

    return matchesQuery && matchesGenre && matchesStatus;
  });

  switch (sortBy) {
    case "title-asc":
      filtered.sort((a, b) => a.title.localeCompare(b.title, "uk"));
      break;
    case "title-desc":
      filtered.sort((a, b) => b.title.localeCompare(a.title, "uk"));
      break;
    case "year-desc":
      filtered.sort((a, b) => b.yearNum - a.yearNum);
      break;
    case "year-asc":
      filtered.sort((a, b) => a.yearNum - b.yearNum);
      break;
    default:
      break;
  }

  countEl.textContent = `Знайдено книг: ${filtered.length} з ${state.books.length}`;

  if (filtered.length === 0) {
    gridEl.innerHTML = "";
    statusEl.innerHTML = `
      <div class="state-box">
        <h4>Нічого не знайдено</h4>
        <p>Спробуйте змінити пошуковий запит або скинути фільтри.</p>
      </div>
    `;
    return;
  }

  statusEl.innerHTML = "";
  gridEl.classList.toggle("list-view", state.viewMode === "list");
  gridEl.innerHTML = filtered.map(createBookCardHtml).join("");
}

/* =====================================================================
   Рендеринг подій
   ===================================================================== */
function parseEventDate(dateStr) {
  const clean = cleanText(dateStr);
  if (!clean) return null;

  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const d = new Date(`${clean}T23:59:59`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // DD.MM.YYYY
  const match = clean.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (match) {
    const [, day, month, year] = match;
    const d = new Date(Number(year), Number(month) - 1, Number(day), 23, 59, 59);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const fallback = new Date(clean);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function renderEvents() {
  const gridEl = document.getElementById("eventsGrid");
  if (state.events.length === 0) {
    gridEl.innerHTML = `
      <div class="state-box">
        <p>Наразі запланованих подій немає.</p>
      </div>
    `;
    return;
  }

  const now = new Date();
  gridEl.innerHTML = state.events
    .map((ev) => {
      const parsedDate = parseEventDate(ev.date);
      const isUpcoming = parsedDate && parsedDate >= now;
      const safeTitle = escapeHtml(ev.title);

      const bannerHtml = ev.bannerUrl
        ? `<img src="${escapeHtml(ev.bannerUrl)}" alt="Банер події «${safeTitle}»" class="event-banner" loading="lazy" onerror="this.outerHTML='<div class=\\'event-placeholder\\'><span>✦</span><strong>БібліоСвіт</strong></div>';" />`
        : `<div class="event-placeholder"><span>✦</span><strong>БібліоСвіт</strong></div>`;

      return `
        <article class="event-card">
          <div class="event-banner-wrap">
            ${bannerHtml}
            ${isUpcoming ? `<span class="event-upcoming-badge">Найближча подія</span>` : ""}
          </div>
          <div class="event-body">
            <h3 class="event-title">${safeTitle}</h3>
            <div class="event-meta">
              <span><strong>Дата:</strong> ${escapeHtml(ev.date || "Уточнюється")}</span>
              <span><strong>Час:</strong> ${escapeHtml(ev.time || "Уточнюється")}</span>
              <span><strong>Місце:</strong> ${escapeHtml(ev.place || "Ліцейна бібліотека")}</span>
            </div>
            <p class="event-desc">${escapeHtml(ev.description || "")}</p>
          </div>
        </article>
      `;
    })
    .join("");
}

function updateStats() {
  const totalBooks = state.books.length;
  const availableBooks = state.books.filter((b) => b.status === "Вільна").length;
  const newBooks = state.books.filter((b) => b.isNew).length;
  const totalEvents = state.events.length;

  document.getElementById("statTotalBooks").textContent = totalBooks || "0";
  document.getElementById("statAvailableBooks").textContent = availableBooks || "0";
  document.getElementById("statNewBooks").textContent = newBooks || "0";
  document.getElementById("statEvents").textContent = totalEvents || "0";
}

/* =====================================================================
   Модальні вікна: деталі книги та бронювання
   ===================================================================== */
function openModal(id) {
  const overlay = document.getElementById(id);
  if (!overlay) return;
  overlay.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal(id) {
  const overlay = document.getElementById(id);
  if (!overlay) return;
  overlay.hidden = true;
  if (document.querySelectorAll(".modal-overlay:not([hidden])").length === 0) {
    document.body.style.overflow = "";
  }
}

function openBookDetails(bookId) {
  const book = state.books.find((b) => b.id === bookId);
  if (!book) return;

  const isBooked = book.status === "Заброньована";
  const body = document.getElementById("bookModalBody");
  body.innerHTML = `
    <div class="modal-book-cover">${createCoverHtml(book)}</div>
    <div class="modal-book-info">
      <div class="modal-book-meta">
        <span class="badge ${isBooked ? "badge-booked" : "badge-available"}">${escapeHtml(book.status)}</span>
        ${book.isNew ? `<span class="badge badge-new">Новинка</span>` : ""}
        <span class="badge" style="background:var(--bg-alt);color:var(--primary);">${escapeHtml(book.id)}</span>
      </div>
      <h2 id="bookModalTitle">${escapeHtml(book.title)}</h2>
      <p class="modal-book-author">${escapeHtml(book.author)} · ${escapeHtml(book.genre)} · ${escapeHtml(book.year)}</p>
      <p class="modal-book-desc">${escapeHtml(book.description || "Опис відсутній.")}</p>
      <button
        type="button"
        class="btn btn-primary"
        id="modalBookNowBtn"
        ${isBooked ? "disabled" : ""}
      >
        ${isBooked ? "Книга вже заброньована" : "Забронювати цю книгу"}
      </button>
    </div>
  `;

  openModal("bookModal");

  document.getElementById("modalBookNowBtn")?.addEventListener("click", () => {
    closeModal("bookModal");
    openBookingModal(book.id);
  });
}

function buildBookingFormUrl(book, readerName, ticketNumber) {
  const ids = CONFIG.BOOKING_ENTRY_IDS;
  const hasEntryIds = ids.bookId || ids.bookTitle || ids.readerName || ids.ticketNumber;
  if (!hasEntryIds) return CONFIG.BOOKING_FORM_URL;

  const url = new URL(CONFIG.BOOKING_FORM_URL);
  url.searchParams.set("usp", "pp_url");
  if (ids.bookId) url.searchParams.set(ids.bookId, book.id);
  if (ids.bookTitle) url.searchParams.set(ids.bookTitle, book.title);
  if (ids.readerName && readerName) url.searchParams.set(ids.readerName, readerName);
  if (ids.ticketNumber && ticketNumber) url.searchParams.set(ids.ticketNumber, ticketNumber);
  return url.toString();
}

function updateBookingLink() {
  const book = state.selectedBookForBooking;
  if (!book) return;
  const readerName = cleanText(document.getElementById("bookingReaderName").value);
  const ticketNumber = cleanText(document.getElementById("bookingTicketNumber").value);
  const link = document.getElementById("openBookingFormBtn");
  link.href = buildBookingFormUrl(book, readerName, ticketNumber);
}

function openBookingModal(bookId) {
  const book = state.books.find((b) => b.id === bookId);
  if (!book || book.status === "Заброньована") return;

  state.selectedBookForBooking = book;
  document.getElementById("bookingBookTitle").textContent = book.title;
  document.getElementById("bookingBookId").textContent = book.id;

  const nameInput = document.getElementById("bookingReaderName");
  const ticketInput = document.getElementById("bookingTicketNumber");
  if (state.currentTicket) {
    if (!nameInput.value) nameInput.value = state.currentTicket.name;
    if (!ticketInput.value) ticketInput.value = state.currentTicket.number;
  }

  const ids = CONFIG.BOOKING_ENTRY_IDS;
  const hasAnyId = Boolean(ids.bookId || ids.bookTitle || ids.readerName || ids.ticketNumber);
  document.getElementById("bookingHint").innerHTML = hasAnyId
    ? "Дані книги та читача будуть автоматично підставлені у <strong>Google Форму бронювання</strong>."
    : "Натисніть кнопку нижче, щоб відкрити справжню <strong>Google Форму бронювання</strong>. Заповніть у ній поля <em>ID_книги, Назва_книги, ПІБ_читача, Номер_квитка</em>.";

  updateBookingLink();
  openModal("bookingModal");
}

/* =====================================================================
   Генератор електронного читацького квитка + QR + PNG
   ===================================================================== */
function generateTicketNumber() {
  const saved = parseInt(localStorage.getItem(CONFIG.TICKET_STORAGE_KEY) || "0", 10) || 0;
  const next = saved + 1;
  localStorage.setItem(CONFIG.TICKET_STORAGE_KEY, String(next));
  return `LIB-2026-${String(next).padStart(3, "0")}`;
}

function formatTodayUa() {
  return new Date().toLocaleDateString("uk-UA", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

function renderQrCode(ticketNumber) {
  const box = document.getElementById("ticketQrCode");
  box.innerHTML = "";
  if (typeof QRCode === "undefined") {
    box.innerHTML = `<span style="font-size:10px;color:#1B3A2D;text-align:center;">QR недоступний</span>`;
    return;
  }
  state.qrInstance = new QRCode(box, {
    text: ticketNumber,
    width: 100,
    height: 100,
    colorDark: "#1B3A2D",
    colorLight: "#FFFFFF",
    correctLevel: QRCode.CorrectLevel.M
  });
}

function updateTicketPreview(name, studentClass, ticketNumber, dateStr) {
  state.currentTicket = { name, studentClass, number: ticketNumber, date: dateStr };
  document.getElementById("previewName").textContent = name || "Введіть ПІБ вище";
  document.getElementById("previewClass").textContent = studentClass || "—";
  document.getElementById("previewDate").textContent = dateStr || formatTodayUa();
  document.getElementById("previewNumber").textContent = ticketNumber;
  renderQrCode(ticketNumber);
}

function downloadTicketAsPng() {
  const ticket = state.currentTicket;
  if (!ticket) return;

  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 520;
  const ctx = canvas.getContext("2d");

  // Фон
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, "#1B3A2D");
  grad.addColorStop(1, "#244C3B");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Золота рамка
  ctx.strokeStyle = "#C29D59";
  ctx.lineWidth = 8;
  ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

  // Логотип БС
  ctx.fillStyle = "#C29D59";
  ctx.fillRect(62, 62, 76, 76);
  ctx.fillStyle = "#1B3A2D";
  ctx.font = "bold 36px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("БС", 100, 102);

  // Заголовок
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#F9F6F0";
  ctx.font = "bold 46px Georgia, serif";
  ctx.fillText("БібліоСвіт", 160, 58);

  ctx.fillStyle = "#C29D59";
  ctx.font = "600 18px Inter, Arial, sans-serif";
  ctx.fillText("ЕЛЕКТРОННИЙ ЧИТАЦЬКИЙ КВИТОК", 160, 114);

  // Поля
  ctx.fillStyle = "rgba(249,246,240,0.68)";
  ctx.font = "600 16px Inter, Arial, sans-serif";
  ctx.fillText("ЧИТАЧ", 62, 198);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 30px Inter, Arial, sans-serif";
  ctx.fillText(ticket.name || "—", 62, 224);

  ctx.fillStyle = "rgba(249,246,240,0.68)";
  ctx.font = "600 16px Inter, Arial, sans-serif";
  ctx.fillText("КЛАС", 62, 294);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 26px Inter, Arial, sans-serif";
  ctx.fillText(ticket.studentClass || "—", 62, 320);

  ctx.fillStyle = "rgba(249,246,240,0.68)";
  ctx.font = "600 16px Inter, Arial, sans-serif";
  ctx.fillText("ДАТА СТВОРЕННЯ", 240, 294);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 26px Inter, Arial, sans-serif";
  ctx.fillText(ticket.date || formatTodayUa(), 240, 320);

  ctx.fillStyle = "rgba(249,246,240,0.68)";
  ctx.font = "600 16px Inter, Arial, sans-serif";
  ctx.fillText("НОМЕР КВИТКА", 62, 392);
  ctx.fillStyle = "#C29D59";
  ctx.font = "bold 36px ui-monospace, Menlo, monospace";
  ctx.fillText(ticket.number, 62, 418);

  // QR-код
  const qrBox = document.getElementById("ticketQrCode");
  const qrCanvas = qrBox.querySelector("canvas");
  const qrImg = qrBox.querySelector("img");

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(674, 150, 224, 224);

  if (qrCanvas) {
    ctx.drawImage(qrCanvas, 690, 166, 192, 192);
  } else if (qrImg && qrImg.complete) {
    ctx.drawImage(qrImg, 690, 166, 192, 192);
  }

  ctx.fillStyle = "rgba(249,246,240,0.8)";
  ctx.font = "500 15px Inter, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("QR містить номер квитка", 786, 398);

  const link = document.createElement("a");
  link.download = `bibliosvit-${ticket.number}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  showToast("Квиток завантажено у форматі PNG");
}

async function copyToClipboard(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast(`Скопіюйте вручну: ${text}`);
  }
}

/* =====================================================================
   Ініціалізація
   ===================================================================== */
function initRevealAnimations() {
  document.documentElement.classList.add("js-reveal-ready");
  const items = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    items.forEach((el) => el.classList.add("in-view"));
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in-view");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.1 }
  );
  items.forEach((el) => observer.observe(el));
}

document.addEventListener("DOMContentLoaded", () => {
  // Рік у футері
  document.getElementById("currentYear").textContent = String(new Date().getFullYear());

  // Мобільне меню
  const navToggle = document.getElementById("navToggle");
  const mainNav = document.getElementById("mainNav");
  nav