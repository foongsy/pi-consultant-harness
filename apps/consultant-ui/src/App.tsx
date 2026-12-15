import { useCallback, useEffect, useState } from "react";
import { AssistantPane } from "@/AssistantPane";
import { ClientScreen } from "@/ClientScreen";
import { OpportunityScreen } from "@/OpportunityScreen";
import { PipelineScreen } from "@/PipelineScreen";
import { ProposalScreen } from "@/ProposalScreen";
import { Button } from "@/components/ui/button";

type Screen = "clients" | "opportunity" | "pipeline" | "proposal";

const SCREENS: { id: Screen; label: string }[] = [
	{ id: "clients", label: "Clients" },
	{ id: "opportunity", label: "Opportunity" },
	{ id: "pipeline", label: "Pipeline" },
	{ id: "proposal", label: "Proposal" },
];

interface SessionStatus {
	sessionCreated: boolean;
	consultant?: {
		extension: string;
		commands: string[];
	};
}

export function App() {
	const [status, setStatus] = useState<SessionStatus | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [screen, setScreen] = useState<Screen>("clients");
	const [selection, setSelection] = useState<{ client?: string; opportunity?: string }>({});

	const selectClient = useCallback((slug: string) => {
		setSelection((current) => (current.client === slug ? current : { client: slug }));
	}, []);

	const selectOpportunity = useCallback((slug: string, clientId: string) => {
		setSelection((current) =>
			current.client === clientId && current.opportunity === slug ? current : { client: clientId, opportunity: slug },
		);
	}, []);

	const selectContext = useCallback((next: { client?: string; opportunity?: string }) => {
		setSelection((current) =>
			current.client === next.client && current.opportunity === next.opportunity ? current : next,
		);
	}, []);

	async function loadSession(): Promise<void> {
		setError(undefined);
		try {
			const response = await fetch("/api/session");
			if (!response.ok) throw new Error(`Session status returned ${response.status}.`);
			setStatus((await response.json()) as SessionStatus);
		} catch (cause) {
			setStatus(undefined);
			setError(cause instanceof Error ? cause.message : "The local host did not respond.");
		}
	}

	useEffect(() => {
		void loadSession();
	}, []);

	const commandCount = status?.consultant?.commands.length;

	return (
		<main className="mx-auto flex min-h-svh max-w-[90rem] flex-col gap-10 px-6 py-10">
			<div className="flex flex-col gap-4">
				<div>
					<p className="text-sm text-muted-foreground">Local consultant</p>
					<h1 className="text-3xl font-semibold tracking-tight">Consultant</h1>
				</div>
				<div className="flex flex-wrap items-center gap-3">
					<Button type="button" variant="outline" onClick={() => void loadSession()}>
						Check session
					</Button>
					{error ? <p className="text-sm text-destructive">{error}</p> : null}
					{status?.sessionCreated && commandCount !== undefined ? (
						<p className="text-sm">
							Session ready. {status.consultant?.extension} is loaded with {commandCount} commands.
						</p>
					) : null}
				</div>
				<div className="flex flex-wrap gap-2">
					{SCREENS.map((item) => (
						<Button
							key={item.id}
							type="button"
							variant={screen === item.id ? "default" : "outline"}
							aria-pressed={screen === item.id}
							onClick={() => setScreen(item.id)}
						>
							{item.label}
						</Button>
					))}
				</div>
			</div>
			<div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
				<div>
					<div className={screen === "clients" ? "" : "hidden"}>
						<ClientScreen onSelected={selectClient} />
					</div>
					<div className={screen === "opportunity" ? "" : "hidden"}>
						<OpportunityScreen
							active={screen === "opportunity"}
							preferredClient={selection.client}
							onSelected={selectOpportunity}
						/>
					</div>
					<div className={screen === "pipeline" ? "" : "hidden"}>
						<PipelineScreen active={screen === "pipeline"} />
					</div>
					<div className={screen === "proposal" ? "" : "hidden"}>
						<ProposalScreen
							active={screen === "proposal"}
							preferredClient={selection.client}
							preferredOpportunity={selection.opportunity}
							onSelection={selectContext}
						/>
					</div>
				</div>
				<AssistantPane client={selection.client} opportunity={selection.opportunity} />
			</div>
		</main>
	);
}
