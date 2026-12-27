export type ViewId = 'spatial' | 'spline' | 'optimizer' | 'hardware';

export type DisturbanceScenario =
  | 'nominal'
  | 'rotation'
  | 'external_mag'
  | 'motion_artifact';

export type WavelengthMode = 'green' | 'red' | 'ir';

export type CouplingClass =
  | '環境穩定'
  | '姿態旋轉（地磁變換）'
  | '外部靜態磁干擾源靠近'
  | '高動態動作偽影';

export interface OperatingParams {
  ledCurrentMa: number; // I_LED (mA): 2..30
  ppgFreqHz: number; // f_PPG (Hz): 10..100
  magFreqHz: number; // f_MAG (Hz): 5..50
  wavelength: WavelengthMode;
  autoWavelength: boolean;
}

export interface HardwareEconomicsParams {
  batteryCapacityMah: number; // C_battery (mAh): 12..35
  pmicEfficiency: number; // eta: 0.78..0.95 (typical Buck/LDO 0.82..0.92)
  dod: number; // DoD: 0.70..0.95 (typical 0.85..0.90)
  bomCostTwd: number; // C_BOM (NT$): 600..3500
  lifeDays: number; // D_life (days): 365..1825
  electricityRateTwd: number; // NT$/kWh: 2.5..8.0
  hardIronResidualUt: number; // Uncalibrated hard iron bias residual (uT): 0..25
  softIronMismatch: number; // Soft iron anisotropy error (0..0.35)
}

export interface OptimizationParams {
  lambda: number; // Penalty weight on hourly cost (C_hour)
  minCoverage: number; // Minimum target data coverage (0.50..0.98)
}

export interface InstantTelemetry {
  t: number;
  bx: number;
  by: number;
  bz: number;
  bMag: number;
  earthBx: number;
  earthBy: number;
  earthBz: number;
  dbDt: number; // uT/s
  imuOmega: number; // rad/s
  imuAxis: [number, number, number];
  imuDyn: number; // 0..1 normalized dynamic activity
  gbRate: number; // G_B(t) magnetic interference rate 0..1
  couplingClass: CouplingClass;
  activeWavelength: WavelengthMode;
  sqi: number; // 0..100
  coverage: number; // 0..1
  snrDb: number;
  ringEuler: [number, number, number]; // pitch, yaw, roll in rad
}

export interface PowerBreakdown {
  ledMw: number;
  ppgAfeMw: number;
  magMw: number;
  imuMw: number;
  bleMw: number;
  mcuMw: number;
  pmicLossMw: number;
  totalLoadMw: number; // before PMIC loss
  totalBatteryDrawMw: number; // P_total drawn from battery
}

export interface EconomicsMetrics {
  power: PowerBreakdown;
  batteryHours: number;
  batteryDays: number;
  dailyEnergyWh: number;
  dailyElectricityTwd: number;
  dailyAmortizedBomTwd: number;
  hourlyCostTwd: number; // C_hour
  effectiveSqiHoursPerDay: number;
  costPerSqiHourTwd: number;
  utility: number;
  objectiveValue: number; // U - lambda * C_hour
  falseTriggerPenaltyMw: number;
}

export interface SplinePoint2D {
  t: number;
  y: number;
}

export interface SplineComparisonResult {
  samples: SplinePoint2D[];
  droppedIndices: number[];
  uniformCurve: SplinePoint2D[];
  centripetalCurve: SplinePoint2D[];
  truthCurve: SplinePoint2D[];
  uniformMaxOvershoot: number;
  centripetalMaxOvershoot: number;
  uniformRmse: number;
  centripetalRmse: number;
  uniformCusps: number;
  centripetalCusps: number;
}

export interface CircadianPhase {
  id: string;
  label: string;
  startHour: number;
  endHour: number;
  imuDyn: number;
  interference: number;
  description: string;
}

export interface HourlySchedulePoint {
  hour: number;
  phaseLabel: string;
  imuDyn: number;
  interference: number;
  fixedLedMa: number;
  fixedPpgHz: number;
  fixedMagHz: number;
  fixedSqi: number;
  fixedPowerMw: number;
  fixedUtility: number;
  optLedMa: number;
  optPpgHz: number;
  optMagHz: number;
  optWavelength: WavelengthMode;
  optSqi: number;
  optCoverage: number;
  optPowerMw: number;
  optCostHourTwd: number;
  optUtility: number;
  optObjective: number;
}

export interface ParetoPoint {
  lambda: number;
  ledMa: number;
  ppgHz: number;
  magHz: number;
  sqi: number;
  coverage: number;
  powerMw: number;
  hourlyCostTwd: number;
  utility: number;
  batteryHours: number;
}

export interface SavedSnapshot {
  id: string;
  name: string;
  createdAt: string;
  scenario: DisturbanceScenario;
  operating: OperatingParams;
  hardware: HardwareEconomicsParams;
  optimization: OptimizationParams;
  summary: {
    sqi: number;
    powerMw: number;
    batteryHours: number;
    costPerSqiHourTwd: number;
    objectiveValue: number;
  };
}
