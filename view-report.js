/**
 * Relatório: resumo de uso real (OBD) por dia, semana ou mês.
 * Só viagens com origin === 'obd'. Inclui km, combustível, velocidade,
 * carga do motor e classificação Econômico / Normal / Uso pesado.
 */
import { h, ic, card, badge, button, segmented, emptyState, clear } from './ui.js';
import { fmtNum, fmtDate, fmtDuration, fmtDistance, isNum } from './utils.js';

const PERIODS = [
  ['day', 'Dia'],
  ['week', 'Semana'],
  ['month', 'Mês'],
];

/** Início do período (local) e fim exclusivo. */
function periodRange(kind, anchor = new Date()) {
  const d = new Date(anchor);
  d.setHours(0, 0, 0, 0);
  if (kind === 'day') {
    const start = d.getTime();
    const end = start + 86400000;
    return { start, end, label: fmtDate(start) };
  }
  if (kind === 'week') {
    const day = (d.getDay() + 6) % 7; // segunda = 0
    d.setDate(d.getDate() - day);
    const start = d.getTime();
    const end = start + 7 * 86400000;
    const endLabel = new Date(end - 1);
    return { start, end, label: `${fmtDate(start)} – ${fmtDate(endLabel.getTime())}` };
  }
  // month
  d.setDate(1);
  const start = d.getTime();
  d.setMonth(d.getMonth() + 1);
  const end = d.getTime();
  const label = new Date(start).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return { start, end, label: label.charAt(0).toUpperCase() + label.slice(1) };
}

function shiftAnchor(kind, anchor, dir) {
  const d = new Date(anchor);
  if (kind === 'day') d.setDate(d.getDate() + dir);
  else if (kind === 'week') d.setDate(d.getDate() + dir * 7);
  else d.setMonth(d.getMonth() + dir);
  return d;
}

/** Classifica o esforço do motor no período. */
function classifyLoad(stats) {
  const total = (stats.loadSecLight || 0) + (stats.loadSecNormal || 0) + (stats.loadSecHeavy || 0);
  if (total < 30 || !isNum(stats.avgLoad)) {
    return { mode: 'unknown', label: 'Sem dados de carga', hint: 'Conecte o OBD2 em viagens futuras para medir a carga do motor.', score: 0, color: 'neutral' };
  }
  const heavyPct = ((stats.loadSecHeavy || 0) / total) * 100;
  const avg = stats.avgLoad;
  if (avg < 32 && heavyPct < 12) {
    return { mode: 'eco', label: 'Econômico', hint: 'Motor pouco exigido. Bom para consumo e desgaste.', score: Math.min(35, Math.round(avg + heavyPct * 0.4)), color: 'ok' };
  }
  if (avg > 55 || heavyPct > 28) {
    return { mode: 'heavy', label: 'Uso pesado', hint: 'Muita carga alta — subidas, aceleração forte ou veículo carregado.', score: Math.min(100, Math.round(50 + avg * 0.4 + heavyPct * 0.5)), color: 'crit' };
  }
  return { mode: 'normal', label: 'Normal', hint: 'Uso misto, sem esforço extremo predominante.', score: Math.min(70, Math.round(30 + avg * 0.5 + heavyPct * 0.3)), color: 'warn' };
}

