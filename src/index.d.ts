export interface Diagnostic {
  code: string;
  file?: string;
  message: string;
  target?: string;
}

export interface CheckResult {
  name: string | null;
  version: string | null;
  entry: string | null;
  files: number;
  errors: Diagnostic[];
  warnings: Diagnostic[];
}

/** Inspect the npm pack file list without running package lifecycle scripts. */
export function checkPackage(packageDir?: string): CheckResult;
