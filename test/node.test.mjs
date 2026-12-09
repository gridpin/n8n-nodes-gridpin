// Observers of the GridPin n8n node: the pure helpers and the node's execute() against a fake n8n context and a
// fake server. Run after `npm run build` (npm test does both).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const logic = require('../dist/nodes/GridPin/logic.js');
const { GridPin } = require('../dist/nodes/GridPin/GridPin.node.js');

test('server base: trailing slashes go, a missing scheme is refused', () => {
	assert.equal(logic.serverBase('http://gridpin:8080///'), 'http://gridpin:8080');
	assert.throws(() => logic.serverBase('gridpin:8080'));
	assert.throws(() => logic.serverBase(''));
});

test('batches keep order and size', () => {
	assert.deepEqual(logic.batches(5, 2), [[0, 1], [2, 3], [4]]);
	assert.deepEqual(logic.batches(0, 100), []);
	assert.deepEqual(logic.batches(3, 0), [[0], [1], [2]]);
});

test('coordinates: null, "", true and NaN are not numbers; out of range is refused', () => {
	assert.equal(logic.coordinate('44.81', 90), 44.81);
	assert.equal(logic.coordinate(20.46, 180), 20.46);
	for (const bad of [null, undefined, '', '  ', true, 'abc', NaN, {}]) {
		assert.equal(logic.coordinate(bad, 90), null, String(bad));
	}
	assert.equal(logic.coordinate(91, 90), null);
});

test('a hit loses the ranking fields, an empty list is null', () => {
	const hit = { lat: 1, lon: 2, street: 'A', score: 3, flags: ['x'], weak: false };
	assert.deepEqual(logic.shaped(logic.firstHit([hit])), {
		lat: 1,
		lon: 2,
		street: 'A',
		weak: false,
	});
	assert.equal(logic.shaped(logic.firstHit([])), null);
	assert.equal(logic.firstHit([{ street: 'no point' }]), null);
});

test('a batch answer with the wrong number of results is refused', () => {
	assert.throws(() => logic.batchResults({ results: [[]] }, 2));
	assert.throws(() => logic.batchResults({}, 1));
	assert.deepEqual(logic.batchResults({ results: [[], []] }, 2), [[], []]);
});

/** A minimal n8n execute context: parameters per item, a recorded httpRequest, continueOnFail on demand. */
function context(items, params, http, continueOnFail = false) {
	const calls = [];
	return {
		calls,
		getInputData: () => items,
		getNodeParameter: (name, i, fallback) => {
			const v = params[name];
			if (typeof v === 'function') return v(items[i], i);
			return v === undefined ? fallback : v;
		},
		getNode: () => ({ name: 'GridPin', type: 'gridPin' }),
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequest: async (req) => {
				calls.push(req);
				return http(req);
			},
		},
	};
}

const hit = (street) => ({
	lat: 44.81,
	lon: 20.46,
	street,
	housenumber: '26',
	precision: 'house',
	score: 5,
	flags: [],
});

test('geocode sends one POST per batch and writes each answer to its own item', async () => {
	const items = [
		{ json: { address: 'A 1' } },
		{ json: { address: '' } },
		{ json: { address: 'C 3' } },
	];
	const ctx = context(
		items,
		{
			operation: 'geocode',
			server: 'http://s:8080/',
			options: { batchSize: 2 },
			address: (it) => it.json.address,
		},
		(req) => ({ results: req.body.queries.map((q) => (q === 'C 3' ? [] : [hit(q)])) }),
	);
	const [out] = await new GridPin().execute.call(ctx);
	assert.equal(ctx.calls.length, 2);
	assert.equal(ctx.calls[0].url, 'http://s:8080/v1/geocode');
	assert.deepEqual(ctx.calls[0].body, { queries: ['A 1', ''], k: 1 });
	assert.equal(out[0].json.gridpin.street, 'A 1');
	assert.equal(out[0].json.gridpin.score, undefined);
	assert.equal(out[1].json.gridpin, null, 'an empty address is not looked up as an answer');
	assert.equal(out[2].json.gridpin, null, 'nothing found is null, not a guess');
	assert.deepEqual(
		out.map((o) => o.pairedItem.item),
		[0, 1, 2],
	);
	assert.equal(out[0].json.address, 'A 1', 'the item keeps its own fields');
});

test('reverse asks per item with lat and lon in the query string and a custom output field', async () => {
	const items = [{ json: { lat: '44.81', lon: 20.46 } }];
	const ctx = context(
		items,
		{
			operation: 'reverse',
			server: 'http://s:8080',
			options: { outputField: 'addr' },
			latitude: (it) => it.json.lat,
			longitude: (it) => it.json.lon,
		},
		() => ({ results: [hit('Terazije')] }),
	);
	const [out] = await new GridPin().execute.call(ctx);
	assert.equal(ctx.calls[0].url, 'http://s:8080/v1/reverse');
	assert.deepEqual(ctx.calls[0].qs, { lat: 44.81, lon: 20.46, k: 1 });
	assert.equal(out[0].json.addr.street, 'Terazije');
});

test('a bad coordinate fails that item; with continue-on-fail the item carries the error', async () => {
	const items = [{ json: { lat: '', lon: 1 } }, { json: { lat: 1, lon: 2 } }];
	const params = {
		operation: 'reverse',
		server: 'http://s:8080',
		options: {},
		latitude: (it) => it.json.lat,
		longitude: (it) => it.json.lon,
	};
	await assert.rejects(
		new GridPin().execute.call(context(items, params, () => ({ results: [] }))),
		/Latitude and longitude/,
	);
	const ctx = context(items, params, () => ({ results: [] }), true);
	const [out] = await new GridPin().execute.call(ctx);
	assert.match(out[0].json.error, /Latitude and longitude/);
	assert.equal(ctx.calls.length, 1, 'the bad item is not sent');
	assert.equal(out[1].json.gridpin, null);
});

test('a server that is down gives a message that says how to start it', async () => {
	const items = [{ json: { address: 'A' } }];
	const down = () => {
		throw new Error('connect ECONNREFUSED 127.0.0.1:8080');
	};
	// n8n rewrites a message that quotes ECONNREFUSED; the hint stays in the message, the raw cause in the description
	await assert.rejects(
		new GridPin().execute.call(
			context(
				items,
				{ operation: 'geocode', server: 'http://127.0.0.1:8080', options: {}, address: 'A' },
				down,
			),
		),
		(e) =>
			/not reachable at http:\/\/127\.0\.0\.1:8080.*gridpin serve/.test(e.message) &&
			/ECONNREFUSED/.test(e.description),
	);
	const ctx = context(
		items,
		{ operation: 'geocode', server: 'http://127.0.0.1:8080', options: {}, address: 'A' },
		down,
		true,
	);
	const [out] = await new GridPin().execute.call(ctx);
	assert.match(out[0].json.error, /not reachable.*gridpin serve/);
});

test('a server URL without a scheme stops the node before any request', async () => {
	const ctx = context(
		[{ json: {} }],
		{ operation: 'geocode', server: 'gridpin:8080', options: {}, address: 'A' },
		() => ({}),
	);
	await assert.rejects(new GridPin().execute.call(ctx), /must start with http/);
	assert.equal(ctx.calls.length, 0);
});
