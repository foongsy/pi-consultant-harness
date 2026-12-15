import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const INFLUENCE = ["high", "medium", "low"] as const;
const STANCE = ["champion", "supporter", "neutral", "skeptic", "blocker", "unknown"] as const;
const KIND = ["meeting", "call"] as const;
const STATUS = ["open", "done", "cancelled"] as const;

type Influence = (typeof INFLUENCE)[number];
type Stance = (typeof STANCE)[number];
type Kind = (typeof KIND)[number];
type Status = (typeof STATUS)[number];

const selectClass = "flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs";

interface PersonRow {
	key: number;
	name: string;
	role: string;
	influence: "" | Influence;
	stance: "" | Stance;
	notes: string;
}

interface ActionRow {
	key: number;
	text: string;
	owner: string;
	due: string;
	status: "" | Status;
}

interface ClientResponse {
	ok: boolean;
	message: string;
	path?: string;
	markdown?: string;
	brief?: string;
	through?: string;
	modelCalled?: boolean;
}

let rowKey = 1;

function nextKey(): number {
	rowKey += 1;
	return rowKey;
}

function emptyPerson(): PersonRow {
	return { key: nextKey(), name: "", role: "", influence: "", stance: "", notes: "" };
}

function emptyAction(): ActionRow {
	return { key: nextKey(), text: "", owner: "", due: "", status: "open" };
}

