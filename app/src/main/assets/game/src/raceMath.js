/**
 * Pure, dependency-free race math shared by gameplay and Node unit tests.
 */

export const STORM_PHASES = [
  { label: "PREPARE", duration: 75, targetRadius: 2150, dps: 0 },
  { label: "STORM 1", duration: 68, targetRadius: 1450, dps: 4.0 },
  { label: "STORM 2", duration: 62, targetRadius: 850, dps: 7.5 },
  { label: "STORM 3", duration: 56, targetRadius: 360, dps: 12.0 },
  { label: "FINAL RING", duration: 50, targetRadius: 80, dps: 17.5 },
];

export function computeTuningModifiers(preset = "balanced") {
  if (preset === "baja_soft") {
    return { maxSpeedDelta: -1.5, accelMult: 0.98, offroadBonus: 0.1, rollMult: 1.18 };
  }
  if (preset === "highway_stiff") {
    return { maxSpeedDelta: 2.2, accelMult: 1.07, offroadBonus: -0.07, rollMult: 0.78 };
  }
  return { maxSpeedDelta: 0, accelMult: 1.0, offroadBonus: 0, rollMult: 1.0 };
}

export function computeCheckpointProgress(x, z, checkpoints) {
  if (!Array.isArray(checkpoints) || checkpoints.length === 0) {
    return { crossedCount: 0, nextIndex: -1 };
  }
  let crossedCount = 0;
  let nextIndex = -1;
  for (let i = 0; i < checkpoints.length; i++) {
    const cp = checkpoints[i];
    if (cp.crossed) {
      crossedCount++;
      continue;
    }
    const radius = cp.radius || 22;
    if (Math.hypot(x - cp.x, z - cp.z) <= radius) {
      crossedCount++;
      if (nextIndex === -1) nextIndex = i;
    } else if (nextIndex === -1) {
      nextIndex = i;
    }
  }
  return { crossedCount, nextIndex };
}

export function computeStormRadiusAt(elapsedSeconds) {
  let remaining = Math.max(0, Number(elapsedSeconds) || 0);
  let radius = STORM_PHASES[0].targetRadius;
  for (let i = 0; i < STORM_PHASES.length; i++) {
    const phase = STORM_PHASES[i];
    if (remaining <= phase.duration) {
      const t = phase.duration > 0 ? remaining / phase.duration : 1;
      const lerped = i === 0 ? radius : radius + (phase.targetRadius - radius) * t;
      return { phaseIndex: i, label: phase.label, radius: lerped, dps: phase.dps };
    }
    remaining -= phase.duration;
    radius = phase.targetRadius;
  }
  const last = STORM_PHASES[STORM_PHASES.length - 1];
  return { phaseIndex: STORM_PHASES.length - 1, label: last.label, radius: last.targetRadius, dps: last.dps };
}

export function computeScaledGridConfig(humanCount = 1, targetTotalDrivers = 25) {
  const safeTarget = Math.max(5, Math.min(25, Math.round(Number(targetTotalDrivers) || 25)));
  const safeHumans = Math.max(1, Math.min(safeTarget, Math.round(Number(humanCount) || 1)));
  const botCount = Math.max(4, safeTarget - safeHumans);
  return {
    totalDrivers: safeHumans + botCount,
    humanCount: safeHumans,
    botCount,
  };
}

