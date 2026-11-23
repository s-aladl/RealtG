/**
 * Reads JSON files from the statistics server (statistics-server/), over the network like any other
 * web resource. It may be the local `serve.py` or plain files on a web server or CDN; the format is
 * the same. A 404 can mean "not published" (an area without statistics), so callers choose whether
 * it is an error.
 */

export class StatisticsDataError extends Error {}

export type JsonReader = <T>(path: string, signal?: AbortSignal, missingIsNull?: boolean) => Promise<T | null>;

/** `agency` names the publisher in error messages, e.g. "Statistics Canada". */
export function createJsonReader(baseUrl: string, agency: string, fetchImpl: typeof fetch = (...args) => fetch(...args)): JsonReader {
  const base = baseUrl.replace(/\/+$/, '');
  return async <T>(path: string, signal?: AbortSignal, missingIsNull = false): Promise<T | null> => {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/${path}`, { signal, headers: { Accept: 'application/json' } });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new StatisticsDataError(`${agency} data could not be reached. Check that the statistics server is running at ${base}.`);
    }
    if (response.status === 404 && missingIsNull) return null;
    if (!response.ok) throw new StatisticsDataError(`${agency} data could not be loaded (HTTP ${response.status}).`);
    try {
      return (await response.json()) as T;
    } catch {
      throw new StatisticsDataError(`${agency} data is not valid JSON.`);
    }
  };
}
