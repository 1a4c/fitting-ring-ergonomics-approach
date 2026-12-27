import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DisturbanceScenario,
  HardwareEconomicsParams,
  InstantTelemetry,
  OperatingParams,
  OptimizationParams,
  SavedSnapshot,
  ViewId,
} from './types/twin';
import {
  computeEconomics,
  evaluateInstantTelemetry,
  solveOptimalPolicy,
  WAVELENGTH_META,
} from './math/simulation';
import { RingViewport3D } from './components/RingViewport3D';
import { SplineLabView } from './components/SplineLabView';
import { OptimizerView } from './components/OptimizerView';
import { HardwareEconomicsView } from './components/HardwareEconomicsView';
import { SnapshotDrawer } from './components/SnapshotDrawer';

const STORAGE_KEY = 'smart_ring_digital_twin_snapshots_v1';

const INITIAL_OPERATING: OperatingParams = {
  ledCurrentMa: 12,
  ppgFreqHz: 25,
  magFreqHz: 15,
  wavelength: 'green',
  autoWavelength: true,
};

const INITIAL_HARDWARE: HardwareEconomicsParams = {
  batteryCapacityMah: 18,
  pmicEfficiency: 0.88,
  dod: 0.88,
  bomCostTwd: 1450,
  lifeDays: 1095,
  electricityRateTwd: 3.8,
  hardIronResidualUt: 1.2,
  softIronMismatch: 0.03,
};

const INITIAL_OPTIMIZATION: OptimizationParams = {
  lambda: 3.2,
  minCoverage: 0.78,
};

const NAV_ITEMS: { id: ViewId; label: string }[] = [
  { id: 'spatial', label: '空間與向量' },
  { id: 'spline', label: '樣條與耦合' },
  { id: 'optimizer', label: '效用最佳化' },
  { id: 'hardware', label: '硬體與電源' },
];