function aggregate(trips, tankL) {
  const out = {
    count: trips.length,
    distanceKm: 0,
    movingSec: 0,
    totalSec: 0,
    maxSpeed: 0,
    fuelL: 0,
    fuelDistanceKm: 0,
    loadSum: 0,
    loadSamples: 0,
    maxLoad: 0,
    loadSecLight: 0,
    loadSecNormal: 0,
    loadSecHeavy: 0,
    fuelPctStart: null,
    fuelPctEnd: null,
    fuelPctMin: null,
    fuelPctMax: null,
    refuelEvents: 0,
  };
  let prevEnd = null;
  const ordered = [...trips].sort((a, b) => a.startedAt - b.startedAt);
  for (const t of ordered) {
    out.distanceKm += t.distanceKm || 0;
    out.movingSec += t.movingSec || 0;
    out.totalSec += t.totalSec || 0;
    out.maxSpeed = Math.max(out.maxSpeed, t.maxSpeed || 0);
    out.fuelL += t.fuelL || 0;
    out.fuelDistanceKm += t.fuelDistanceKm || 0;
    out.loadSum += t.loadSum || 0;
    out.loadSamples += t.loadSamples || 0;
    out.maxLoad = Math.max(out.maxLoad, t.maxLoad || 0);
    out.loadSecLight += t.loadSecLight || 0;
    out.loadSecNormal += t.loadSecNormal || 0;
    out.loadSecHeavy += t.loadSecHeavy || 0;
    if (t.fuelPctStart != null) {
      if (out.fuelPctStart == null) out.fuelPctStart = t.fuelPctStart;
      out.fuelPctEnd = t.fuelPctEnd ?? t.fuelPctStart;
      out.fuelPctMin = out.fuelPctMin == null ? (t.fuelPctMin ?? t.fuelPctStart) : Math.min(out.fuelPctMin, t.fuelPctMin ?? t.fuelPctStart);
      out.fuelPctMax = out.fuelPctMax == null ? (t.fuelPctMax ?? t.fuelPctStart) : Math.max(out.fuelPctMax, t.fuelPctMax ?? t.fuelPctStart);
      // salto positivo entre fim da viagem anterior e início desta ≈ abastecimento
      if (prevEnd != null && t.fuelPctStart - prevEnd >= 8) out.refuelEvents += 1;
      // salto dentro da própria viagem
      if (t.fuelPctStart != null && t.fuelPctMax != null && t.fuelPctMax - t.fuelPctStart >= 8) out.refuelEvents += 1;
    }
    prevEnd = t.fuelPctEnd ?? null;
  }
  out.avgSpeedKmh = out.movingSec > 0 ? out.distanceKm / (out.movingSec / 3600) : 0;
  out.avgKmL = out.fuelL > 0.0005 && out.fuelDistanceKm > 0 ? out.fuelDistanceKm / out.fuelL : null;
  out.avgLoad = out.loadSamples > 0 ? out.loadSum / out.loadSamples : null;
  out.tankL = isNum(tankL) ? tankL : null;
  out.fuelStartL = out.tankL != null && out.fuelPctStart != null ? (out.fuelPctStart / 100) * out.tankL : null;
  out.fuelEndL = out.tankL != null && out.fuelPctEnd != null ? (out.fuelPctEnd / 100) * out.tankL : null;
  return out;
}

function stat(label, value, unit = '') {
  return h('div', { class: 'stat report-stat' }, h('small', {}, label), h('strong', {}, value), unit ? h('span', {}, unit) : null);
}

