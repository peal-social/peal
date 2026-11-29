<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The OAuth client a token was issued to, with what the person allowed it.
 */
class CredentialApplication extends JsonSerializableType
{
    /**
     * @var CredentialBinding $binding Which workspace the token acts in.
     */
    #[JsonProperty('binding')]
    public CredentialBinding $binding;

    /**
     * @var string $clientId The OAuth client's `client_id`.
     */
    #[JsonProperty('clientId')]
    public string $clientId;

    /**
     * @var array<string> $scopes The scopes the person allowed the client.
     */
    #[JsonProperty('scopes'), ArrayType(['string'])]
    public array $scopes;

    /**
     * @param array{
     *   binding: CredentialBinding,
     *   clientId: string,
     *   scopes: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->binding = $values['binding'];
        $this->clientId = $values['clientId'];
        $this->scopes = $values['scopes'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
