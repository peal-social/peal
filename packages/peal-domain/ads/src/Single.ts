/**
 * The one instance a decision read under a key whose \`keyOf\` names one id:
 * the framework types every key as one instance or several.
 */
export const single = <S>(state: S | ReadonlyArray<S>): S => (Array.isArray(state) ? (state[0] as S) : (state as S));
