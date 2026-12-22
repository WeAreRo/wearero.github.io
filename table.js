/*! Meridian table.js v0.2.0 · se sirve desde /meridian/table.js · NO COPIAR (ESTANDAR §11.11)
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
 *   data-table-facet="#estado,#persona"  <select> con las opciones que define la app (la vacía = «todos», no filtra), o un grupo de casillas (selección múltiple, ver abajo).
 *                                Cada fila trae data-facet-<nombre>="valor" (varios valores separados por espacio); <nombre> es el data-facet del control o, si no, su name o id.
 *                                Las facetas, el rango y el texto se combinan en AND
 *   Selección múltiple: <details class="multi" id="persona" data-facet-group data-match="all|any"> con <input type="checkbox" value="ana"> dentro. `data-match="all"`: la fila debe
 *                                tener TODOS los valores marcados («estuvieron Ana y Beto»); `any` (por defecto): al menos uno. Lo decide la app. `[data-multi-label]` dentro del <summary>
 *                                muestra lo elegido («Ana y Beto» / «Ana o Beto»); en la URL van separados por coma (?persona=ana,beto)
 *   data-table-range="fecha:#desde,#hasta"  columna de fechas (nombre o posición) y los dos campos aaaa-mm-dd (los de calendario.js); cualquiera puede quedar vacío
 *   data-table-filter-url        guarda texto, facetas y rango en la URL (?q=…&estado=…&desde=…, con replaceState) y los lee al cargar; el nombre del parámetro es el name o id del control
 *   data-table-count="#cuenta"   elemento que muestra «N de M»        data-table-clear="#quitar"  botón «Quitar filtros» (queda oculto mientras no haya nada activo)
 *   data-table-empty="#vacio"    elemento que se muestra cuando hay filas pero el filtro no deja ninguna
 *   data-table-list="#lista"     lista del celular que comparte datos: sus hijos ordenan y filtran igual (cada hijo trae data-<columna>, p. ej. data-name)
 *   data-table-picker="#orden"   <select> del celular: sus option value son los nombres de columna; ordena y se mantiene al día
 *   data-table-default="col:dir" orden inicial si el usuario no eligió uno (col = nombre o posición; dir = asc | desc)
 *   data-table-remember="false" no recuerda el orden elegido (por defecto sí): útil si el orden original importa y no debe quedar «trastocado»
 *
 * Tres clics en una columna: primer sentido → el contrario → orden original. Los vacíos van siempre al final. El orden elegido se recuerda
 * (localStorage `meridian-table:<ruta>:<id>`). Si las filas cambian (htmx, JavaScript propio), el orden y el filtro se vuelven a aplicar solos.
 *
 * Eventos (en la <table>): `table:sort` {detail: {column, dir}} y `table:filter` {detail: {shown, total, active}} (active = cuántos filtros tienen valor).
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
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const ctrlName = (el) => el.dataset.facet || el.name || el.id;

  const isGroup = (el) => el.hasAttribute("data-facet-group");
  const facetValues = (el) => (isGroup(el) ? [...el.querySelectorAll('input[type="checkbox"]:checked')].map((i) => i.value) : el.value ? [el.value] : []);
  const setFacetValues = (el, values) => {
    if (isGroup(el)) el.querySelectorAll('input[type="checkbox"]').forEach((i) => { i.checked = values.includes(i.value); });
    else el.value = values[0] ?? "";
  };
  function facetLabel(c) {
    const out = c.el.querySelector("[data-multi-label]");
    if (!out) return;
    const names = [...c.el.querySelectorAll('input[type="checkbox"]:checked')].map((i) => (i.closest("label")?.textContent || i.value).trim());
    const base = out.dataset.multiLabel || "Todas";
    out.textContent = names.length ? names.join(c.all ? " y " : " o ") : base;
  }

  function controls(st) {
    const f = st.facets.map((el) => ({ el, name: ctrlName(el), values: facetValues(el), all: el.dataset.match === "all" }));
    const r = st.range ? { col: findCol(st, st.range.col), from: st.range.from?.value.trim() || "", to: st.range.to?.value.trim() || "" } : null;
    return { f, r };
  }

  function applyFilter(st) {
    if (!st.filter && !st.facets.length && !st.range) return;
    const q = st.filter ? fold(st.filter.value.trim()) : "";
    const { f, r } = controls(st);
    const from = r && ISO.test(r.from) ? r.from : "";
    const to = r && ISO.test(r.to) ? r.to : "";
    for (const c of f) if (isGroup(c.el)) facetLabel(c);
    const active = (q ? 1 : 0) + f.filter((c) => c.values.length).length + (from ? 1 : 0) + (to ? 1 : 0);
    let shown = 0, total = 0;
    st.busy = true;
    for (const container of containers(st)) {
      for (const el of container.children) {
        let hit = !q || fold(el.dataset.filter ?? el.textContent).includes(q);
        for (const c of f) {
          if (!hit || !c.values.length) continue;
          const have = (el.getAttribute(`data-facet-${c.name}`) || "").split(/\s+/);
          hit = c.all ? c.values.every((v) => have.includes(v)) : c.values.some((v) => have.includes(v));
        }
        if (hit && (from || to) && r.col) {
          const day = toDate(cellValue(el, r.col, r.col.name)).slice(0, 10);
          hit = !!day && (!from || day >= from) && (!to || day <= to);
        }
        el.hidden = !hit;
        if (container === st.body) { total++; if (hit) shown++; }
      }
    }
    st.busy = false;
    if (st.count) st.count.textContent = `${shown} de ${total}`;
    if (st.clear) st.clear.hidden = !active;
    if (st.empty) st.empty.hidden = !(total && !shown);
    if (st.urlState) writeUrl(st, q ? st.filter.value.trim() : "", f, from, to);
    st.table.dispatchEvent(new CustomEvent("table:filter", { detail: { shown, total, active } }));
  }

  // El estado de los filtros en la URL (opt-in): se lee una vez al activar la tabla y se escribe sin recargar ni llenar el historial
  function readUrl(st) {
    const p = new URLSearchParams(location.search);
    const put = (el, key) => { if (el && p.has(key)) el.value = p.get(key); };
    put(st.filter, "q");
    for (const el of st.facets) if (p.has(ctrlName(el))) setFacetValues(el, p.get(ctrlName(el)).split(",").filter(Boolean));
    if (st.range) { put(st.range.from, ctrlName(st.range.from)); put(st.range.to, ctrlName(st.range.to)); }
  }

  function writeUrl(st, text, f, from, to) {
    const p = new URLSearchParams(location.search);
    const set = (key, v) => (v ? p.set(key, v) : p.delete(key));
    if (st.filter) set("q", text);
    for (const c of f) set(c.name, c.values.join(","));
    if (st.range) { set(ctrlName(st.range.from), from); set(ctrlName(st.range.to), to); }
    const qs = p.toString().replace(/%2C/g, ","); // las comas se dejan legibles
    const url = location.pathname + (qs ? `?${qs}` : "") + location.hash;
    if (url !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", url);
  }

  function clearFilters(st) {
    if (st.filter) st.filter.value = "";
    for (const el of st.facets) setFacetValues(el, []);
    if (st.range) { if (st.range.from) st.range.from.value = ""; if (st.range.to) st.range.to.value = ""; }
    applyFilter(st);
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
      facets: (table.dataset.tableFacet || "").split(",").map((x) => q(x.trim())).filter(Boolean),
      range: null,
      count: q(table.dataset.tableCount),
      clear: q(table.dataset.tableClear),
      empty: q(table.dataset.tableEmpty),
      urlState: table.dataset.tableFilterUrl !== undefined,
      remember: table.dataset.tableRemember !== "false",
      cols: [],
      sort: null,
      busy: false,
    };
    const rg = (table.dataset.tableRange || "").split(":");
    if (rg.length === 2) { const [a, b] = rg[1].split(",").map((x) => q(x.trim())); if (a || b) st.range = { col: rg[0].trim(), from: a, to: b }; }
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
    const again = () => applyFilter(st);
    st.filter?.addEventListener("input", again);
    for (const el of st.facets) {
      el.addEventListener("change", again);
      if (isGroup(el)) {
        // el panel se cierra al tocar fuera o con Escape
        document.addEventListener("click", (e) => { if (el.open && !el.contains(e.target)) el.open = false; });
        el.addEventListener("keydown", (e) => { if (e.key === "Escape" && el.open) { el.open = false; el.querySelector("summary")?.focus(); } });
      }
    }
    for (const el of [st.range?.from, st.range?.to]) { el?.addEventListener("input", again); el?.addEventListener("change", again); }
    st.clear?.addEventListener("click", () => clearFilters(st));
    if (st.urlState) readUrl(st);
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
