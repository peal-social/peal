<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ActivityActorApiKey extends JsonSerializableType
{
    /**
     * @var string $apiKeyId The key's id: an API key of the workspace, a key of the partner that owns it (`via` is `partnerKey`), or a connect link, as `connect-link:` followed by its id (`via` is `connectLink`).
     */
    #[JsonProperty('apiKeyId')]
    public string $apiKeyId;

    /**
     * @param array{
     *   apiKeyId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKeyId = $values['apiKeyId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
