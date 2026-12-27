import { useMemo, useState } from 'react';
import type {
  HardwareEconomicsParams,
  InstantTelemetry,
  OperatingParams,
  OptimizationParams,
} from '../types/twin';
import {
  CIRCADIAN_PHASES,
  computeEconomics,
  computeSignalQuality,
  generate24HourSchedule,
  generateParetoFrontier,
  selectOptimalWavelength,
  solveOptimalPolicy,
  WAVELENGTH_META,
} from '../math/simulation';

interface OptimizerViewProps {
  operating: OperatingParams;
  onOperatingChange: (next: OperatingParams) => void;
  hardware: HardwareEconomicsParams;
  optimization: OptimizationParams;
  onOptimizationChange: (next: OptimizationParams) => void;
  telemetry: InstantTelemetry;
}

export function OptimizerView({
  operating,
  onOperatingChange,
  hardware,
  optimization,
  onOptimizationChange,
  telemetry,
}: OptimizerViewProps) {
  const [hoverHour, setHoverHour] = useState<number | null>(null);

  // Instant comparison: manual operating point vs mathematically optimal operating point
  const instantOpt = useMemo(
    () =>
      solveOptimalPolicy(
        hardware,
        optimization,
        telemetry.imuDyn,
        telemetry.gbRate,
      ),
    [hardware, optimization, telemetry.imuDyn, telemetry.gbRate],
  );

  const manualWl = selectOptimalWavelength(
    telemetry.gbRate,
    telemetry.imuDyn,
    operating.wavelength,
    operating.autoWavelength,
  );
  const manualSig = computeSignalQuality(
    operating,
    telemetry.imuDyn,
    telemetry.gbRate,
    manualWl,
  );
  const manualEcon = computeEconomics(
    operating,
    hardware,
    optimization,
    manualWl,
    manualSig.sqi,
    manualSig.coverage,
    telemetry.imuDyn,
    telemetry.gbRate,
  );

  // 24-hour circadian schedule comparing Fixed vs Adaptive Optimal
  const schedule = useMemo(
    () => generate24HourSchedule(hardware, optimization, operating),
    [hardware, optimization, operating],
  );

  const totals = useMemo(() => {
    const avgFixedPower =
      schedule.reduce((s, p) => s + p.fixedPowerMw, 0) / schedule.length;
    const avgOptPower =
      schedule.reduce((s, p) => s + p.optPowerMw, 0) / schedule.length;
    const avgFixedSqi =
      schedule.reduce((s, p) => s + p.fixedSqi, 0) / schedule.length;
    const avgOptSqi =
      schedule.reduce((s, p) => s + p.optSqi, 0) / schedule.length;
    const avgFixedUtil =
      schedule.reduce((s, p) => s + p.fixedUtility, 0) / schedule.length;
    const avgOptUtil =
      schedule.reduce((s, p) => s + p.optUtility, 0) / schedule.length;
    const powerSavingPct =
      avgFixedPower > 0 ? ((avgFixedPower - avgOptPower) / avgFixedPower) * 100 : 0;
    return {
      avgFixedPower,
      avgOptPower,
      avgFixedSqi,
      avgOptSqi,
      avgFixedUtil,
      avgOptUtil,
      powerSavingPct,
    };
  }, [schedule]);

  // Pareto frontier as lambda sweeps from 0.2 to 18
  const pareto = useMemo(
    () =>
      generateParetoFrontier(
        hardware,
        optimization,
        telemetry.imuDyn,
        telemetry.gbRate,
      ),
    [hardware, optimization, telemetry.imuDyn, telemetry.gbRate],
  );

  // 24-hour SVG chart geometry
  const W = 820;
  const H = 260;
  const PAD = { left: 48, right: 48, top: 26, bottom: 34 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const mapHourX = (h: number) => PAD.left + (h / 23) * plotW;
  const mapPowerY = (mw: number) =>
    PAD.top + plotH - (Math.min(18, Math.max(0, mw)) / 18) * plotH;
  const mapSqiY = (sqi: number) =>
    PAD.top + plotH - (Math.min(100, Math.max(0, sqi)) / 100) * plotH;

  const optPowerPath = schedule
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${mapHourX(p.hour).toFixed(1)},${mapPowerY(p.optPowerMw).toFixed(1)}`,
    )
    .join(' ');
  const fixedPowerPath = schedule
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${mapHourX(p.hour).toFixed(1)},${mapPowerY(p.fixedPowerMw).toFixed(1)}`,
    )
    .join(' ');
  const optSqiPath = schedule
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${mapHourX(p.hour).toFixed(1)},${mapSqiY(p.optSqi).toFixed(1)}`,
    )
    .join(' ');

  // Pareto SVG chart geometry
  const PW = 420;
  const PH = 260;
  const PPAD = { left: 46, right: 20, top: 22, bottom: 38 };
  const pPlotW = PW - PPAD.left - PPAD.right;
  const pPlotH = PH - PPAD.top - PPAD.bottom;

  const pMinPow = Math.min(...pareto.map((p) => p.powerMw), manualEcon.power.totalBatteryDrawMw) * 0.85;
  const pMaxPow = Math.max(...pareto.map((p) => p.powerMw), manualEcon.power.totalBatteryDrawMw) * 1.1;
  const pMinU = Math.min(...pareto.map((p) => p.utility), manualEcon.utility) - 0.6;
  const pMaxU = Math.max(...pareto.map((p) => p.utility), manualEcon.utility) + 0.6;

  const mapPX = (mw: number) =>
    PPAD.left + ((mw - pMinPow) / Math.max(0.5, pMaxPow - pMinPow)) * pPlotW;
  const mapPY = (u: number) =>
    PPAD.top + pPlotH - ((u - pMinU) / Math.max(0.5, pMaxU - pMinU)) * pPlotH;

  const paretoPath = pareto
    .map(
      (p, i) =>
        `${i === 0 ? 'M' : 'L'}${mapPX(p.powerMw).toFixed(1)},${mapPY(p.utility).toFixed(1)}`,
    )
    .join(' ');

  const hovered = hoverHour !== null ? schedule[hoverHour] : null;

  return (
    <div className="space-y-6">
      {/* Header + Equation Banner */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-100">
            效用函數與動態排程最佳化
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl leading-relaxed">
            將有效資訊產出（SQI 與覆蓋率）納入邊際成本決策：靜止平穩時降低驅動電流與磁力計取樣率以拉長續航，高干擾或高活動區間則自動切換綠光並提高採樣，避免採集低信噪比無效資料。
          </p>
        </div>
        <div className="px-4 py-2.5 bg-[#111720] border border-slate-800 rounded font-mono text-xs text-cyan-300 whitespace-nowrap shrink-0">
          max U(SQI, Coverage) − λ · C_hour
        </div>
      </div>

      {/* Controls & Instant Optimal Readout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Operating Point Sliders */}
        <div className="lg:col-span-4 bg-[#111720] border border-slate-800 rounded-md p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-200">
              最佳化目標權重與手動對照點
            </h3>
            <button
              type="button"
              onClick={() => onOperatingChange(instantOpt.operating)}
              className="px-2.5 py-1 text-[11px] font-medium text-cyan-300 border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 rounded transition-colors cursor-pointer whitespace-nowrap"
            >
              套用當前最佳解
            </button>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-slate-300">成本懲罰權重 λ</span>
              <span className="font-mono tabular-nums text-cyan-400">
                {optimization.lambda.toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={18}
              step={0.2}
              value={optimization.lambda}
              onChange={(e) =>
                onOptimizationChange({
                  ...optimization,
                  lambda: Number(e.target.value),
                })
              }
              className="lab-slider"
            />
            <div className="flex justify-between text-[10px] text-slate-500 mt-1">
              <span>重視畫質與覆蓋率</span>
              <span>極致省電與低成本</span>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-slate-300">覆蓋率下限目標</span>
              <span className="font-mono tabular-nums text-cyan-400">
                {(optimization.minCoverage * 100).toFixed(0)}%
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={0.95}
              step={0.01}
              value={optimization.minCoverage}
              onChange={(e) =>
                onOptimizationChange({
                  ...optimization,
                  minCoverage: Number(e.target.value),
                })
              }
              className="lab-slider"
            />
          </div>

          <div className="pt-3 border-t border-slate-800 space-y-3.5">
            <div className="text-xs text-slate-400">手動固定策略參數（對照基準）</div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">LED 驅動電流 I_LED</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {operating.ledCurrentMa} mA
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={operating.ledCurrentMa}
                onChange={(e) =>
                  onOperatingChange({
                    ...operating,
                    ledCurrentMa: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">光學取樣率 f_PPG</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {operating.ppgFreqHz} Hz
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={operating.ppgFreqHz}
                onChange={(e) =>
                  onOperatingChange({
                    ...operating,
                    ppgFreqHz: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">磁力計取樣率 f_MAG</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {operating.magFreqHz} Hz
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={50}
                step={5}
                value={operating.magFreqHz}
                onChange={(e) =>
                  onOperatingChange({
                    ...operating,
                    magFreqHz: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>
          </div>
        </div>

        {/* Right: Pareto Frontier + Instant Comparison Table */}
        <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-12 gap-6">
          <div className="md:col-span-7 bg-[#111720] border border-slate-800 rounded-md p-5 flex flex-col">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-slate-200">
                效用 — 功耗 Pareto 前緣
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                λ 掃描 0.2 → 18.0
              </span>
            </div>
            <svg viewBox={`0 0 ${PW} ${PH}`} className="w-full h-auto flex-1">
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const u = pMinU + frac * (pMaxU - pMinU);
                const y = mapPY(u);
                return (
                  <g key={frac}>
                    <line
                      x1={PPAD.left}
                      y1={y}
                      x2={PW - PPAD.right}
                      y2={y}
                      stroke="#1E293B"
                      strokeWidth={1}
                    />
                    <text
                      x={PPAD.left - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="#64748B"
                      fontSize="10"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {u.toFixed(1)}
                    </text>
                  </g>
                );
              })}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const mw = pMinPow + frac * (pMaxPow - pMinPow);
                const x = mapPX(mw);
                return (
                  <text
                    key={frac}
                    x={x}
                    y={PH - 14}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {mw.toFixed(1)}
                  </text>
                );
              })}

              <path d={paretoPath} fill="none" stroke="#06B6D4" strokeWidth={2} />
              {pareto.map((pt, i) => (
                <circle
                  key={i}
                  cx={mapPX(pt.powerMw)}
                  cy={mapPY(pt.utility)}
                  r={3}
                  fill="#06B6D4"
                />
              ))}

              {/* Manual point */}
              <circle
                cx={mapPX(manualEcon.power.totalBatteryDrawMw)}
                cy={mapPY(manualEcon.utility)}
                r={5.5}
                fill="#F59E0B"
                stroke="#0B0F14"
                strokeWidth={1.5}
              />
              {/* Solved optimal point for current lambda */}
              <circle
                cx={mapPX(instantOpt.metrics.power.totalBatteryDrawMw)}
                cy={mapPY(instantOpt.metrics.utility)}
                r={6.5}
                fill="#10B981"
                stroke="#0B0F14"
                strokeWidth={1.5}
              />

              <text
                x={PW / 2}
                y={PH - 1}
                textAnchor="middle"
                fill="#94A3B8"
                fontSize="10"
              >
                電池端總功耗 P_total (mW)
              </text>
            </svg>
            <div className="flex items-center gap-5 text-[11px] text-slate-400 mt-1">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                當前最佳解 (λ={optimization.lambda.toFixed(1)})
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                手動設定點
              </span>
            </div>
          </div>

          <div className="md:col-span-5 bg-[#111720] border border-slate-800 rounded-md p-5 flex flex-col justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-200 mb-3">
                瞬時解比較（當前情境）
              </h3>
              <div className="grid grid-cols-3 text-[11px] font-mono text-slate-400 pb-2 border-b border-slate-800">
                <span>變數</span>
                <span className="text-right text-amber-400">手動</span>
                <span className="text-right text-emerald-400">最佳化</span>
              </div>
              <div className="divide-y divide-slate-800/60 text-xs font-mono tabular-nums">
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">I_LED (mA)</span>
                  <span className="text-right">{operating.ledCurrentMa}</span>
                  <span className="text-right text-emerald-300">
                    {instantOpt.operating.ledCurrentMa}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">f_PPG (Hz)</span>
                  <span className="text-right">{operating.ppgFreqHz}</span>
                  <span className="text-right text-emerald-300">
                    {instantOpt.operating.ppgFreqHz}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">f_MAG (Hz)</span>
                  <span className="text-right">{operating.magFreqHz}</span>
                  <span className="text-right text-emerald-300">
                    {instantOpt.operating.magFreqHz}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">波長</span>
                  <span className="text-right">{WAVELENGTH_META[manualWl].nm}</span>
                  <span className="text-right text-emerald-300">
                    {WAVELENGTH_META[instantOpt.activeWavelength].nm}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">SQI</span>
                  <span className="text-right">{manualSig.sqi.toFixed(1)}</span>
                  <span className="text-right text-emerald-300">
                    {instantOpt.sqi.toFixed(1)}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">總功耗 (mW)</span>
                  <span className="text-right">
                    {manualEcon.power.totalBatteryDrawMw.toFixed(2)}
                  </span>
                  <span className="text-right text-emerald-300">
                    {instantOpt.metrics.power.totalBatteryDrawMw.toFixed(2)}
                  </span>
                </div>
                <div className="grid grid-cols-3 py-2">
                  <span className="text-slate-400 font-sans">淨目標值 J</span>
                  <span className="text-right">
                    {manualEcon.objectiveValue.toFixed(2)}
                  </span>
                  <span className="text-right text-cyan-300 font-semibold">
                    {instantOpt.metrics.objectiveValue.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 text-xs text-slate-400">
              全天動態排程相較固定設定可降低平均功耗{' '}
              <span
                className={`font-mono tabular-nums font-semibold ${
                  totals.powerSavingPct >= 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {totals.powerSavingPct >= 0 ? '−' : '+'}
                {Math.abs(totals.powerSavingPct).toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 24-Hour Circadian Dynamic Policy Chart */}
      <div className="bg-[#111720] border border-slate-800 rounded-md p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 mb-3 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              24 小時晝夜動態排程模擬（固定策略 vs 效用最佳化）
            </h3>
            <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>夜間深睡降頻省電</span>
              <span aria-hidden="true">·</span>
              <span>辦公筆電干擾抗噪</span>
              <span aria-hidden="true">·</span>
              <span>戶外運動切換 525 nm 綠光</span>
            </div>
          </div>

          {hovered && (
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-slate-300 font-sans">
                {String(hovered.hour).padStart(2, '0')}:00 · {hovered.phaseLabel}
              </span>
              <span className="text-cyan-400">
                最佳 {hovered.optPowerMw.toFixed(2)} mW
              </span>
              <span className="text-emerald-400">
                SQI {hovered.optSqi.toFixed(1)}
              </span>
              <span className="text-slate-300">
                {hovered.optLedMa}mA / {hovered.optPpgHz}Hz / {hovered.optMagHz}Hz
              </span>
            </div>
          )}
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto cursor-crosshair select-none"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            const h = Math.round(((relX - PAD.left) / plotW) * 23);
            if (h >= 0 && h <= 23) setHoverHour(h);
            else setHoverHour(null);
          }}
          onMouseLeave={() => setHoverHour(null)}
        >
          {/* Phase background bands */}
          {CIRCADIAN_PHASES.map((phase, idx) => {
            const x1 = mapHourX(Math.max(0, phase.startHour));
            const x2 = mapHourX(Math.min(23, phase.endHour));
            return (
              <g key={phase.id}>
                <rect
                  x={x1}
                  y={PAD.top}
                  width={Math.max(0, x2 - x1)}
                  height={plotH}
                  fill={idx % 2 === 0 ? '#0F151E' : '#131B26'}
                />
                <text
                  x={(x1 + x2) / 2}
                  y={PAD.top - 8}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="10"
                >
                  {phase.label}
                </text>
              </g>
            );
          })}

          {/* Horizontal grid */}
          {[0, 4.5, 9, 13.5, 18].map((mw) => (
            <g key={mw}>
              <line
                x1={PAD.left}
                y1={mapPowerY(mw)}
                x2={W - PAD.right}
                y2={mapPowerY(mw)}
                stroke="#1E293B"
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={mapPowerY(mw) + 4}
                textAnchor="end"
                fill="#64748B"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {mw.toFixed(1)}
              </text>
              <text
                x={W - PAD.right + 8}
                y={mapPowerY(mw) + 4}
                textAnchor="start"
                fill="#64748B"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {((mw / 18) * 100).toFixed(0)}
              </text>
            </g>
          ))}

          {/* Fixed policy power */}
          <path
            d={fixedPowerPath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth={1.6}
            strokeDasharray="5 4"
          />
          {/* Optimal adaptive power */}
          <path d={optPowerPath} fill="none" stroke="#06B6D4" strokeWidth={2.2} />
          {/* Optimal SQI curve */}
          <path d={optSqiPath} fill="none" stroke="#10B981" strokeWidth={1.8} />

          {/* Hour ticks */}
          {[0, 3, 6, 9, 12, 15, 18, 21, 23].map((h) => (
            <text
              key={h}
              x={mapHourX(h)}
              y={H - 12}
              textAnchor="middle"
              fill="#64748B"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {String(h).padStart(2, '0')}h
            </text>
          ))}

          {hoverHour !== null && (
            <line
              x1={mapHourX(hoverHour)}
              y1={PAD.top}
              x2={mapHourX(hoverHour)}
              y2={H - PAD.bottom}
              stroke="#38BDF8"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}
        </svg>

        <div className="flex flex-wrap items-center justify-between gap-4 mt-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-5">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-cyan-400" />
              最佳動態功耗 (mW · 左軸)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-amber-400" />
              固定策略功耗 (mW · 左軸)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-400" />
              最佳化 SQI (右軸)
            </span>
          </div>
          <div className="font-mono tabular-nums text-slate-300">
            日均功耗 {totals.avgOptPower.toFixed(2)} mW vs 固定 {totals.avgFixedPower.toFixed(2)} mW
          </div>
        </div>
      </div>
    </div>
  );
}
