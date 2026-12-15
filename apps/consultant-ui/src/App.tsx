import { useEffect, useState } from "react";
import { ClientScreen } from "@/ClientScreen";
import { Button } from "@/components/ui/button";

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
		<main className="mx-auto flex min-h-svh max-w-6xl flex-col gap-10 px-6 py-10">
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
			</div>
			<ClientScreen />
		</main>
	);
}
