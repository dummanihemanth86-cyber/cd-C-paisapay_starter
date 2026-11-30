import { describe, expect, it } from 'vitest';
import {
  classifyStagingFinancialFlags,
  STAGING_FINANCIAL_FLAG_NAMES,
  stagingFinancialFlagViolations,
} from '../config/stagingFinancialFlags.js';

describe('staging financial gate policy', () => {
  const allFalse = Object.fromEntries(STAGING_FINANCIAL_FLAG_NAMES.map((name) => [name, 'false']));

  it('accepts staging only when every financial flag is explicitly false', () => {
    expect(STAGING_FINANCIAL_FLAG_NAMES).toHaveLength(17);
    expect(stagingFinancialFlagViolations(allFalse)).toEqual([]);
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s blocks bootstrap/runtime staging when missing', (flag) => {
    const values = { ...allFalse };
    delete (values as Record<string, string | undefined>)[flag];
    expect(stagingFinancialFlagViolations(values)).toEqual([flag]);
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s blocks staging when true', (flag) => {
    expect(stagingFinancialFlagViolations({ ...allFalse, [flag]: 'true' })).toEqual([flag]);
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s blocks staging when unknown', (flag) => {
    expect(stagingFinancialFlagViolations({ ...allFalse, [flag]: 'enabled' })).toEqual([flag]);
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s is EXACT_FALSE only for the exact lowercase false string', (flag) => {
    expect(classifyStagingFinancialFlags({ ...allFalse })[flag]).toBe('EXACT_FALSE');
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s is NOT_VERIFIED when missing', (flag) => {
    const values = { ...allFalse } as Record<string, string | undefined>;
    delete values[flag];
    expect(classifyStagingFinancialFlags(values)[flag]).toBe('NOT_VERIFIED');
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s is NOT_FALSE when true', (flag) => {
    expect(classifyStagingFinancialFlags({ ...allFalse, [flag]: 'true' })[flag]).toBe('NOT_FALSE');
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s is NOT_FALSE when empty', (flag) => {
    expect(classifyStagingFinancialFlags({ ...allFalse, [flag]: '' })[flag]).toBe('NOT_FALSE');
  });

  it.each(STAGING_FINANCIAL_FLAG_NAMES)('%s is NOT_FALSE when mixed case', (flag) => {
    expect(classifyStagingFinancialFlags({ ...allFalse, [flag]: 'False' })[flag]).toBe('NOT_FALSE');
  });

  it('returns only the 17 names and status labels, never raw values', () => {
    const rawSentinel = 'synthetic-private-environment-value';
    const result = classifyStagingFinancialFlags({ ...allFalse, FINANCIAL_OPERATIONS_ENABLED: rawSentinel });

    expect(Object.keys(result)).toEqual(STAGING_FINANCIAL_FLAG_NAMES);
    expect(result.FINANCIAL_OPERATIONS_ENABLED).toBe('NOT_FALSE');
    expect(JSON.stringify(result)).not.toContain(rawSentinel);
  });
});
