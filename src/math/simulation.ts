import type {
  CircadianPhase,
  CouplingClass,
  DisturbanceScenario,
  EconomicsMetrics,
  HardwareEconomicsParams,
  HourlySchedulePoint,
  InstantTelemetry,
  OperatingParams,
  OptimizationParams,
  ParetoPoint,
  PowerBreakdown,
  SplineComparisonResult,
  SplinePoint2D,
  WavelengthMode,
} from '../types/twin';

export const EARTH_FIELD_UT = 50.0; // Typical geomagnetic field magnitude (uT)
export const NOMINAL_VOLTAGE_V = 3.7;

// Default hard/soft iron factory distortion vector (uT) and matrix A
export const HARD_IRON_OFFSET: [number, number, number] = [18.4, -12.6, 9.8];
export const SOFT_IRON_MATRIX: [
  [number, number, number],
  [number, number, number],
  [number, number, number],
] = [
  [1.22, 0.08, -0.05],
  [0.08, 0.84, 0.06],
  [-0.05, 0.06, 1.07],
];

// Analytical inverse of SOFT_IRON_MATRIX for calibration display
export function invert3x3(
  m: [[number, number, number], [number, number, number], [number, number, number]],
): [[number, number, number], [number, number, number], [number, number, number]] {
  const [
    [a, b, c],
    [d, e, f],
    [g, h, i],
  ] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  const invDet = Math.abs(det) < 1e-8 ? 1 : 1 / det;
  return [
    [A * invDet, D * invDet, G * invDet],
    [B * invDet, E * invDet, H * invDet],
    [C * invDet, F * invDet, I * invDet],
  ];
}

export const SOFT_IRON_INV = invert3x3(SOFT_IRON_MATRIX);

export function mat3MulVec3(
  m: [[number, number, number], [number, number, number], [number, number, number]],
  v: [number, number, number],
): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