export function ClientScreen({ onCreated }: { onCreated?: (slug: string) => void }) {
	const [slug, setSlug] = useState("");
	const [name, setName] = useState("");
	const [industry, setIndustry] = useState("");
	const [website, setWebsite] = useState("");
	const [context, setContext] = useState("");
	const [people, setPeople] = useState<PersonRow[]>([emptyPerson()]);
	const [title, setTitle] = useState("");
	const [at, setAt] = useState("");
	const [kind, setKind] = useState<"" | Kind>("call");
	const [attendees, setAttendees] = useState("");
	const [notes, setNotes] = useState("");
	const [actions, setActions] = useState<ActionRow[]>([emptyAction()]);
	const [activeSlug, setActiveSlug] = useState<string | undefined>(undefined);
	const [markdown, setMarkdown] = useState<string | undefined>(undefined);
	const [path, setPath] = useState<string | undefined>(undefined);
	const [brief, setBrief] = useState<string | undefined>(undefined);
	const [message, setMessage] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [savedThroughHarness, setSavedThroughHarness] = useState(false);
	const [pending, setPending] = useState<"create" | "log" | "brief" | undefined>(undefined);

	async function submitCreate(): Promise<void> {
		setError(undefined);
		setPending("create");
		try {
			const payload = await postJson("/api/clients", {
				slug,
				name,
				industry,
				website,
				context,
				stakeholders: people
					.filter((person) => person.name.trim() !== "" || person.role.trim() !== "")
					.map((person) => ({
						name: person.name,
						role: person.role,
						...(person.influence !== "" ? { influence: person.influence } : {}),
						...(person.stance !== "" ? { stance: person.stance } : {}),
						...(person.notes.trim() !== "" ? { notes: person.notes } : {}),
					})),
			});
			if (payload.ok) onCreated?.(slug.trim());
			applyResult(payload, slug.trim());
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The client could not be saved.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitLog(): Promise<void> {
		if (activeSlug === undefined) return;
		setError(undefined);
		setPending("log");
		try {
			const payload = await postJson(`/api/clients/${activeSlug}/log`, {
				title,
				...(at !== "" ? { at: toUtcDateTime(at) } : {}),
				...(kind !== "" ? { kind } : {}),
				attendees: attendees
					.split("\n")
					.map((line) => line.trim())
					.filter((line) => line.length > 0),
				...(notes.trim() !== "" ? { notes } : {}),
				actions: actions
					.filter((action) => action.text.trim() !== "" || action.owner.trim() !== "")
					.map((action) => ({
						text: action.text,
						...(action.owner.trim() !== "" ? { owner: action.owner } : {}),
						...(action.due !== "" ? { due: action.due } : {}),
						...(action.status !== "" ? { status: action.status } : {}),
					})),
			});
			applyResult(payload, activeSlug);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The discovery note could not be saved.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitBrief(): Promise<void> {
		if (activeSlug === undefined) return;
		setError(undefined);
		setPending("brief");
		try {
			const payload = await postJson(`/api/clients/${activeSlug}/brief`, {});
			applyResult(payload, activeSlug);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The brief could not be generated.");
		} finally {
			setPending(undefined);
		}
	}

	function applyResult(payload: ClientResponse, slugUsed: string): void {
		if (!payload.ok) {
			setError(payload.message);
			setSavedThroughHarness(false);
			return;
		}
		setMessage(payload.message);
		setSavedThroughHarness(payload.through === "harness" && payload.modelCalled === false);
		if (payload.path !== undefined) setPath(payload.path);
		if (payload.markdown !== undefined) setMarkdown(payload.markdown);
		if (payload.brief !== undefined) setBrief(payload.brief);
		setActiveSlug(slugUsed);
	}

	return (
		<div className="flex flex-col gap-8">
			<div>
				<h2 className="text-xl font-semibold tracking-tight">Clients</h2>
				<p className="mt-1 text-sm text-muted-foreground">
					Create a client, log a discovery note, and generate a pre-meeting brief. These writes go straight to the
					client file.
				</p>
			</div>
			<div className="grid gap-8 lg:grid-cols-2">
				<div className="flex flex-col gap-8">
					<section className="flex flex-col gap-4 rounded-lg border p-4">
						<h3 className="font-medium">New client</h3>
						<Field label="Slug" htmlFor="client-slug">
							<Input
								id="client-slug"
								value={slug}
								autoComplete="off"
								placeholder="northwind"
								onChange={(event) => setSlug(event.target.value)}
							/>
						</Field>
						<Field label="Name" htmlFor="client-name">
							<Input id="client-name" value={name} onChange={(event) => setName(event.target.value)} />
						</Field>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label="Industry" htmlFor="client-industry">
								<Input
									id="client-industry"
									value={industry}
									onChange={(event) => setIndustry(event.target.value)}
								/>
							</Field>
							<Field label="Website" htmlFor="client-website">
								<Input
									id="client-website"
									value={website}
									onChange={(event) => setWebsite(event.target.value)}
								/>
							</Field>
						</div>
						<Field label="Account context" htmlFor="client-context">
							<Textarea
								id="client-context"
								value={context}
								onChange={(event) => setContext(event.target.value)}
							/>
						</Field>
						<div className="flex flex-col gap-3">
							<div className="flex items-center justify-between gap-3">
								<h4 className="text-sm font-medium">Stakeholders</h4>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => setPeople([...people, emptyPerson()])}
								>
									Add stakeholder
								</Button>
							</div>
							{people.map((person) => (
								<PersonFields
									key={person.key}
									person={person}
									onChange={(next) => setPeople(people.map((row) => (row.key === person.key ? next : row)))}
									onRemove={
										people.length > 1
											? () => setPeople(people.filter((row) => row.key !== person.key))
											: undefined
									}
								/>
							))}
						</div>
						<Button type="button" disabled={pending !== undefined} onClick={() => void submitCreate()}>
							{pending === "create" ? "Creating..." : "Create client"}
						</Button>
					</section>
					<section className="flex flex-col gap-4 rounded-lg border p-4">
						<h3 className="font-medium">Discovery note</h3>
						<p className="text-sm text-muted-foreground">
							{activeSlug === undefined
								? "Create a client first. The note is appended to that file."
								: `Logging onto ${activeSlug}.`}
						</p>
						<Field label="Title" htmlFor="log-title">
							<Input id="log-title" value={title} onChange={(event) => setTitle(event.target.value)} />
						</Field>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label="When" htmlFor="log-at">
								<Input
									id="log-at"
									type="datetime-local"
									value={at}
									onChange={(event) => setAt(event.target.value)}
								/>
							</Field>
							<Field label="Kind" htmlFor="log-kind">
								<select
									id="log-kind"
									className={selectClass}
									value={kind}
									onChange={(event) => setKind(pick(event.target.value, KIND))}
								>
									<option value="">Unspecified</option>
									{KIND.map((item) => (
										<option key={item} value={item}>
											{item}
										</option>
									))}
								</select>
							</Field>
						</div>
						<Field label="Attendees" htmlFor="log-attendees">
							<Textarea
								id="log-attendees"
								value={attendees}
								placeholder="One name per line"
								onChange={(event) => setAttendees(event.target.value)}
							/>
						</Field>
						<Field label="Notes" htmlFor="log-notes">
							<Textarea id="log-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
						</Field>
						<div className="flex flex-col gap-3">
							<div className="flex items-center justify-between gap-3">
								<h4 className="text-sm font-medium">Action items</h4>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => setActions([...actions, emptyAction()])}
								>
									Add action item
								</Button>
							</div>
							{actions.map((action) => (
								<ActionFields
									key={action.key}
									action={action}
									onChange={(next) => setActions(actions.map((row) => (row.key === action.key ? next : row)))}
									onRemove={
										actions.length > 1
											? () => setActions(actions.filter((row) => row.key !== action.key))
											: undefined
									}
								/>
							))}
						</div>
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								disabled={pending !== undefined || activeSlug === undefined}
								onClick={() => void submitLog()}
							>
								{pending === "log" ? "Logging..." : "Log discovery note"}
							</Button>
							<Button
								type="button"
								variant="secondary"
								disabled={pending !== undefined || activeSlug === undefined}
								onClick={() => void submitBrief()}
							>
								{pending === "brief" ? "Generating..." : "Generate brief"}
							</Button>
						</div>
					</section>
				</div>
				<div className="flex flex-col gap-4">
					{error ? <p className="text-sm text-destructive">{error}</p> : null}
					{message ? <p className="text-sm">{message}</p> : null}
					{savedThroughHarness ? (
						<p className="text-sm text-muted-foreground">Saved through the harness. The model was not called.</p>
					) : null}
					{path ? <p className="text-sm text-muted-foreground">{path}</p> : null}
					{brief ? (
						<section className="flex flex-col gap-2">
							<h3 className="font-medium">Pre-meeting brief</h3>
							<pre className="overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
								{brief}
							</pre>
						</section>
					) : null}
					<section className="flex flex-col gap-2">
						<h3 className="font-medium">Client file</h3>
						{markdown ? (
							<pre className="max-h-[40rem] overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
								{markdown}
							</pre>
						) : (
							<p className="text-sm text-muted-foreground">No client file yet.</p>
						)}
					</section>
				</div>
			</div>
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

function PersonFields({
	person,
	onChange,
	onRemove,
}: {
	person: PersonRow;
	onChange: (next: PersonRow) => void;
	onRemove?: () => void;
}) {
	return (
		<div className="grid gap-3 rounded-md border p-3">
			<div className="grid gap-3 sm:grid-cols-2">
				<Field label="Name" htmlFor={`person-name-${person.key}`}>
					<Input
						id={`person-name-${person.key}`}
						value={person.name}
						onChange={(event) => onChange({ ...person, name: event.target.value })}
					/>
				</Field>
				<Field label="Role" htmlFor={`person-role-${person.key}`}>
					<Input
						id={`person-role-${person.key}`}
						value={person.role}
						onChange={(event) => onChange({ ...person, role: event.target.value })}
					/>
				</Field>
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				<Field label="Influence" htmlFor={`person-influence-${person.key}`}>
					<select
						id={`person-influence-${person.key}`}
						className={selectClass}
						value={person.influence}
						onChange={(event) => onChange({ ...person, influence: pick(event.target.value, INFLUENCE) })}
					>
						<option value="">Unspecified</option>
						{INFLUENCE.map((item) => (
							<option key={item} value={item}>
								{item}
							</option>
						))}
					</select>
				</Field>
				<Field label="Stance" htmlFor={`person-stance-${person.key}`}>
					<select
						id={`person-stance-${person.key}`}
						className={selectClass}
						value={person.stance}
						onChange={(event) => onChange({ ...person, stance: pick(event.target.value, STANCE) })}
					>
						<option value="">Unspecified</option>
						{STANCE.map((item) => (
							<option key={item} value={item}>
								{item}
							</option>
						))}
					</select>
				</Field>
			</div>
			<Field label="Notes" htmlFor={`person-notes-${person.key}`}>
				<Input
					id={`person-notes-${person.key}`}
					value={person.notes}
					onChange={(event) => onChange({ ...person, notes: event.target.value })}
				/>
			</Field>
			{onRemove ? (
				<Button type="button" variant="ghost" size="sm" onClick={onRemove}>
					Remove stakeholder
				</Button>
			) : null}
		</div>
	);
}

function ActionFields({
	action,
	onChange,
	onRemove,
}: {
	action: ActionRow;
	onChange: (next: ActionRow) => void;
	onRemove?: () => void;
}) {
	return (
		<div className="grid gap-3 rounded-md border p-3">
			<Field label="Action" htmlFor={`action-text-${action.key}`}>
				<Input
					id={`action-text-${action.key}`}
					value={action.text}
					onChange={(event) => onChange({ ...action, text: event.target.value })}
				/>
			</Field>
			<div className="grid gap-3 sm:grid-cols-3">
				<Field label="Owner" htmlFor={`action-owner-${action.key}`}>
					<Input
						id={`action-owner-${action.key}`}
						value={action.owner}
						onChange={(event) => onChange({ ...action, owner: event.target.value })}
					/>
				</Field>
				<Field label="Due" htmlFor={`action-due-${action.key}`}>
					<Input
						id={`action-due-${action.key}`}
						type="date"
						value={action.due}
						onChange={(event) => onChange({ ...action, due: event.target.value })}
					/>
				</Field>
				<Field label="Status" htmlFor={`action-status-${action.key}`}>
					<select
						id={`action-status-${action.key}`}
						className={selectClass}
						value={action.status}
						onChange={(event) => onChange({ ...action, status: pick(event.target.value, STATUS) })}
					>
						<option value="">Unspecified</option>
						{STATUS.map((item) => (
							<option key={item} value={item}>
								{item}
							</option>
						))}
					</select>
				</Field>
			</div>
			{onRemove ? (
				<Button type="button" variant="ghost" size="sm" onClick={onRemove}>
					Remove action item
				</Button>
			) : null}
		</div>
	);
}

function pick<T extends string>(value: string, allowed: readonly T[]): "" | T {
	if (value === "") return "";
	for (const item of allowed) if (item === value) return item;
	return "";
}

function toUtcDateTime(value: string): string {
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return `${value}:00Z`;
	if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return `${value}Z`;
	return value;
}

async function postJson(path: string, body: unknown): Promise<ClientResponse> {
	const response = await fetch(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const payload: unknown = await response.json();
	if (!isClientResponse(payload)) throw new Error("The host returned an unexpected response.");
	return payload;
}

function isClientResponse(value: unknown): value is ClientResponse {
	if (typeof value !== "object" || value === null) return false;
	return "ok" in value && "message" in value && typeof value.ok === "boolean" && typeof value.message === "string";
}
