// ===== Calibración AccuLoad — Método Serafín (API Chapter 11.1 Completo) =====
// Misma logica validada en Calibracion_AccuLoad_Riguroso_API11.xlsx
// Fuente: Manual TP06004 (Smith Meter AccuLoad Calculations) + formato institucional Pascuales

const STORAGE_KEY = "calib_accuload_riguroso_v1";
const REPETIBILIDAD_MAX = 0.0005; // 0.05%, mismo criterio del Excel y del manual institucional
const N_PASADAS_FIJAS = 4;

let state = {
  header: { brazo: "", producto: "", tecnico: "", terminal: "", nSerie: "" },
  setup: {
    api: null,
    capacidadSerafin: 500,
    pulg3XLinea: null,
    metal: "Acero Inoxidable",
    tempReferencia: 60,
    mfInicial: null,
    flujoCalibracion: null,
  },
  pasadas: [], // { id, tempProbador, lineas, tempAccuLoad, vmAccuLoad }
};

// ---------- Persistencia local (offline-first) ----------
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("No se pudo guardar el estado localmente:", e);
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = { ...state, ...parsed, header: { ...state.header, ...parsed.header }, setup: { ...state.setup, ...parsed.setup } };
    }
  } catch (e) {
    console.warn("No se pudo cargar el estado guardado:", e);
  }
}

// ---------- Navegación entre pantallas ----------
function goToScreen(name) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  document.getElementById(`screen-${name}`).classList.add("active");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
  document.querySelector(`.nav-btn[data-screen="${name}"]`).classList.add("active");

  if (name === "pasadas") renderPasadas();
  if (name === "resultado") renderResultado();
}

// ---------- Captura de campos ----------
function bindFields() {
  const map = {
    f_brazo: ["header", "brazo"],
    f_producto: ["header", "producto"],
    f_tecnico: ["header", "tecnico"],
    f_terminal: ["header", "terminal"],
    f_nserie: ["header", "nSerie"],
    f_api: ["setup", "api"],
    f_capacidad: ["setup", "capacidadSerafin"],
    f_pulg3xlinea: ["setup", "pulg3XLinea"],
    f_tempref: ["setup", "tempReferencia"],
    f_mfinicial: ["setup", "mfInicial"],
    f_flujo: ["setup", "flujoCalibracion"],
  };
  for (const [id, [group, key]] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (!el) continue;
    const val = state[group][key];
    if (val !== null && val !== undefined && val !== "") el.value = val;
    el.addEventListener("input", () => {
      const isNumeric = el.type === "number";
      state[group][key] = isNumeric ? (el.value === "" ? null : parseFloat(el.value)) : el.value;
      saveState();
    });
  }

  const metalSel = document.getElementById("f_metal");
  if (metalSel) {
    metalSel.value = state.setup.metal;
    metalSel.addEventListener("change", () => {
      state.setup.metal = metalSel.value;
      saveState();
      patchPasadasResults();
    });
  }
}

// ---------- Tabla K0/K1 por rango de API (manual TP06004 / API Chapter 11.1) ----------
function k0k1(api) {
  if (api <= 37) return { k0: 103.872, k1: 0.2701 };
  if (api <= 48) return { k0: 330.301, k1: 0 };
  if (api <= 52) return { k0: 1489.067, k1: -18.684 }; // zona de transicion, ver nota en manual
  if (api <= 85) return { k0: 192.4571, k1: 0.2438 };
  return null; // fuera de rango
}

function coefMetal(tipoMetal) {
  if (tipoMetal === "Acero Inoxidable") return 0.0000265;
  if (tipoMetal === "Acero al Carbono") return 0.0000186;
  return 0.0000265;
}

function constantesAPI() {
  const { api } = state.setup;
  if (api == null) return null;
  const k = k0k1(api);
  if (!k) return null;
  const rho60 = (141.5 * 999.012) / (api + 131.5);
  const alpha = k.k0 / (rho60 * rho60) + k.k1 / rho60;
  return { ...k, rho60, alpha };
}

// ---------- Funciones de calculo (idénticas a las formulas del Excel) ----------
function ctl(tempF, alpha, tempRef) {
  const dt = tempF - tempRef;
  return Math.exp(-1 * alpha * dt * (1 + 0.8 * alpha * dt));
}

function cts(tempF, tempRef, coefM) {
  return 1 + (tempF - tempRef) * coefM;
}

// ---------- Gestión de pasadas (siempre 4, fijas) ----------
function ensurePasadas() {
  while (state.pasadas.length < N_PASADAS_FIJAS) {
    state.pasadas.push({
      id: `pasada_${state.pasadas.length + 1}`,
      tempProbador: null, lineas: null, tempAccuLoad: null, vmAccuLoad: null,
    });
  }
}

