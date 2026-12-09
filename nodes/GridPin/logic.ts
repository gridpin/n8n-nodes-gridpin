// What the GridPin node does with items, without n8n: batching addresses, reading coordinates, shaping answers.
// The node asks a GridPin server that the user runs (`gridpin serve <country>.bin`); nothing else is contacted.

export interface Hit {
	lat: number;
	lon: number;
	street?: string;
	housenumber?: string;
	postcode?: string;
	commune?: string;
	region?: string;
	precision?: string;
	confidence?: number;
	weak?: boolean;
	match_level?: string;
	distance_m?: number;
	[key: string]: unknown;
}

/** The server's base address without a trailing slash; an empty or non-http value is refused. */
export function serverBase(raw: string): string {
	const base = String(raw ?? '')
		.trim()
		.replace(/\/+$/, '');
	if (!/^https?:\/\/[^\s/]+/i.test(base)) {
		throw new Error(`Server URL must start with http:// or https:// (got "${raw}")`);
	}
	return base;
}

/** Item indexes split into runs of at most `size`, in order. */
export function batches(count: number, size: number): number[][] {
	const step = Math.max(1, Math.floor(size) || 1);
	const out: number[][] = [];
	for (let start = 0; start < count; start += step) {
		const run: number[] = [];
		for (let i = start; i < Math.min(count, start + step); i++) run.push(i);
		out.push(run);
	}
	return out;
}

/** An address value as the server reads it: null, undefined and objects become "", numbers become text. */
export function addressText(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	return '';
}

/** A coordinate as a number, or null: "", null, true and NaN are not coordinates, though isFinite() says so. */
export function coordinate(value: unknown, limit: number): number | null {
	let n: number;
	if (typeof value === 'number') n = value;
	else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
	else return null;
	return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

/** The first hit of a server answer list, or null when the server found nothing. */
export function firstHit(list: unknown): Hit | null {
	if (!Array.isArray(list) || list.length === 0) return null;
	const hit = list[0] as Hit;
	return hit && typeof hit.lat === 'number' && typeof hit.lon === 'number' ? hit : null;
}

/** The value the node writes into an item: the hit without the server's internal ranking fields. */
export function shaped(hit: Hit | null): Record<string, unknown> | null {
	if (!hit) return null;
	const rest: Record<string, unknown> = { ...hit };
	delete rest.score;
	delete rest.flags;
	return rest;
}

/** The answer list of a POST /v1/geocode body, checked against the number of questions asked. */
export function batchResults(body: unknown, asked: number): unknown[] {
	const results = (body as { results?: unknown })?.results;
	if (!Array.isArray(results) || results.length !== asked) {
		throw new Error(
			`The server answered ${Array.isArray(results) ? results.length : 'no'} results for ${asked} addresses`,
		);
	}
	return results;
}

/** A message for a request that failed. It never quotes the low-level error code (ECONNREFUSED and the like):
 *  n8n replaces such messages with a generic text and would drop the hint. The raw cause goes in `causeOf`. */
export function unreachable(base: string, error: unknown): string {
	const code = (error as { httpCode?: string })?.httpCode;
	if (code) return `GridPin server at ${base} answered ${code}`;
	return `GridPin server not reachable at ${base}. Start it with: gridpin serve <country>.bin --host 0.0.0.0`;
}

/** The raw cause of a failed request, for the error's description. */
export function causeOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
