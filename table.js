/*! Meridian table.js v0.1.1 · se sirve desde /meridian/table.js · NO COPIAR (ESTANDAR §11.11)
 *
 * Orden y filtro de tablas, por atributos (no hay nada que configurar en JavaScript):
 *
 *   <table class="table" data-table="meetings">           ← activa la tabla; el id guarda el orden (por página)
 *     <thead><tr>
 *       <th>Nombre</th>                                    ← todas las columnas ordenan…
 *       <th class="text-right" data-type="number">Duración</th>   ← …el tipo se detecta (data-type lo fuerza: text | number | date)
 *       <th data-sort="author">Autor</th>                  ← data-sort en un <th> es el nombre de la columna (para data-<nombre> en filas y listas)
 *       <th data-nosort>Notas</th>                         ← esta no ordena (una columna sin texto, la de acciones, tampoco)
 *       <th data-first="desc">Último</th>                  ← sentido del primer clic (por defecto: texto A→Z; números y fechas, de mayor a menor)
 *     </tr></thead>
 *     <tbody><tr><td data-sort="1250.5">1.250,5 s</td>…    ← data-sort en una <td> es el valor con que se ordena (si no, su texto)
 *
 * Atributos de la <table>:
 *   data-table-filter="#caja"    <input> que filtra las filas (sin distinguir mayúsculas ni tildes); una fila puede traer data-filter con su texto
 *   data-table-list="#lista"     lista del celular que comparte datos: sus hijos ordenan y filtran igual (cada hijo trae data-<columna>, p. ej. data-name)
 *   data-table-picker="#orden"   <select> del celular: sus option value son los nombres de columna; ordena y se mantiene al día
 *   data-table-default="col:dir" orden inicial si el usuario no eligió uno (col = nombre o posición; dir = asc | desc)
 *   data-table-remember="false" no recuerda el orden elegido (por defecto sí): útil si el orden original importa y no debe quedar «trastocado»
 *
 * Tres clics en una columna: primer sentido → el contrario → orden original. Los vacíos van siempre al final. El orden elegido se recuerda
 * (localStorage `meridian-table:<ruta>:<id>`). Si las filas cambian (htmx, JavaScript propio), el orden y el filtro se vuelven a aplicar solos.
 *
 * Eventos (en la <table>): `table:sort` {detail: {column, dir}} y `table:filter` {detail: {shown, total}}.
 * API: MeridianTable.init(root?) · sort(table, column, dir) (dir "asc" | "desc" | null = original) · refresh(table) · state(table)
 */