function updatePasada(id, field, value) {
  const p = state.pasadas.find(x => x.id === id);
  if (!p) return;
  p[field] = value === "" ? null : parseFloat(value);
  saveState();
  patchPasadasResults();
}

// ---------- Cálculo completo de una pasada ----------
function calcularPasada(p) {
  const cons = constantesAPI();
  const { capacidadSerafin, pulg3XLinea, tempReferencia, metal } = state.setup;
  if (!cons || capacidadSerafin == null || pulg3XLinea == null) return null;
  if (p.tempProbador == null || p.lineas == null || p.tempAccuLoad == null || p.vmAccuLoad == null) return null;

  const in3 = p.lineas * pulg3XLinea;
  const vp = capacidadSerafin + in3 / 231;
  const ctsVal = cts(p.tempProbador, tempReferencia, coefMetal(metal));
  const ctlProbador = ctl(p.tempProbador, cons.alpha, tempReferencia);
  const volCorrProbador = vp * ctsVal * ctlProbador;

  const ctlAccuLoad = ctl(p.tempAccuLoad, cons.alpha, tempReferencia);
  const cpl = 1; // fijo, sin sensor de presion (igual que la practica real)
  const volCorrAccuLoad = p.vmAccuLoad * ctlAccuLoad * cpl;

  const factor = volCorrProbador / volCorrAccuLoad;

  return { in3, vp, ctsVal, ctlProbador, volCorrProbador, ctlAccuLoad, cpl, volCorrAccuLoad, factor };
}

function pasadasValidas() {
  return state.pasadas.map(calcularPasada).filter(r => r !== null);
}

function repetibilidad() {
  const validas = pasadasValidas();
  if (validas.length < 2) return { n: validas.length, dev: null, status: null };
  const factores = validas.map(r => r.factor);
  const max = Math.max(...factores);
  const min = Math.min(...factores);
  const dev = (max - min) / min;
  return { n: validas.length, dev, status: dev <= REPETIBILIDAD_MAX ? "ok" : "warn" };
}

function promedioFactor() {
  const validas = pasadasValidas();
  if (validas.length === 0) return null;
  return validas.reduce((a, r) => a + r.factor, 0) / validas.length;
}

function nuevoMeterFactor() {
  const prom = promedioFactor();
  const { mfInicial } = state.setup;
  if (prom == null || mfInicial == null) return null;
  return prom * mfInicial;
}

// ---------- Render: pantalla Pasadas ----------
function renderPasadas() {
  ensurePasadas();
  buildPasadaCards();
  patchPasadasResults();
}

function buildPasadaCards() {
  const container = document.getElementById("pasadasContainer");
  container.innerHTML = state.pasadas.map((p, idx) => `
    <div class="run-card" data-pasada="${p.id}">
      <div class="run-head">
        <span class="run-num">Pasada ${idx + 1}</span>
      </div>
      <div class="row2">
        <div class="field">
          <label>Temp. Probador (°F)</label>
          <input type="number" inputmode="decimal" step="0.1" data-field="tempProbador" data-pasada="${p.id}"
            value="${p.tempProbador ?? ""}" placeholder="Ej. 86.8">
        </div>
        <div class="field">
          <label>± N° Líneas (no pulg³)</label>
          <input type="number" inputmode="decimal" step="1" data-field="lineas" data-pasada="${p.id}"
            value="${p.lineas ?? ""}" placeholder="Ej. 6 o -4">
        </div>
      </div>
      <div class="row2">
        <div class="field">
          <label>Temp. AccuLoad (°F)</label>
          <input type="number" inputmode="decimal" step="0.1" data-field="tempAccuLoad" data-pasada="${p.id}"
            value="${p.tempAccuLoad ?? ""}" placeholder="Ej. 88.8">
        </div>
        <div class="field">
          <label>Vm AccuLoad (gal)</label>
          <input type="number" inputmode="decimal" step="0.01" data-field="vmAccuLoad" data-pasada="${p.id}"
            value="${p.vmAccuLoad ?? ""}" placeholder="Ej. 501.6">
        </div>
      </div>
      <div class="run-result-slot" data-pasada-result="${p.id}"></div>
    </div>`).join("");

  container.querySelectorAll("input[data-pasada]").forEach(input => {
    input.addEventListener("input", (e) => {
      updatePasada(e.target.dataset.pasada, e.target.dataset.field, e.target.value);
    });
  });
}

