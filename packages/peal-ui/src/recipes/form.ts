/** Shared form control classes matching DESIGN.md (`34px` = `h-8.5` height, `8px` = `rounded-lg` radius). */
const inputClass =
  "border-input file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring disabled:bg-input/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 h-8.5 w-full min-w-0 rounded-lg border bg-card px-3 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:ring-3 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 md:text-sm";

const textareaClass =
  "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring disabled:bg-input/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 flex field-sizing-content min-h-16 w-full rounded-lg border bg-card px-3 py-2 text-base transition-colors outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 md:text-sm";

const labelClass =
  "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50";

const selectClass =
  "border-input focus-visible:border-ring focus-visible:ring-ring h-8.5 w-full rounded-lg border bg-card px-3 py-1 text-sm text-foreground transition-colors outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50";

const switchControlClass = "peer relative inline-flex size-fit shrink-0";

const switchTrackClass =
  "bg-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-checked:bg-primary aria-checked:bg-primary relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full border border-transparent transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 aria-invalid:ring-3 data-disabled:cursor-not-allowed data-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-50";

const switchThumbClass =
  "bg-card pointer-events-none block size-4 rounded-full shadow-sm ring-0 transition-transform data-checked:translate-x-[14px] data-unchecked:translate-x-0";

const checkboxControlClass = "peer relative flex size-fit shrink-0";

const checkboxBoxClass =
  "border-input group-has-[:focus-visible]/field-label:not-data-checked:border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-foreground data-[indeterminate]:border-primary data-[indeterminate]:bg-primary data-[indeterminate]:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border bg-card transition-colors outline-none group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3";

const checkboxIndicatorClass =
  "grid place-content-center text-current transition-none [&>svg]:size-3.5";

export {
  checkboxBoxClass,
  checkboxControlClass,
  checkboxIndicatorClass,
  inputClass,
  labelClass,
  selectClass,
  switchControlClass,
  switchThumbClass,
  switchTrackClass,
  textareaClass,
};