(() => {
  if (window.MeridianTable) return;
  const tables = new WeakMap(); // table → estado interno
  const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  // ───────── Valores y tipos ─────────
  const NUM_PLAIN = /^[−+-]?\d+(\.\d+)?$/;
  const NUM_CL = /^[−+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?\s*[%a-zA-Z°$€]*$/;
  const DATE_CL = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
  const DATE_ISO = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?/;
  const toNumber = (v) => {
    const s = v.trim().replace("−", "-");
    if (NUM_PLAIN.test(s)) return Number(s);
    if (NUM_CL.test(s)) {
      const m = s.match(/^[+-]?[\d.,]+/);
      return m ? Number(m[0].replace(/\./g, "").replace(",", ".")) : NaN;
    }
    return NaN;
  };
  const toDate = (v) => {
    const s = v.trim();
    const c = s.match(DATE_CL);
    if (c) {
      const p = (n) => String(n).padStart(2, "0");
      return `${c[3]}-${p(c[2])}-${p(c[1])}T${p(c[4] || 0)}:${c[5] || "00"}:${c[6] || "00"}`;
    }
    return DATE_ISO.test(s) ? s.replace(" ", "T") : "";
  };

  function cellValue(row, col, key) {
    if (row.cells) {
      const cell = row.cells[col.index];
      if (cell && cell.dataset.sort !== undefined) return cell.dataset.sort;
      if (key && row.dataset[key] !== undefined) return row.dataset[key];
      return cell ? cell.textContent.trim() : "";
    }
    return key && row.dataset[key] !== undefined ? row.dataset[key] : "";
  }

  function detectType(st, col) {
    if (col.th.dataset.type) return col.th.dataset.type;
    const values = [...st.body.rows].map((r) => cellValue(r, col, col.name)).filter((v) => v !== "");
    if (!values.length) return "text";
    if (values.every((v) => !Number.isNaN(toNumber(v)))) return "number";
    if (values.every((v) => toDate(v))) return "date";
    return "text";
  }

  const comparator = (type) => {
    if (type === "number") return (a, b) => toNumber(a) - toNumber(b);
    if (type === "date") return (a, b) => (toDate(a) < toDate(b) ? -1 : toDate(a) > toDate(b) ? 1 : 0);
    return (a, b) => fold(a).localeCompare(fold(b), "es", { numeric: true });
  };

  // ───────── Orden ─────────
  const storageKey = (st) => `meridian-table:${location.pathname}:${st.id}`;
  const load = (st) => { if (!st.remember) return null; try { return JSON.parse(localStorage.getItem(storageKey(st))); } catch { return null; } };
  const save = (st, s) => { if (!st.remember) return; try { s ? localStorage.setItem(storageKey(st), JSON.stringify(s)) : localStorage.removeItem(storageKey(st)); } catch { /* sin almacenamiento */ } };

  const findCol = (st, ref) => st.cols.find((c) => c.name === ref || String(c.index) === String(ref));

  function containers(st) {
    return [st.body, st.list].filter(Boolean);
  }

  function stamp(container) {
    // el orden original: cada hijo se numera la primera vez que se ve (los nuevos van después)
    let n = Number(container.dataset.tableCount || 0);
    for (const el of container.children) if (el.dataset.tableOrig === undefined) el.dataset.tableOrig = String(n++);
    container.dataset.tableCount = String(n);
  }

  function applySort(st) {
    st.busy = true;
    const s = st.sort;
    const col = s && findCol(st, s.column);
    for (const container of containers(st)) {
      stamp(container);
      const rows = [...container.children];
      if (!col) rows.sort((a, b) => a.dataset.tableOrig - b.dataset.tableOrig);
      else {
        const cmp = comparator(col.type ??= detectType(st, col));
        const sign = s.dir === "desc" ? -1 : 1;
        const val = (r) => cellValue(r, col, col.name);
        rows.sort((a, b) => {
          const x = val(a), y = val(b);
          if (x === "" && y !== "") return 1; // vacíos siempre al final
          if (y === "" && x !== "") return -1;
          return cmp(x, y) * sign || a.dataset.tableOrig - b.dataset.tableOrig;
        });
      }
      container.append(...rows);
    }
    for (const c of st.cols) {
      if (col && c === col) c.th.setAttribute("aria-sort", s.dir === "desc" ? "descending" : "ascending");
      else c.th.removeAttribute("aria-sort");
    }
    if (st.picker) st.picker.value = col ? col.name : "";
    st.watch?.takeRecords(); // lo que movimos nosotros no cuenta como cambio
    st.busy = false;
  }

  function firstDir(st, col) {
    if (col.th.dataset.first === "asc" || col.th.dataset.first === "desc") return col.th.dataset.first;
    col.type ??= detectType(st, col);
    return col.type === "text" ? "asc" : "desc";
  }

  function sort(table, column, dir) {
    const st = tables.get(table);
    if (!st) return;
    const col = column == null ? null : findCol(st, column);
    st.sort = col && dir ? { column: col.name, dir } : null;
    save(st, st.sort);
    applySort(st);
    table.dispatchEvent(new CustomEvent("table:sort", { detail: { column: st.sort?.column ?? null, dir: st.sort?.dir ?? null } }));
  }

  function clickColumn(st, col) {
    const cur = st.sort && st.sort.column === col.name ? st.sort.dir : null;
    const first = firstDir(st, col);
    const second = first === "asc" ? "desc" : "asc";
    sort(st.table, col.name, cur === null ? first : cur === first ? second : null);
  }

  // ───────── Filtro ─────────
  function applyFilter(st) {
    if (!st.filter) return;
    const q = fold(st.filter.value.trim());
    let shown = 0, total = 0;
    st.busy = true;
    for (const container of containers(st)) {
      for (const el of container.children) {
        const hit = !q || fold(el.dataset.filter ?? el.textContent).includes(q);
        el.hidden = !hit;
        if (container === st.body) { total++; if (hit) shown++; }
      }
    }
    st.busy = false;
    st.table.dispatchEvent(new CustomEvent("table:filter", { detail: { shown, total } }));
  }

  // ───────── Activar una tabla ─────────
  const CHEVRON = '<svg class="icon sort-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  function setup(table) {
    if (tables.has(table) || !table.tHead || !table.tBodies[0]) return;
    const q = (sel) => (sel ? document.querySelector(sel) : null);
    const st = {
      table,
      id: table.dataset.table || table.id || "tabla",
      body: table.tBodies[0],
      list: q(table.dataset.tableList),
      filter: q(table.dataset.tableFilter),
      picker: q(table.dataset.tablePicker),
      remember: table.dataset.tableRemember !== "false",
      cols: [],
      sort: null,
      busy: false,
    };
    tables.set(table, st);
    [...table.tHead.rows[table.tHead.rows.length - 1].cells].forEach((th, index) => {
      if (th.dataset.nosort !== undefined || !th.textContent.trim()) return;
      const col = { th, index, name: th.dataset.sort || String(index), type: undefined };
      st.cols.push(col);
      th.classList.add("sortable-th");
      th.tabIndex = 0;
      th.insertAdjacentHTML("beforeend", CHEVRON);
      th.addEventListener("click", () => clickColumn(st, col));
      th.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); clickColumn(st, col); }
      });
    });
    st.picker?.addEventListener("change", () => {
      const col = findCol(st, st.picker.value);
      if (col) sort(table, col.name, firstDir(st, col));
      else sort(table, null, null);
    });
    st.filter?.addEventListener("input", () => applyFilter(st));
    // el orden elegido, o el de data-table-default
    const saved = load(st);
    const def = table.dataset.tableDefault?.split(":");
    st.sort = saved && findCol(st, saved.column) ? saved : def && findCol(st, def[0]) ? { column: findCol(st, def[0]).name, dir: def[1] === "desc" ? "desc" : "asc" } : null;
    applySort(st);
    applyFilter(st);
    // si las filas cambian (htmx, JavaScript propio), se reaplica
    let queued = false;
    const watch = (st.watch = new MutationObserver(() => {
      if (st.busy || queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; for (const c of st.cols) c.type = c.th.dataset.type; applySort(st); applyFilter(st); });
    }));
    watch.observe(st.body, { childList: true });
    if (st.list) watch.observe(st.list, { childList: true });
  }

  function init(root = document) {
    root.querySelectorAll("table[data-table]").forEach(setup);
  }

  window.MeridianTable = {
    init,
    sort,
    refresh(table) {
      const st = tables.get(table);
      if (st) { for (const c of st.cols) c.type = c.th.dataset.type; applySort(st); applyFilter(st); }
    },
    state(table) {
      const st = tables.get(table);
      return st ? { sort: st.sort && { ...st.sort } } : null;
    },
  };

  // Tablas que aparecen después (JavaScript propio, htmx): se activan solas.
  const start = () => {
    init();
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; init(); });
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
