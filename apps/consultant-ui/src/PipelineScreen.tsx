import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { requestJson } from "@/host";

export function PipelineScreen({ active }: { active: boolean }) {
	const [pipeline, setPipeline] = useState<string | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const [savedThroughHarness, setSavedThroughHarness] = useState(false);
	const [pending, setPending] = useState(false);

	const load = useCallback(async (): Promise<void> => {
		setError(undefined);
		setPending(true);
		try {
			const payload = await requestJson("/api/pipeline");
			if (!payload.ok || payload.pipeline === undefined) {
				setError(payload.message);
				setSavedThroughHarness(false);
				return;
			}
			setPipeline(payload.pipeline);
			setSavedThroughHarness(payload.through === "harness" && payload.modelCalled === false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "The pipeline could not be read.");
		} finally {
			setPending(false);
		}
	}, []);

	useEffect(() => {
		if (!active) return;
		void load();
	}, [active, load]);

	return (
		<div className="flex flex-col gap-4">
			<div>
				<h2 className="text-xl font-semibold tracking-tight">Pipeline</h2>
				<p className="mt-1 text-sm text-muted-foreground">
					Every opportunity in the workspace, from the pipeline command: client, stage, value, readiness, gaps, and the
					next open action.
				</p>
			</div>
			<div>
				<Button type="button" variant="outline" disabled={pending} onClick={() => void load()}>
					{pending ? "Refreshing..." : "Refresh pipeline"}
				</Button>
			</div>
			{error ? <p className="text-sm text-destructive">{error}</p> : null}
			{savedThroughHarness ? (
				<p className="text-sm text-muted-foreground">Read through the harness. The model was not called.</p>
			) : null}
			{pipeline ? (
				<pre className="overflow-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap">{pipeline}</pre>
			) : (
				<p className="text-sm text-muted-foreground">No pipeline yet.</p>
			)}
		</div>
	);
}
