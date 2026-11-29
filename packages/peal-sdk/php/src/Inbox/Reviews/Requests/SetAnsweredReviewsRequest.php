<?php

namespace Peal\Inbox\Reviews\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class SetAnsweredReviewsRequest extends JsonSerializableType
{
    /**
     * @var bool $answered `true` says the review needs no answer; `false` says it waits for one again.
     */
    #[JsonProperty('answered')]
    public bool $answered;

    /**
     * @param array{
     *   answered: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->answered = $values['answered'];
    }
}
