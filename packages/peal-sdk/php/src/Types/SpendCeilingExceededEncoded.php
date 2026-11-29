<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The boost would pass the monthly ceiling an owner set for the ad account: its boosts already commit `committed` in the fullest calendar month the run touches, this one would add `requested`, and the ceiling is `ceiling`, all in minor units of `currency`. Nothing was reserved or sent. An owner raises the ceiling in the web app, or the boost is made smaller; Peal never raises a ceiling on its own.
 */
class SpendCeilingExceededEncoded extends JsonSerializableType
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
     * @var int $ceiling The monthly ceiling, in minor units of `currency`.
     */
    #[JsonProperty('ceiling')]
    public int $ceiling;

    /**
     * @var int $committed What the account's boosts already commit in the fullest calendar month the run touches, in minor units of `currency`.
     */
    #[JsonProperty('committed')]
    public int $committed;

    /**
     * @var string $currency The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which the amounts are counted.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var int $requested What this boost would add, in minor units of `currency`.
     */
    #[JsonProperty('requested')]
    public int $requested;

    /**
     * @param array{
     *   ceiling: int,
     *   committed: int,
     *   currency: string,
     *   requested: int,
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
        $this->ceiling = $values['ceiling'];
        $this->committed = $values['committed'];
        $this->currency = $values['currency'];
        $this->requested = $values['requested'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
