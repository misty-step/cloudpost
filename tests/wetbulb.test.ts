import { describe, expect, test } from "bun:test";
import {
  celsiusToFahrenheit,
  classifyThermalRegime,
  computeWetBulbC,
} from "../src/shared/wetbulb.ts";

describe("Stull (2011) wet-bulb calculation", () => {
  test("matches Stull (2011) benchmark values and psychrometric error envelope", () => {
    // Stull (2011) canonical example: 20°C, 50% RH -> 13.7°C
    expect(computeWetBulbC(20, 50)).toBe(13.7);

    // 30°C, 80% RH -> 27.1°C
    expect(computeWetBulbC(30, 80)).toBe(27.1);

    // 5°C, 40% RH -> 0.1°C (within Stull 2011 [-1.0, +0.65]°C psychrometric envelope vs ~0.7°C)
    const wb3 = computeWetBulbC(5, 40);
    expect(wb3).toBe(0.1);
    expect(Math.abs((wb3 as number) - 0.7)).toBeLessThan(1.0);
  });

  test("handles saturated and invalid inputs safely", () => {
    const saturated = computeWetBulbC(22, 100);
    expect(saturated).not.toBeNull();
    expect(Math.abs((saturated as number) - 22)).toBeLessThan(0.5);

    expect(computeWetBulbC(null, 50)).toBeNull();
    expect(computeWetBulbC(20, null)).toBeNull();
    expect(computeWetBulbC(Number.NaN, 50)).toBeNull();
    expect(computeWetBulbC(20, -1)).toBeNull();
    expect(computeWetBulbC(20, 120)).toBeNull();
  });

  test("clamps Stull (2011) 100% RH and low-temp overshoots so wet-bulb never exceeds dry-bulb", () => {
    // Regression: Stull (2011) previously yielded 35.1°C at 35.0°C / 100% RH
    expect(computeWetBulbC(35.0, 100)).toBe(35.0);
    expect(computeWetBulbC(40.0, 100)).toBe(40.0);
    expect(computeWetBulbC(50.0, 100)).toBe(50.0);
    expect(computeWetBulbC(35.0, 105)).toBe(35.0);
    expect(computeWetBulbC(35.06, 100)).toBeLessThanOrEqual(35.06);
    expect(computeWetBulbC(-20, 0)).toBe(-20);
    expect(Object.is(computeWetBulbC(0, 100), -0)).toBe(false);

    // Physical invariant Tw <= T across 0–100% RH (plus 105% sensor ceiling) and thermal regimes
    for (let tempC = -20; tempC <= 55; tempC += 1) {
      for (let rh = 0; rh <= 105; rh++) {
        const wb = computeWetBulbC(tempC, rh);
        expect(wb).not.toBeNull();
        expect(wb as number).toBeLessThanOrEqual(tempC);
      }
    }
  });

  test("maps computed wet-bulb temperatures cleanly across thermal regimes", () => {
    // Sub-zero & cool free-economizer regime (< 13°C)
    expect(classifyThermalRegime(computeWetBulbC(-10, 40))).toBe("free_economizer");
    expect(classifyThermalRegime(computeWetBulbC(12, 100))).toBe("free_economizer");
    // Mild & hot-arid adiabatic-assist regime (13–20°C)
    expect(classifyThermalRegime(computeWetBulbC(20, 50))).toBe("adiabatic_assist");
    expect(classifyThermalRegime(computeWetBulbC(35, 15))).toBe("adiabatic_assist");
    expect(classifyThermalRegime(computeWetBulbC(20, 100))).toBe("adiabatic_assist");
    // Heat-dome peak chiller/evap regime (> 20°C)
    expect(classifyThermalRegime(computeWetBulbC(35, 100))).toBe("peak_chiller_evap");
    expect(classifyThermalRegime(computeWetBulbC(30, 80))).toBe("peak_chiller_evap");
  });

  test("converts Celsius to Fahrenheit accurately", () => {
    expect(celsiusToFahrenheit(0)).toBe(32);
    expect(celsiusToFahrenheit(20)).toBe(68);
    expect(celsiusToFahrenheit(100)).toBe(212);
  });

  test("classifies thermal regimes across boundaries", () => {
    expect(classifyThermalRegime(null)).toBe("unavailable");
    expect(classifyThermalRegime(12.9)).toBe("free_economizer");
    expect(classifyThermalRegime(13)).toBe("adiabatic_assist");
    expect(classifyThermalRegime(20)).toBe("adiabatic_assist");
    expect(classifyThermalRegime(20.1)).toBe("peak_chiller_evap");
  });
});
