import "virtual:production-styles";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { Select } from "@/components/ui/form/Select";

const options = [
  { value: "en", label: "English" },
  { value: "zh", label: "Chinese" },
];

function Scene() {
  const [pageDialogOpen, setPageDialogOpen] = useState(false);
  const [nestedDialogOpen, setNestedDialogOpen] = useState(false);
  const [pageValue, setPageValue] = useState("en");
  const [dialogValue, setDialogValue] = useState("en");

  return (
    <>
      <main>
        <h1>Select keyboard focus</h1>
        <button>Before page select</button>
        <Select
          label="Page language"
          value={pageValue}
          options={options}
          onChange={setPageValue}
          footerAction={{ label: "Open page dialog", onSelect: () => setPageDialogOpen(true) }}
        />
        <button>After page select</button>
        <button onClick={() => setPageDialogOpen(true)}>Open page dialog directly</button>
      </main>
      <Dialog
        open={pageDialogOpen}
        title="Page dialog"
        closeLabel="Close page dialog"
        onClose={() => setPageDialogOpen(false)}
      >
        <Select
          label="Dialog language"
          value={dialogValue}
          options={options}
          onChange={setDialogValue}
          footerAction={{
            label: "Open nested dialog",
            onSelect: () => setNestedDialogOpen(true),
          }}
        />
        <button>After dialog select</button>
      </Dialog>
      <Dialog
        open={nestedDialogOpen}
        title="Nested dialog"
        closeLabel="Close nested dialog"
        onClose={() => setNestedDialogOpen(false)}
      >
        <p>Nested content</p>
      </Dialog>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Scene />);
