import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	type HostPayload,
	type OpportunityListItem,
	type ProposalExportFile,
	type ProposalListItem,
	type ProposalPayload,
	requestJson,
} from "@/host";

const FORMATS = ["md", "html", "both"] as const;

type ExportFormat = (typeof FORMATS)[number];

const selectClass = "flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs";

interface ClientOption {
	slug: string;
	name: string;
}

export function ProposalScreen({
	active,
	preferredClient,
	preferredOpportunity,
	onSelection,
}: {
	active: boolean;
	preferredClient?: string;
	preferredOpportunity?: string;
	onSelection?: (selection: { client?: string; opportunity?: string }) => void;
}) {
	const [clients, setClients] = useState<ClientOption[]>([]);
	const [opportunities, setOpportunities] = useState<OpportunityListItem[]>([]);
	const [proposalChoices, setProposalChoices] = useState<ProposalListItem[]>([]);
	const [client, setClient] = useState("");
	const [clientTouched, setClientTouched] = useState(false);
	const [opportunity, setOpportunity] = useState("");
	const [opportunityTouched, setOpportunityTouched] = useState(false);
	const [slug, setSlug] = useState("");
	const [title, setTitle] = useState("");
	const [version, setVersion] = useState("");
	const [preparedBy, setPreparedBy] = useState("");
	const [force, setForce] = useState(false);
	const [openSlug, setOpenSlug] = useState("");
	const [proposal, setProposal] = useState<ProposalPayload | undefined>(undefined);
	const [markdown, setMarkdown] = useState<string | undefined>(undefined);
	const [path, setPath] = useState<string | undefined>(undefined);
	const [review, setReview] = useState<string | undefined>(undefined);
	const [exportFiles, setExportFiles] = useState<ProposalExportFile[] | undefined>(undefined);
	const [format, setFormat] = useState<ExportFormat>("both");
	const [includeReview, setIncludeReview] = useState(false);
	const [out, setOut] = useState("exports");
	const [message, setMessage] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [savedThroughHarness, setSavedThroughHarness] = useState(false);
	const [pending, setPending] = useState<"draft" | "open" | "review" | "write" | "export" | undefined>(undefined);

	useEffect(() => {
		if (clientTouched) return;
		if (preferredClient !== undefined && preferredClient !== "") setClient(preferredClient);
	}, [preferredClient, clientTouched]);

	useEffect(() => {
		if (opportunityTouched) return;
		if (preferredOpportunity !== undefined && preferredOpportunity !== "") setOpportunity(preferredOpportunity);
	}, [preferredOpportunity, opportunityTouched]);

	useEffect(() => {
		if (!active) return;
		const knownOpportunity = opportunities.find((item) => item.slug === opportunity);
		if (knownOpportunity !== undefined) {
			onSelection?.({ client: knownOpportunity.clientId, opportunity: knownOpportunity.slug });
			return;
		}
		const knownClient = clients.some((item) => item.slug === client);
		if (!knownClient || opportunity.trim() !== "") return;
		if (!opportunityTouched && preferredOpportunity !== undefined && preferredOpportunity !== "") return;
		onSelection?.({ client });
	}, [active, client, clients, onSelection, opportunity, opportunities, opportunityTouched, preferredOpportunity]);

	useEffect(() => {
		if (!active) return;
		let cancelled = false;
		void Promise.all([requestJson("/api/clients"), requestJson("/api/proposals")])
			.then(([clientPayload, proposalPayload]) => {
				if (cancelled) return;
				if (clientPayload.clients !== undefined) setClients(clientPayload.clients);
				if (proposalPayload.opportunities !== undefined) setOpportunities(proposalPayload.opportunities);
				if (proposalPayload.proposals !== undefined) setProposalChoices(proposalPayload.proposals);
			})
			.catch(() => {
				if (cancelled) return;
				setClients([]);
				setOpportunities([]);
				setProposalChoices([]);
			});
		return () => {
			cancelled = true;
		};
	}, [active]);

	async function submitDraft(): Promise<void> {
		if (client.trim() === "" || opportunity.trim() === "") {
			setError("Choose a client and an opportunity.");
			setSavedThroughHarness(false);
			return;
		}
		setError(undefined);
		setPending("draft");
		try {
			const payload = await requestJson("/api/proposals", {
				method: "POST",
				body: {
					client,
					opportunity,
					force,
					...(slug.trim() !== "" ? { slug: slug.trim() } : {}),
					...(title.trim() !== "" ? { title: title.trim() } : {}),
					...(version.trim() !== "" ? { version: version.trim() } : {}),
					...(preparedBy.trim() !== "" ? { preparedBy: preparedBy.trim() } : {}),
				},
			});
			if (applyLoaded(payload)) {
				setReview(undefined);
				setExportFiles(undefined);
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The proposal could not be drafted.");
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
			const payload = await requestJson(`/api/proposals/${encodeURIComponent(target)}`);
			if (applyLoaded(payload)) {
				setReview(undefined);
				setExportFiles(undefined);
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The proposal could not be read.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitReview(write: boolean): Promise<void> {
		if (proposal === undefined) return;
		setError(undefined);
		setPending(write ? "write" : "review");
		try {
			const payload = await requestJson(`/api/proposals/${encodeURIComponent(proposal.id)}/review`, {
				method: "POST",
				body: { write },
			});
			if (!applyLoaded(payload)) return;
			if (payload.review !== undefined) setReview(payload.review);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The proposal could not be reviewed.");
		} finally {
			setPending(undefined);
		}
	}

	async function submitExport(): Promise<void> {
		if (proposal === undefined) return;
		setError(undefined);
		setPending("export");
		try {
			const payload = await requestJson(`/api/proposals/${encodeURIComponent(proposal.id)}/export`, {
				method: "POST",
				body: {
					format,
					includeReview,
					...(out.trim() !== "" ? { out: out.trim() } : {}),
				},
			});
			if (!applyLoaded(payload)) return;
			if (payload.exports !== undefined) setExportFiles(payload.exports);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The proposal could not be exported.");
		} finally {
			setPending(undefined);
		}
	}

	function applyLoaded(payload: HostPayload): boolean {
		const throughHarness = payload.through === "harness" && payload.modelCalled === false;
		if (!payload.ok || payload.proposal === undefined) {
			setMessage(undefined);
			setError(payload.message);
			setSavedThroughHarness(throughHarness);
			return false;
		}
		setError(undefined);
		setMessage(payload.message);
		setSavedThroughHarness(payload.through === "harness" && payload.modelCalled === false);
		if (payload.path !== undefined) setPath(payload.path);
		if (payload.markdown !== undefined) setMarkdown(payload.markdown);
		setProposal(payload.proposal);
		setOpenSlug(payload.proposal.id);
		onSelection?.({ client: payload.proposal.clientId, opportunity: payload.proposal.opportunityId });
		return true;
	}

	return (
		<div className="flex flex-col gap-8">
			<div>
				<h2 className="text-xl font-semibold tracking-tight">Proposal</h2>
				<p className="mt-1 text-sm text-muted-foreground">
					Draft a proposal from the selected client and opportunity. The six sections quote those records. Review
					lists findings. Export writes Markdown and a self-contained HTML file. These actions go straight to the
					harness.
				</p>
			</div>
			<div className="grid gap-8 lg:grid-cols-2">
				<section className="flex flex-col gap-4 rounded-lg border p-4">
					<h3 className="font-medium">Draft</h3>
					<Field label="Client" htmlFor="proposal-client">
						<Input
							id="proposal-client"
							value={client}
							list="proposal-clients"
							autoComplete="off"
							placeholder="northwind"
							onChange={(event) => {
								setClientTouched(true);
								setClient(event.target.value);
							}}
						/>
						<datalist id="proposal-clients">
							{clients.map((item) => (
								<option key={item.slug} value={item.slug}>
									{item.name}
								</option>
							))}
						</datalist>
					</Field>
					<Field label="Opportunity" htmlFor="proposal-opportunity">
						<Input
							id="proposal-opportunity"
							value={opportunity}
							list="proposal-opportunities"
							autoComplete="off"
							placeholder="roster"
							onChange={(event) => {
								setOpportunityTouched(true);
								setOpportunity(event.target.value);
							}}
						/>
						<datalist id="proposal-opportunities">
							{opportunities.map((item) => (
								<option key={item.slug} value={item.slug}>
									{item.title} ({item.clientId})
								</option>
							))}
						</datalist>
					</Field>
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label="Proposal slug" htmlFor="proposal-slug">
							<Input
								id="proposal-slug"
								value={slug}
								autoComplete="off"
								placeholder="roster-proposal"
								onChange={(event) => setSlug(event.target.value)}
							/>
						</Field>
						<Field label="Title" htmlFor="proposal-title">
							<Input id="proposal-title" value={title} onChange={(event) => setTitle(event.target.value)} />
						</Field>
					</div>
					<div className="grid gap-4 sm:grid-cols-2">
						<Field label="Version" htmlFor="proposal-version">
							<Input
								id="proposal-version"
								value={version}
								placeholder="0.1"
								onChange={(event) => setVersion(event.target.value)}
							/>
						</Field>
						<Field label="Prepared by" htmlFor="proposal-author">
							<Input
								id="proposal-author"
								value={preparedBy}
								onChange={(event) => setPreparedBy(event.target.value)}
							/>
						</Field>
					</div>
					<div className="flex items-start gap-2">
						<input
							id="proposal-force"
							type="checkbox"
							className="mt-1"
							checked={force}
							onChange={(event) => setForce(event.target.checked)}
						/>
						<Label htmlFor="proposal-force">Replace the six sections of an existing proposal</Label>
					</div>
					<p className="text-sm text-muted-foreground">
						An existing proposal is kept until this is checked.
					</p>
					<Button type="button" disabled={pending !== undefined} onClick={() => void submitDraft()}>
						{pending === "draft" ? "Drafting..." : "Draft proposal"}
					</Button>
					<div className="flex flex-col gap-3 border-t pt-4">
						<h3 className="font-medium">Open existing</h3>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-end">
							<div className="flex-1">
								<Field label="Slug" htmlFor="proposal-open">
									<Input
										id="proposal-open"
										value={openSlug}
										list="proposal-existing"
										autoComplete="off"
										onChange={(event) => setOpenSlug(event.target.value)}
									/>
									<datalist id="proposal-existing">
										{proposalChoices.map((item) => (
											<option key={item.slug} value={item.slug}>
												{item.title}
											</option>
										))}
									</datalist>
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
						<p className="text-sm text-muted-foreground">Through the harness. The model was not called.</p>
					) : null}
					{path ? <p className="text-sm text-muted-foreground">{path}</p> : null}
					{proposal ? (
						<section className="flex flex-col gap-3 rounded-lg border p-4">
							<h3 className="font-medium">
								{proposal.title} ({proposal.id})
							</h3>
							<p className="text-sm text-muted-foreground">
								Client {proposal.clientId}. Opportunity {proposal.opportunityId}. Status {proposal.status}. Version{" "}
								{proposal.version}.
								{proposal.preparedBy ? ` Prepared by ${proposal.preparedBy}.` : ""}
							</p>
							<ul className="flex flex-col gap-1 text-sm">
								{proposal.requiredSections.map((section) => (
									<li key={section.title}>
										{section.title}
										{section.present ? "" : " (missing)"}
									</li>
								))}
							</ul>
							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									variant="outline"
									disabled={pending !== undefined}
									onClick={() => void submitReview(false)}
								>
									{pending === "review" ? "Reviewing..." : "Run review"}
								</Button>
								<Button
									type="button"
									variant="outline"
									disabled={pending !== undefined}
									onClick={() => void submitReview(true)}
								>
									{pending === "write" ? "Writing..." : "Write findings into the proposal"}
								</Button>
							</div>
						</section>
					) : (
						<p className="text-sm text-muted-foreground">No proposal yet.</p>
					)}
				</div>
			</div>
			<section className="flex flex-col gap-2">
				<h3 className="font-medium">Findings</h3>
				{review ? (
					<pre className="max-h-96 overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
						{review}
					</pre>
				) : (
					<p className="text-sm text-muted-foreground">No review yet. Run review to list findings.</p>
				)}
			</section>
			<section className="flex flex-col gap-4">
				<div>
					<h3 className="font-medium">Export</h3>
					<p className="mt-1 text-sm text-muted-foreground">
						Frontmatter is omitted. Review notes are omitted unless Include review notes is checked. HTML is one
						file, with the stylesheet inline and the proposal text escaped.
					</p>
				</div>
				<div className="grid gap-4 sm:grid-cols-2">
					<Field label="Format" htmlFor="proposal-format">
						<select
							id="proposal-format"
							className={selectClass}
							value={format}
							onChange={(event) => setFormat(pickFormat(event.target.value))}
						>
							<option value="md">Markdown</option>
							<option value="html">HTML</option>
							<option value="both">Markdown and HTML</option>
						</select>
					</Field>
					<Field label="Output path" htmlFor="proposal-out">
						<Input id="proposal-out" value={out} onChange={(event) => setOut(event.target.value)} />
					</Field>
				</div>
				<div className="flex items-start gap-2">
					<input
						id="proposal-include-review"
						type="checkbox"
						className="mt-1"
						checked={includeReview}
						onChange={(event) => setIncludeReview(event.target.checked)}
					/>
					<Label htmlFor="proposal-include-review">Include review notes</Label>
				</div>
				<Button type="button" disabled={pending !== undefined || proposal === undefined} onClick={() => void submitExport()}>
					{pending === "export" ? "Exporting..." : "Export"}
				</Button>
				{exportFiles ? (
					<div className="flex flex-col gap-4">
						{exportFiles.map((file) => (
							<div key={file.path} className="flex flex-col gap-2">
								<h4 className="text-sm font-medium break-all">{file.path}</h4>
								<pre className="max-h-80 overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
									{file.text}
								</pre>
							</div>
						))}
					</div>
				) : (
					<p className="text-sm text-muted-foreground">No export yet.</p>
				)}
			</section>
			<section className="flex flex-col gap-2">
				<h3 className="font-medium">Proposal file</h3>
				{markdown ? (
					<pre className="max-h-[40rem] overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">
						{markdown}
					</pre>
				) : (
					<p className="text-sm text-muted-foreground">No proposal file yet.</p>
				)}
			</section>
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

function pickFormat(value: string): ExportFormat {
	for (const item of FORMATS) if (item === value) return item;
	return "both";
}