export default function App() {
  const [activeView, setActiveView] = useState<ViewId>('spatial');
  const [scenario, setScenario] = useState<DisturbanceScenario>('nominal');
  const [calibrated, setCalibrated] = useState(true);
  const [showEllipsoid, setShowEllipsoid] = useState(true);
  const [exploded, setExploded] = useState(0);

  const [operating, setOperating] = useState<OperatingParams>(INITIAL_OPERATING);
  const [hardware, setHardware] = useState<HardwareEconomicsParams>(INITIAL_HARDWARE);
  const [optimization, setOptimization] =
    useState<OptimizationParams>(INITIAL_OPTIMIZATION);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<SavedSnapshot[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedSnapshot[]) : [];
    } catch {
      return [];
    }
  });

  // Persist snapshots in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshots));
    } catch {
      // Ignore storage quota issues
    }
  }, [snapshots]);

  // Ref holds live physics state for zero-rerender 3D canvas animation
  const initialTel = useMemo(
    () =>
      evaluateInstantTelemetry(
        0,
        'nominal',
        INITIAL_OPERATING,
        INITIAL_HARDWARE,
        true,
      ),
    [],
  );
  const telemetryRef = useRef<InstantTelemetry>(initialTel);
  const [telemetry, setTelemetry] = useState<InstantTelemetry>(initialTel);
  const [history, setHistory] = useState<InstantTelemetry[]>(() =>
    Array.from({ length: 64 }, (_, i) =>
      evaluateInstantTelemetry(
        i * 0.12,
        'nominal',
        INITIAL_OPERATING,
        INITIAL_HARDWARE,
        true,
      ),
    ),
  );

  // Sync mutable params for the physics loop
  const paramsRef = useRef({ scenario, operating, hardware, calibrated });
  useEffect(() => {
    paramsRef.current = { scenario, operating, hardware, calibrated };
  }, [scenario, operating, hardware, calibrated]);

  // Continuous coupled simulation loop (UI throttled to ~8 Hz for crisp tabular legibility)
  useEffect(() => {
    let simTime = 7.68;
    const interval = window.setInterval(() => {
      simTime += 0.12;
      const p = paramsRef.current;
      const next = evaluateInstantTelemetry(
        simTime,
        p.scenario,
        p.operating,
        p.hardware,
        p.calibrated,
      );
      telemetryRef.current = next;
      setTelemetry(next);
      setHistory((prev) => {
        const sliced = prev.length >= 64 ? prev.slice(prev.length - 63) : prev;
        return [...sliced, next];
      });
    }, 120);

    return () => window.clearInterval(interval);
  }, []);

  // Derive coupled economic metrics from current telemetry
  const economics = useMemo(
    () =>
      computeEconomics(
        operating,
        hardware,
        optimization,
        telemetry.activeWavelength,
        telemetry.sqi,
        telemetry.coverage,
        telemetry.imuDyn,
        telemetry.gbRate,
      ),
    [operating, hardware, optimization, telemetry],
  );

  const recommendedOpt = useMemo(
    () =>
      solveOptimalPolicy(
        hardware,
        optimization,
        telemetry.imuDyn,
        telemetry.gbRate,
      ),
    [hardware, optimization, telemetry.imuDyn, telemetry.gbRate],
  );

  const handleSaveSnapshot = (name: string) => {
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      '0',
    )}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(
      2,
      '0',
    )}:${String(now.getMinutes()).padStart(2, '0')}`;
    const snap: SavedSnapshot = {
      id: `${Date.now()}`,
      name,
      createdAt: stamp,
      scenario,
      operating: { ...operating },
      hardware: { ...hardware },
      optimization: { ...optimization },
      summary: {
        sqi: telemetry.sqi,
        powerMw: economics.power.totalBatteryDrawMw,
        batteryHours: economics.batteryHours,
        costPerSqiHourTwd: economics.costPerSqiHourTwd,
        objectiveValue: economics.objectiveValue,
      },
    };
    setSnapshots((prev) => [snap, ...prev]);
  };

  const handleLoadSnapshot = (snap: SavedSnapshot) => {
    setScenario(snap.scenario);
    setOperating(snap.operating);
    setHardware(snap.hardware);
    setOptimization(snap.optimization);
  };

  const handleDeleteSnapshot = (id: string) => {
    setSnapshots((prev) => prev.filter((s) => s.id !== id));
  };

  const activeWlMeta = WAVELENGTH_META[telemetry.activeWavelength];

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F14] text-slate-100">
      {/* Strictly 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 px-5 lg:px-8 bg-[#0B0F14]/95 border-b border-slate-800 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('spatial')}
          className="text-base font-semibold tracking-tight text-slate-100 hover:text-cyan-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          光差人因數位雙生
        </button>

        {/* Zone 2: 4 single-line text nav links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`relative py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === item.id
                  ? 'text-cyan-300'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {item.label}
              {activeView === item.id && (
                <span className="absolute left-0 right-0 -bottom-[17px] h-[2px] bg-cyan-400" />
              )}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="px-4 py-1.5 text-xs font-medium text-[#0B0F14] bg-cyan-400 hover:bg-cyan-300 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            儲存快照{snapshots.length > 0 ? ` (${snapshots.length})` : ''}
          </button>
        </div>
      </header>

      {/* Mobile horizontal tab strip */}
      <div className="md:hidden flex items-center gap-1 px-4 py-2 border-b border-slate-800 overflow-x-auto">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveView(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === item.id
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-slate-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-5 lg:px-8 py-6">
        {activeView === 'spatial' && (
          <div className="space-y-6">
            {/* Compact Editorial Heading */}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
              <div>
                <h1
                  className="text-2xl lg:text-[28px] font-semibold tracking-tight text-slate-100"
                  style={{ textWrap: 'balance' }}
                >
                  三層耦合穿戴式健康環：物理感測 × 訊號品質 × 資源最佳化
                </h1>
                <div className="text-xs text-slate-400 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>三軸磁力計向量與橢球擬合</span>
                  <span aria-hidden="true">·</span>
                  <span>6 軸 IMU 姿態耦合判別</span>
                  <span aria-hidden="true">·</span>
                  <span>Centripetal Catmull–Rom (α = 0.5)</span>
                  <span aria-hidden="true">·</span>
                  <span>PMIC 電池經濟模型</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOperating(recommendedOpt.operating)}
                className="px-4 py-2 text-xs font-medium text-emerald-300 border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                套用當前情境最佳排程
              </button>
            </div>

            {/* Hero Split: 3D Digital Twin Stage + Right Telemetry Column */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-8 flex flex-col">
                <RingViewport3D
                  telemetryRef={telemetryRef}
                  scenario={scenario}
                  onScenarioChange={setScenario}
                  calibrated={calibrated}
                  onCalibratedChange={setCalibrated}
                  exploded={exploded}
                  onExplodedChange={setExploded}
                  showEllipsoid={showEllipsoid}
                  onShowEllipsoidChange={setShowEllipsoid}
                />
              </div>

              {/* Right Telemetry & Coupling Readout Column */}
              <div className="lg:col-span-4 bg-[#111720] border border-slate-800 rounded-md p-5 flex flex-col justify-between gap-5">
                {/* Coupled Classification Readout */}
                <div className="space-y-4">
                  <div className="pb-4 border-b border-slate-800">
                    <div className="text-xs text-slate-400">
                      IMU × 磁場即時耦合判別
                    </div>
                    <div
                      className={`mt-1.5 text-lg font-semibold ${
                        telemetry.couplingClass === '外部靜態磁干擾源靠近'
                          ? 'text-red-400'
                          : telemetry.couplingClass === '高動態動作偽影'
                            ? 'text-amber-400'
                            : telemetry.couplingClass === '姿態旋轉（地磁變換）'
                              ? 'text-cyan-300'
                              : 'text-emerald-400'
                      }`}
                    >
                      {telemetry.couplingClass}
                    </div>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      {telemetry.couplingClass === '外部靜態磁干擾源靠近'
                        ? '偵測到 dB/dt 劇烈攀升但角速度 ω 接近零，判定為外部靜態磁源（如筆電磁扣、充電器）靠近。'
                        : telemetry.couplingClass === '姿態旋轉（地磁變換）'
                          ? 'dB/dt 與 IMU 角速度 ω 同步變化，判定為佩戴者手腕於地球磁場中之正常姿態旋轉。'
                          : telemetry.couplingClass === '高動態動作偽影'
                            ? '動態加速度與角速度升高，系統自動切換抗干擾能力最強之 525 nm 綠光通道。'
                            : '磁場向量接近地磁參考球面（~50 μT），適合維持低電流動態省電排程。'}
                    </p>
                  </div>

                  {/* 3-Axis Magnetic Vector Components */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">三軸磁通密度向量 B(t)</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {calibrated ? '已校正' : '未校正'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-sm">
                      <div className="bg-[#0B0F14] px-3 py-2 rounded">
                        <div className="text-[10px] text-slate-500">Bx (μT)</div>
                        <div className="text-slate-100 mt-0.5">
                          {telemetry.bx >= 0 ? '+' : ''}
                          {telemetry.bx.toFixed(1)}
                        </div>
                      </div>
                      <div className="bg-[#0B0F14] px-3 py-2 rounded">
                        <div className="text-[10px] text-slate-500">By (μT)</div>
                        <div className="text-slate-100 mt-0.5">
                          {telemetry.by >= 0 ? '+' : ''}
                          {telemetry.by.toFixed(1)}
                        </div>
                      </div>
                      <div className="bg-[#0B0F14] px-3 py-2 rounded">
                        <div className="text-[10px] text-slate-500">Bz (μT)</div>
                        <div className="text-slate-100 mt-0.5">
                          {telemetry.bz >= 0 ? '+' : ''}
                          {telemetry.bz.toFixed(1)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Key Coupling Scalars */}
                  <div className="divide-y divide-slate-800/80 text-xs font-mono tabular-nums">
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400 font-sans">合磁場純量 ‖B‖</span>
                      <span className="text-slate-100">
                        {telemetry.bMag.toFixed(2)} μT
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400 font-sans">磁場變化率 dB/dt</span>
                      <span
                        className={
                          telemetry.dbDt > 24 ? 'text-amber-400' : 'text-cyan-300'
                        }
                      >
                        {telemetry.dbDt.toFixed(1)} μT/s
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400 font-sans">IMU 角速度 ‖ω‖</span>
                      <span className="text-emerald-400">
                        {telemetry.imuOmega.toFixed(2)} rad/s
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400 font-sans">磁干擾指標 G_B(t)</span>
                      <span className="text-amber-300">
                        {telemetry.gbRate.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between py-2">
                      <span className="text-slate-400 font-sans">最佳取樣建議</span>
                      <span className="text-cyan-300">
                        {recommendedOpt.operating.ledCurrentMa}mA /{' '}
                        {recommendedOpt.operating.ppgFreqHz}Hz /{' '}
                        {recommendedOpt.operating.magFreqHz}Hz
                      </span>
                    </div>
                  </div>
                </div>

                {/* Regulatory & Physical Boundary Declaration */}
                <div className="pt-4 border-t border-slate-800 text-[11px] text-slate-400 leading-relaxed">
                  <div className="text-slate-200 font-medium mb-1">
                    物理邊界與合規界線聲明
                  </div>
                  本模型嚴格限定於「環境磁場監測與干擾分析（G_B(t) 訊號品質校正）」，不包含任何人體電磁能量吸收或醫療療效推論。
                </div>
              </div>
            </div>

            {/* Full-Width 4-Column KPI Strip directly below the Hero Split */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
                <div className="text-xs text-slate-400">訊號品質指標 SQI</div>
                <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-400">
                  {telemetry.sqi.toFixed(1)}
                  <span className="text-xs text-slate-400 ml-1.5 font-normal">
                    / 100
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                  SNR {telemetry.snrDb.toFixed(1)} dB · 覆蓋率{' '}
                  {(telemetry.coverage * 100).toFixed(0)}%
                </div>
              </div>

              <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
                <div className="text-xs text-slate-400">當前光學通道波長</div>
                <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
                  {activeWlMeta.nm}
                  <span className="text-xs text-slate-400 ml-1.5 font-normal font-sans">
                    {activeWlMeta.label}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {activeWlMeta.note}
                </div>
              </div>

              <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
                <div className="text-xs text-slate-400">電池端總功耗 P_total</div>
                <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
                  {economics.power.totalBatteryDrawMw.toFixed(2)}
                  <span className="text-xs text-slate-400 ml-1.5 font-normal">
                    mW
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                  PMIC η={(hardware.pmicEfficiency * 100).toFixed(0)}% · DoD=
                  {(hardware.dod * 100).toFixed(0)}%
                </div>
              </div>

              <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
                <div className="text-xs text-slate-400">預估電池續航 T_battery</div>
                <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-cyan-300">
                  {economics.batteryDays.toFixed(2)}
                  <span className="text-xs text-slate-400 ml-1.5 font-normal">
                    天
                  </span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                  {economics.batteryHours.toFixed(1)} 小時 · NT${' '}
                  {economics.costPerSqiHourTwd.toFixed(4)} / SQI·h
                </div>
              </div>
            </div>
          </div>
        )}

        {activeView === 'spline' && (
          <SplineLabView
            history={history}
            scenario={scenario}
            onScenarioChange={setScenario}
          />
        )}

        {activeView === 'optimizer' && (
          <OptimizerView
            operating={operating}
            onOperatingChange={setOperating}
            hardware={hardware}
            optimization={optimization}
            onOptimizationChange={setOptimization}
            telemetry={telemetry}
          />
        )}

        {activeView === 'hardware' && (
          <HardwareEconomicsView
            hardware={hardware}
            onHardwareChange={setHardware}
            operating={operating}
            economics={economics}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="mt-8 px-5 lg:px-8 py-4 border-t border-slate-800/80 text-xs text-slate-500 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
        <span>光差人因健康環 · 三層耦合數位雙生模擬系統</span>
        <span>環境磁場監測與訊號品質校正模型 · 非醫療器材診斷或療效推論用途</span>
      </footer>

      <SnapshotDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        snapshots={snapshots}
        onSaveSnapshot={handleSaveSnapshot}
        onLoadSnapshot={handleLoadSnapshot}
        onDeleteSnapshot={handleDeleteSnapshot}
      />
    </div>
  );
}
