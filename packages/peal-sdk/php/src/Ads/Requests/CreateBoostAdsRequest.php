<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\NewBoost;

class CreateBoostAdsRequest extends JsonSerializableType
{
    /**
     * @var string $idempotencyKey A key of 1 to 255 characters you choose for this boost. The same key with the same request answers the boost it made, and never makes another.
     */
    public string $idempotencyKey;

    /**
     * @var NewBoost $body
     */
    public NewBoost $body;

    /**
     * @param array{
     *   idempotencyKey: string,
     *   body: NewBoost,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'];
        $this->body = $values['body'];
    }
}
