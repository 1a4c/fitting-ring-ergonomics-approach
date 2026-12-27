import type {
  EconomicsMetrics,
  HardwareEconomicsParams,
  OperatingParams,
} from '../types/twin';
import {
  HARD_IRON_OFFSET,
  NOMINAL_VOLTAGE_V,
  SOFT_IRON_INV,
} from '../math/simulation';

interface HardwareEconomicsViewProps {
  hardware: HardwareEconomicsParams;
  onHardwareChange: (next: HardwareEconomicsParams) => void;
  operating: OperatingParams;
  economics: EconomicsMetrics;
}

export function HardwareEconomicsView({
  hardware,
  onHardwareChange,
  operating,
  economics,
}: HardwareEconomicsViewProps) {
  const { power } = economics;
  const maxBar = Math.max(0.5, power.totalBatteryDrawMw);

  const powerItems = [
    { label: 'PPG LED 驅動電流', value: power.ledMw, color: 'bg-emerald-500' },
    { label: 'BLE 無線傳輸與重傳', value: power.bleMw, color: 'bg-cyan-500' },
    { label: 'MCU 樣條插值與融合', value: power.mcuMw, color: 'bg-sky-500' },
    { label: 'PPG AFE 類比前端', value: power.ppgAfeMw, color: 'bg-indigo-400' },
    { label: '6 軸 IMU 姿態感測', value: power.imuMw, color: 'bg-slate-400' },
    { label: '3 軸磁力計取樣', value: power.magMw, color: 'bg-teal-400' },
    {
      label: '硬/軟鐵偏移誤觸發損耗',
      value: economics.falseTriggerPenaltyMw,
      color: 'bg-amber-500',
    },
    { label: 'PMIC 降壓轉換損耗 (1−η)', value: power.pmicLossMw, color: 'bg-rose-500' },
  ];

  // Theoretical ideal battery hours without PMIC/DoD derating
  const idealHours =
    (NOMINAL_VOLTAGE_V * hardware.batteryCapacityMah) / Math.max(0.1, power.totalLoadMw);

  return (
    <div className="space-y-6">
      {/* Header & Equation */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-100">
            硬體校正與 PMIC 電源經濟模型
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl leading-relaxed">
            將機構金屬、電池與 BLE 天線造成的硬／軟鐵校正殘差，以及 PMIC 降壓轉換效率 η 與可用放電深度 DoD 納入續航與單位有效資料成本計算，提供下一階段硬體選型的定量依據。
          </p>
        </div>
        <div className="px-4 py-2.5 bg-[#111720] border border-slate-800 rounded font-mono text-xs text-cyan-300 whitespace-nowrap shrink-0">
          T_battery = (3.7 × C_bat × η × DoD) / P_total
        </div>
      </div>

      {/* 4-column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
          <div className="text-xs text-slate-400">預估實際電池續航</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-cyan-300">
            {economics.batteryDays.toFixed(2)}
            <span className="text-xs text-slate-400 ml-1.5 font-normal">天</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            {economics.batteryHours.toFixed(1)} h（理想值 {idealHours.toFixed(1)} h）
          </div>
        </div>

        <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
          <div className="text-xs text-slate-400">電池端總功耗 P_total</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
            {power.totalBatteryDrawMw.toFixed(2)}
            <span className="text-xs text-slate-400 ml-1.5 font-normal">mW</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            負載 {power.totalLoadMw.toFixed(2)} mW + PMIC 損耗 {power.pmicLossMw.toFixed(2)} mW
          </div>
        </div>

        <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
          <div className="text-xs text-slate-400">每日攤提總成本</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
            { (economics.dailyAmortizedBomTwd + economics.dailyElectricityTwd).toFixed(3) }
            <span className="text-xs text-slate-400 ml-1.5 font-normal">NT$/日</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            BOM {economics.dailyAmortizedBomTwd.toFixed(3)} · 電費 {economics.dailyElectricityTwd.toFixed(5)}
          </div>
        </div>

        <div className="bg-[#111720] border border-slate-800 rounded-md p-4">
          <div className="text-xs text-slate-400">單位有效資料成本</div>
          <div className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-400">
            {economics.costPerSqiHourTwd.toFixed(4)}
            <span className="text-xs text-slate-400 ml-1.5 font-normal">NT$/SQI·h</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
            每日有效產出 {economics.effectiveSqiHoursPerDay.toFixed(1)} SQI·h
          </div>
        </div>
      </div>

      {/* Main Split: Parameter Sliders & Power Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Sliders */}
        <div className="lg:col-span-5 bg-[#111720] border border-slate-800 rounded-md p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-200 pb-2 border-b border-slate-800">
            電源管理、電池與 BOM 參數
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">電池容量 C_bat</span>
                <span className="font-mono tabular-nums text-cyan-400">
                  {hardware.batteryCapacityMah} mAh
                </span>
              </div>
              <input
                type="range"
                min={12}
                max={35}
                step={1}
                value={hardware.batteryCapacityMah}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    batteryCapacityMah: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">PMIC 轉換效率 η</span>
                <span className="font-mono tabular-nums text-cyan-400">
                  {(hardware.pmicEfficiency * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={0.78}
                max={0.95}
                step={0.01}
                value={hardware.pmicEfficiency}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    pmicEfficiency: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
              <div className="text-[10px] text-slate-500 mt-1">
                Buck/LDO 典型值 82%–92%
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">可用放電深度 DoD</span>
                <span className="font-mono tabular-nums text-cyan-400">
                  {(hardware.dod * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={0.95}
                step={0.01}
                value={hardware.dod}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    dod: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
              <div className="text-[10px] text-slate-500 mt-1">
                典型建議值 85%–90%
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">硬體物料成本 C_BOM</span>
                <span className="font-mono tabular-nums text-slate-200">
                  NT$ {hardware.bomCostTwd}
                </span>
              </div>
              <input
                type="range"
                min={600}
                max={3500}
                step={50}
                value={hardware.bomCostTwd}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    bomCostTwd: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">產品設計壽命 D_life</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {hardware.lifeDays} 天
                </span>
              </div>
              <input
                type="range"
                min={365}
                max={1825}
                step={30}
                value={hardware.lifeDays}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    lifeDays: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">電費單價</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {hardware.electricityRateTwd.toFixed(1)} 元/kWh
                </span>
              </div>
              <input
                type="range"
                min={2.5}
                max={8}
                step={0.1}
                value={hardware.electricityRateTwd}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    electricityRateTwd: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 space-y-4">
            <div className="text-xs font-medium text-amber-300">
              硬／軟鐵未校正殘差對功耗之衝擊
            </div>
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">硬鐵殘留偏差 (Hard Iron)</span>
                <span className="font-mono tabular-nums text-amber-400">
                  {hardware.hardIronResidualUt.toFixed(1)} μT
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={25}
                step={0.5}
                value={hardware.hardIronResidualUt}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    hardIronResidualUt: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-300">軟鐵各向異性誤差 (Soft Iron)</span>
                <span className="font-mono tabular-nums text-amber-400">
                  {(hardware.softIronMismatch * 100).toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.35}
                step={0.01}
                value={hardware.softIronMismatch}
                onChange={(e) =>
                  onHardwareChange({
                    ...hardware,
                    softIronMismatch: Number(e.target.value),
                  })
                }
                className="lab-slider"
              />
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              未執行產線橢球擬合時，電池鋼殼與 BLE 天線會使 G_B(t) 基準線長期偏移，導致系統誤判干擾而頻繁切換高電流採樣，額外損耗{' '}
              <span className="font-mono tabular-nums text-amber-300">
                {economics.falseTriggerPenaltyMw.toFixed(2)} mW
              </span>
              。
            </p>
          </div>
        </div>

        {/* Right: Power Breakdown + Ellipsoid Calibration Matrix */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <div className="bg-[#111720] border border-slate-800 rounded-md p-5 flex-1">
            <div className="flex items-center justify-between pb-2 mb-4 border-b border-slate-800">
              <h3 className="text-sm font-semibold text-slate-200">
                分項功耗結構拆解（I_LED = {operating.ledCurrentMa} mA · f_PPG = {operating.ppgFreqHz} Hz · f_MAG = {operating.magFreqHz} Hz）
              </h3>
            </div>

            <div className="space-y-3">
              {powerItems.map((item) => {
                const pct = (item.value / maxBar) * 100;
                return (
                  <div key={item.label} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{item.label}</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {item.value.toFixed(2)} mW{' '}
                        <span className="text-slate-500">
                          ({pct.toFixed(1)}%)
                        </span>
                      </span>
                    </div>
                    <div className="w-full h-2 bg-[#0B0F14] rounded-sm overflow-hidden">
                      <div
                        className={`h-full ${item.color} transition-all duration-200`}
                        style={{ width: `${Math.max(1, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ellipsoid Inverse Calibration Matrix Readout */}
          <div className="bg-[#111720] border border-slate-800 rounded-md p-5">
            <h3 className="text-sm font-semibold text-slate-200 mb-3">
              出廠橢球擬合校正矩陣參數：B_cal = A⁻¹ · (B_raw − b)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 font-mono text-xs tabular-nums">
              <div>
                <div className="text-slate-400 font-sans mb-2">
                  硬鐵偏移向量 b (μT)
                </div>
                <div className="grid grid-cols-3 gap-2 text-amber-300 bg-[#0B0F14] border border-slate-800/80 rounded p-3">
                  <div>
                    <span className="text-slate-500 block text-[10px]">bx</span>
                    +{HARD_IRON_OFFSET[0].toFixed(1)}
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">by</span>
                    {HARD_IRON_OFFSET[1].toFixed(1)}
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">bz</span>
                    +{HARD_IRON_OFFSET[2].toFixed(1)}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-slate-400 font-sans mb-2">
                  軟鐵反矩陣 A⁻¹（正規化橢球至 50 μT 球面）
                </div>
                <div className="bg-[#0B0F14] border border-slate-800/80 rounded p-3 space-y-1 text-cyan-300">
                  {SOFT_IRON_INV.map((row, ri) => (
                    <div key={ri} className="grid grid-cols-3 text-right">
                      {row.map((val, ci) => (
                        <span key={ci}>{val.toFixed(3)}</span>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