export function generateCalibrationPointCloud(count = 220): {
  raw: [number, number, number][];
  calibrated: [number, number, number][];
  rawRmsUt: number;
  calRmsUt: number;
} {
  const raw: [number, number, number][] = [];
  const calibrated: [number, number, number][] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  let rawSqSum = 0;
  let calSqSum = 0;

  for (let idx = 0; idx < count; idx++) {
    const y = 1 - (idx / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * idx;

    const ux = Math.cos(theta) * radiusAtY;
    const uy = y;
    const uz = Math.sin(theta) * radiusAtY;

    // Deterministic pseudo-noise simulating magnetometer thermal noise
    const n1 = Math.sin(idx * 12.9898) * 0.85;
    const n2 = Math.cos(idx * 78.233) * 0.85;
    const n3 = Math.sin(idx * 45.164) * 0.85;

    const trueVec: [number, number, number] = [
      ux * EARTH_FIELD_UT + n1,
      uy * EARTH_FIELD_UT + n2,
      uz * EARTH_FIELD_UT + n3,
    ];

    const distorted = mat3MulVec3(SOFT_IRON_MATRIX, trueVec);
    const rx = distorted[0] + HARD_IRON_OFFSET[0];
    const ry = distorted[1] + HARD_IRON_OFFSET[1];
    const rz = distorted[2] + HARD_IRON_OFFSET[2];
    raw.push([rx, ry, rz]);

    const rawMag = Math.hypot(rx, ry, rz);
    rawSqSum += (rawMag - EARTH_FIELD_UT) ** 2;

    // Apply ellipsoid inverse fit: A^-1 * (r - b)
    const centered: [number, number, number] = [
      rx - HARD_IRON_OFFSET[0],
      ry - HARD_IRON_OFFSET[1],
      rz - HARD_IRON_OFFSET[2],
    ];
    const cal = mat3MulVec3(SOFT_IRON_INV, centered);
    calibrated.push(cal);

    const calMag = Math.hypot(cal[0], cal[1], cal[2]);
    calSqSum += (calMag - EARTH_FIELD_UT) ** 2;
  }

  return {
    raw,
    calibrated,
    rawRmsUt: Math.sqrt(rawSqSum / count),
    calRmsUt: Math.sqrt(calSqSum / count),
  };
}

export function selectOptimalWavelength(
  gbRate: number,
  imuDyn: number,
  preferred: WavelengthMode,
  auto: boolean,
): WavelengthMode {
  if (!auto) return preferred;
  if (imuDyn > 0.42 || gbRate > 0.35) return 'green'; // Green 525nm resists motion/interference
  if (imuDyn < 0.14 && gbRate < 0.12) return 'ir'; // IR 940nm low-current overnight baseline
  return 'red'; // Red 660nm intermediate perfusion / SpO2 balance
}

export function computeSignalQuality(
  operating: OperatingParams,
  imuDyn: number,
  gbRate: number,
  wavelength: WavelengthMode,
): { sqi: number; snrDb: number; coverage: number } {
  // Optical LED SNR contribution increases with diminishing returns
  const ledGain = 1 - Math.exp(-operating.ledCurrentMa / 7.5);
  const ppgSampleGain = Math.min(1, 0.52 + 0.48 * Math.sqrt(operating.ppgFreqHz / 50));
  const magRefGain = Math.min(1, 0.6 + 0.4 * Math.sqrt(operating.magFreqHz / 25));

  // Wavelength resistance to motion/interference artifacts
  const motionResilience =
    wavelength === 'green' ? 0.38 : wavelength === 'red' ? 0.72 : 0.92;
  const magPenalty = gbRate * (wavelength === 'green' ? 0.22 : 0.36);

  const rawSnrDb =
    6 +
    22 * ledGain * ppgSampleGain +
    4 * magRefGain -
    14 * imuDyn * motionResilience -
    11 * magPenalty;
  const snrDb = Math.max(2, Math.min(34, rawSnrDb));

  // SQI sigmoid mapping 0..100
  const sqiNormalized = 1 / (1 + Math.exp(-(snrDb - 13.5) / 3.6));
  const sqi = Math.max(5, Math.min(99.2, sqiNormalized * 100));

  // Effective coverage improves with mag & PPG sampling rate and lower artifact drop
  const freqFactor =
    0.58 + 0.24 * Math.min(1, operating.ppgFreqHz / 40) + 0.18 * Math.min(1, operating.magFreqHz / 20);
  const artifactDrop = Math.max(0, imuDyn * 0.18 + gbRate * 0.22 - (wavelength === 'green' ? 0.08 : 0));
  const coverage = Math.max(0.25, Math.min(0.99, freqFactor - artifactDrop));

  return { sqi, snrDb, coverage };
}

export function classifyCoupling(
  dbDt: number,
  imuOmega: number,
  imuDyn: number,
): CouplingClass {
  if (dbDt > 24 && imuOmega < 0.65) {
    return '外部靜態磁干擾源靠近';
  }
  if (imuDyn > 0.55 || imuOmega > 2.2) {
    return '高動態動作偽影';
  }
  if (imuOmega >= 0.65 && dbDt >= 6) {
    return '姿態旋轉（地磁變換）';
  }
  return '環境穩定';
}

export function evaluateInstantTelemetry(
  t: number,
  scenario: DisturbanceScenario,
  operating: OperatingParams,
  hardware: HardwareEconomicsParams,
  calibrated: boolean,
): InstantTelemetry {
  // Base Earth magnetic vector in world coordinates (approx 50 uT)
  const earthBx = 24.0;
  const earthBy = 38.0;
  const earthBz = -21.8;

  // Ring orientation Euler angles (pitch, yaw, roll)
  let pitch = 0;
  let yaw = 0;
  let roll = 0;
  let imuOmega = 0.06;
  let imuAxis: [number, number, number] = [0, 1, 0];
  let imuDyn = 0.06;

  // External magnetic disturbance vector (in world frame)
  let extBx = 0;
  let extBy = 0;
  let extBz = 0;
  let extDbDt = 0;

  if (scenario === 'nominal') {
    pitch = Math.sin(t * 0.4) * 0.04;
    yaw = Math.cos(t * 0.3) * 0.05;
    roll = Math.sin(t * 0.25) * 0.03;
    imuOmega = 0.08 + 0.03 * Math.abs(Math.sin(t * 0.8));
    imuDyn = 0.07 + 0.02 * Math.sin(t * 0.5);
    extBx = Math.sin(t * 0.9) * 0.8;
    extBy = Math.cos(t * 0.7) * 0.6;
    extDbDt = 1.4 + 0.6 * Math.abs(Math.cos(t * 0.9));
  } else if (scenario === 'rotation') {
    // Smooth wrist rotation inside Earth field: omega and dB/dt change together
    yaw = t * 1.15;
    pitch = Math.sin(t * 0.9) * 0.55;
    roll = Math.cos(t * 0.6) * 0.32;
    imuOmega = 1.45 + 0.35 * Math.sin(t * 1.3);
    imuAxis = [0.22, 0.92, 0.32];
    imuDyn = 0.32 + 0.08 * Math.sin(t * 1.1);
    extDbDt = 16.5 + 4.5 * Math.abs(Math.cos(t * 0.9));
  } else if (scenario === 'external_mag') {
    // Stationary wrist near laptop/MagSafe charger: high dB/dt with near-zero omega
    pitch = Math.sin(t * 0.3) * 0.03;
    yaw = Math.cos(t * 0.2) * 0.03;
    roll = 0.02;
    imuOmega = 0.09 + 0.03 * Math.sin(t * 1.2);
    imuAxis = [0, 0, 1];
    imuDyn = 0.11;
    const wave = 0.5 + 0.5 * Math.sin(t * 1.45);
    const burst = Math.pow(wave, 1.8);
    extBx = 48 * burst + 14;
    extBy = -36 * burst;
    extBz = 31 * burst + 8;
    extDbDt = 38 + 46 * Math.abs(Math.cos(t * 1.45));
  } else {
    // High dynamic motion artifact (running / clapping)
    pitch = Math.sin(t * 3.8) * 0.68;
    yaw = Math.cos(t * 2.4) * 0.52;
    roll = Math.sin(t * 4.2) * 0.44;
    imuOmega = 3.15 + 0.85 * Math.abs(Math.sin(t * 3.8));
    imuAxis = [0.68, 0.42, 0.60];
    imuDyn = 0.78 + 0.14 * Math.sin(t * 3.4);
    extBx = Math.sin(t * 4.6) * 8;
    extBy = Math.cos(t * 3.9) * 6;
    extDbDt = 29 + 12 * Math.abs(Math.sin(t * 4.1));
  }

  // Rotate Earth vector into ring local frame
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  let bx = earthBx * cy + earthBz * sy + extBx;
  let by = earthBy * cp - earthBz * sp + extBy;
  let bz = -earthBx * sy + earthBy * sp + earthBz * cp + extBz;

  // Apply uncalibrated hard/soft iron distortion if viewing raw mode
  if (!calibrated) {
    const distorted = mat3MulVec3(SOFT_IRON_MATRIX, [bx, by, bz]);
    bx = distorted[0] + HARD_IRON_OFFSET[0];
    by = distorted[1] + HARD_IRON_OFFSET[1];
    bz = distorted[2] + HARD_IRON_OFFSET[2];
  } else {
    // Residual uncalibrated hardware drift from Economics parameter
    const residualScale = hardware.hardIronResidualUt / 25;
    bx += residualScale * 14.5;
    by -= residualScale * 10.2;
    bz += residualScale * 7.8;
    if (hardware.softIronMismatch > 0.001) {
      bx *= 1 + hardware.softIronMismatch * 0.6;
      by *= 1 - hardware.softIronMismatch * 0.4;
    }
  }

  const bMag = Math.hypot(bx, by, bz);

  // Magnetic interference rate G_B(t) rises with |B - B_earth| and uncalibrated residual
  const magDeviation = Math.abs(bMag - EARTH_FIELD_UT) / EARTH_FIELD_UT;
  const gbRate = Math.max(
    0,
    Math.min(
      1,
      magDeviation * 0.85 +
        (scenario === 'external_mag' ? 0.35 : 0) +
        (calibrated ? hardware.hardIronResidualUt * 0.009 : 0.28),
    ),
  );

  const dbDt = extDbDt + (calibrated ? 0 : 9.2);
  const couplingClass = classifyCoupling(dbDt, imuOmega, imuDyn);
  const activeWavelength = selectOptimalWavelength(
    gbRate,
    imuDyn,
    operating.wavelength,
    operating.autoWavelength,
  );
  const { sqi, snrDb, coverage } = computeSignalQuality(
    operating,
    imuDyn,
    gbRate,
    activeWavelength,
  );

  return {
    t,
    bx,
    by,
    bz,
    bMag,
    earthBx,
    earthBy,
    earthBz,
    dbDt,
    imuOmega,
    imuAxis,
    imuDyn,
    gbRate,
    couplingClass,
    activeWavelength,
    sqi,
    coverage,
    snrDb,
    ringEuler: [pitch, yaw, roll],
  };
}

export function computePowerBreakdown(
  operating: OperatingParams,
  hardware: HardwareEconomicsParams,
  activeWavelength: WavelengthMode,
  imuDyn: number,
  gbRate: number,
): { power: PowerBreakdown; falseTriggerPenaltyMw: number } {
  // LED power depends on forward voltage & duty cycle (~4.5%..12% duty proportional to f_PPG)
  const vf =
    activeWavelength === 'green' ? 3.1 : activeWavelength === 'red' ? 2.0 : 1.45;
  const dutyCycle = Math.min(0.18, 0.015 + operating.ppgFreqHz * 0.00145);
  const ledMw = operating.ledCurrentMa * vf * dutyCycle;

  // PPG AFE (Analog Front End) scales with sampling frequency
  const ppgAfeMw = 0.28 + operating.ppgFreqHz * 0.0068;

  // 3-axis Magnetometer (e.g., low-power AMR/TMR sensor ~12 uA @ 1.8V base + freq scaling)
  const magMw = 0.04 + operating.magFreqHz * 0.0092;

  // 6-axis IMU scales with dynamic motion wake-ups
  const imuMw = 0.34 + imuDyn * 0.26;

  // BLE radio scales with packet reporting frequency and re-transmits on interference
  const bleMw = 0.42 + (operating.ppgFreqHz + operating.magFreqHz) * 0.0052 + gbRate * 0.14;

  // MCU compute (Centripetal spline interpolation + sensor fusion)
  const mcuMw = 0.45 + operating.magFreqHz * 0.006 + operating.ppgFreqHz * 0.004;

  // False high-power wake-up penalty caused by uncalibrated hard/soft iron baseline drift
  const falseTriggerPenaltyMw =
    hardware.hardIronResidualUt * 0.038 + hardware.softIronMismatch * 1.4;

  const totalLoadMw =
    ledMw + ppgAfeMw + magMw + imuMw + bleMw + mcuMw + falseTriggerPenaltyMw;

  // Actual power drawn from Li-Po battery after PMIC conversion efficiency eta
  const totalBatteryDrawMw = totalLoadMw / hardware.pmicEfficiency;
  const pmicLossMw = totalBatteryDrawMw - totalLoadMw;

  return {
    power: {
      ledMw,
      ppgAfeMw,
      magMw,
      imuMw,
      bleMw,
      mcuMw,
      pmicLossMw,
      totalLoadMw,
      totalBatteryDrawMw,
    },
    falseTriggerPenaltyMw,
  };
}

export function computeEconomics(
  operating: OperatingParams,
  hardware: HardwareEconomicsParams,
  optimization: OptimizationParams,
  activeWavelength: WavelengthMode,
  sqi: number,
  coverage: number,
  imuDyn: number,
  gbRate: number,
): EconomicsMetrics {
  const { power, falseTriggerPenaltyMw } = computePowerBreakdown(
    operating,
    hardware,
    activeWavelength,
    imuDyn,
    gbRate,
  );

  // T_battery = (3.7 * C_battery * eta * DoD) / P_total_load
  // Equivalent to (3.7 * C_battery * DoD) / P_battery_draw
  const usableEnergyMwh =
    NOMINAL_VOLTAGE_V *
    hardware.batteryCapacityMah *
    hardware.pmicEfficiency *
    hardware.dod;
  const batteryHours = usableEnergyMwh / Math.max(0.1, power.totalLoadMw);
  const batteryDays = batteryHours / 24;

  // Daily energy consumption in Wh (including charging adapter loss ~15%)
  const dailyEnergyWh = (power.totalBatteryDrawMw * 24) / 1000 / 0.85;
  const dailyElectricityTwd = (dailyEnergyWh / 1000) * hardware.electricityRateTwd;
  const dailyAmortizedBomTwd = hardware.bomCostTwd / Math.max(1, hardware.lifeDays);

  // Hourly operating cost combining electricity + battery cycle degradation + BOM share
  const cycleWearPerHourTwd =
    (hardware.bomCostTwd * 0.08) / (500 * Math.max(12, batteryHours));
  const hourlyCostTwd =
    (dailyElectricityTwd + dailyAmortizedBomTwd) / 24 + cycleWearPerHourTwd;

  // Utility U(SQI, Coverage) - concave diminishing returns on SQI + coverage threshold penalty
  const sqiNorm = sqi / 100;
  const covPenalty =
    coverage < optimization.minCoverage
      ? 2.2 * (optimization.minCoverage - coverage)
      : 0;
  const utility =
    10 * (0.68 * Math.pow(sqiNorm, 0.82) + 0.32 * coverage) - covPenalty;

  const objectiveValue = utility - optimization.lambda * hourlyCostTwd * 10;

  const effectiveSqiHoursPerDay = 24 * sqiNorm * coverage;
  const costPerSqiHourTwd =
    (dailyElectricityTwd + dailyAmortizedBomTwd) /
    Math.max(0.5, effectiveSqiHoursPerDay);

  return {
    power,
    batteryHours,
    batteryDays,
    dailyEnergyWh,
    dailyElectricityTwd,
    dailyAmortizedBomTwd,
    hourlyCostTwd,
    effectiveSqiHoursPerDay,
    costPerSqiHourTwd,
    utility,
    objectiveValue,
    falseTriggerPenaltyMw,
  };
}

// Optimize {I_LED, f_PPG, f_MAG} over discrete feasible hardware grid
export function solveOptimalPolicy(
  hardware: HardwareEconomicsParams,
  optimization: OptimizationParams,
  imuDyn: number,
  gbRate: number,
): {
  operating: OperatingParams;
  metrics: EconomicsMetrics;
  sqi: number;
  coverage: number;
  activeWavelength: WavelengthMode;
} {
  const ledGrid = [3, 5, 8, 12, 16, 22, 28];
  const ppgGrid = [10, 15, 25, 40, 60, 80, 100];
  const magGrid = [5, 10, 15, 25, 35, 50];

  let bestScore = -Infinity;
  let bestResult: {
    operating: OperatingParams;
    metrics: EconomicsMetrics;
    sqi: number;
    coverage: number;
    activeWavelength: WavelengthMode;
  } | null = null;

  const activeWavelength = selectOptimalWavelength(gbRate, imuDyn, 'green', true);

  for (const ledCurrentMa of ledGrid) {
    for (const ppgFreqHz of ppgGrid) {
      for (const magFreqHz of magGrid) {
        const candidate: OperatingParams = {
          ledCurrentMa,
          ppgFreqHz,
          magFreqHz,
          wavelength: activeWavelength,
          autoWavelength: true,
        };
        const { sqi, coverage } = computeSignalQuality(
          candidate,
          imuDyn,
          gbRate,
          activeWavelength,
        );
        const metrics = computeEconomics(
          candidate,
          hardware,
          optimization,
          activeWavelength,
          sqi,
          coverage,
          imuDyn,
          gbRate,
        );
        if (metrics.objectiveValue > bestScore) {
          bestScore = metrics.objectiveValue;
          bestResult = {
            operating: candidate,
            metrics,
            sqi,
            coverage,
            activeWavelength,
          };
        }
      }
    }
  }

  return bestResult!;
}

export const CIRCADIAN_PHASES: CircadianPhase[] = [
  {
    id: 'sleep',
    label: '夜間深睡',
    startHour: 0,
    endHour: 7,
    imuDyn: 0.05,
    interference: 0.06,
    description: '低活動、磁場平穩，降低 I_LED 與 f_MAG 並切換 940 nm',
  },
  {
    id: 'commute',
    label: '晨間通勤',
    startHour: 7,
    endHour: 9,
    imuDyn: 0.44,
    interference: 0.36,
    description: '地鐵車廂電磁波動與步行動作，適度提升綠光採樣',
  },
  {
    id: 'office',
    label: '辦公筆電干擾',
    startHour: 9,
    endHour: 17,
    imuDyn: 0.16,
    interference: 0.48,
    description: '手腕靠近筆電磁扣與充電器，G_B(t) 升高觸發抗干擾排程',
  },
  {
    id: 'workout',
    label: '戶外高活動',
    startHour: 17,
    endHour: 20,
    imuDyn: 0.82,
    interference: 0.18,
    description: '高動態動作偽影，切換 525 nm 綠光並提高 PPG 頻率',
  },
  {
    id: 'winddown',
    label: '晚間靜息',
    startHour: 20,
    endHour: 24,
    imuDyn: 0.14,
    interference: 0.15,
    description: '活動趨緩，平滑退回省電紅光 / 近紅外巡航',
  },
];

export function generate24HourSchedule(
  hardware: HardwareEconomicsParams,
  optimization: OptimizationParams,
  fixedOp: OperatingParams,
): HourlySchedulePoint[] {
  const points: HourlySchedulePoint[] = [];

  for (let h = 0; h < 24; h++) {
    const phase =
      CIRCADIAN_PHASES.find((p) => h >= p.startHour && h < p.endHour) ??
      CIRCADIAN_PHASES[0];
    // Add gentle intra-phase variation for realism
    const ripple = Math.sin(h * 1.15) * 0.04;
    const imuDyn = Math.max(0.03, Math.min(0.95, phase.imuDyn + ripple));
    const interference = Math.max(
      0.03,
      Math.min(0.92, phase.interference + Math.cos(h * 0.9) * 0.05),
    );

    const fixedWl = selectOptimalWavelength(
      interference,
      imuDyn,
      fixedOp.wavelength,
      false,
    );
    const fixedSig = computeSignalQuality(fixedOp, imuDyn, interference, fixedWl);
    const fixedEcon = computeEconomics(
      fixedOp,
      hardware,
      optimization,
      fixedWl,
      fixedSig.sqi,
      fixedSig.coverage,
      imuDyn,
      interference,
    );

    const opt = solveOptimalPolicy(hardware, optimization, imuDyn, interference);

    points.push({
      hour: h,
      phaseLabel: phase.label,
      imuDyn,
      interference,
      fixedLedMa: fixedOp.ledCurrentMa,
      fixedPpgHz: fixedOp.ppgFreqHz,
      fixedMagHz: fixedOp.magFreqHz,
      fixedSqi: fixedSig.sqi,
      fixedPowerMw: fixedEcon.power.totalBatteryDrawMw,
      fixedUtility: fixedEcon.utility,
      optLedMa: opt.operating.ledCurrentMa,
      optPpgHz: opt.operating.ppgFreqHz,
      optMagHz: opt.operating.magFreqHz,
      optWavelength: opt.activeWavelength,
      optSqi: opt.sqi,
      optCoverage: opt.coverage,
      optPowerMw: opt.metrics.power.totalBatteryDrawMw,
      optCostHourTwd: opt.metrics.hourlyCostTwd,
      optUtility: opt.metrics.utility,
      optObjective: opt.metrics.objectiveValue,
    });
  }

  return points;
}

export function generateParetoFrontier(
  hardware: HardwareEconomicsParams,
  optimization: OptimizationParams,
  imuDyn: number,
  gbRate: number,
): ParetoPoint[] {
  const lambdas = [0.2, 0.5, 1.0, 1.8, 2.8, 4.0, 5.5, 7.5, 10.0, 14.0, 18.0];
  return lambdas.map((lam) => {
    const opt = solveOptimalPolicy(
      hardware,
      { ...optimization, lambda: lam },
      imuDyn,
      gbRate,
    );
    return {
      lambda: lam,
      ledMa: opt.operating.ledCurrentMa,
      ppgHz: opt.operating.ppgFreqHz,
      magHz: opt.operating.magFreqHz,
      sqi: opt.sqi,
      coverage: opt.coverage,
      powerMw: opt.metrics.power.totalBatteryDrawMw,
      hourlyCostTwd: opt.metrics.hourlyCostTwd,
      utility: opt.metrics.utility,
      batteryHours: opt.metrics.batteryHours,
    };
  });
}

// ---------- Barry-Goldman Catmull-Rom Spline (Uniform alpha=0 vs Centripetal alpha=0.5) ----------

function knotDistance(p0: SplinePoint2D, p1: SplinePoint2D, alpha: number): number {
  const dx = p1.t - p0.t;
  const dy = (p1.y - p0.y) * 0.14; // normalized amplitude scale
  const d = Math.hypot(dx, dy);
  return Math.max(1e-4, Math.pow(d, alpha));
}

function evalCatmullRomSegment(
  p0: SplinePoint2D,
  p1: SplinePoint2D,
  p2: SplinePoint2D,
  p3: SplinePoint2D,
  alpha: number,
  substeps = 20,
): SplinePoint2D[] {
  const out: SplinePoint2D[] = [];
  if (alpha === 0) {
    // Classic Uniform Catmull-Rom (parameterized uniformly u in [0,1])
    for (let s = 0; s < substeps; s++) {
      const u = s / substeps;
      const u2 = u * u;
      const u3 = u2 * u;
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * u +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3);
      const t =
        0.5 *
        (2 * p1.t +
          (-p0.t + p2.t) * u +
          (2 * p0.t - 5 * p1.t + 4 * p2.t - p3.t) * u2 +
          (-p0.t + 3 * p1.t - 3 * p2.t + p3.t) * u3);
      out.push({ t, y });
    }
    return out;
  }

  // Centripetal Catmull-Rom (alpha = 0.5) via Barry-Goldman pyramidal algorithm
  const t0 = 0;
  const t1 = t0 + knotDistance(p0, p1, alpha);
  const t2 = t1 + knotDistance(p1, p2, alpha);
  const t3 = t2 + knotDistance(p2, p3, alpha);

  for (let s = 0; s < substeps; s++) {
    const u = t1 + (s / substeps) * (t2 - t1);
    const lerpPt = (
      a: SplinePoint2D,
      b: SplinePoint2D,
      ta: number,
      tb: number,
    ): SplinePoint2D => {
      const denom = Math.max(1e-6, tb - ta);
      const w1 = (tb - u) / denom;
      const w2 = (u - ta) / denom;
      return { t: w1 * a.t + w2 * b.t, y: w1 * a.y + w2 * b.y };
    };

    const A1 = lerpPt(p0, p1, t0, t1);
    const A2 = lerpPt(p1, p2, t1, t2);
    const A3 = lerpPt(p2, p3, t2, t3);
    const B1 = lerpPt(A1, A2, t0, t2);
    const B2 = lerpPt(A2, A3, t1, t3);
    const C = lerpPt(B1, B2, t1, t2);
    out.push(C);
  }
  return out;
}

