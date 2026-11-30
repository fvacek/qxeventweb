import { FlexDropdown } from "~/components/ui/flexdropdown";
import { showToast } from "~/components/ui/toast";
import { useQxEventApi } from "~/api/qxeventApi";
import { useWsClient } from "~/context/WsClient";
import type { ClassDef } from "~/lib/classDef";
import { createLiveRows, errorMessage } from "~/lib/reactive";

/** Classes of the working stage, the first one is selected whenever they are loaded. */
export function ClassSelector(props: {
  className: () => string;
  setClassName: (name: string) => void;
  setClassDef: (cd: ClassDef) => void;
  eventId: () => number;
  workingStage: () => number | undefined;
}) {
  const { status } = useWsClient();
  const api = useQxEventApi();

  const classes = createLiveRows({
    args: () => {
      const stage = props.workingStage();
      if (status() !== "Connected" || stage === undefined) return undefined;
      return { eventId: props.eventId(), stage };
    },
    load: ({ eventId, stage }) => api.listClasses(eventId, stage),
    onLoaded: classlist => {
      if (classlist.length === 0) return;
      props.setClassName(classlist[0].name);
      props.setClassDef(classlist[0]);
    },
    onError: error => showToast({ title: "Load classes error", description: errorMessage(error), variant: "destructive" }),
  });

  const selectClass = (name: string) => {
    const selectedClass = classes.rows().find(c => c.name === name);
    props.setClassName(name);
    if (selectedClass) props.setClassDef(selectedClass);
  };

  return (
    <div class="w-full">
      {props.className() && (
        <FlexDropdown
          value={props.className()}
          options={classes.rows().map(c => c.name)}
          onSelect={selectClass}
          variant="default"
          fullWidth={true}
        />
      )}
    </div>
  );
}
