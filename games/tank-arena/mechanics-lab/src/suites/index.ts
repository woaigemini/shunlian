import type { SuiteResult } from '../checks';
import { runIntegrationSuite } from './integration';
import { runReverseShiftSuite } from './reverseShift';
import { runSecondaryWeaponSuite } from './secondaryWeapon';
import { runStarSystemSuite } from './starSystem';
import { runTurretChargeSuite } from './turretCharge';

/** 运行全部机制检查套件（顺序固定，报告可 diff） */
export function runAllSuites(): SuiteResult[] {
  return [
    runStarSystemSuite(),
    runTurretChargeSuite(),
    runSecondaryWeaponSuite(),
    runReverseShiftSuite(),
    runIntegrationSuite(),
  ];
}