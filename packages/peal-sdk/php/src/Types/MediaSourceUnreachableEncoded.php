<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The file could not be fetched from its address: `reason` says why (`unknownHost`, `noAnswer`, `badStatus` with the host's `status`, `tooManyRedirects`, or `tooSlow` when it did not arrive within 90 seconds). Nothing was stored. A file too slow to import can be uploaded instead.
 */
class MediaSourceUnreachableEncoded extends JsonSerializableType
{
    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var value-of<MediaSourceFailure> $reason Why the file could not be fetched.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @var ?int $status The HTTP status the host answered, for `badStatus`; null otherwise.
     */
    #[JsonProperty('status')]
    public ?int $status;

    /**
     * @param array{
     *   reason: value-of<MediaSourceFailure>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   status?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->reason = $values['reason'];
        $this->status = $values['status'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
