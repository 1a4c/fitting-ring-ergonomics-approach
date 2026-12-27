import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { DisturbanceScenario, InstantTelemetry } from '../types/twin';
import { buildSplineComparison } from '../math/simulation';

interface SplineLabViewProps {
  history: InstantTelemetry[];
  scenario: DisturbanceScenario;
  onScenarioChange: (scenario: DisturbanceScenario) => void;
}

const SCENARIO_OPTIONS: { id: DisturbanceScenario; label: string }[] = [
  { id: 'nominal', label: '靜止基準' },
  { id: 'rotation', label: '姿態旋轉' },
  { id: 'external_mag', label: '外部磁干擾' },
  { id: 'motion_artifact', label: '動作偽影' },
];

export function SplineLabView({
  history,
  scenario,
  onScenarioChange,
}: SplineLabViewProps) {
  const [dropRate, setDropRate] = useState(0.24);
  const [jitter, setJitter] = useState(0.65);
  const [seed, setSeed] = useState(2);
  const [showTruth, setShowTruth] = useState(true);
  const [showUniform, setShowUniform] = useState(true);
  const [hoverT, setHoverT] = useState<number | null>(null);

  const result = useMemo(
    () => buildSplineComparison(dropRate, jitter, seed),
    [dropRate, jitter, seed],
  );

  // SVG plot geometry for Spline Comparison
  const W = 880;
  const H = 310;
  const PAD = { left: 54, right: 24, top: 24, bottom: 38 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const tMax = 12;
  const yMin = 24;
  const yMax = 104;

  const mapX = (t: number) => PAD.left + (t / tMax) * plotW;
  const mapY = (y: number) => PAD.top + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const toPath = (pts: { t: number; y: number }[]) =>
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(p.t).toFixed(2)},${mapY(p.y).toFixed(2)}`)
      .join(' ');

  const keptSamples = result.samples.filter((_, idx) => !result.droppedIndices.includes(idx));
  const droppedSamples = result.samples.filter((_, idx) => result.droppedIndices.includes(idx));

  // Crosshair nearest point readout
  const hoverInfo = useMemo(() => {
    if (hoverT === null) return null;
    const findNearest = (arr: { t: number; y: number }[]) =>
      arr.reduce((best, cur) =>
        Math.abs(cur.t - hoverT) < Math.abs(best.t - hoverT) ? cur : best,
      );
    const truth = findNearest(result.truthCurve);
    const uni = findNearest(result.uniformCurve);
    const cen = findNearest(result.centripetalCurve);
    return { t: hoverT, truth: truth.y, uni: uni.y, cen: cen.y };
  }, [hoverT, result]);

  // Coupled real-time history SVG paths (dB/dt vs omega_IMU)
  const TW = 880;
  const TH = 220;
  const TPAD = { left: 54, right: 54, top: 20, bottom: 32 };
  const tPlotW = TW - TPAD.left - TPAD.right;
  const tPlotH = TH - TPAD.top - TPAD.bottom;

  const maxHistory = Math.max(1, history.length - 1);
  const dbPath = history
    .map((pt, i) => {
      const x = TPAD.left + (i / maxHistory) * tPlotW;
      const y = TPAD.top + tPlotH - (Math.min(90, pt.dbDt) / 90) * tPlotH;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const omegaPath = history
    .map((pt, i) => {
      const x = TPAD.left + (i / maxHistory) * tPlotW;
      const y = TPAD.top + tPlotH - (Math.min(4.5, pt.imuOmega) / 4.5) * tPlotH;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const gbPath = history
    .map((pt, i) => {
      const x = TPAD.left + (i / maxHistory) * tPlotW;
      const y = TPAD.top + tPlotH - Math.min(1, pt.gbRate) * tPlotH;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const latest = history[history.length - 1];

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-100">
            Centripetal Catmull–Rom 樣條插值對比實驗
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl leading-relaxed">
            當穿戴環處於 Dynamic Duty Cycling 非均勻取樣或 BLE 封包遺失時，傳統均勻樣條（α = 0）容易在磁場劇烈變化區段產生過衝與折返尖點；向心型樣條（α = 0.5）以弦長平方根參數化，數學上保證不產生尖點與自交。
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSeed((s) => s + 1)}
          className="px-4 py-2 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          重新產生封包遺失
        </button>
      </div>

      {/* Controls + Main Plot Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Control Rail */}
        <div className="lg:col-span-3 bg-[#111720] border border-slate-800 rounded-md p-5 flex flex-col justify-between gap-5">
          <div className="space-y-5">
            <div>
              <div className="flex justify-between text-xs mb-2">
                <span className="text-slate-300">BLE 封包遺失率</span>
                <span className="font-mono tabular-nums text-cyan-400">
                  {(dropRate * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.02}
                value={dropRate}
                onChange={(e) => setDropRate(Number(e.target.value))}
                className="lab-slider"
              />
              <div className="text-[11px] text-slate-500 mt-1.5 font-mono tabular-nums">
                已遺失 {result.droppedIndices.length} / {result.samples.length} 點
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-2">
                <span className="text-slate-300">非均勻取樣抖動 (Jitter)</span>
                <span className="font-mono tabular-nums text-cyan-400">
                  {(jitter * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={jitter}
                onChange={(e) => setJitter(Number(e.target.value))}
                className="lab-slider"
              />
              <div className="text-[11px] text-slate-500 mt-1.5">
                模擬 Dynamic Duty Cycling 變頻取樣間隔
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800 space-y-2.5">
              <div className="text-xs text-slate-400 mb-1">圖層顯示</div>
              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span className="flex items-center gap-2">
                  <span className="inline-block w-3 h-0.5 bg-slate-400" />
                  真實物理場參考 B(t)
                </span>
                <input
                  type="checkbox"
                  checked={showTruth}
                  onChange={(e) => setShowTruth(e.target.checked)}
                  className="accent-cyan-500 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                <span className="flex items-center gap-2">
                  <span className="inline-block w-3 h-0.5 bg-amber-400" />
                  均勻樣條 (α = 0)
                </span>
                <input
                  type="checkbox"
                  checked={showUniform}
                  onChange={(e) => setShowUniform(e.target.checked)}
                  className="accent-amber-500 cursor-pointer"
                />
              </label>
              <div className="flex items-center gap-2 text-xs text-cyan-300 pt-0.5">
                <span className="inline-block w-3 h-0.5 bg-cyan-400" />
                向心型樣條 (α = 0.5)
              </div>
            </div>
          </div>

          {/* Quantitative Comparison Table */}
          <div className="pt-4 border-t border-slate-800 space-y-2">
            <div className="text-xs font-medium text-slate-300">重建誤差量化指標</div>
            <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-400 pb-1 border-b border-slate-800/80">
              <span>指標</span>
              <span className="text-right text-amber-400">α = 0</span>
              <span className="text-right text-cyan-400">α = 0.5</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <span className="text-slate-400 font-sans">最大過衝</span>
              <span className="text-right text-amber-300">
                {result.uniformMaxOvershoot.toFixed(2)}
              </span>
              <span className="text-right text-cyan-300">
                {result.centripetalMaxOvershoot.toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <span className="text-slate-400 font-sans">RMSE (μT)</span>
              <span className="text-right text-amber-300">
                {result.uniformRmse.toFixed(2)}
              </span>
              <span className="text-right text-cyan-300">
                {result.centripetalRmse.toFixed(2)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
              <span className="text-slate-400 font-sans">時間折返</span>
              <span className="text-right text-amber-300">
                {result.uniformCusps} 次
              </span>
              <span className="text-right text-emerald-400">
                {result.centripetalCusps} 次
              </span>
            </div>
          </div>
        </div>

        {/* Right SVG Chart */}
        <div className="lg:col-span-9 bg-[#111720] border border-slate-800 rounded-md p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs font-mono">
            <span className="text-slate-400 font-sans">
              磁通密度純量 B(t) 重建曲線 · 單位 μT（移動游標檢視數值）
            </span>
            {hoverInfo ? (
              <div className="flex items-center gap-4 tabular-nums">
                <span className="text-slate-400">t = {hoverInfo.t.toFixed(2)}s</span>
                <span className="text-slate-300">參考 {hoverInfo.truth.toFixed(1)}</span>
                <span className="text-amber-400">α=0: {hoverInfo.uni.toFixed(1)}</span>
                <span className="text-cyan-400">α=0.5: {hoverInfo.cen.toFixed(1)}</span>
              </div>
            ) : (
              <span className="text-slate-500">空心紅點標示遺失之 BLE 封包</span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto cursor-crosshair select-none"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * W;
              const t = ((relX - PAD.left) / plotW) * tMax;
              if (t >= 0 && t <= tMax) setHoverT(t);
              else setHoverT(null);
            }}
            onMouseLeave={() => setHoverT(null)}
          >
            {/* Horizontal grid lines */}
            {[30, 50, 70, 90].map((val) => (
              <g key={val}>
                <line
                  x1={PAD.left}
                  y1={mapY(val)}
                  x2={W - PAD.right}
                  y2={mapY(val)}
                  stroke="#1E293B"
                  strokeWidth={1}
                  strokeDasharray={val === 50 ? '4 4' : undefined}
                />
                <text
                  x={PAD.left - 8}
                  y={mapY(val) + 4}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {val}
                </text>
              </g>
            ))}

            {/* Vertical grid lines */}
            {[0, 2, 4, 6, 8, 10, 12].map((t) => (
              <g key={t}>
                <line
                  x1={mapX(t)}
                  y1={PAD.top}
                  x2={mapX(t)}
                  y2={H - PAD.bottom}
                  stroke="#17202E"
                  strokeWidth={1}
                />
                <text
                  x={mapX(t)}
                  y={H - 12}
                  textAnchor="middle"
                  fill="#64748B"
                  fontSize="11"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {t}s
                </text>
              </g>
            ))}

            {/* Reference ground truth */}
            {showTruth && (
              <path
                d={toPath(result.truthCurve)}
                fill="none"
                stroke="#64748B"
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
            )}

            {/* Uniform Catmull-Rom (alpha=0) */}
            {showUniform && (
              <path
                d={toPath(result.uniformCurve)}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={2}
                strokeOpacity={0.9}
              />
            )}

            {/* Centripetal Catmull-Rom (alpha=0.5) */}
            <path
              d={toPath(result.centripetalCurve)}
              fill="none"
              stroke="#06B6D4"
              strokeWidth={2.4}
            />

            {/* Dropped BLE packet markers */}
            {droppedSamples.map((pt, i) => (
              <circle
                key={`drop-${i}`}
                cx={mapX(pt.t)}
                cy={mapY(pt.y)}
                r={4.2}
                fill="#0B0F14"
                stroke="#EF4444"
                strokeWidth={1.6}
              />
            ))}

            {/* Kept control points */}
            {keptSamples.map((pt, i) => (
              <circle
                key={`kept-${i}`}
                cx={mapX(pt.t)}
                cy={mapY(pt.y)}
                r={3.2}
                fill="#E2E8F0"
                stroke="#0B0F14"
                strokeWidth={1}
              />
            ))}

            {/* Interactive crosshair */}
            {hoverT !== null && (
              <line
                x1={mapX(hoverT)}
                y1={PAD.top}
                x2={mapX(hoverT)}
                y2={H - PAD.bottom}
                stroke="#38BDF8"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}
          </svg>
        </div>
      </div>

      {/* Synchronized IMU x Magnetometer Coupling Time-Series */}
      <div className="bg-[#111720] border border-slate-800 rounded-md p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 mb-4 border-b border-slate-800">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              磁場變化率 dB/dt 與 6 軸 IMU 角速度 ω 同步耦合時序
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              判定法則：dB/dt 飆升且 ω ≈ 0 代表外部靜態磁干擾源靠近；兩者同步升高則為佩戴者地磁姿態旋轉
            </p>
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-[#0B0F14] border border-slate-800 rounded">
            {SCENARIO_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onScenarioChange(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  scenario === opt.id
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums mb-2">
          <div className="flex items-center gap-5">
            <span className="flex items-center gap-1.5 text-cyan-400">
              <span className="w-3 h-0.5 bg-cyan-400" />
              dB/dt: {latest ? latest.dbDt.toFixed(1) : '0.0'} μT/s
            </span>
            <span className="flex items-center gap-1.5 text-emerald-400">
              <span className="w-3 h-0.5 bg-emerald-400" />
              ω_IMU: {latest ? latest.imuOmega.toFixed(2) : '0.00'} rad/s
            </span>
            <span className="flex items-center gap-1.5 text-amber-400">
              <span className="w-3 h-0.5 bg-amber-400" />
              干擾率 G_B(t): {latest ? latest.gbRate.toFixed(2) : '0.00'}
            </span>
          </div>
          <span className="text-slate-300 font-sans">
            當前判別：
            <strong
              className={
                latest?.couplingClass === '外部靜態磁干擾源靠近'
                  ? 'text-red-400 ml-1'
                  : latest?.couplingClass === '高動態動作偽影'
                    ? 'text-amber-400 ml-1'
                    : 'text-emerald-400 ml-1'
              }
            >
              {latest?.couplingClass ?? '環境穩定'}
            </strong>
          </span>
        </div>

        <svg viewBox={`0 0 ${TW} ${TH}`} className="w-full h-auto">
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = TPAD.top + tPlotH - frac * tPlotH;
            return (
              <g key={frac}>
                <line
                  x1={TPAD.left}
                  y1={y}
                  x2={TW - TPAD.right}
                  y2={y}
                  stroke="#1E293B"
                  strokeWidth={1}
                />
                <text
                  x={TPAD.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {(frac * 90).toFixed(0)}
                </text>
                <text
                  x={TW - TPAD.right + 8}
                  y={y + 4}
                  textAnchor="start"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {(frac * 4.5).toFixed(1)}
                </text>
              </g>
            );
          })}
          {/* Threshold reference line for external magnetic interference dB/dt = 24 */}
          <line
            x1={TPAD.left}
            y1={TPAD.top + tPlotH - (24 / 90) * tPlotH}
            x2={TW - TPAD.right}
            y2={TPAD.top + tPlotH - (24 / 90) * tPlotH}
            stroke="#EF4444"
            strokeOpacity={0.45}
            strokeDasharray="4 4"
          />
          <text
            x={TPAD.left + 6}
            y={TPAD.top + tPlotH - (24 / 90) * tPlotH - 5}
            fill="#F87171"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
          >
            干擾警戒閾值 24 μT/s
          </text>

          <path d={dbPath} fill="none" stroke="#06B6D4" strokeWidth={2} />
          <path d={omegaPath} fill="none" stroke="#10B981" strokeWidth={1.8} />
          <path
            d={gbPath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth={1.5}
            strokeDasharray="3 3"
          />

          <text
            x={TPAD.left}
            y={TH - 8}
            fill="#64748B"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
          >
            左軸：dB/dt (μT/s)
          </text>
          <text
            x={TW - TPAD.right}
            y={TH - 8}
            textAnchor="end"
            fill="#64748B"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
          >
            右軸：ω_IMU (rad/s)
          </text>
        </svg>
      </div>
    </div>
  );
}
