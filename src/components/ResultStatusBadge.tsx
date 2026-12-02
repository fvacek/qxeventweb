import { Show } from "solid-js";
import { resultStatus, type ResultRow } from "~/lib/results";

/** Status of the run, nothing while the runner is on course. */
export function ResultStatusBadge(props: { row: ResultRow }) {
  const status = () => resultStatus(props.row);
  return (
    <Show when={status()}>
      <span class={`inline-block w-10 rounded px-1 text-center text-xs font-semibold ${status() === "OK" ? "status-ok" : "status-error"}`}>
        {status()}
      </span>
    </Show>
  );
}
