import { Show } from "solid-js";
import type { ResultStatus } from "~/lib/results";

/** Badge of the run status, nothing when there is none yet. */
export function ResultStatusBadge(props: { status: ResultStatus | undefined }) {
  return (
    <Show when={props.status}>
      <span class={`inline-block w-10 rounded px-1 text-center text-xs font-semibold ${props.status === "OK" ? "status-ok" : "status-error"}`}>
        {props.status}
      </span>
    </Show>
  );
}