function patchPasadasResults() {
  const cons = constantesAPI();
  const rep = repetibilidad();

  state.pasadas.forEach(p => {
    const slot = document.querySelector(`[data-pasada-result="${p.id}"]`);
    if (!slot) return;
    const r = calcularPasada(p);
    if (r !== null) {
      slot.innerHTML = `
        <div class="run-result">
          <span>Vp: ${r.vp.toFixed(4)} gal · Vol.Corr.Acc: ${r.volCorrAccuLoad.toFixed(4)} gal</span>
          <span class="factor-val">Factor: ${r.factor.toFixed(6)}</span>
        </div>`;
    } else if (!cons) {
      slot.innerHTML = `<div class="hint" style="color:var(--warn)">Falta el API en la pestaña Datos para poder calcular</div>`;
    } else {
      slot.innerHTML = `<div class="hint">Complete los 4 campos de esta pasada para calcular el factor</div>`;
    }
  });

  const card = document.getElementById("consistencyCard");
  if (rep.n > 0) {
    card.style.display = "block";
    document.getElementById("stat_n").textContent = `${rep.n} / ${N_PASADAS_FIJAS}`;
    const prom = promedioFactor();
    document.getElementById("stat_avg").textContent = prom != null ? prom.toFixed(6) : "—";
    document.getElementById("stat_dev").textContent = rep.dev != null ? (rep.dev * 100).toFixed(3) + "%" : "—";
    const statusEl = document.getElementById("stat_status");
    if (rep.status === "warn") {
      statusEl.innerHTML = `<span class="status-pill warn">⚠ NO ACEPTABLE</span>`;
    } else if (rep.status === "ok") {
      statusEl.innerHTML = `<span class="status-pill ok">✓ ACEPTABLE</span>`;
    } else {
      statusEl.textContent = "—";
    }
  } else {
    card.style.display = "none";
  }
}

// ---------- Render: pantalla Resultado ----------
function renderResultado() {
  const content = document.getElementById("resultContent");
  const cons = constantesAPI();
  const rep = repetibilidad();
  const mf = nuevoMeterFactor();
  const { mfInicial, api } = state.setup;

  if (!cons) {
    content.innerHTML = `<div class="empty-state"><div class="big">✓</div><div>Ingrese el API del producto en la pestaña Datos para empezar.</div></div>`;
    return;
  }
  if (mf === null) {
    let reason = "Complete las 4 pasadas y el Meter Factor inicial para ver el resultado.";
    if (rep.n === 0) reason = "Aún no hay pasadas válidas. Vaya a la pestaña Pasadas.";
    else if (mfInicial == null) reason = "Falta el Meter Factor inicial en la pestaña Datos.";
    content.innerHTML = `<div class="empty-state"><div class="big">✓</div><div>${reason}</div></div>`;
    return;
  }

  const h = state.header;
  content.innerHTML = `
    <div class="result-box ${rep.status === "warn" ? "result-warn" : ""}">
      <div class="label">Nuevo Meter Factor</div>
      <div class="value">${mf.toFixed(6)}</div>
      <div class="param">Cargar en Product Parameter 421 (Meter Factor 1)</div>
    </div>

    ${rep.status === "warn" ? `
      <div class="card" style="border-color:var(--warn)">
        <span class="status-pill warn">⚠ NO ACEPTABLE — no cargue este resultado</span>
        <div style="font-size:12.5px;color:#bcc0c5;margin-top:8px">
          La repetibilidad entre pasadas (${(rep.dev*100).toFixed(3)}%) supera el límite de 0.05%. Revise las
          lecturas de temperatura, líneas o volumen AccuLoad de las 4 pasadas antes de calibrar.
        </div>
      </div>` : ""}

    <div class="card">
      <div class="card-title">Constantes API Chapter 11.1 (automáticas)</div>
      <div class="stat-row"><span class="k">API</span><span class="v">${api}</span></div>
      <div class="stat-row"><span class="k">K0</span><span class="v">${cons.k0}</span></div>
      <div class="stat-row"><span class="k">K1</span><span class="v">${cons.k1}</span></div>
      <div class="stat-row"><span class="k">ρ60</span><span class="v">${cons.rho60.toFixed(4)}</span></div>
      <div class="stat-row"><span class="k">α (alpha)</span><span class="v">${cons.alpha.toFixed(7)}</span></div>
    </div>

    <div class="card">
      <div class="card-title">Resumen de la calibración</div>
      <div class="stat-row"><span class="k">Brazo</span><span class="v">${h.brazo || "—"}</span></div>
      <div class="stat-row"><span class="k">Producto</span><span class="v">${h.producto || "—"}</span></div>
      <div class="stat-row"><span class="k">Técnico</span><span class="v">${h.tecnico || "—"}</span></div>
      <div class="stat-row"><span class="k">Terminal</span><span class="v">${h.terminal || "—"}</span></div>
      <div class="stat-row"><span class="k">MF Inicial</span><span class="v">${mfInicial?.toFixed(4) ?? "—"}</span></div>
      <div class="stat-row"><span class="k">Pasadas válidas</span><span class="v">${rep.n} / ${N_PASADAS_FIJAS}</span></div>
      <div class="stat-row"><span class="k">Repetibilidad</span><span class="v">${rep.dev != null ? (rep.dev*100).toFixed(3)+"%" : "—"}</span></div>
    </div>

    <button class="btn primary" onclick="shareResult()">📤 Compartir / Guardar registro</button>
    <button class="btn ghost" style="margin-top:8px" onclick="confirmReset()">Nueva calibración (borrar todo)</button>
  `;
}

