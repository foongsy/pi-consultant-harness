import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Label({ className, htmlFor, ...props }: ComponentProps<"label"> & { htmlFor: string }) {
	return (
		<label
			data-slot="label"
			htmlFor={htmlFor}
			className={cn("text-sm font-medium leading-none", className)}
			{...props}
		/>
	);
}

export { Label };
