import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type HostPayload, type QualificationElementPayload, type QualificationPayload, requestJson } from "@/host";

const STAGES = ["qualifying", "discovery", "proposal", "negotiation", "verbal", "won", "lost", "paused"] as const;
const STATUSES = ["unknown", "missing", "weak", "partial", "strong"] as const;
const SCORES = ["0", "1", "2", "3", "4", "5"] as const;

type Stage = (typeof STAGES)[number];
type Status = (typeof STATUSES)[number];

const selectClass = "flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs";

interface ClientOption {
	slug: string;
	name: string;
}

interface EditorRow {
	element: string;
	label: string;
	status: string;
	score: string;
	evidence: string;
	gaps: string;
	reason?: string;
	question?: string;
}

interface ElementUpdate {
	element: string;
	status?: Status;
	score?: number;
	evidence?: string;
	gaps?: string[];
}

export function OpportunityScreen({
	active,
	preferredClient,
	onSelected,
}: {
	active: boolean;
	preferredClient?: string;
	onSelected?: (slug: string, clientId: string) => void;
}) {
	const [clients, setClients] = useState<ClientOption[]>([]);
	const [slug, setSlug] = useState("");
	const [title, setTitle] = useState("");
	const [client, setClient] = useState("");
	const [clientTouched, setClientTouched] = useState(false);
	const [stage, setStage] = useState<Stage>("qualifying");
	const [value, setValue] = useState("");
	const [currency, setCurrency] = useState("");
	const [close, setClose] = useState("");
	const [openSlug, setOpenSlug] = useState("");
	const [qualification, setQualification] = useState<QualificationPayload | undefined>(undefined);
	const [editors, setEditors] = useState<EditorRow[]>([]);
	const [markdown, setMarkdown] = useState<string | undefined>(undefined);
	const [path, setPath] = useState<string | undefined>(undefined);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [savedThroughHarness, setSavedThroughHarness] = useState(false);
	const [pending, setPending] = useState<"create" | "open" | "qualify" | undefined>(undefined);

	useEffect(() => {
		if (clientTouched) return;
		if (preferredClient !== undefined && preferredClient !== "") setClient(preferredClient);
	}, [preferredClient, clientTouched]);

	useEffect(() => {
		if (!active) return;
		let cancelled = false;
		void requestJson("/api/clients")
			.then((payload) => {
				if (!cancelled && payload.clients !== undefined) setClients(payload.clients);
			})
			.catch(() => {
				if (!cancelled) setClients([]);
			});
		return () => {
			cancelled = true;
		};
	}, [active]);

	async function submitCreate(): Promise<void> {
		setError(undefined);
		setPending("create");
		try {
			const payload = await requestJson("/api/opportunities", {
				method: "POST",
				body: {
					slug,
					client,
					stage,
					...(title.trim() !== "" ? { title: title.trim() } : {}),
					...(value.trim() !== "" ? { value: value.trim() } : {}),
					...(currency.trim() !== "" ? { currency: currency.trim() } : {}),
					...(close !== "" ? { close } : {}),
				},
			});
			applyPayload(payload, slug.trim());
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The opportunity could not be saved.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitOpen(): Promise<void> {
		const target = openSlug.trim();
		if (target === "") return;
		setError(undefined);
		setPending("open");
		try {
			const payload = await requestJson(`/api/opportunities/${encodeURIComponent(target)}`);
			applyPayload(payload, target);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The opportunity could not be read.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitQualify(): Promise<void> {
		if (qualification === undefined) return;
		const built = buildUpdates(qualification, editors);
		if (!built.ok) {
			setError(built.message);
			setSavedThroughHarness(false);
			return;
		}
		if (built.elements.length === 0) {
			setError(undefined);
			setMessage("No qualification changes.");
			return;
		}
		setError(undefined);
		setPending("qualify");
		try {
			const payload = await requestJson(`/api/opportunities/${encodeURIComponent(qualification.id)}/qualify`, {
				method: "POST",
				body: { elements: built.elements },
			});
			applyPayload(payload, qualification.id);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The qualification could not be saved.");
		} finally {
			setPending(undefined);
		}
	}

	function applyPayload(payload: HostPayload, slugUsed: string): void {
		if (!payload.ok || payload.qualification === undefined) {
			setError(payload.message);
			setSavedThroughHarness(false);
			return;
		}
		setError(undefined);
		setMessage(payload.message);
		setSavedThroughHarness(payload.through === "harness" && payload.modelCalled === false);
		if (payload.path !== undefined) setPath(payload.path);
		if (payload.markdown !== undefined) setMarkdown(payload.markdown);
		setQualification(payload.qualification);
		setEditors(editorsFrom(payload.qualification));
		setOpenSlug(slugUsed);
		onSelected?.(payload.qualification.id, payload.qualification.clientId);
	}

	const gaps = qualification?.elements.filter((element) => element.question !== undefined) ?? [];

	return (
		<div className="flex flex-col gap-8">
			<div>
				<h2 className="text-xl font-semibold tracking-tight">Opportunity</h2>
				<p className="mt-1 text-sm text-muted-foreground">
					Create an opportunity for a client, then score the eight MEDDPICC elements. Partial and strong are not gaps.
					Readiness is early, developing, or ready. These writes go straight to the opportunity file.
				</p>
			</div>
			<div className="grid gap-8 lg:grid-cols-2">
				<section className="flex flex-col gap-4 rounded-lg border p-4">
					<h3 className="font-medium">New opportunity</h3>
					<Field label="Slug" htmlFor="opp-slug">
						<Input
							id="opp-slug"
							value={slug}
							autoComplete="off"
							placeholder="roster"
							onChange={(event) => setSlug(event.target.value)}
						/>
					</Field>
					<Field label="Title" htmlFor="opp-title">
						<Input id="opp-title" value={title} onChange={(event) => setTitle(event.target.value)} />
					</Field>
					<Field label="Client" htmlFor="opp-client">
						<Input
							id="opp-client"
							value={client}
							list="opp-clients"
							autoComplete="off"
							placeholder="northwind"
							onChange={(event) => {
								setClientTouched(true);
								setClient(event.target.value);
							}}
						/>
						<datalist id="opp-clients">
							{clients.map((item) => (
								<option key={item.slug} value={item.slug}>
									{item.name}
								</option>
							))}
						</datalist>
					</Field>
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label="Stage" htmlFor="opp-stage">
							<select
								id="opp-stage"
								className={selectClass}
								value={stage}
								onChange={(event) => setStage(pick(event.target.value, STAGES, "qualifying"))}
							>
								{STAGES.map((item) => (
									<option key={item} value={item}>
										{item}
									</option>
								))}
							</select>
						</Field>
						<Field label="Target close" htmlFor="opp-close">
							<Input id="opp-close" type="date" value={close} onChange={(event) => setClose(event.target.value)} />
						</Field>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label="Value" htmlFor="opp-value">
							<Input
								id="opp-value"
								inputMode="decimal"
								value={value}
								onChange={(event) => setValue(event.target.value)}
							/>
						</Field>
						<Field label="Currency" htmlFor="opp-currency">
							<Input
								id="opp-currency"
								value={currency}
								placeholder="USD"
								maxLength={3}
								onChange={(event) => setCurrency(event.target.value.toUpperCase())}
							/>
						</Field>
					</div>
					<Button type="button" disabled={pending !== undefined} onClick={() => void submitCreate()}>
						{pending === "create" ? "Creating..." : "Create opportunity"}
					</Button>
					<div className="flex flex-col gap-3 border-t pt-4">
						<h3 className="font-medium">Open existing</h3>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-end">
							<div className="flex-1">
								<Field label="Slug" htmlFor="opp-open">
									<Input
										id="opp-open"
										value={openSlug}
										autoComplete="off"
										onChange={(event) => setOpenSlug(event.target.value)}
									/>
								</Field>
							</div>
							<Button
								type="button"
								variant="outline"
								disabled={pending !== undefined || openSlug.trim() === ""}
								onClick={() => void submitOpen()}
							>
								{pending === "open" ? "Opening..." : "Open"}
							</Button>
						</div>
					</div>
				</section>
				<div className="flex flex-col gap-4">
					{error ? <p className="text-sm text-destructive">{error}</p> : null}
					{message ? <p className="text-sm whitespace-pre-wrap">{message}</p> : null}
					{savedThroughHarness ? (
						<p className="text-sm text-muted-foreground">Saved through the harness. The model was not called.</p>
					) : null}
					{path ? <p className="text-sm text-muted-foreground">{path}</p> : null}
					{qualification ? (
						<section className="flex flex-col gap-3 rounded-lg border p-4">
							<h3 className="font-medium">
								{qualification.title} ({qualification.id})
							</h3>
							<p className="text-sm text-muted-foreground">
								Client {qualification.clientId}. Stage {qualification.stage}. Value {qualification.value}. Close{" "}
								{qualification.close === "" ? "not set" : qualification.close}.
							</p>
							<p className="text-sm">
								Readiness {qualification.readiness}. Score {qualification.total}/{qualification.maximum} (
								{qualification.percent}%).
							</p>
							<div className="flex flex-col gap-2">
								<h4 className="text-sm font-medium">Gaps</h4>
								{gaps.length === 0 ? (
									<p className="text-sm text-muted-foreground">No gaps.</p>
								) : (
									gaps.map((gap) => (
										<p key={gap.element} className="text-sm">
											<span className="font-medium">{gap.label}</span> ({gap.reason}): {gap.question}
										</p>
									))
								)}
							</div>
						</section>
					) : (
						<p className="text-sm text-muted-foreground">No opportunity yet.</p>
					)}
				</div>
			</div>
			{qualification ? (
				<section className="flex flex-col gap-4">
					<div>
						<h3 className="font-medium">MEDDPICC</h3>
						<p className="mt-1 text-sm text-muted-foreground">
							Update status, score, and evidence for each element. One gap per line replaces the stored gaps for that
							element. An empty box leaves stored gaps in place.
						</p>
					</div>
					<div className="grid gap-4 lg:grid-cols-2">
						{editors.map((row) => (
							<ElementFields
								key={row.element}
								row={row}
								onChange={(next) => setEditors(editors.map((item) => (item.element === row.element ? next : item)))}
							/>
						))}
					</div>
					<Button type="button" disabled={pending !== undefined} onClick={() => void submitQualify()}>
						{pending === "qualify" ? "Saving..." : "Save qualification"}
					</Button>
				</section>
			) : null}
			<section className="flex flex-col gap-2">
				<h3 className="font-medium">Opportunity file</h3>
				{markdown ? (
					<pre className="max-h-[40rem] overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
						{markdown}
					</pre>
				) : (
					<p className="text-sm text-muted-foreground">No opportunity file yet.</p>
				)}
			</section>
		</div>
	);
}

function ElementFields({ row, onChange }: { row: EditorRow; onChange: (next: EditorRow) => void }) {
	return (
		<div className="flex flex-col gap-3 rounded-lg border p-4">
			<div>
				<h4 className="font-medium">{row.label}</h4>
				<p className="text-sm text-muted-foreground">
					{row.status === "absent" ? "Not assessed" : row.status}. Score {row.score}.
				</p>
				{row.question ? (
					<p className="mt-1 text-sm">
						{row.reason}: {row.question}
					</p>
				) : null}
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				<Field label="Status" htmlFor={`meddpicc-status-${row.element}`}>
					<select
						id={`meddpicc-status-${row.element}`}
						className={selectClass}
						value={row.status === "absent" ? "" : row.status}
						onChange={(event) => onChange({ ...row, status: event.target.value })}
					>
						{row.status === "absent" ? <option value="">Not assessed</option> : null}
						{STATUSES.map((item) => (
							<option key={item} value={item}>
								{item}
							</option>
						))}
					</select>
				</Field>
				<Field label="Score" htmlFor={`meddpicc-score-${row.element}`}>
					<select
						id={`meddpicc-score-${row.element}`}
						className={selectClass}
						value={row.score}
						onChange={(event) => onChange({ ...row, score: event.target.value })}
					>
						{SCORES.map((item) => (
							<option key={item} value={item}>
								{item}
							</option>
						))}
					</select>
				</Field>
			</div>
			<Field label="Evidence" htmlFor={`meddpicc-evidence-${row.element}`}>
				<Textarea
					id={`meddpicc-evidence-${row.element}`}
					value={row.evidence}
					onChange={(event) => onChange({ ...row, evidence: event.target.value })}
				/>
			</Field>
			<Field label="Gaps" htmlFor={`meddpicc-gaps-${row.element}`}>
				<Textarea
					id={`meddpicc-gaps-${row.element}`}
					value={row.gaps}
					placeholder="One gap per line"
					onChange={(event) => onChange({ ...row, gaps: event.target.value })}
				/>
			</Field>
		</div>
	);
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor={htmlFor}>{label}</Label>
			{children}
		</div>
	);
}

function editorsFrom(qualification: QualificationPayload): EditorRow[] {
	return qualification.elements.map((element) => ({
		element: element.element,
		label: element.label,
		status: element.status,
		score: String(element.score),
		evidence: element.evidence,
		gaps: element.gaps.join("\n"),
		...(element.reason !== undefined ? { reason: element.reason } : {}),
		...(element.question !== undefined ? { question: element.question } : {}),
	}));
}

function buildUpdates(
	qualification: QualificationPayload,
	editors: readonly EditorRow[],
): { ok: true; elements: ElementUpdate[] } | { ok: false; message: string } {
	const elements: ElementUpdate[] = [];
	for (const row of editors) {
		const before = elementByName(qualification.elements, row.element);
		if (before === undefined) continue;
		const gaps = gapLines(row.gaps);
		const statusChanged = row.status !== before.status;
		const score = Number(row.score);
		const scoreChanged = score !== before.score;
		const evidenceChanged = row.evidence !== before.evidence;
		const gapsChanged = !sameStrings(gaps, before.gaps);
		if (!statusChanged && !scoreChanged && !evidenceChanged && !gapsChanged) continue;
		if (row.status === "" || row.status === "absent") {
			return { ok: false, message: `Choose a status for ${row.label}.` };
		}
		const status = asStatus(row.status);
		if (!status || !Number.isInteger(score) || score < 0 || score > 5) {
			return { ok: false, message: `${row.label} needs a status and a score from 0 to 5.` };
		}
		const update: ElementUpdate = { element: row.element };
		if (statusChanged || scoreChanged || evidenceChanged) {
			update.status = status;
			update.score = score;
			if (evidenceChanged) update.evidence = row.evidence;
		}
		if (gapsChanged) update.gaps = gaps;
		elements.push(update);
	}
	return { ok: true, elements };
}

function elementByName(
	elements: readonly QualificationElementPayload[],
	name: string,
): QualificationElementPayload | undefined {
	for (const element of elements) if (element.element === name) return element;
	return undefined;
}

function gapLines(value: string): string[] {
	const lines: string[] = [];
	for (const line of value.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.length > 0) lines.push(trimmed);
	}
	return lines;
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index += 1) {
		if (left[index] !== right[index]) return false;
	}
	return true;
}

function asStatus(value: string): Status | undefined {
	for (const status of STATUSES) if (status === value) return status;
	return undefined;
}

function pick<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
	for (const item of allowed) if (item === value) return item;
	return fallback;
}