// ---------- Compartir resultado ----------
function buildReportText() {
  const h = state.header;
  const s = state.setup;
  const cons = constantesAPI();
  const rep = repetibilidad();
  const mf = nuevoMeterFactor();
  const fecha = new Date().toLocaleString("es-EC");

  let txt = `CALIBRACIÓN VOLUMÉTRICA ACCULOAD — MÉTODO SERAFÍN\n`;
  txt += `Fecha: ${fecha}\n`;
  txt += `Brazo: ${h.brazo || "-"}  |  Producto: ${h.producto || "-"}  |  N° Serie: ${h.nSerie || "-"}\n`;
  txt += `Técnico: ${h.tecnico || "-"}  |  Terminal: ${h.terminal || "-"}\n\n`;
  txt += `API: ${s.api ?? "-"}  |  Capacidad Serafín: ${s.capacidadSerafin ?? "-"} gal  |  Pulg³/línea: ${s.pulg3XLinea ?? "-"}\n`;
  txt += `Metal Serafín: ${s.metal}  |  Temp. referencia: ${s.tempReferencia ?? "-"}°F\n`;
  txt += `MF Inicial: ${s.mfInicial ?? "-"}  |  Flujo calibración: ${s.flujoCalibracion ?? "-"} GPM\n\n`;
  if (cons) {
    txt += `K0=${cons.k0}  K1=${cons.k1}  ρ60=${cons.rho60.toFixed(4)}  α=${cons.alpha.toFixed(7)}\n\n`;
  }
  txt += `PASADAS:\n`;
  state.pasadas.forEach((p, i) => {
    const r = calcularPasada(p);
    txt += `  ${i + 1}. T.Prob=${p.tempProbador ?? "-"}, Líneas=${p.lineas ?? "-"}, T.Acc=${p.tempAccuLoad ?? "-"}, Vm=${p.vmAccuLoad ?? "-"}  →  Factor=${r ? r.factor.toFixed(6) : "-"}\n`;
  });
  txt += `\nRepetibilidad: ${rep.dev != null ? (rep.dev*100).toFixed(3)+"%" : "-"} (${rep.status === "warn" ? "NO ACEPTABLE" : rep.status === "ok" ? "ACEPTABLE" : "-"})\n`;
  txt += `Promedio Factor: ${promedioFactor() !== null ? promedioFactor().toFixed(6) : "-"}\n\n`;
  txt += `NUEVO METER FACTOR: ${mf !== null ? mf.toFixed(6) : "-"}\n`;
  txt += `Cargar en Product Parameter 421 (Meter Factor 1)\n`;
  return txt;
}

async function shareResult() {
  const text = buildReportText();
  if (navigator.share) {
    try {
      await navigator.share({ title: "Calibración AccuLoad", text });
      return;
    } catch (e) { /* cancelado o no soportado */ }
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast("Registro copiado al portapapeles");
  } catch (e) {
    showToast("No se pudo compartir. Copie manualmente desde la pestaña Resultado.");
  }
}

// ---------- Reset ----------
function confirmReset() {
  if (confirm("¿Borrar todos los datos de esta calibración y empezar una nueva?")) {
    state = {
      header: { brazo: "", producto: "", tecnico: "", terminal: "", nSerie: "" },
      setup: {
        api: null, capacidadSerafin: 500, pulg3XLinea: null, metal: "Acero Inoxidable",
        tempReferencia: 60, mfInicial: null, flujoCalibracion: null,
      },
      pasadas: [],
    };
    saveState();
    document.querySelectorAll(".field input").forEach(el => {
      if (el.id === "f_capacidad") el.value = 500;
      else if (el.id === "f_tempref") el.value = 60;
      else el.value = "";
    });
    const metalSel = document.getElementById("f_metal");
    if (metalSel) metalSel.value = "Acero Inoxidable";
    goToScreen("datos");
    showToast("Calibración reiniciada");
  }
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

// ---------- Estado de conexión ----------
function updateOfflineBadge() {
  document.getElementById("offlineBadge").classList.toggle("show", !navigator.onLine);
}
window.addEventListener("online", updateOfflineBadge);
window.addEventListener("offline", updateOfflineBadge);

// ---------- Inicialización ----------
function init() {
  loadState();
  bindFields();
  updateOfflineBadge();
  ensurePasadas();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

document.addEventListener("DOMContentLoaded", init);
