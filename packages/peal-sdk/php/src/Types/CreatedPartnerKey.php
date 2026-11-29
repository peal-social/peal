<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A new partner key, with its secret, which is shown this once.
 */
class CreatedPartnerKey extends JsonSerializableType
{
    /**
     * @var string $key The secret, shown this once: send it as `Authorization: Bearer <key>`.
     */
    #[JsonProperty('key')]
    public string $key;

    /**
     * @var PartnerKey $partnerKey The key, as listed.
     */
    #[JsonProperty('partnerKey')]
    public PartnerKey $partnerKey;

    /**
     * @param array{
     *   key: string,
     *   partnerKey: PartnerKey,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->key = $values['key'];
        $this->partnerKey = $values['partnerKey'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
