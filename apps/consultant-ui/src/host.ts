/** JSON the local host returns for client, opportunity, and pipeline routes. The body is wire input. */

export interface HostPayload {
	ok: boolean;
	message: string;
	path?: string;
	markdown?: string;
	through?: string;
	modelCalled?: boolean;
	pipeline?: string;
	clients?: { slug: string; name: string }[];
	qualification?: QualificationPayload;
}

export interface QualificationPayload {
	id: string;
	title: string;
	clientId: string;
	stage: string;
	value: string;
	close: string;
	total: number;
	maximum: number;
	percent: number;
	readiness: string;
	elements: QualificationElementPayload[];
}

export interface QualificationElementPayload {
	element: string;
	label: string;
	status: string;
	score: number;
	evidence: string;
	gaps: string[];
	reason?: string;
	question?: string;
}

/** POST or GET a host route and read the JSON body. */
export async function requestJson(
	path: string,
	init?: { method?: "GET" | "POST"; body?: unknown },
): Promise<HostPayload> {
	const method = init?.method ?? "GET";
	const response = await fetch(path, {
		method,
		...(method === "POST"
			? {
					headers: { "content-type": "application/json" },
					body: JSON.stringify(init?.body ?? {}),
				}
			: {}),
	});
	const payload: unknown = await response.json();
	if (!isHostPayload(payload)) throw new Error("The host returned an unexpected response.");
	return payload;
}

function isHostPayload(value: unknown): value is HostPayload {
	if (typeof value !== "object" || value === null) return false;
	// Response JSON is wire input, so the fields are not a typed union yet.
	if (!("ok" in value) || !("message" in value)) return false;
	return typeof value.ok === "boolean" && typeof value.message === "string";
}
