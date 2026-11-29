<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace's own image provider refused its key, its account, its model or its address, answered with a redirect, which Peal never follows (the address is not the API's), or its key must be typed again (`reason`, and the provider's `status` when it answered). Nothing was spent of Peal's assistant requests. Fix the settings in the workspace's assistant settings (`PUT /api/v1/assistant/image-provider`, which needs assistant:configure), or remove them to make images with the server's model again.
 */
class ImageProviderRefusedEncoded extends JsonSerializableType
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
     * @var value-of<ImageProviderRefusedEncodedReason> $reason `settingsRefused`: the provider refused the key, the account, the model or the address. `redirected`: it answered with a redirect, which Peal never follows; the address lacks the API's host or version. `addressRefused`: the address is one Peal sends nothing to (not public, or a name that does not resolve). `keyUnreadable`: the stored key can no longer be read; type it again.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @var ?int $status The HTTP status the provider answered: 401, 402, 403 or 404 for `settingsRefused`, a 3xx for `redirected`. Null for `addressRefused` and `keyUnreadable`.
     */
    #[JsonProperty('status')]
    public ?int $status;

    /**
     * @param array{
     *   reason: value-of<ImageProviderRefusedEncodedReason>,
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
