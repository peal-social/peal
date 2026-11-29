<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The ad account has `boosts` boosts that run, may run or are being made, or, for a disconnection, are paused: they are stopped before the account is disconnected or its spending turned off, so nothing spends that Peal no longer follows.
 */
class AdAccountBusyEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AdAccountBusyEncodedTag> $tag The kind of object, always `AdAccountBusy`.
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
     * @var int $boosts How many boosts of the ad account run, may run or are being made, or, for a disconnection, are paused. Stop them first.
     */
    #[JsonProperty('boosts')]
    public int $boosts;

    /**
     * @param array{
     *   tag: value-of<AdAccountBusyEncodedTag>,
     *   boosts: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->boosts = $values['boosts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