export function mountReport(root, ctx) {
  const host = h('div', { class: 'view-report' });
  root.append(host);
  let period = 'day';
  let anchor = new Date();

  async function render() {
    clear(host);
    const veh = ctx.garage.active();
    const range = periodRange(period, anchor);
    const isToday = period === 'day' && range.start === periodRange('day').start;

    host.append(
      h('div', { class: 'view-head' },
        h('div', {},
          h('h1', {}, 'Relatório'),
          h('p', {}, veh ? `Uso real de ${veh.nickname}` : 'Cadastre um veículo e conecte o OBD2 para gerar relatórios.'),
        ),
        segmented(PERIODS, period, (v) => { period = v; anchor = new Date(); render(); }),
      ),
    );

    const canNext = periodRange(period, shiftAnchor(period, anchor, 1)).start <= periodRange(period).start;
    host.append(
      h('div', { class: 'report-nav' },
        button({ label: '', icon: 'chevron-left', kind: 'ghost', size: 'sm', title: 'Anterior', onClick: () => { anchor = shiftAnchor(period, anchor, -1); render(); } }),
        h('div', { class: 'report-nav-label' }, h('strong', {}, range.label), isToday ? badge('Até agora', 'ok') : null),
        button({ label: '', icon: 'chevron-right', kind: 'ghost', size: 'sm', title: 'Próximo', disabled: !canNext, onClick: () => { if (canNext) { anchor = shiftAnchor(period, anchor, 1); render(); } } }),
      ),
    );

    if (!veh) {
      host.append(emptyState('garage', 'Nenhum veículo ativo', 'Cadastre um veículo na Garagem para organizar o histórico.'));
      return;
    }

    const all = await ctx.trips.list({ vehicleId: veh.id, origin: 'obd' });
    const inRange = all.filter((t) => t.startedAt >= range.start && t.startedAt < range.end);
    const tankL = veh.tech?.tankL ?? null;
    const stats = aggregate(inRange, tankL);
    const load = classifyLoad(stats);

    if (!inRange.length) {
      host.append(emptyState('report', 'Nenhuma viagem neste período', 'Só entram viagens reais gravadas com OBD2. Dirija com o adaptador conectado para encher o relatório.'));
      return;
    }

    // resumo principal
    host.append(
      card('Resumo', { iconName: 'report', cls: 'report-summary' },
        h('div', { class: 'report-hero' },
          h('div', { class: 'report-hero-main' },
            h('span', { class: 'report-hero-label' }, 'Quilometragem'),
            h('strong', { class: 'report-hero-value' }, fmtDistance(stats.distanceKm)),
          ),
          h('div', { class: 'report-hero-side' },
            stat('Viagens', String(stats.count)),
            stat('Em movimento', fmtDuration(stats.movingSec)),
            stat('Vel. máxima', isNum(stats.maxSpeed) && stats.maxSpeed > 0 ? `${fmtNum(stats.maxSpeed, 0)}` : '—', 'km/h'),
            stat('Vel. média', stats.avgSpeedKmh > 0 ? `${fmtNum(stats.avgSpeedKmh, 0)}` : '—', 'km/h'),
          ),
        ),
      ),
    );

    // combustível
    const fuelBody = [];
    fuelBody.push(
      h('div', { class: 'stats-row report-stats' },
        stat('Consumido (est.)', stats.fuelL > 0.01 ? fmtNum(stats.fuelL, 2) : '—', 'L'),
        stat('Média', isNum(stats.avgKmL) ? fmtNum(stats.avgKmL, 1) : '—', 'km/L'),
        stat('Abastecimentos', stats.refuelEvents > 0 ? String(stats.refuelEvents) : '—'),
      ),
    );
    if (stats.fuelPctStart != null || stats.fuelPctEnd != null) {
      const startTxt = stats.fuelPctStart != null
        ? `${fmtNum(stats.fuelPctStart, 0)}%${stats.fuelStartL != null ? ` · ${fmtNum(stats.fuelStartL, 1)} L` : ''}`
        : '—';
      const endTxt = stats.fuelPctEnd != null
        ? `${fmtNum(stats.fuelPctEnd, 0)}%${stats.fuelEndL != null ? ` · ${fmtNum(stats.fuelEndL, 1)} L` : ''}`
        : '—';
      fuelBody.push(
        h('div', { class: 'report-fuel-levels' },
          h('div', {}, h('small', {}, 'Início do período'), h('strong', {}, startTxt)),
          h('div', { class: 'report-fuel-arrow' }, ic('trips', 18)),
          h('div', {}, h('small', {}, 'Atual / fim'), h('strong', {}, endTxt)),
        ),
      );
      if (!tankL) {
        fuelBody.push(h('p', { class: 'muted report-hint' }, 'Informe a capacidade do tanque na Garagem para ver litros além da porcentagem.'));
      }
    } else {
      fuelBody.push(h('p', { class: 'muted report-hint' }, 'Nível de combustível ainda não veio do OBD neste período.'));
    }
    host.append(card('Combustível', { iconName: 'fuel' }, ...fuelBody));

    // carga do motor
    const loadTotal = (stats.loadSecLight || 0) + (stats.loadSecNormal || 0) + (stats.loadSecHeavy || 0);
    const pct = (sec) => (loadTotal > 0 ? Math.round((sec / loadTotal) * 100) : 0);
    const bar = h('div', { class: 'load-bar', role: 'img', 'aria-label': `Esforço do motor: ${load.label}` },
      h('div', { class: 'load-bar-fill', style: { width: `${load.score}%` }, dataset: { mode: load.mode } }),
    );
    const bands = loadTotal > 0
      ? h('div', { class: 'load-bands' },
          h('div', { class: 'load-band light' }, h('span', {}, 'Leve'), h('strong', {}, `${pct(stats.loadSecLight)}%`)),
          h('div', { class: 'load-band normal' }, h('span', {}, 'Normal'), h('strong', {}, `${pct(stats.loadSecNormal)}%`)),
          h('div', { class: 'load-band heavy' }, h('span', {}, 'Pesado'), h('strong', {}, `${pct(stats.loadSecHeavy)}%`)),
        )
      : null;

    host.append(
      card('Carga do motor', {
        iconName: 'engine',
        actions: badge(load.label, load.color === 'ok' ? 'ok' : load.color === 'crit' ? 'crit' : load.color === 'warn' ? 'warn' : 'neutral'),
      },
        h('p', { class: 'report-load-hint' }, load.hint),
        bar,
        h('div', { class: 'stats-row report-stats' },
          stat('Carga média', isNum(stats.avgLoad) ? fmtNum(stats.avgLoad, 0) : '—', '%'),
          stat('Carga máxima', stats.maxLoad > 0 ? fmtNum(stats.maxLoad, 0) : '—', '%'),
        ),
        bands,
      ),
    );

    // lista de viagens do período
    host.append(
      card(`${inRange.length} viagem${inRange.length > 1 ? 's' : ''} no período`, { iconName: 'trips' },
        h('ul', { class: 'report-trip-list' },
          [...inRange].sort((a, b) => b.startedAt - a.startedAt).map((t) =>
            h('li', { class: 'report-trip-row' },
              h('div', {},
                h('strong', {}, fmtDate(t.startedAt, true)),
                h('small', {}, `${fmtDistance(t.distanceKm)} · ${fmtDuration(t.movingSec || t.totalSec)} · máx ${fmtNum(t.maxSpeed, 0)} km/h`),
              ),
              t.avgKmL ? h('span', { class: 'report-trip-kml' }, `${fmtNum(t.avgKmL, 1)} km/L`) : null,
            ),
          ),
        ),
      ),
    );

    // comparativo com período anterior (mesmo tamanho)
    const prevAnchor = shiftAnchor(period, anchor, -1);
    const prevRange = periodRange(period, prevAnchor);
    const prevTrips = all.filter((t) => t.startedAt >= prevRange.start && t.startedAt < prevRange.end);
    if (prevTrips.length) {
      const prev = aggregate(prevTrips, tankL);
      const deltaKm = stats.distanceKm - prev.distanceKm;
      const deltaPct = prev.distanceKm > 0.1 ? (deltaKm / prev.distanceKm) * 100 : null;
      host.append(
        card('Comparativo', { iconName: 'history', subtitle: prevRange.label },
          h('div', { class: 'stats-row report-stats' },
            stat('Km no período anterior', fmtDistance(prev.distanceKm)),
            stat('Diferença', deltaPct != null ? `${deltaPct >= 0 ? '+' : ''}${fmtNum(deltaPct, 0)}%` : fmtDistance(deltaKm)),
            stat('Viagens antes', String(prev.count)),
          ),
        ),
      );
    }
  }

  render();
  return {
    destroy() {
      clear(host);
      host.remove();
    },
  };
}