function groundTruthMagnetic(t: number): number {
  // Sharp magnetic transient (e.g., laptop magnet passing by wrist) over Earth baseline
  const baseline = 50.0 + 1.8 * Math.sin(t * 0.9);
  const pulse1 = 36.0 * Math.exp(-Math.pow((t - 3.6) / 0.55, 2));
  const pulse2 = -14.0 * Math.exp(-Math.pow((t - 6.8) / 0.45, 2));
  const step = 18.0 / (1 + Math.exp(-(t - 8.2) * 3.5));
  return baseline + pulse1 + pulse2 + step;
}

export function buildSplineComparison(
  dropRate: number, // 0..0.5
  jitterStrength: number, // 0..1
  seed: number,
): SplineComparisonResult {
  const duration = 12;
  const truthCurve: SplinePoint2D[] = [];
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * duration;
    truthCurve.push({ t, y: groundTruthMagnetic(t) });
  }

  // Generate non-uniform initial control points
  const baseCount = 22;
  const allPts: SplinePoint2D[] = [];
  const droppedIndices: number[] = [];

  for (let i = 0; i < baseCount; i++) {
    const u = i / (baseCount - 1);
    const hash = Math.sin(i * 19.31 + seed * 7.13) * 0.5 + 0.5;
    let t = u * duration;
    if (i > 0 && i < baseCount - 1) {
      const jitter = (hash - 0.5) * jitterStrength * 0.42;
      t = Math.max(0.15, Math.min(duration - 0.15, t + jitter));
    }
    allPts.push({ t, y: groundTruthMagnetic(t) });
  }
  allPts.sort((a, b) => a.t - b.t);

  // Drop BLE packets (never drop endpoints so curve spans full interval)
  const kept: SplinePoint2D[] = [];
  for (let i = 0; i < allPts.length; i++) {
    const isEdge = i === 0 || i === allPts.length - 1;
    // Slightly concentrate one drop right next to the transient peak at t=3.6 to clearly expose overshoot
    const nearPeakDrop =
      dropRate > 0.08 && Math.abs(allPts[i].t - 4.2) < 0.45 && seed % 2 === 0;
    const dropHash = Math.abs(Math.sin(i * 41.7 + seed * 13.37));
    if (!isEdge && (dropHash < dropRate || nearPeakDrop)) {
      droppedIndices.push(i);
    } else {
      kept.push(allPts[i]);
    }
  }

  const buildCurve = (pts: SplinePoint2D[], alpha: number): SplinePoint2D[] => {
    if (pts.length < 2) return pts;
    const padded: SplinePoint2D[] = [
      { t: pts[0].t - (pts[1].t - pts[0].t), y: pts[0].y },
      ...pts,
      {
        t: pts[pts.length - 1].t + (pts[pts.length - 1].t - pts[pts.length - 2].t),
        y: pts[pts.length - 1].y,
      },
    ];
    const result: SplinePoint2D[] = [];
    for (let i = 1; i < padded.length - 2; i++) {
      result.push(
        ...evalCatmullRomSegment(
          padded[i - 1],
          padded[i],
          padded[i + 1],
          padded[i + 2],
          alpha,
          18,
        ),
      );
    }
    result.push(pts[pts.length - 1]);
    return result;
  };

  const uniformCurve = buildCurve(kept, 0);
  const centripetalCurve = buildCurve(kept, 0.5);

  const measureErrors = (curve: SplinePoint2D[]) => {
    let maxOvershoot = 0;
    let sqSum = 0;
    let cusps = 0;
    for (let i = 0; i < curve.length; i++) {
      const truthY = groundTruthMagnetic(curve[i].t);
      const err = Math.abs(curve[i].y - truthY);
      if (err > maxOvershoot) maxOvershoot = err;
      sqSum += err * err;
      if (i > 0 && curve[i].t < curve[i - 1].t) {
        cusps += 1; // Non-monotonic parameter fold / self-intersection
      }
    }
    return {
      maxOvershoot,
      rmse: Math.sqrt(sqSum / Math.max(1, curve.length)),
      cusps,
    };
  };

  const uErr = measureErrors(uniformCurve);
  const cErr = measureErrors(centripetalCurve);

  // Return all original samples with index markers for dropped packets
  return {
    samples: allPts,
    droppedIndices,
    uniformCurve,
    centripetalCurve,
    truthCurve,
    uniformMaxOvershoot: uErr.maxOvershoot,
    centripetalMaxOvershoot: cErr.maxOvershoot,
    uniformRmse: uErr.rmse,
    centripetalRmse: cErr.rmse,
    uniformCusps: uErr.cusps,
    centripetalCusps: cErr.cusps,
  };
}

export const WAVELENGTH_META: Record<
  WavelengthMode,
  { label: string; nm: string; hex: string; note: string }
> = {
  green: {
    label: '綠光 PPG',
    nm: '525 nm',
    hex: '#10B981',
    note: '抗動作偽影與磁干擾最強',
  },
  red: {
    label: '紅光 PPG',
    nm: '660 nm',
    hex: '#F43F5E',
    note: '平衡功耗與灌流深度',
  },
  ir: {
    label: '近紅外 IR',
    nm: '940 nm',
    hex: '#F59E0B',
    note: '夜間靜止超低電流巡航',
  },
};
