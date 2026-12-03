import type * as React from "react";

import { cn } from "../lib/utils";
import { kbdClass, kbdGroupClass, kbdSequenceClass } from "../recipes/surface";

const Kbd = ({ className, ...props }: React.ComponentProps<"kbd">) => (
  <kbd data-slot="kbd" className={cn(kbdClass, className)} {...props} />
);

const KbdGroup = ({ className, ...props }: React.ComponentProps<"kbd">) => (
  <kbd
    data-slot="kbd-group"
    className={cn(kbdGroupClass, className)}
    {...props}
  />
);

/**
 * Keys pressed one after the other, like G then C. `then` is the word
 * between two keys, in the reader's language.
 */
const KbdSequence = ({
  className,
  keys,
  then,
  ...props
}: Omit<React.ComponentProps<"kbd">, "children"> & {
  readonly keys: readonly string[];
  readonly then: string;
}) => (
  <KbdGroup
    data-slot="kbd-sequence"
    className={cn(kbdSequenceClass, className)}
    {...props}
  >
    {keys.map((key, index) => (
      // A sequence may repeat a key (G then G): the keys up to this one
      // name its place.
      <span key={keys.slice(0, index + 1).join(" ")} className="contents">
        {index === 0 ? null : <span>{then}</span>}
        <Kbd>{key.toUpperCase()}</Kbd>
      </span>
    ))}
  </KbdGroup>
);

export { Kbd, KbdGroup, KbdSequence };
