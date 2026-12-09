import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	addressText,
	batchResults,
	batches,
	causeOf,
	coordinate,
	firstHit,
	serverBase,
	shaped,
	unreachable,
} from './logic';

export class GridPin implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'GridPin',
		name: 'gridPin',
		icon: { light: 'file:gridpin.svg', dark: 'file:gridpin.svg' },
		group: ['transform'],
		version: [1],
		subtitle:
			'={{$parameter["operation"] === "reverse" ? "Point to address" : "Address to point"}}',
		description:
			'Geocode addresses and points with a GridPin server you run yourself (one data file per country)',
		defaults: {
			name: 'GridPin',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		properties: [
			{
				displayName:
					'Needs a GridPin server you run yourself (gridpin serve), reachable from n8n. It covers only the countries it has a data file for; elsewhere the result is empty.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Server URL',
				name: 'server',
				type: 'string',
				default: 'http://127.0.0.1:8080',
				placeholder: 'http://gridpin:8080',
				description: 'Base address of your GridPin server, without a path',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Geocode',
						value: 'geocode',
						action: 'Find the point of an address',
						description: 'Address to point',
					},
					{
						name: 'Reverse Geocode',
						value: 'reverse',
						action: 'Find the address of a point',
						description: 'Point to address',
					},
				],
				default: 'geocode',
			},
			{
				displayName: 'Address',
				name: 'address',
				type: 'string',
				default: '={{ $json.address }}',
				required: true,
				displayOptions: { show: { operation: ['geocode'] } },
				description: 'The address to look up, one per item',
			},
			{
				displayName: 'Latitude',
				name: 'latitude',
				type: 'string',
				default: '={{ $json.lat }}',
				required: true,
				displayOptions: { show: { operation: ['reverse'] } },
			},
			{
				displayName: 'Longitude',
				name: 'longitude',
				type: 'string',
				default: '={{ $json.lon }}',
				required: true,
				displayOptions: { show: { operation: ['reverse'] } },
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					{
						displayName: 'Output Field',
						name: 'outputField',
						type: 'string',
						default: 'gridpin',
						description:
							'Field of each item that receives the answer (null when nothing was found)',
					},
					{
						displayName: 'Batch Size',
						name: 'batchSize',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 1000 },
						default: 100,
						description: 'How many addresses go to the server in one request',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		if (items.length === 0) return [out];
		const operation = this.getNodeParameter('operation', 0) as string;
		const options = this.getNodeParameter('options', 0, {}) as IDataObject;
		const field = String(options.outputField || 'gridpin');
		const size = Number(options.batchSize) || 100;

		let base: string;
		try {
			base = serverBase(this.getNodeParameter('server', 0) as string);
		} catch (error) {
			throw new NodeOperationError(this.getNode(), (error as Error).message);
		}

		const put = (i: number, value: unknown) => {
			out[i] = {
				json: { ...items[i].json, [field]: value as IDataObject | null },
				pairedItem: { item: i },
			};
		};
		const fail = (i: number, message: string, cause = '') => {
			if (this.continueOnFail()) {
				out[i] = {
					json: { ...items[i].json, error: cause ? `${message} (${cause})` : message },
					pairedItem: { item: i },
				};
			} else {
				throw new NodeOperationError(this.getNode(), message, {
					itemIndex: i,
					description: cause || undefined,
				});
			}
		};

		if (operation === 'geocode') {
			for (const run of batches(items.length, size)) {
				const queries = run.map((i) => addressText(this.getNodeParameter('address', i, '')));
				let body: unknown;
				try {
					body = await this.helpers.httpRequest({
						method: 'POST',
						url: `${base}/v1/geocode`,
						body: { queries, k: 1 },
						json: true,
					});
				} catch (error) {
					run.forEach((i) => fail(i, unreachable(base, error), causeOf(error)));
					continue;
				}
				let results: unknown[];
				try {
					results = batchResults(body, queries.length);
				} catch (error) {
					run.forEach((i) => fail(i, (error as Error).message));
					continue;
				}
				run.forEach((i, j) => put(i, queries[j] === '' ? null : shaped(firstHit(results[j]))));
			}
		} else if (operation === 'reverse') {
			for (let i = 0; i < items.length; i++) {
				const lat = coordinate(this.getNodeParameter('latitude', i, ''), 90);
				const lon = coordinate(this.getNodeParameter('longitude', i, ''), 180);
				if (lat === null || lon === null) {
					fail(i, 'Latitude and longitude must be numbers (latitude -90..90, longitude -180..180)');
					continue;
				}
				let body: unknown;
				try {
					body = await this.helpers.httpRequest({
						method: 'GET',
						url: `${base}/v1/reverse`,
						qs: { lat, lon, k: 1 },
						json: true,
					});
				} catch (error) {
					fail(i, unreachable(base, error), causeOf(error));
					continue;
				}
				put(i, shaped(firstHit((body as { results?: unknown })?.results)));
			}
		} else {
			throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`);
		}
		return [out];
	}
}
