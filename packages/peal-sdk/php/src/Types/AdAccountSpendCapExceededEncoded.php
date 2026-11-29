<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The ad account's own spend cap, set at its network, leaves `room` once what its boosts already commit is taken off, and the boost would commit `requested`, in minor units of `currency`. Nothing was reserved or sent. The cap is raised at the network, never by Peal.
 */
class AdAccountSpendCapExceededEncoded extends JsonSerializableType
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
     * @var string $currency The ad account's currency, an ISO 4217 code in capitals (`EUR`), in which `requested` and `room` are counted.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var int $requested What the boost would commit, in minor units of `currency`.
     */
    #[JsonProperty('requested')]
    public int $requested;

    /**
     * @var int $room What the account's spend cap leaves once its boosts are counted, in minor units of `currency`.
     */
    #[JsonProperty('room')]
    public int $room;

    /**
     * @param array{
     *   currency: string,
     *   requested: int,
     *   room: int,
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
        $this->currency = $values['currency'];
        $this->requested = $values['requested'];
        $this->room = $values['room'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
