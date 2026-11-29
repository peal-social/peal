<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The ad network did not answer, asked to slow down, or could not confirm a change: nothing is known to have changed, the boost stands where it did, and trying again later is safe. `retryAfterSeconds` is how long the network asked to wait, when it said.
 */
class AdNetworkUnavailableEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AdNetworkUnavailableEncodedTag> $tag The kind of object, always `AdNetworkUnavailable`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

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
     * @var ?int $retryAfterSeconds How many seconds the ad network asked to wait before trying again; null when it did not say.
     */
    #[JsonProperty('retryAfterSeconds')]
    public ?int $retryAfterSeconds;

    /**
     * @param array{
     *   tag: value-of<AdNetworkUnavailableEncodedTag>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   retryAfterSeconds?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->retryAfterSeconds = $values['retryAfterSeconds'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
