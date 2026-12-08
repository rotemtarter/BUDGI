"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/forms/switch";
import { saveWeeklyEmailsAction } from "./actions";

const ID = "weekly-emails";

// Settings, emails area (DESIGN.md 1.10, area 4): saved on every click
export function WeeklyEmailsToggle({ enabled }: { enabled: boolean }) {
  const [checked, setChecked] = useState(enabled);
  const [pending, startTransition] = useTransition();

  function onChange(next: boolean) {
    setChecked(next);
    startTransition(async () => {
      const result = await saveWeeklyEmailsAction({ enabled: next });
      if (result.ok) {
        toast.success(next ? "המיילים השבועיים הופעלו" : "המיילים השבועיים כובו");
      } else {
        setChecked(!next);
        toast.error(result.message);
      }
    });
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <label htmlFor={ID} className="type-body font-semibold text-brand-dark">
          מיילים שבועיים
        </label>
        <p id={`${ID}-help`} className="type-small text-muted-foreground">
          סיכום שבועי של היועץ ביום ראשון ותזכורת להזנת נתונים ביום שני. מייל על חריגה מהתקציב נשלח לפי הגדרות ההתראות.
        </p>
      </div>
      <Switch
        id={ID}
        describedBy={`${ID}-help`}
        checked={checked}
        disabled={pending}
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}
