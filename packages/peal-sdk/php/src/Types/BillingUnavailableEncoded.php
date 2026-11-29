<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Stripe could not be reached about the workspace's billing, so nothing was deleted or changed. Try again later.
 */
class BillingUnavailableEncoded extends JsonSerializableType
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
     * @var string $workspaceId The id of the workspace whose billing Stripe was asked about.
     */
    #[JsonProperty('workspaceId')]
    public string $workspaceId;

    /**
     * @param array{
     *   workspaceId: string,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->workspaceId = $values['workspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
