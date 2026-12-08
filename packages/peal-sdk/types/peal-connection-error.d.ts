import { PealError } from "./peal-error.ts";
/**
 * The request got no answer: the name did not resolve, the connection was
 * refused or reset, or TLS failed. `cause` is the runtime's own error.
 */
export declare class PealConnectionError extends PealError {
    readonly _tag: string;
    readonly code: string;
    constructor(request: Request, cause: unknown);
}
