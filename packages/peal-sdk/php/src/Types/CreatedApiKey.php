<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A new API key, with its secret, which is shown this once.
 */
class CreatedApiKey extends JsonSerializableType
{
    /**
     * @var ApiKey $apiKey The key, as listed.
     */
    #[JsonProperty('apiKey')]
    public ApiKey $apiKey;

    /**
     * @var string $key The secret, shown this once: send it as `Authorization: Bearer <key>`.
     */
    #[JsonProperty('key')]
    public string $key;

    /**
     * @param array{
     *   apiKey: ApiKey,
     *   key: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKey = $values['apiKey'];
        $this->key = $values['key'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
