import { createSignal, createUniqueId, For, Show } from "solid-js";
import { useQxEventApi, type Registration } from "~/api/qxeventApi";
import { TextField, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { useWsClient } from "~/context/WsClient";
import { createDebounced, createLiveRows } from "~/lib/reactive";
import { fullName } from "~/lib/runnerEntry";

const SEARCH_DELAY_MS = 200;
const MIN_SEARCH_LENGTH = 2;

/** Finds a runner in the registrations by a part of the name or registration, the matching ones are offered in a list. */
export function RegistrationSearch(props: {
  eventId: number;
  disabled: boolean;
  onSelect: (registration: Registration) => void;
}) {
  const api = useQxEventApi();
  const { status } = useWsClient();
  const listId = createUniqueId();
  const optionId = (index: number) => `${listId}-${index}`;

  const [text, setText] = createSignal("");
  /** Text being searched, follows `text` once the typing pauses. */
  const [searched, setSearched] = createSignal("");
  const [isOpen, setIsOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  let listRef: HTMLUListElement | undefined;

  const scheduleSearch = createDebounced(() => setSearched(text().trim()), SEARCH_DELAY_MS);

  // A single row, which keeps the found registrations together with the text they belong to.
  const search = createLiveRows({
    args: () => {
      const searchText = searched();
      if (status() !== "Connected" || searchText.length < MIN_SEARCH_LENGTH) return undefined;
      return { eventId: props.eventId, searchText };
    },
    load: async ({ eventId, searchText }) => [{ searchText, found: await api.searchRegistrations(eventId, searchText) }],
    onLoaded: () => setActive(0),
  });
  const found = () => search.rows()[0]?.found ?? [];
  /** The list belongs to the current text, the previous one stays shown until then. */
  const isCurrent = () => search.rows()[0]?.searchText === text().trim();
  const isListShown = () => isOpen() && !props.disabled && text().trim().length >= MIN_SEARCH_LENGTH;

  const message = () => {
    if (search.error()) return `Search error: ${search.error()}`;
    if (found().length > 0) return undefined;
    return isCurrent() ? "No registration found" : "Searching...";
  };

  const select = (registration: Registration) => {
    setText("");
    setSearched("");
    setIsOpen(false);
    props.onSelect(registration);
  };

  const moveActive = (step: number) => {
    const count = found().length;
    if (count === 0) return;
    setActive((active() + step + count) % count);
    listRef?.children[active()]?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      // Never submits the form, the runner is only being searched for.
      e.preventDefault();
      const registration = found()[active()];
      if (isListShown() && isCurrent() && !search.error() && registration) select(registration);
    } else if (e.key === "Escape" && isListShown()) {
      // Closes only the list, not the dialog.
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (isListShown()) moveActive(e.key === "ArrowDown" ? 1 : -1);
      else setIsOpen(true);
    }
  };

  return (
    <div class="relative">
      <TextField
        value={text()}
        onChange={(value: string) => {
          setText(value);
          setIsOpen(true);
          scheduleSearch();
        }}
        disabled={props.disabled}
      >
        <TextFieldLabel>Find in registrations</TextFieldLabel>
        {/* Native keydown listener, a delegated one would run too late to keep Escape from the dialog. */}
        <TextFieldInput
          placeholder="Name or registration"
          autocomplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isListShown()}
          aria-controls={listId}
          aria-activedescendant={isListShown() && !message() ? optionId(active()) : undefined}
          on:keydown={onKeyDown}
          onBlur={() => setIsOpen(false)}
        />
      </TextField>
      <Show when={isListShown()}>
        <div
          class="absolute left-0 right-0 top-full z-50 mt-1 rounded-md border border-border bg-popover text-sm text-popover-foreground shadow-lg"
          // Keeps the focus in the input, its blur would close the list before the click.
          onMouseDown={(e) => e.preventDefault()}
        >
          <Show when={message()}>
            {(text) => <p class="px-3 py-2 text-muted-foreground">{text()}</p>}
          </Show>
          <ul ref={listRef} id={listId} role="listbox" class="max-h-64 overflow-y-auto" classList={{ hidden: !!message() }}>
            <For each={found()}>
              {(registration, index) => (
                <li
                  id={optionId(index())}
                  role="option"
                  aria-selected={index() === active()}
                  class="flex cursor-pointer items-center gap-3 px-3 py-2"
                  classList={{ "bg-accent text-accent-foreground": index() === active() }}
                  onMouseMove={() => setActive(index())}
                  onClick={() => select(registration)}
                >
                  <span class="min-w-0 flex-1 truncate font-medium">{fullName(registration.lastname, registration.firstname)}</span>
                  <span>{registration.registration}</span>
                  <span class="w-20 text-right">{registration.siid || ""}</span>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  );
}
