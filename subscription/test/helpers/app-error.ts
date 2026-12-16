import { AppError } from '../../lib/errors';

/** Runs `run` and returns the code of the AppError it throws, or undefined if it returns; other errors propagate. */
export function thrownCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return undefined;
}
