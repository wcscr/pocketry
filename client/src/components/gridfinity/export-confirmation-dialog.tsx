import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HelpHint } from "@/components/ui/help-hint";
import { Label } from "@/components/ui/label";

/** Shared opt-in for downloading the editable design beside an exported file. */
export function ProjectBackupOption({ checked, onChange, description = "Keep a copy to reopen tools and settings later.", disabledReason }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  disabledReason?: string;
}): JSX.Element {
  const id = useId();
  return (
    <div>
      <div className="flex items-center gap-2 rounded-md bg-muted/40 pl-3">
        <Checkbox id={id} checked={checked} disabled={Boolean(disabledReason)} onCheckedChange={(value) => onChange(value === true)} data-testid="checkbox-export-project" />
        <Label htmlFor={id} className="flex-1 cursor-pointer py-2.5 text-sm leading-snug">Also save editable project</Label>
        <span className="flex w-11 shrink-0 justify-center">
          <HelpHint label="editable project">Download a separate .pocketry.json file. {description}</HelpHint>
        </span>
      </div>
      {disabledReason && <p className="mt-1 text-xs text-muted-foreground">{disabledReason}</p>}
    </div>
  );
}

/** Mount for each export request so including a project is always an explicit choice. */
export function ExportConfirmationDialog({ title, description, confirmLabel = "Download", backupDescription, backupDisabledReason, children, onConfirm, onCancel }: {
  title: string;
  description: string;
  confirmLabel?: string;
  /** Optional format-specific settings, kept beside the final download action. */
  children?: ReactNode;
  backupDescription?: string;
  backupDisabledReason?: string;
  onConfirm: (includeProject: boolean) => void;
  onCancel: () => void;
}): JSX.Element {
  const [includeProject, setIncludeProject] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] grid-cols-1 overflow-y-auto sm:max-w-md">
        <DialogHeader className="min-w-0 pr-6 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <ProjectBackupOption checked={includeProject} onChange={setIncludeProject} description={backupDescription} disabledReason={backupDisabledReason} />
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => onConfirm(includeProject && !backupDisabledReason)} data-testid="button-confirm-export">{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
